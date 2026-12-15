"""여행 앱 — 📷 등록자(아빠·엄마·선우·은우) · 4명 카운트 바 · Web Push · 앱 아이콘 배지 검사.

앞부분(Worker)은 `worker/travel-r2-worker.js` 를 브라우저에서 ES 모듈로 불러와 가짜 R2 버킷으로
실제 fetch 핸들러를 돌립니다. push 발송은 page.route 로 `fcm.googleapis.com` 을 가로채
실제로 나간 암호문을 파이썬에서 RFC 8291 규칙으로 복호화하고, VAPID JWT(ES256) 서명도 검증합니다.

확인하는 것
 1. 업로드 쿼리 uploader → R2 customMetadata → meta.uploaders → /list 의 item.uploader (meta 우선)
 2. 멀티파트 업로드도 등록자 저장, POST /meta { key|keys, uploader } 로 사후 지정·변경·지움
 3. GET /push/vapid-key(공개) · POST /push/subscribe(권한·형식 검증) · /push/notify
    — excludeEndpoint 기기 제외, 만료(410) 구독 자동 삭제, 가족·공유 경로
 4. 실제 발송 본문 RFC 8291(aes128gcm) 복호화 · VAPID Authorization 서명 검증 · 페이로드 문구
 5. 갤러리 UI — 위쪽 4명 카운트 바(한 줄) · 칩 토글 필터 · 썸네일 등록자 배지 · 뷰어 등록자
 6. 🔔 알림 켜기 → 권한 → 구독 등록 → 버튼 '알림 켜짐'
 7. 앱을 열면 앱 아이콘 배지·IndexedDB 미확인 개수 0, sw.js 는 fetch 핸들러를 등록하지 않음
 8. index.html 이 sw.js 를 등록하고 ?v=20261215h 로 올렸는지

    python3 tests/gallery-uploader-push-test.py
"""
import base64
import json
import os
import struct
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.hmac import HMAC
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8891
BASE = "http://127.0.0.1:%d/" % PORT
W = "https://r2mock.workers.dev"
SHOTS = os.path.join(os.path.dirname(os.path.dirname(ROOT)), "browser")
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC")

TRIP = {"id": "t1", "title": "[테스트] 등록자·알림", "start": "2026-12-13", "end": "2026-12-14",
        "packExtra": [], "packCheck": {}, "created": 1, "updated": 1,
        "items": [{"id": "it1", "date": "2026-12-13", "slot": "오전", "kind": "일정", "title": "하이원 리조트",
                   "memo": "", "pack": [], "budget": "", "spend": ""}]}

# 등록자가 골고루 섞인 목록 — 아빠 3 · 엄마 2 · 선우 1 · 은우 0 · 이름 없는 옛 사진 2
BASE_ITEMS = [
    {"key": "t1/p1.png", "name": "p1.png", "size": 1200, "type": "image/png", "uploaded": 1, "place": "하이원 리조트", "uploader": "아빠"},
    {"key": "t1/p2.png", "name": "p2.png", "size": 1200, "type": "image/png", "uploaded": 2, "place": "하이원 리조트", "uploader": "아빠"},
    {"key": "t1/p3.png", "name": "p3.png", "size": 1200, "type": "image/png", "uploaded": 3, "place": "하이원 리조트", "uploader": "엄마"},
    {"key": "t1/p4.png", "name": "p4.png", "size": 1200, "type": "image/png", "uploaded": 4, "place": "제천휴게소", "uploader": "선우"},
    {"key": "t1/p5.png", "name": "p5.png", "size": 1200, "type": "image/png", "uploaded": 5, "place": "제천휴게소", "uploader": ""},
    {"key": "t1/p6.png", "name": "p6.png", "size": 1200, "type": "image/png", "uploaded": 6, "place": "하이원 리조트", "uploader": "아빠"},
    {"key": "t1/p7.png", "name": "p7.png", "size": 1200, "type": "image/png", "uploaded": 7, "place": "제천휴게소", "uploader": "엄마"},
    {"key": "t1/p8.png", "name": "p8.png", "size": 1200, "type": "image/png", "uploaded": 8, "place": "하이원 리조트", "uploader": ""},
]
ITEMS = []
VIEW_META = {"places": {}, "comments": {}}
PUSH_SUBS = []
PUSH_NOTIFY = []
META_CALLS = []
SENT = []
SENT_KEEP = []



def reset_items():
    del ITEMS[:]
    ITEMS.extend(dict(x) for x in BASE_ITEMS)
    VIEW_META["places"].clear()
    VIEW_META["comments"].clear()
    del PUSH_SUBS[:]
    del PUSH_NOTIFY[:]
    del META_CALLS[:]
    del SENT[:]



# ────────────────────────── Web Push: 서버 쪽 암호를 파이썬으로 검증 ──────────────────────────
def b64u(b):
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def b64u_dec(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _extract(salt, ikm):
    h = HMAC(key=salt, algorithm=hashes.SHA256())
    h.update(ikm)
    return h.finalize()


def _expand(prk, info, length):
    out, block, i = b"", b"", 1
    while len(out) < length:
        h = HMAC(key=prk, algorithm=hashes.SHA256())
        h.update(block + info + bytes([i]))
        block = h.finalize()
        out += block
        i += 1
    return out[:length]


def decrypt_push(body, sub_priv, sub_pub, auth):
    """RFC 8291 aes128gcm 본문 → 평문 JSON 문자열."""
    salt = body[:16]
    rs = struct.unpack(">I", body[16:20])[0]
    idlen = body[20]
    as_pub = body[21:21 + idlen]
    ct = body[21 + idlen:]
    epk = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), as_pub)
    ecdh = sub_priv.exchange(ec.ECDH(), epk)
    prk_key = _extract(auth, ecdh)
    info = b"WebPush: info\x00" + sub_pub + as_pub
    ikm = _expand(prk_key, info, 32)
    prk = _extract(salt, ikm)
    cek = _expand(prk, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = _expand(prk, b"Content-Encoding: nonce\x00", 12)
    pt = AESGCM(cek).decrypt(nonce, ct, None)
    assert pt[-1] == 2, "마지막 레코드 표시(0x02)가 없습니다"
    return pt[:-1].decode()


def verify_vapid(auth_header, vapid_pub):
    """Authorization: vapid t=<JWT>, k=<공개키> — 헤더·payload·ES256 서명 검증."""
    assert auth_header.startswith("vapid t="), auth_header[:30]
    jwt, _, k = auth_header[len("vapid t="):].partition(", k=")
    h, p, s = jwt.split(".")
    head = json.loads(b64u_dec(h))
    payload = json.loads(b64u_dec(p))
    sig = b64u_dec(s)
    raw = encode_dss_signature(int.from_bytes(sig[:32], "big"), int.from_bytes(sig[32:], "big"))
    vapid_pub.verify(raw, (h + "." + p).encode(), ec.ECDSA(hashes.SHA256()))
    return head, payload, k


WORKER_JS = r"""
async (K) => {
  const srcText = await (await fetch('/worker/travel-r2-worker.js', {cache: 'no-store'})).text();
  const modUrl = URL.createObjectURL(new Blob([srcText], {type: 'text/javascript'}));
  const worker = (await import(modUrl)).default;

  class Bucket {
    constructor() { this.map = new Map(); this.mps = new Map(); }
    async put(key, body, opts) {
      let bytes;
      if (body && typeof body.getReader === 'function') {
        const chunks = []; const rd = body.getReader();
        for (;;) { const s = await rd.read(); if (s.done) break; chunks.push(new Uint8Array(s.value)); }
        const len = chunks.reduce((n, c) => n + c.length, 0); bytes = new Uint8Array(len);
        let off = 0; for (const c of chunks) { bytes.set(c, off); off += c.length; }
      } else if (body instanceof ArrayBuffer) bytes = new Uint8Array(body);
      else if (body instanceof Uint8Array) bytes = body;
      else bytes = new TextEncoder().encode(String(body));
      this.map.set(key, { bytes, opts: opts || {} });
      return { key, size: bytes.length };
    }
    async get(key) {
      const o = this.map.get(key);
      if (!o) return null;
      return { text: async () => new TextDecoder().decode(o.bytes), body: o.bytes, httpEtag: '"e"',
        httpMetadata: o.opts.httpMetadata, customMetadata: o.opts.customMetadata };
    }
    async delete(key) { this.map.delete(key); }
    async createMultipartUpload(key, opts) {
      const id = 'mp-' + (this.mps.size + 1);
      this.mps.set(key + '|' + id, { key, opts: opts || {}, parts: new Map() });
      return { key, uploadId: id, uploadPart: this._part.bind(this, key, id) };
    }
    _part(key, id, n, body) { return this.resumeMultipartUpload(key, id).uploadPart(n, body); }
    resumeMultipartUpload(key, id) {
      const st = this.mps.get(key + '|' + id); const self = this;
      return { key, uploadId: id,
        async uploadPart(n, body) {
          const chunks = []; const rd = body.getReader();
          for (;;) { const s = await rd.read(); if (s.done) break; chunks.push(new Uint8Array(s.value)); }
          const len = chunks.reduce((a, c) => a + c.length, 0); const bytes = new Uint8Array(len);
          let off = 0; for (const c of chunks) { bytes.set(c, off); off += c.length; }
          st.parts.set(Number(n), bytes);
          return { partNumber: Number(n), etag: 'e' + n };
        },
        async complete(parts) {
          const list = parts.slice().sort((a, b) => a.partNumber - b.partNumber);
          const out = new Uint8Array(list.reduce((a, p) => a + (st.parts.get(p.partNumber) || []).length, 0));
          let off = 0;
          for (const p of list) { const b = st.parts.get(p.partNumber) || new Uint8Array(0); out.set(b, off); off += b.length; }
          await self.put(key, out, st.opts);
          return { key, size: out.length, httpMetadata: st.opts.httpMetadata };
        } };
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
  const env = { BUCKET: B, UPLOAD_TOKEN: 'tok', ALLOWED_ORIGIN: '*',
    VAPID_PUBLIC_KEY: K.vapidPub, VAPID_PRIVATE_KEY: K.vapidPriv, VAPID_SUBJECT: 'mailto:nohhw@naver.com' };
  const call = async (path, opt) => {
    opt = opt || {};
    const headers = Object.assign({}, opt.headers || {});
    if (opt.token !== null) headers['Authorization'] = 'Bearer ' + (opt.token || 'tok');
    const r = await worker.fetch(new Request('https://w.test' + path, { method: opt.method || 'GET', headers, body: opt.body }), env);
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    return { status: r.status, json: j };
  };
  const post = (path, obj, token) => call(path, { method: 'POST', token,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });
  const upload = (path, bytes, token) => call(path, { method: 'POST', token,
    headers: { 'Content-Type': 'image/png' }, body: bytes });
  const out = {};
  const note = (k, v) => { out[k] = v; };
  const bytes = new Uint8Array([1, 2, 3, 4, 5]);

  // ① health · 업로드 등록자
  note('health', await call('/health', { token: null }));
  let r = await upload('/upload?trip=t1&name=a.png&uploader=' + encodeURIComponent('아빠'), bytes);
  const k1 = r.json && r.json.key;
  note('업로드 응답', r);
  r = await upload('/upload?trip=t1&name=b.png', bytes);
  const k2 = r.json && r.json.key;
  r = await call('/list?trip=t1');
  const byKey = {};
  (r.json.items || []).forEach(it => { byKey[it.key] = it; });
  note('목록1', { k1: byKey[k1] && byKey[k1].uploader, k2: byKey[k2] && byKey[k2].uploader });
  note('meta1', JSON.parse(await (await B.get('meta/t1.json')).text()));

  // ② /meta 로 사후 지정·일괄·지움
  note('메타 지정', await post('/meta?trip=t1', { key: k2, uploader: '엄마' }));
  note('메타 일괄', await post('/meta?trip=t1', { keys: [k1, k2], uploader: '선우' }));
  r = await call('/list?trip=t1');
  const byKey2 = {};
  (r.json.items || []).forEach(it => { byKey2[it.key] = it; });
  note('목록2', { k1: byKey2[k1].uploader, k2: byKey2[k2].uploader });
  note('메타 지움', await post('/meta?trip=t1', { key: k2, uploader: '' }));
  r = await call('/list?trip=t1');
  note('목록3', (r.json.items || []).filter(it => it.key === k2)[0].uploader);
  note('메타 토큰없음', await post('/meta?trip=t1', { key: k1, uploader: '몰래' }, null));
  note('메타 남의key', await post('/meta?trip=t1', { key: 'trips/other/x.png', uploader: '아빠' }));
  note('등록자 20자', await post('/meta?trip=t1', { key: k1, uploader: '가'.repeat(30) }));
  r = await call('/list?trip=t1');
  note('목록4', (r.json.items || []).filter(it => it.key === k1)[0].uploader);

  // ③ 멀티파트 — init 쿼리 + complete body 의 uploader
  // init 은 쿼리로 이름을 받습니다
  r = await call('/upload/init?trip=t1&name=big.mp4&type=video/mp4&uploader=' + encodeURIComponent('은우'), { method: 'POST' });
  const mp = r.json || {};
  note('멀티 init', { status: r.status, uploader: mp.uploader });
  await call('/upload/part?key=' + encodeURIComponent(mp.key) + '&uploadId=' + mp.uploadId + '&part=1',
    { method: 'POST', headers: { 'Content-Type': 'video/mp4' }, body: bytes });
  r = await post('/upload/complete', { key: mp.key, uploadId: mp.uploadId,
    parts: [{ partNumber: 1, etag: 'e1' }], uploader: '은우' });
  note('멀티 complete', r);
  r = await call('/list?trip=t1');
  note('목록5', (r.json.items || []).filter(it => it.key === mp.key)[0].uploader);

  // ④ push — 공개키·권한·형식
  note('vapid', await call('/push/vapid-key', { token: null }));
  note('구독 토큰없음', await post('/push/subscribe', { subscription: K.sub1, member: '아빠' }, null));
  note('구독 http거부', await post('/push/subscribe', { subscription: { endpoint: 'http://fcm.googleapis.com/x', keys: K.sub1.keys } }));
  note('구독 키거부', await post('/push/subscribe', { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'abc', auth: 'x' } } }));
  note('구독1', await post('/push/subscribe', { subscription: K.sub1, member: '아빠', deviceId: 'd1' }));
  note('구독2', await post('/push/subscribe', { subscription: K.sub2, member: '엄마', deviceId: 'd2' }));
  note('구독만료', await post('/push/subscribe', { subscription: K.gone, member: '은우', deviceId: 'd9' }));
  note('가족없음', await post('/family/' + 'F'.repeat(22) + '/push/subscribe', { subscription: K.sub2 }));
  await post('/family/create', { familyKey: 'F'.repeat(22), trips: [{ id: 't1', title: '테스트', start: '2026-12-13', end: '2026-12-14', items: [] }] });
  note('가족구독', await post('/family/' + 'F'.repeat(22) + '/push/subscribe', { subscription: K.sub3, member: '선우' }, null));

  // ⑤ 알림 발송 — dev1(excludeEndpoint)은 빼고, dev2·가족(dev3)에게 / gon-dev 는 410(만료)
  note('구독파일', Array.from(B.map.keys()).filter(k => k.startsWith('push-subs/')).length);
  note('notify', await post('/push/notify', {
    tripId: 't1', tripTitle: '[테스트] 등록자·알림', uploader: '아빠', count: 2,
    url: 'https://nohhyunwook.github.io/travel/', excludeEndpoint: K.sub1.endpoint }));
  note('구독파일2', Array.from(B.map.keys()).filter(k => k.startsWith('push-subs/')).length);

  // ⑥ encrypt-test (관리자 전용)
  note('encrypt검사', await post('/push/encrypt-test', { subscription: K.sub1, text: JSON.stringify({ hello: 'world' }) }));
  note('encrypt토큰없음', await post('/push/encrypt-test', { subscription: K.sub1, text: 'x' }, null));
  note('encrypt가족경로', await post('/family/' + 'F'.repeat(22) + '/push/encrypt-test', { subscription: K.sub1 }));
  return out;
}
"""


def run_worker(pw, browser, keys, out):
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    sent = []          # (endpoint, headers, body bytes)

    def push_route(route):
        endpoint = route.request.url
        body = route.request.post_data_buffer or b""
        headers = {k.lower(): v for k, v in route.request.headers.items()}
        rec = {"endpoint": endpoint, "headers": headers, "body": body, "time": time.time()}
        sent.append(rec); SENT.append(rec); SENT_KEEP.append(rec)
        status = 410 if "gone" in endpoint else 201
        route.fulfill(status=status, headers={"Access-Control-Allow-Origin": "*"}, body="")

    page.route("**/fcm.googleapis.com/**", push_route)
    page.goto(BASE, wait_until="domcontentloaded")
    js_keys = {k: v for k, v in keys.items() if not k.startswith("_")}
    res = page.evaluate(WORKER_JS, js_keys)
    out["worker"] = res
    out["push 보낸 대상"] = [x["endpoint"] for x in sent]
    out["worker 콘솔 오류"] = list(errors)
    ctx.close()


def worker_checks(out, keys):
    w = out["worker"]
    c = {}
    c["health — uploader·push 준비"] = w["health"]["status"] == 200 and w["health"]["json"]["uploader"] and w["health"]["json"]["push"]
    c["업로드 uploader 응답·메타 저장"] = w["업로드 응답"]["json"].get("uploader") == "아빠" and w["meta1"]["uploaders"].get(w["업로드 응답"]["json"]["key"]) == "아빠"
    c["목록 uploader — 올린 이름 / 이름 없음은 빈 값"] = w["목록1"]["k1"] == "아빠" and w["목록1"]["k2"] == ""
    c["POST /meta uploader 지정·일괄"] = w["메타 지정"]["json"].get("uploader") == "엄마" and w["메타 일괄"]["json"].get("uploader") == "선우" \
        and w["목록2"]["k1"] == "선우" and w["목록2"]["k2"] == "선우"
    c["POST /meta uploader 빈 값 = 등록자 지움"] = w["메타 지움"]["status"] == 200 and w["목록3"] == ""
    c["/meta 등록자 — 토큰 없으면 401"] = w["메타 토큰없음"]["status"] == 401
    c["/meta 등록자 — 남의 여행 key 거부"] = w["메타 남의key"]["status"] == 400
    c["/meta 등록자 — 20자 제한"] = w["등록자 20자"]["json"].get("uploader") == "가" * 20 and w["목록4"] == "가" * 20
    c["멀티파트 등록자 — init·complete"] = w["멀티 init"]["uploader"] == "은우" and w["멀티 complete"]["json"].get("uploader") == "은우" and w["목록5"] == "은우"
    c["/push/vapid-key — 토큰 없이 공개키"] = w["vapid"]["status"] == 200 and w["vapid"]["json"]["key"] == keys["vapidPub"]
    c["/push/subscribe — 토큰 없으면 401"] = w["구독 토큰없음"]["status"] == 401
    c["/push/subscribe — http·잘못된 키 거부"] = w["구독 http거부"]["status"] == 400 and w["구독 키거부"]["status"] == 400
    c["/push/subscribe — 관리자 구독 저장"] = w["구독1"]["status"] == 200 and w["구독1"]["json"].get("id")
    c["/push/subscribe — 없는 가족 링크 404"] = w["가족없음"]["status"] == 404
    c["/push/subscribe — 가족 링크 구독(토큰 없이)"] = w["가족구독"]["status"] == 200 and w["가족구독"]["json"].get("scope") == "family:" + "F" * 22
    c["알림 응답 — exclude 1대 제외 · 2대 발송 · 410 1대 삭제"] = w["notify"]["status"] == 200 \
        and w["notify"]["json"].get("sent") == 2 and w["notify"]["json"].get("skipped") == 1 \
        and w["notify"]["json"].get("gone") == 1
    c["만료 410 구독 파일 삭제(4→3)"] = w["구독파일"] == 4 and w["구독파일2"] == 3
    c["encrypt-test — 관리자만"] = w["encrypt검사"]["status"] == 200 and w["encrypt토큰없음"]["status"] == 401 and w["encrypt가족경로"]["status"] == 404

    # 실제로 나간 푸시 본문 복호화 + VAPID 서명
    sent = SENT_KEEP
    ok_body, ok_jwt, payloads = False, False, []
    for rec in sent:
        if rec["time"] < out["first push 시각"]:
            continue
        h = rec["headers"]
        if h.get("content-encoding") != "aes128gcm" or not h.get("authorization"):
            continue
        try:
            text = decrypt_push(rec["body"], keys["_sub_priv"], keys["_sub_pub"], keys["_auth"])
            payloads.append((rec["endpoint"], json.loads(text)))
            ok_body = True
            head, pay, k = verify_vapid(h["authorization"], keys["_vapid_pub_obj"])
            ok_jwt = head.get("alg") == "ES256" and pay.get("aud") == "https://fcm.googleapis.com" \
                and pay.get("sub") == "mailto:nohhw@naver.com" and k == keys["vapidPub"]
        except Exception as e:
            payloads.append((rec["endpoint"], {"error": str(e)}))
    c["발송 본문 RFC 8291 복호화"] = ok_body and not any("error" in p for _, p in payloads)
    c["VAPID JWT — ES256·aud·sub·k"] = ok_jwt
    et = (w.get("encrypt검사") or {}).get("json") or {}
    try:
        text = decrypt_push(b64u_dec(et["body"]), keys["_sub_priv"], keys["_sub_pub"], keys["_auth"])
        head, pay, k = verify_vapid(et["authorization"], keys["_vapid_pub_obj"])
        c["encrypt-test — 복호화·서명 일치"] = json.loads(text) == {"hello": "world"} and pay["aud"] == "https://fcm.googleapis.com"
    except Exception as e:
        c["encrypt-test — 복호화·서명 일치"] = False
    c["알림 문구 — 아빠 님이 2장 · 여행 이름"] = any(
        p.get("title") == "📷 새 사진이 올라왔어요" and "아빠 님이 2장을 올렸습니다" in p.get("body", "")
        and p.get("tripId") == "t1" and p.get("count") == 2 and p.get("url", "").startswith("https://nohhyunwook.github.io/travel/")
        for _, p in payloads)
    c["dev1(exclude)은 발송 안 됨 · 나머지 동일 문구"] = all(not e.endswith("/fcm/send/dev1") for e, _ in payloads) \
        and len(payloads) == 3 and len({json.dumps(p, sort_keys=True) for _, p in payloads}) == 1
    out["복호화 페이로드"] = payloads
    out["worker"] = w
    c["worker 콘솔 오류 0"] = not out["worker 콘솔 오류"]
    return c


# ────────────────────────── 갤러리 UI ──────────────────────────
def seed_page(page, author=""):
    now = int(time.time() * 1000)
    seed = {"v": 1, "app": "travel", "updatedAt": now, "years": [2026],
            "kinds": ["이동", "식사", "일정", "숙박"], "parks": [], "trips": [TRIP]}
    gal = {"url": W, "token": "mock_token", "updatedAt": now}
    sync = {"url": "", "token": "", "auto": False, "lastSync": 0, "lastMsg": ""}
    page.add_init_script(
        "try{localStorage.setItem('travel.state.v1', %s);"
        "localStorage.setItem('travel.gal.v1', %s);"
        "localStorage.setItem('travel.sync.v1', %s);"
        "sessionStorage.setItem('travel.unlock','1');"
        "%s}catch(e){}"
        % (json.dumps(json.dumps(seed, ensure_ascii=False)),
           json.dumps(json.dumps(gal, ensure_ascii=False)),
           json.dumps(json.dumps(sync, ensure_ascii=False)),
           ("localStorage.setItem('travel.gal.author', %s);" % json.dumps(author)) if author else ""))


def svg_png(name):
    return PNG


def ui_route(route):
    url = route.request.url
    method = route.request.method
    headers = {"Access-Control-Allow-Origin": "*", "Content-Type": "application/json; charset=utf-8"}
    q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    if "/push/" in url:
        body = {}
        try:
            body = json.loads(route.request.post_data or "{}")
        except Exception:
            body = {}
        if url.endswith("/push/vapid-key"):
            route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True, "key": VAPID_PUB_B64}))
        elif "/push/subscribe" in url:
            PUSH_SUBS.append({"url": url, "body": body})
            route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True, "id": "s1"}))
        elif "/push/notify" in url:
            PUSH_NOTIFY.append({"url": url, "body": body})
            route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True, "sent": 1}))
        else:
            route.fulfill(status=404, headers=headers, body="{}")
        return
    if "/meta" in url and method == "POST":
        body = json.loads(route.request.post_data or "{}")
        if "uploader" in body:
            META_CALLS.append(body)
            for it in ITEMS:
                if it["key"] == body.get("key"):
                    it["uploader"] = body["uploader"]
        route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True, "customPlaces": []}))
        return
    if url.rstrip("/").endswith("/list") or "/list?" in url:
        items = []
        for it in ITEMS:
            x = dict(it)
            x["comments"] = []
            items.append(x)
        route.fulfill(status=200, headers=headers, body=json.dumps(
            {"ok": True, "items": items, "customPlaces": []}, ensure_ascii=False))
        return
    if "/file/" in url:
        route.fulfill(status=200, headers={"Access-Control-Allow-Origin": "*", "Content-Type": "image/png"}, body=PNG)
        return
    route.fulfill(status=404, headers=headers, body="{}")


def run_ui(pw, browser, out):
    reset_items()
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.route("**/r2mock.workers.dev/**", ui_route)
    page.add_init_script("""
      window.__badgeCleared = 0;
      try { Object.defineProperty(navigator, 'clearAppBadge', { configurable: true, value: () => { window.__badgeCleared++; return Promise.resolve(); } }); } catch (e) {}
      try { Object.defineProperty(navigator, 'setAppBadge', { configurable: true, value: () => Promise.resolve() }); } catch (e) {}
      try { Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'granted' }); } catch (e) {}
      try { Notification.requestPermission = () => Promise.resolve('granted'); } catch (e) {}
      try {
        PushManager.prototype.getSubscription = async function () { return null; };
        PushManager.prototype.subscribe = async function (opt) {
          window.__subOpts = { userVisibleOnly: opt.userVisibleOnly,
            keyType: Object.prototype.toString.call(opt.applicationServerKey),
            keyLen: opt.applicationServerKey ? opt.applicationServerKey.length : -1 };
          return { endpoint: 'https://fcm.googleapis.com/fcm/send/ui-dev',
                   toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'B' + 'A'.repeat(86), auth: 'A'.repeat(22) } }; } };
        };
      } catch (e) {}
    """)
    seed_page(page, author="")
    page.goto(BASE, wait_until="networkidle")
    page.wait_for_selector('[data-act="trip:open"]', timeout=8000)
    page.click('[data-act="trip:open"]')
    page.wait_for_selector('[data-act="tab:set"][data-tab="gallery"]', timeout=8000)
    page.click('[data-act="tab:set"][data-tab="gallery"]')
    page.wait_for_selector("#galWhoBar", timeout=8000)
    page.wait_for_timeout(400)
    page.click('#galJumpBar .gjall')      # 썸네일이 보이게 모든 장소 패널 펼침
    page.wait_for_timeout(500)
    out["등록자 바"] = page.evaluate("""() => {
      const bar = document.getElementById('galWhoBar');
      const chips = Array.from(bar.querySelectorAll('.whochip')).map(b => ({
        who: b.dataset.who, n: b.querySelector('.who-c').textContent,
        color: getComputedStyle(b.querySelector('i')).backgroundColor,
        me: b.classList.contains('me'), on: b.classList.contains('on') }));
      const r = bar.getBoundingClientRect();
      const tb = document.getElementById('tabbar');
      return { chips, height: Math.round(r.height),
               position: getComputedStyle(bar).position,
               top: Math.round(r.top), bottom: Math.round(r.bottom),
               tabBottom: tb ? Math.round(tb.getBoundingClientRect().bottom) : null,
               scrollW: bar.scrollWidth, clientW: bar.clientWidth,
               docOverflow: document.documentElement.scrollWidth - window.innerWidth,
               whome: bar.querySelector('.whome').className,
               grid: document.querySelectorAll('.grid3 .ph').length };
    }""")
    out["썸네일 배지"] = page.evaluate("""() => Array.from(document.querySelectorAll('.grid3 .ph')).map(ph => ({
      id: ph.dataset.id, badge: ph.querySelector('.ubdg') ? ph.querySelector('.ubdg').textContent.trim() : '',
      cls: ph.querySelector('.ubdg') ? ph.querySelector('.ubdg').className : '',
      top: ph.querySelector('.ubdg') ? ph.querySelector('.ubdg').getBoundingClientRect().top - ph.getBoundingClientRect().top : null,
      left: ph.querySelector('.ubdg') ? ph.querySelector('.ubdg').getBoundingClientRect().left - ph.getBoundingClientRect().left : null }))""")
    page.screenshot(path=os.path.join(SHOTS, "travel-uploader-bar-390.png"))

    # 칩 필터 — 아빠만 → 전체
    page.click('#galWhoBar .whochip[data-who="아빠"]')
    page.wait_for_timeout(500)
    out["필터 아빠"] = page.evaluate("""() => ({
      grid: document.querySelectorAll('.grid3 .ph').length,
      ids: Array.from(document.querySelectorAll('.grid3 .ph')).map(p => p.dataset.id),
      counts: Array.from(document.querySelectorAll('#galWhoBar .who-c')).map(x => x.textContent),
      on: (document.querySelector('#galWhoBar .whochip.on') || {}).dataset ? document.querySelector('#galWhoBar .whochip.on').dataset.who : '',
      status: (document.getElementById('galStatus') || {}).textContent })""")
    page.screenshot(path=os.path.join(SHOTS, "travel-uploader-filter-390.png"))
    page.click('#galWhoBar .whochip[data-who="아빠"]')
    page.wait_for_timeout(500)
    out["필터 해제"] = page.evaluate("""() => ({
      grid: document.querySelectorAll('.grid3 .ph').length,
      on: document.querySelectorAll('#galWhoBar .whochip.on').length })""")

    # 뷰어 등록자 표시 (관리자·잠금 해제 상태)
    page.click('[data-act="tab:lock"]')
    page.wait_for_timeout(300)
    page.click('.grid3 .ph[data-id="t1/p1.png"]')
    page.wait_for_selector("#layer .viewer", timeout=4000)
    page.wait_for_timeout(400)
    out["뷰어 등록자"] = page.evaluate("""() => {
      const w = document.querySelector('#layer .vtop .vwho');
      return { text: w ? w.textContent : '', hidden: w ? w.hidden : null, cls: w ? w.className : '',
               act: w ? (w.dataset.act || '') : '' };
    }""")
    page.screenshot(path=os.path.join(SHOTS, "travel-uploader-viewer-390.png"))

    # 등록자가 없는 예전 사진 — 뷰어에서 ＋ 등록자 로 지정
    for _ in range(4):
        page.keyboard.press("ArrowRight")
        page.wait_for_timeout(260)
    out["등록자 없음"] = page.evaluate("""() => {
      const w = document.querySelector('#layer .vtop .vwho');
      return { count: (document.querySelector('#layer .vcount') || {}).textContent,
               text: w ? w.textContent : '', hidden: w ? w.hidden : null,
               cls: w ? w.className : '', act: w ? (w.dataset.act || '') : '' };
    }""")
    page.click("#layer .vtop .vwho")
    page.wait_for_timeout(350)
    out["등록자 시트"] = page.evaluate("""() => ({
      open: !!document.querySelector('#layer .csheet.who'),
      chips: Array.from(document.querySelectorAll('#layer .csheet.who .whochip')).map(b => b.dataset.who),
      on: (document.querySelector('#layer .csheet.who .whochip.on') || {}).dataset ? document.querySelector('#layer .csheet.who .whochip.on').dataset.who : '' })""")
    page.screenshot(path=os.path.join(SHOTS, "travel-uploader-assign-390.png"))
    page.click('#layer .csheet.who [data-act="gal:whoset"][data-who="은우"]')
    page.wait_for_timeout(900)
    out["등록자 지정 뒤"] = page.evaluate("""() => {
      const w = document.querySelector('#layer .vtop .vwho');
      const ph = document.querySelector('.ph[data-id="t1/p5.png"]');
      return { who: w ? w.textContent : '', cls: w ? w.className : '',
               badge: ph && ph.querySelector('.ubdg') ? ph.querySelector('.ubdg').textContent.trim() : '',
               counts: Array.from(document.querySelectorAll('#galWhoBar .who-c')).map(x => x.textContent) };
    }""")
    out["메타 호출"] = list(META_CALLS)
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)

    # 🔔 알림 켜기 — 권한·구독 등록·버튼 상태
    out["알림 버튼"] = page.evaluate("""() => { const b = document.getElementById('galPushBtn');
      return b ? { text: b.textContent.trim(), title: b.title, pressed: b.getAttribute('aria-pressed') } : null; }""")
    page.click("#galPushBtn")
    page.wait_for_timeout(1500)
    out["알림 켠 뒤"] = page.evaluate("""() => { const b = document.getElementById('galPushBtn');
      return { text: b.textContent.trim(), pressed: b.getAttribute('aria-pressed'), on: b.classList.contains('on'),
               subOpts: window.__subOpts || null,
               sw: !!(navigator.serviceWorker && navigator.serviceWorker.controller) }; }""")
    out["구독 요청"] = list(PUSH_SUBS)
    page.screenshot(path=os.path.join(SHOTS, "travel-uploader-push-390.png"))

    # 새 사진 알림 메시지 → 목록 새로고침 + 토스트
    before = page.evaluate("() => document.querySelectorAll('.grid3 .ph').length")
    ITEMS.append({"key": "t1/p9.png", "name": "p9.png", "size": 1200, "type": "image/png",
                  "uploaded": 99, "place": "하이원 리조트", "uploader": "은우"})
    page.evaluate("""() => { navigator.serviceWorker.dispatchEvent(new MessageEvent('message',
      { data: { type: 'TRAVEL_NEW_PHOTOS', unread: 2, tripId: 't1' } })); }""")
    page.wait_for_timeout(900)
    out["새 사진 메시지"] = {"before": before,
                        "after": page.evaluate("() => document.querySelectorAll('.grid3 .ph').length"),
                        "toast": page.evaluate("() => { const t = document.querySelector('#toasts .toast'); return t ? t.textContent : ''; }"),
                        "bar": page.evaluate("() => Array.from(document.querySelectorAll('#galWhoBar .who-c')).map(x => x.textContent)")}

    # 배지 리셋 — IndexedDB unread=3 을 심고 새로 열면 0, clearAppBadge 호출
    page.evaluate("""async () => {
      await new Promise((res, rej) => {
        const rq = indexedDB.open('travel-push-db', 1);
        rq.onupgradeneeded = () => { const d = rq.result; if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv'); };
        rq.onsuccess = () => { const d = rq.result;
          const tx = d.transaction('kv', 'readwrite'); tx.objectStore('kv').put(3, 'unread');
          tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); };
        rq.onerror = () => rej(rq.error);
      });
    }""")
    page.reload(wait_until="networkidle")
    page.wait_for_selector('[data-act="trip:open"]', timeout=8000)
    page.click('[data-act="trip:open"]')
    page.wait_for_selector('[data-act="tab:set"][data-tab="gallery"]', timeout=8000)
    page.click('[data-act="tab:set"][data-tab="gallery"]')
    page.wait_for_selector("#galWhoBar", timeout=8000)
    page.wait_for_timeout(800)
    out["배지 리셋"] = page.evaluate("""async () => {
      const unread = await new Promise((res) => {
        const rq = indexedDB.open('travel-push-db', 1);
        rq.onsuccess = () => { const d = rq.result;
          const q = d.transaction('kv', 'readonly').objectStore('kv').get('unread');
          q.onsuccess = () => res(q.result); q.onerror = () => res('err'); };
        rq.onerror = () => res('err');
      });
      return { cleared: window.__badgeCleared, unread: unread };
    }""")

    # 360px — 4명 바 한 줄·가로 넘침 없음
    page.set_viewport_size({"width": 360, "height": 780})
    page.wait_for_timeout(600)
    out["360 레이아웃"] = page.evaluate("""() => {
      const bar = document.getElementById('galWhoBar');
      const chips = Array.from(bar.querySelectorAll('.whochip'));
      const tops = new Set(chips.map(c => Math.round(c.getBoundingClientRect().top)));
      return { height: Math.round(bar.getBoundingClientRect().height), rows: tops.size,
               scrollW: bar.scrollWidth, clientW: bar.clientWidth,
               docOverflow: document.documentElement.scrollWidth - window.innerWidth,
               chips: chips.map(c => ({ who: c.dataset.who, w: Math.round(c.getBoundingClientRect().width) })) };
    }""")
    page.screenshot(path=os.path.join(SHOTS, "travel-uploader-bar-360.png"))
    out["UI 콘솔 오류"] = list(errors)
    ctx.close()


def ui_checks(out):
    c = {}
    bar = out["등록자 바"]
    c["4명 칩 — 아빠·엄마·선우·은우"] = [x["who"] for x in bar["chips"]] == ["아빠", "엄마", "선우", "은우"]
    c["칩 숫자 — 전체 기준(3·2·1·0)"] = [x["n"] for x in bar["chips"]] == ["3", "2", "1", "0"]
    c["4명 칩 색이 서로 다름"] = len({x["color"] for x in bar["chips"]}) == 4
    c["등록자 바 한 줄(높이 40px 이하)"] = bar["height"] <= 40
    # 스크롤 전에는 탭 줄 아래·툴바 아래에 있고(sticky 는 스크롤할 때 붙음), 탭 줄을 가리지 않습니다
    c["등록자 바 — 상단 고정(sticky) · 탭 줄 아래"] = bar["position"] == "sticky" \
        and bar["top"] >= bar["tabBottom"] - 1
    c["390px 가로 넘침 없음"] = bar["docOverflow"] <= 0
    c["내 이름 없으면 👤 need"] = "need" in bar["whome"]
    badges = {x["id"]: x for x in out["썸네일 배지"]}
    # 2026-12-15 노현욱 님 요청 — 목록 썸네일에서는 등록자 배지를 없애고(사진만 깔끔하게) 뷰어에만 남깁니다
    c["썸네일 등록자 배지 없음(사진만)"] = all(b["badge"] == "" for b in badges.values()) and len(badges) == 8
    c["썸네일 배지 자리(.ubdg) 자체가 없음"] = all(b["top"] is None and b["left"] is None for b in badges.values())
    f = out["필터 아빠"]
    c["아빠 칩 → 아빠 사진만"] = f["grid"] == 3 and set(f["ids"]) == {"t1/p1.png", "t1/p2.png", "t1/p6.png"}
    c["필터 중에도 칩 숫자는 전체 기준"] = f["counts"] == ["3", "2", "1", "0"] and f["on"] == "아빠"
    c["필터 표시 문구(전체 N장)"] = "전체 8장" in (f["status"] or "")
    c["같은 칩 다시 → 전체"] = out["필터 해제"]["grid"] == 8 and out["필터 해제"]["on"] == 0
    v = out["뷰어 등록자"]
    c["뷰어 상단에 등록자"] = v["text"] == "아빠" and v["hidden"] is False and "w-dad" in v["cls"]
    c["뷰어 등록자 — 관리자만 수정(act)"] = v["act"] == "gal:whoedit"
    n = out["등록자 없음"]
    c["등록자 없는 사진 — 뷰어에 ＋ 등록자"] = n["count"] == "5 / 8" and n["text"] == "＋ 등록자" and n["hidden"] is False and n["act"] == "gal:whoedit"
    c["등록자 시트 — 4명 칩·현재 없음"] = out["등록자 시트"]["open"] and out["등록자 시트"]["chips"] == ["아빠", "엄마", "선우", "은우"] and out["등록자 시트"]["on"] == ""
    a2 = out["등록자 지정 뒤"]
    c["등록자 지정 → 뷰어·카운트 갱신(배지는 안 만듦)"] = a2["who"] == "은우" and "w-two" in a2["cls"] and a2["badge"] == "" and a2["counts"] == ["3", "2", "1", "1"]
    c["등록자 지정 — POST /meta {key, uploader}"] = any(m.get("key") == "t1/p5.png" and m.get("uploader") == "은우" for m in out["메타 호출"])
    b0 = out["알림 버튼"]
    c["🔔 알림 버튼 있음"] = bool(b0) and b0["pressed"] == "false"
    a = out["알림 켠 뒤"]
    c["🔔 켜면 구독 등록·버튼 '알림 켜짐'"] = a["pressed"] == "true" and a["on"] and "알림 켜짐" in a["text"]
    c["applicationServerKey — 65바이트 Uint8Array"] = a["subOpts"] == {"userVisibleOnly": True, "keyType": "[object Uint8Array]", "keyLen": 65}
    subs = out["구독 요청"]
    c["구독 요청 — 구독·이름·기기 id"] = len(subs) == 1 and subs[0]["url"].endswith("/push/subscribe") \
        and subs[0]["body"]["subscription"]["endpoint"].endswith("/fcm/send/ui-dev") \
        and subs[0]["body"]["member"] == "" and subs[0]["body"]["deviceId"]
    m = out["새 사진 메시지"]
    c["새 사진 메시지 → 목록 새로고침"] = m["after"] == m["before"] + 1
    c["새 사진 메시지 → 토스트"] = "새 사진" in (m["toast"] or "")
    c["새 사진 메시지 → 칩 숫자 갱신(은우 2)"] = m["bar"] == ["3", "2", "1", "2"]
    r = out["배지 리셋"]
    c["앱 열면 clearAppBadge·unread 0"] = r["cleared"] >= 1 and r["unread"] == 0
    l = out["360 레이아웃"]
    c["360px — 4명 칩 한 줄"] = l["rows"] == 1 and l["height"] <= 40
    c["360px — 가로 넘침·줄깨짐 없음"] = l["docOverflow"] <= 0
    c["UI 콘솔 오류 0"] = not out["UI 콘솔 오류"]
    return c


def static_checks(out):
    root = ROOT
    sw = open(os.path.join(root, "sw.js"), encoding="utf-8").read()
    html = open(os.path.join(root, "index.html"), encoding="utf-8").read()
    gal = open(os.path.join(root, "gallery.js"), encoding="utf-8").read()
    c = {}
    c["sw.js — fetch 핸들러 없음(캐시·가로채기 금지)"] = ("addEventListener('fetch'" not in sw) and ('addEventListener("fetch"' not in sw)
    c["sw.js — install·activate·push·notificationclick"] = all(
        ("addEventListener('%s'" % ev) in sw for ev in ("install", "activate", "push", "notificationclick"))
    c["sw.js — skipWaiting·clients.claim"] = "skipWaiting" in sw and "clients.claim" in sw
    c["sw.js — setAppBadge · travel-push-db unread · tag"] = "setAppBadge" in sw and "travel-push-db" in sw \
        and "'unread'" in sw and "travel-gallery-new" in sw and "TRAVEL_NEW_PHOTOS" in sw
    c["sw.js — 알림 아이콘·클릭 시 창 focus/openWindow"] = "./icons/icon-192.png" in sw and "openWindow" in sw and "focus" in sw
    c["index.html — sw.js 등록"] = "serviceWorker.register('./sw.js')" in html
    c["index.html — ?v=20261215h"] = html.count("?v=20261215h") == 3 and "?v=20261215e" not in html
    c["gallery.js — 알림은 배치 끝에 1번만"] = "if (n) notifyNewPhotos" in gal and gal.count("notifyNewPhotos(") >= 2
    c["gallery.js — 같은 이름 키(travel.gal.author) 공유"] = "'travel.gal.author'" in gal
    return c


def serve():
    proc = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT)], cwd=ROOT,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(60):
        try:
            urllib.request.urlopen(BASE, timeout=0.5).read()
            return proc
        except Exception:
            time.sleep(0.1)
    raise RuntimeError("local server did not start")


def make_keys():
    """VAPID 키 쌍과 (테스트용) 구독 키 쌍을 만듭니다."""
    vapid = ec.generate_private_key(ec.SECP256R1())
    vp = vapid.public_key().public_numbers()
    vapid_pub_bytes = b"\x04" + vp.x.to_bytes(32, "big") + vp.y.to_bytes(32, "big")

    def sub_pair():
        k = ec.generate_private_key(ec.SECP256R1())
        pn = k.public_key().public_numbers()
        raw = b"\x04" + pn.x.to_bytes(32, "big") + pn.y.to_bytes(32, "big")
        return k, raw

    priv1, pub1 = sub_pair()
    auth = os.urandom(16)
    return {
        "vapidPub": b64u(vapid_pub_bytes),
        "vapidPriv": b64u(vapid.private_numbers().private_value.to_bytes(32, "big")),
        "_vapid_pub_obj": vapid.public_key(),
        "_sub_priv": priv1,
        "_sub_pub": pub1,
        "_auth": auth,
        "sub1": {"endpoint": "https://fcm.googleapis.com/fcm/send/dev1", "keys": {"p256dh": b64u(pub1), "auth": b64u(auth)}},
        "sub2": {"endpoint": "https://fcm.googleapis.com/fcm/send/dev2", "keys": {"p256dh": b64u(pub1), "auth": b64u(auth)}},
        "sub3": {"endpoint": "https://fcm.googleapis.com/fcm/send/dev3", "keys": {"p256dh": b64u(pub1), "auth": b64u(auth)}},
        "gone": {"endpoint": "https://fcm.googleapis.com/fcm/send/gone-dev", "keys": {"p256dh": b64u(pub1), "auth": b64u(auth)}},
    }


VAPID_PUB_B64 = ""


def main():
    global VAPID_PUB_B64
    os.makedirs(SHOTS, exist_ok=True)
    reset_items()
    keys = make_keys()
    VAPID_PUB_B64 = keys["vapidPub"]
    out = {}
    proc = serve()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            out["first push 시각"] = time.time()
            run_worker(pw, browser, keys, out)
            run_ui(pw, browser, out)
            browser.close()
    finally:
        proc.terminate()

    checks = {}
    checks.update(static_checks(out))
    checks.update(worker_checks(out, keys))
    checks.update(ui_checks(out))
    print("\n--- checks ---")
    for k, v in checks.items():
        print(("PASS  " if v else "FAIL  ") + k)
    if not all(checks.values()):
        w = out.get("worker", {})
        for key in ("구독 토큰없음", "구독 http거부", "구독 키거부", "구독1", "가족구독", "notify", "encrypt검사", "encrypt가족경로", "목록3", "목록4"):
            if key in w:
                print("  worker." + key, "=", w[key])
    print("RESULT:", "PASS" if all(checks.values()) else "FAIL")
    return 0 if all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
