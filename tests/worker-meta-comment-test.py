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
    constructor() { this.map = new Map(); }
    async put(key, body, opts) {
      const bytes = body instanceof ArrayBuffer ? new Uint8Array(body)
        : body instanceof Uint8Array ? body : new TextEncoder().encode(String(body));
      this.map.set(key, { bytes, opts: opts || {} });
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
