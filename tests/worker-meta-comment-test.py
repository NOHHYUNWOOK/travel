"""R2 Worker — 장소 메타(meta/<trip>.json)·댓글·가족/공유 권한 검사.

worker/travel-r2-worker.js 를 브라우저에서 ES 모듈로 불러와, 가짜 R2 버킷(메모리)으로
실제 fetch 핸들러를 그대로 돌립니다. 배포 전에 서버 쪽 규칙을 확인합니다.

확인하는 것
  · /health
  · 업로드 쿼리(lat·lng·place·takenAt) → customMetadata → /list 에 place·lat·lng
  · POST /meta — 사진 장소 지정·keys 일괄·oldPlace→newPlace·addPlace(customPlaces)·removePlace(위치 미분류로)
  · 가족·공유 링크에서는 /meta 를 열지 않음(404), 관리자 토큰 없이는 /meta 불가(401)
  · 댓글 — 앱(/comment)·가족(/family/<key>/trip/<id>/comment)·공유(/share/<id>/comment) 작성,
    길이 제한(author 20·text 500), 잘못된 key·빈 내용 거부, 목록에 comments 병합
  · 댓글 삭제 — 관리자만

    python3 tests/worker-meta-comment-test.py
"""
import json
import os
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8881
BASE = "http://127.0.0.1:%d/" % PORT

JS = r"""
async () => {
  const srcText = await (await fetch('/worker/travel-r2-worker.js', {cache: 'no-store'})).text();
  const modUrl = URL.createObjectURL(new Blob([srcText], {type: 'text/javascript'}));
  const mod = await import(modUrl);
  const worker = mod.default;

  class Bucket {
    constructor() { this.map = new Map(); this.mps = new Map(); }
    async put(key, body, opts) {
      let bytes;
      if (body && typeof body.getReader === 'function') {
        /* 스트림(request.body)을 그대로 넘기는 업로드 — 조각을 모아 저장합니다 */
        const chunks = [];
        const rd = body.getReader();
        for (;;) {
          const s = await rd.read();
          if (s.done) break;
          chunks.push(new Uint8Array(s.value));
        }
        const len = chunks.reduce((n, c) => n + c.length, 0);
        bytes = new Uint8Array(len);
        let off = 0;
        for (const c of chunks) { bytes.set(c, off); off += c.length; }
      } else if (body instanceof ArrayBuffer) {
        bytes = new Uint8Array(body);
      } else if (body instanceof Uint8Array) {
        bytes = body;
      } else {
        bytes = new TextEncoder().encode(String(body));
      }
      this.map.set(key, { bytes, opts: opts || {} });
      return { key, size: bytes.length };
    }
    async get(key) {
      const o = this.map.get(key);
      if (!o) return null;
      return {
        text: async () => new TextDecoder().decode(o.bytes),
        body: o.bytes, httpEtag: '"e-' + key + '"',
        httpMetadata: o.opts.httpMetadata, customMetadata: o.opts.customMetadata,
      };
    }
    async delete(key) { this.map.delete(key); }
    /* 🎬 R2 멀티파트 업로드 흉내 — init → part → complete */
    async createMultipartUpload(key, opts) {
      const id = 'mp-' + (this.mps.size + 1);
      this.mps.set(key + '|' + id, { key, opts: opts || {}, parts: new Map() });
      return { key, uploadId: id, uploadPart: this._part.bind(this, key, id) };
    }
    _part(key, id, n, body) { return this.resumeMultipartUpload(key, id).uploadPart(n, body); }
    resumeMultipartUpload(key, id) {
      const st = this.mps.get(key + '|' + id);
      const self = this;
      return {
        key, uploadId: id,
        async uploadPart(n, body) {
          if (!st) throw new Error('no upload');
          let bytes;
          if (body && typeof body.getReader === 'function') {
            const chunks = []; const rd = body.getReader();
            for (;;) { const s = await rd.read(); if (s.done) break; chunks.push(new Uint8Array(s.value)); }
            const len = chunks.reduce((a, c) => a + c.length, 0); bytes = new Uint8Array(len);
            let off = 0; for (const c of chunks) { bytes.set(c, off); off += c.length; }
          } else if (body instanceof ArrayBuffer) bytes = new Uint8Array(body);
          else bytes = new Uint8Array(body || []);
          st.parts.set(Number(n), bytes);
          return { partNumber: Number(n), etag: 'e' + n };
        },
        async complete(parts) {
          if (!st) throw new Error('no upload');
          const list = parts.slice().sort((a, b) => a.partNumber - b.partNumber);
          const total = list.reduce((a, p) => a + (st.parts.get(p.partNumber) || []).length, 0);
          const out = new Uint8Array(total);
          let off = 0;
          for (const p of list) { const b = st.parts.get(p.partNumber) || new Uint8Array(0); out.set(b, off); off += b.length; }
          await self.put(key, out, st.opts);
          return { key, size: total, httpMetadata: st.opts.httpMetadata };
        },
      };
    }
    async list({ prefix }) {
      const objects = [];
      for (const [k, v] of this.map.entries()) {
        if (!k.startsWith(prefix)) continue;
        objects.push({ key: k, size: v.bytes.length, uploaded: new Date(1700000000000),
          customMetadata: v.opts.customMetadata || {}, httpMetadata: v.opts.httpMetadata || {} });
      }
      objects.sort((a, b) => a.key.localeCompare(b.key));
      return { objects, truncated: false };
    }
  }

  const B = new Bucket();
  const env = { BUCKET: B, UPLOAD_TOKEN: 'tok', ALLOWED_ORIGIN: '*' };
  const call = async (path, opt) => {
    opt = opt || {};
    const headers = Object.assign({}, opt.headers || {});
    if (opt.token !== null) headers['Authorization'] = 'Bearer ' + (opt.token || 'tok');
    const r = await worker.fetch(new Request('https://w.test' + path, {
      method: opt.method || 'GET', headers, body: opt.body,
    }), env);
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    return { status: r.status, json: j, cors: r.headers.get('Access-Control-Allow-Origin') };
  };
  const post = (path, obj, token) => call(path, { method: 'POST', token: token,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });
  const upload = (path, bytes, type, token) => call(path, { method: 'POST', token: token,
    headers: { 'Content-Type': type || 'image/jpeg' }, body: bytes });
  const out = [];
  const check = (name, ok, detail) => out.push({ name, ok: !!ok, detail: detail === undefined ? '' : detail });

  // 1) health
  let r = await call('/health', { token: null });
  check('health ok · bucket · meta', r.status === 200 && r.json.ok && r.json.bucket && r.json.meta, JSON.stringify(r.json));

  // 2) 업로드 쿼리 → customMetadata → 목록
  const bytes5 = new Uint8Array([1, 2, 3, 4, 5]);
  r = await upload('/upload?trip=t1&name=a.jpg&lat=37.2204&lng=128.8166&place=' + encodeURIComponent('하이원 리조트') + '&takenAt=2026-12-13T15:04:05', bytes5);
  const key1 = r.json && r.json.key;
  check('업로드 응답에 lat/lng/place', r.status === 200 && r.json.place === '하이원 리조트' && r.json.lat === 37.2204, JSON.stringify(r.json));
  r = await call('/list?trip=t1');
  const it1 = (r.json.items || [])[0] || {};
  check('목록에 위도·경도·장소·촬영시각', it1.place === '하이원 리조트' && it1.lat === 37.2204 && it1.lng === 128.8166 && it1.takenAt === '2026-12-13T15:04:05', JSON.stringify(it1));
  check('목록 응답에 customPlaces', Array.isArray(r.json.customPlaces), JSON.stringify(r.json.customPlaces));
  check('CORS 허용', r.cors === '*', String(r.cors));

  // 3) 장소 지정(관리자)
  r = await post('/meta?trip=t1', { key: key1, place: '제천휴게소' });
  check('POST /meta 사진 장소 지정', r.status === 200 && r.json.place === '제천휴게소', JSON.stringify(r.json));
  r = await call('/list?trip=t1');
  check('지정한 장소가 목록에 우선', (r.json.items || [])[0].place === '제천휴게소', JSON.stringify((r.json.items || [])[0]));

  // 4) 권한 — 가족·공유에는 /meta 없음, 토큰 없이는 불가
  r = await post('/meta?trip=t1', { key: key1, place: '몰래' }, null);
  check('토큰 없이 /meta → 401', r.status === 401, String(r.status));
  r = await post('/family/' + 'F'.repeat(22) + '/trip/t1/meta', { key: key1, place: '몰래' });
  check('가족 /meta 경로 → 404', r.status === 404, String(r.status));
  r = await post('/share/' + 'S'.repeat(22) + '/meta', { key: key1, place: '몰래' });
  check('공유 /meta 경로 → 404', r.status === 404, String(r.status));

  // 5) keys 일괄·패널 추가/이름 변경/삭제
  r = await post('/meta?trip=t1', { addPlace: '평창 휴게소' });
  check('addPlace → customPlaces 에 저장', r.status === 200 && (r.json.customPlaces || []).indexOf('평창 휴게소') >= 0, JSON.stringify(r.json.customPlaces));
  r = await post('/meta?trip=t1', { keys: [key1], place: '제천휴게소(점심)' });
  check('keys 일괄 장소 변경', r.status === 200 && r.json.keys.length === 1, JSON.stringify(r.json));
  r = await post('/meta?trip=t1', { oldPlace: '제천휴게소(점심)', newPlace: '제천 점심' });
  r = await call('/list?trip=t1');
  check('oldPlace→newPlace 로 목록 장소 변경', (r.json.items || [])[0].place === '제천 점심', JSON.stringify((r.json.items || [])[0]));
  r = await post('/meta?trip=t1', { removePlace: '제천 점심' });
  r = await call('/list?trip=t1');
  const afterRm = (r.json.items || [])[0] || {};
  check('removePlace → 사진은 위치 미분류(빈 장소)', afterRm.place === '' && (r.json.customPlaces || []).indexOf('제천 점심') < 0, JSON.stringify(afterRm));
  check('removePlace 뒤 사진은 그대로', B.map.has(key1), String(B.map.has(key1)));

  // 6) 댓글 (관리자)
  r = await post('/comment?trip=t1', { key: key1, author: '아빠', text: '여기 뷰 좋다!' });
  const cid = r.json && r.json.comment && r.json.comment.id;
  check('댓글 작성 → id·comments', r.status === 200 && !!cid && r.json.comments.length === 1, JSON.stringify(r.json));
  r = await post('/comment?trip=t1', { key: key1, author: '가'.repeat(30), text: 'ㄱ'.repeat(600) });
  const long = r.json.comment;
  check('작성자 20자·내용 500자 제한', long.author.length === 20 && long.text.length === 500, long.author.length + '/' + long.text.length);
  r = await post('/comment?trip=t1', { key: key1, author: '아빠', text: '   ' });
  check('빈 댓글 거부(400)', r.status === 400, String(r.status));
  r = await post('/comment?trip=t1', { key: 'trips/other/x.jpg', author: '아빠', text: '남의 여행' });
  check('다른 여행 key 거부(400)', r.status === 400, String(r.status));
  r = await call('/list?trip=t1');
  check('목록에 댓글 배열 병합', ((r.json.items || [])[0].comments || []).length === 2, JSON.stringify((r.json.items || [])[0].comments));
  r = await call('/comment?trip=t1&key=' + encodeURIComponent(key1) + '&id=' + encodeURIComponent(cid), { method: 'DELETE', token: null });
  check('토큰 없이 댓글 삭제 → 401', r.status === 401, String(r.status));
  r = await call('/comment?trip=t1&key=' + encodeURIComponent(key1) + '&id=' + encodeURIComponent(cid), { method: 'DELETE' });
  check('관리자 댓글 삭제', r.status === 200 && r.json.comments.length === 1, JSON.stringify(r.json));

  // 7) 가족 공유 — 댓글은 되고 장소 지정은 안 됨
  const famKey = 'F'.repeat(22);
  r = await post('/family/create', { familyKey: famKey, trips: [{ id: 't1', title: '테스트', start: '2026-12-13', end: '2026-12-14', items: [] }] });
  check('가족 공유 만들기', r.status === 200 && r.json.ok, JSON.stringify(r.json));
  r = await post('/family/' + famKey + '/trip/t1/comment', { key: key1, author: '선우', text: '선우도 왔어요' }, null);
  check('가족 댓글 작성(토큰 없이)', r.status === 200 && r.json.comments.some(c => c.author === '선우'), JSON.stringify(r.json));
  r = await call('/family/' + famKey + '/trip/t1/list', { token: null });
  check('가족 목록에도 장소·댓글 병합', ((r.json.items || [])[0].comments || []).length === 2 && Array.isArray(r.json.customPlaces), JSON.stringify((r.json.items || [])[0]));
  r = await upload('/family/' + famKey + '/trip/t1/upload?name=b.jpg&lat=37.5&lng=127&place=' + encodeURIComponent('정선'), bytes5, 'image/jpeg', null);
  check('가족 업로드에 장소 메타', r.status === 200 && r.json.place === '정선' && r.json.lat === 37.5, JSON.stringify(r.json));
  r = await call('/family/' + famKey + '/trip/t1/list', { token: null });
  const famItems = r.json.items || [];
  check('가족 목록에 올린 사진 장소', famItems.some(x => x.place === '정선' && x.lat === 37.5), JSON.stringify(famItems.map(x => [x.name, x.place])));

  // 8) 여행별 공유 — 댓글
  const shareId = 'S'.repeat(22);
  r = await post('/share/create', { shareId: shareId, tripSnapshot: { id: 't1', title: '테스트', items: [] } });
  check('공유 링크 만들기', r.status === 200 && r.json.ok, JSON.stringify(r.json));
  r = await post('/share/' + shareId + '/comment', { key: key1, author: '은우', text: '공유 링크에서도 댓글' }, null);
  check('공유 댓글 작성(토큰 없이)', r.status === 200 && r.json.comments.some(c => c.author === '은우'), JSON.stringify(r.json));
  r = await call('/share/' + shareId + '/list', { token: null });
  check('공유 목록에 댓글 병합', ((r.json.items || [])[0].comments || []).length === 3, JSON.stringify((r.json.items || [])[0].comments));
  r = await post('/share/' + shareId + '/comment', { key: key1, author: '', text: '이름 없음' }, null);
  check('이름 없으면 400', r.status === 400, String(r.status));

  // 9) 🎬 멀티파트(큰 동영상) · 스트리밍 저장 · MIME 보정
  const mpi = await call('/upload/init?trip=t1&name=big.mp4&type=' + encodeURIComponent('video/mp4') + '&place=' + encodeURIComponent('하이원 리조트'), { method: 'POST' });
  check('멀티파트 init — key·uploadId·chunk 8MB', mpi.status === 200 && !!mpi.json.uploadId
    && String(mpi.json.key).indexOf('trips/t1/') === 0 && mpi.json.chunk === 8 * 1024 * 1024, JSON.stringify(mpi.json));
  const mkey = mpi.json.key, muid = mpi.json.uploadId;
  const chunkA = new Uint8Array(1024).fill(7), chunkB = new Uint8Array(512).fill(9);
  const mp1 = await upload('/upload/part?key=' + encodeURIComponent(mkey) + '&uploadId=' + encodeURIComponent(muid) + '&part=1', chunkA, 'video/mp4');
  const mp2 = await upload('/upload/part?key=' + encodeURIComponent(mkey) + '&uploadId=' + encodeURIComponent(muid) + '&part=2', chunkB, 'video/mp4');
  check('멀티파트 part 1·2 — etag 돌려줌', mp1.status === 200 && !!mp1.json.etag && mp2.status === 200 && mp2.json.partNumber === 2, JSON.stringify([mp1.json, mp2.json]));
  const mpc = await post('/upload/complete', { key: mkey, uploadId: muid, parts: [{ partNumber: 1, etag: mp1.json.etag }, { partNumber: 2, etag: mp2.json.etag }] });
  check('멀티파트 complete — 합침 1536바이트·video/mp4', mpc.status === 200 && mpc.json.size === 1536 && mpc.json.type === 'video/mp4', JSON.stringify(mpc.json));
  let ml = await call('/list?trip=t1');
  const bigItem = (ml.json.items || []).filter(x => x.key === mkey)[0] || {};
  check('목록에 큰 동영상 — type·size·장소 유지', bigItem.type === 'video/mp4' && bigItem.size === 1536 && bigItem.place === '하이원 리조트', JSON.stringify(bigItem));
  const mpNo = await call('/upload/init?trip=t1&name=x.mp4', { method: 'POST', token: null });
  check('토큰 없이 멀티파트 init → 401', mpNo.status === 401, String(mpNo.status));
  check('스트리밍 업로드도 바이트 보존', B.map.get(key1).bytes.length === 5 && B.map.get(key1).bytes[4] === 5, String(B.map.get(key1).bytes.length));

  // 가족·공유 멀티파트 + type 빈 파일(.mov) MIME 보정
  const fi = await call('/family/' + famKey + '/trip/t1/upload/init?name=fam.mov&type=application/octet-stream', { method: 'POST', token: null });
  check('가족 멀티파트 init — .mov → video/quicktime', fi.status === 200 && fi.json.type === 'video/quicktime' && String(fi.json.key).indexOf('trips/t1/') === 0, JSON.stringify(fi.json));
  const fp = await upload('/family/' + famKey + '/trip/t1/upload/part?key=' + encodeURIComponent(fi.json.key) + '&uploadId=' + encodeURIComponent(fi.json.uploadId) + '&part=1', chunkA, 'video/quicktime', null);
  const fc = await post('/family/' + famKey + '/trip/t1/upload/complete', { key: fi.json.key, uploadId: fi.json.uploadId, parts: [{ partNumber: 1, etag: fp.json.etag }] }, null);
  check('가족 멀티파트 완료(토큰 없이)', fp.status === 200 && fc.status === 200 && fc.json.size === 1024, JSON.stringify(fc.json));
  const fwrong = await upload('/family/' + famKey + '/trip/t1/upload/part?key=' + encodeURIComponent('trips/other/x.mp4') + '&uploadId=zz&part=1', chunkA, 'video/mp4', null);
  check('가족 멀티파트 — 남의 여행 key 거부(400)', fwrong.status === 400, String(fwrong.status));
  const si = await call('/share/' + shareId + '/upload/init?name=s.mp4&type=video/mp4', { method: 'POST', token: null });
  check('공유 멀티파트 init', si.status === 200 && String(si.json.key).indexOf('trips/t1/') === 0, JSON.stringify(si.json));
  const sp = await upload('/share/' + shareId + '/upload/part?key=' + encodeURIComponent(si.json.key) + '&uploadId=' + encodeURIComponent(si.json.uploadId) + '&part=1', chunkB, 'video/mp4', null);
  const sc = await post('/share/' + shareId + '/upload/complete', { key: si.json.key, uploadId: si.json.uploadId, parts: [{ partNumber: 1, etag: sp.json.etag }] }, null);
  check('공유 멀티파트 완료(토큰 없이)', sc.status === 200 && sc.json.size === 512, JSON.stringify(sc.json));
  const fsmall = await upload('/family/' + famKey + '/trip/t1/upload?name=c.mov', bytes5, 'application/octet-stream', null);
  check('가족 단일 업로드 — .mov type 보정', fsmall.status === 200 && fsmall.json.type === 'video/quicktime', JSON.stringify(fsmall.json));
  const pre = await worker.fetch(new Request('https://w.test/upload/part?key=x&uploadId=y&part=1', {
    method: 'OPTIONS', headers: { 'Origin': 'https://nohhyunwook.github.io', 'Access-Control-Request-Method': 'PUT' } }), env);
  const allow = pre.headers.get('Access-Control-Allow-Methods') || '';
  check('CORS preflight — PUT·POST 모두 허용(멀티파트 조각)', pre.status === 204 && /PUT/.test(allow) && /POST/.test(allow), allow);

  return out;
}
"""


def serve():
    proc = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT)], cwd=ROOT,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            urllib.request.urlopen(BASE, timeout=0.5).read()
            return proc
        except Exception:
            time.sleep(0.1)
    raise RuntimeError("local server did not start")


def main():
    proc = serve()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(BASE + "worker/", wait_until="domcontentloaded")
            results = page.evaluate(JS)
            browser.close()
    finally:
        proc.terminate()
    print(json.dumps(results, ensure_ascii=False, indent=2))
    bad = [r for r in results if not r["ok"]]
    print("\n--- checks ---")
    for r in results:
        print(("PASS  " if r["ok"] else "FAIL  ") + r["name"] + ("" if r["ok"] else "   ← " + str(r["detail"])))
    if errors:
        print("pageerror:", errors)
    print("RESULT:", "PASS" if not bad and not errors else "FAIL")
    return 0 if not bad and not errors else 1


if __name__ == "__main__":
    sys.exit(main())
