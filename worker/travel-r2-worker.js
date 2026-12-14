/**
 * 여행(Travel) 갤러리 — Cloudflare Worker + R2
 * ------------------------------------------------------------------
 * 웹앱(https://nohhyunwook.github.io/travel/)의 📷 갤러리가 이 Worker로 사진·영상을 올리고
 * 목록을 읽고 삭제합니다. 사진은 여행(trip)별 폴더(trips/<여행ID>/)에 저장됩니다.
 *
 * [관리자 · 앱을 쓰는 노현욱 님]  Authorization: Bearer <UPLOAD_TOKEN> 필요
 *   GET    /health                              → { ok:true }
 *   GET    /list?trip=<tripId>                   → { ok:true, items:[{key,name,size,type,uploaded,place,lat,lng,takenAt,comments}] }
 *   POST   /upload?trip=<tripId>&name=<파일명>&lat=&lng=&place=&takenAt=  (body = 파일 원본, 스트림 그대로 R2 로)
 *   POST   /upload/init?trip=&name=&type=  ·  PUT /upload/part?key=&uploadId=&part=  ·  POST /upload/complete
 *          → 큰 동영상(8MB 넘음) 멀티파트 업로드. 폰 동영상을 통째로 받으면 메모리(128MB)·본문(100MB) 한도로 실패합니다.
 *   GET    /file/<key>?token=<업로드토큰>        → 파일 (이미지 <img> 용, 토큰은 쿼리로도 허용)
 *   DELETE /object?key=<key>                     → { ok:true }
 *   POST   /meta?trip=<tripId>                   → 사진 장소 지정·이름 일괄 변경 (관리자 전용)
 *            body { key, place, lat, lng } | { keys:[...], place, lat, lng } | { oldPlace, newPlace }
 *   POST   /comment?trip=<tripId>                → body { key, author, text } → { ok:true, comments:[...] }
 *   DELETE /comment?trip=<tripId>&key=<photoKey>&id=<commentId>  (관리자 전용)
 *   POST   /meta?trip=<tripId>  body { key|keys, uploader }  → 사진 등록자(아빠·엄마·선우·은우) 지정·변경 (관리자 전용)
 *   GET    /push/vapid-key                        → { ok:true, key:<VAPID 공개키(base64url)> }  (토큰 없이)
 *   POST   /push/subscribe                        → body { subscription, member, deviceId } 알림 구독 저장
 *   POST   /push/notify                           → body { tripId, tripTitle, uploader, count, excludeEndpoint, url }
 *            → push-subs/ 에 저장된 가족 기기로 Web Push 1회 발송 (만료 404·410 은 자동 삭제)
 *   POST   /push/encrypt-test                      → (관리자) RFC 8291 암호화·VAPID 서명 결과를 그대로 돌려줌(검사용)
 *
 *   · 사진 등록자는 올릴 때 쿼리 uploader 로도 오고(사진마다 R2 customMetadata.uploader),
 *     meta/<tripId>.json 의 uploaders:{ [photoKey]: 이름 } 에도 남습니다. 목록의 uploader 는 meta 우선.
 *   · Web Push 는 외부 패키지 없이 Web Crypto 만으로 RFC 8291(aes128gcm) + VAPID(ES256) 를 만듭니다.
 *     시크릿 VAPID_PUBLIC_KEY(base64url, 65바이트) · VAPID_PRIVATE_KEY(base64url, 32바이트) · VAPID_SUBJECT.
 *     가족 링크(/family/<key>/push/...)·공유 링크(/share/<id>/push/...)에서도 구독·발송할 수 있습니다.
 *
 *   · 사진별 장소·댓글은 여행별 메타 파일 meta/<tripId>.json 에 모읍니다.
 *     { places: { [photoKey]: { place, lat, lng } }, comments: { [photoKey]: [{ id, author, text, createdAt }] } }
 *   · 장소 지정/이름 변경(POST /meta)은 관리자 토큰이 있어야 합니다 — 가족·공유 링크에는 열지 않습니다.
 *   · 댓글은 가족·공유 링크에서도 읽고 쓸 수 있습니다(삭제는 관리자만).
 *
 * [👨‍👩‍👧‍👦 가족 전체 공유 · 가족 링크를 받은 사람] 토큰 없이 familyKey 만으로 (삭제 불가)
 *   POST   /family/create                          (관리자 토큰 필요) body { familyKey, trips:[...], packingBase }
 *   DELETE /family/<familyKey>                     (관리자 토큰 필요) 가족 공유 끄기 = 링크 즉시 무효
 *   GET    /family/<familyKey>                     → { ok:true, updatedAt, packingUpdatedAt, trips:[...] }
 *   GET    /family/<familyKey>/trip/<tripId>/list  → 그 여행 폴더의 사진 목록
 *   POST   /family/<familyKey>/trip/<tripId>/upload?name=<파일명>&lat=&lng=&place=&takenAt=
 *   POST   /family/<familyKey>/trip/<tripId>/comment  → body { key, author, text }
 *   POST   /family/<familyKey>/trip/<tripId>/packing  → 가족이 고친 준비물만 반영(합집합, 삭제 없음)
 *   GET    /family/<familyKey>/trip/<tripId>/file/<key>  (key 가 trips/<tripId>/ 로 시작할 때만)
 *
 *   · families/<familyKey>.json 에 { familyKey, updatedAt, packingUpdatedAt, trips:[...] } 이 저장되고,
 *     서버는 이 파일로만 가족 요청을 검증합니다(그 안에 없는 tripId 는 404). 삭제 엔드포인트는 없습니다.
 *   · 가족 스냅샷에는 예산·집행(정산)과 토큰류가 들어가지 않습니다(만들 때 서버에서도 강제 제거).
 *   · 가족이 올린 사진은 관리자와 같은 trips/<tripId>/ 폴더에 쌓여, 앱 갤러리에도 그대로 보입니다.
 *   · 관리자 스냅샷을 새로 올릴 때 그 사이 가족이 바꾼 준비물(packingUpdatedAt 이 더 최신)은 합쳐서 보존합니다.
 *
 * [여행별 공유(예전 방식) · 링크를 받은 사람] 토큰 없이 shareId 만으로 (삭제 불가)
 *   POST   /share/create                         (관리자 토큰 필요) body { shareId, tripSnapshot }
 *   DELETE /share/<shareId>                      (관리자 토큰 필요) 공유 회수
 *   GET    /share/<shareId>                      → { ok:true, tripId, updatedAt, packingUpdatedAt, trip:<스냅샷> }
 *   GET    /share/<shareId>/list                 → 그 여행 폴더의 사진 목록
 *   POST   /share/<shareId>/upload?name=<파일명> → 그 여행 폴더로 사진·영상 올리기
 *   POST   /share/<shareId>/comment              → body { key, author, text }
 *   POST   /share/<shareId>/packing              → 가족이 고친 준비물만 반영 { items:[{id,pack}], packExtra, packCheck }
 *   GET    /sharesub/<shareId>/file/<key>        → 파일 (key 가 trips/<tripId>/ 로 시작할 때만)
 *
 *   · 공유 키(shares/<shareId>.json)에 { tripId, updatedAt, packingUpdatedAt, trip } 이 저장되고,
 *     서버는 이 파일로만 공유 요청을 검증합니다. 없는 키·지워진 키는 404.
 *   · 공유 스냅샷에는 예산·집행(정산)이 들어가지 않습니다(만들 때·저장할 때 모두 제거).
 *   · 공유 모드에서는 삭제가 없습니다. 사진 삭제는 관리자(앱 설정의 업로드 토큰)만.
 *   · /packing 은 준비물 관련 필드(pack · packExtra · packCheck)만 건드립니다 — 일정·메모·예산은 그대로.
 *
 * 인증: Authorization: Bearer <UPLOAD_TOKEN>  (환경변수/Secret 이름 UPLOAD_TOKEN)
 * CORS: ALLOWED_ORIGIN (기본 *) — https://nohhyunwook.github.io 로 제한해 두는 것을 권장
 *
 * 배포 (예시)
 *   1) npm i -g wrangler && wrangler login
 *   2) wrangler r2 bucket create travel-photos
 *   3) wrangler deploy worker/travel-r2-worker.js --name travel-r2 --compatibility-date=2024-11-01
 *      #  R2 바인딩(bucket) 이름은 BUCKET 이어야 합니다 — wrangler.toml 참고
 *   4) wrangler secret put UPLOAD_TOKEN       (앱 설정의 '업로드 토큰'과 같은 값)
 *   5) wrangler secret put ALLOWED_ORIGIN     (https://nohhyunwook.github.io)
 */
const SHARE_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
/* 👨‍👩‍👧‍👦 가족 전체 공유 키 — 24자 난수(A-Za-z0-9_-) */
const FAMILY_KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;
/* 📍 장소·댓글 메타 파일 — meta/<tripId>.json */
const META_MAX_BYTES = 1024 * 1024;
/* 🎬 큰 동영상 — R2 멀티파트 업로드 한 조각 크기(8MB).
   Worker 는 요청 본문 100MB·메모리 128MB 한도가 있어서, 폰 동영상을 통째로 받으면 1102(OOM)·413 으로 실패합니다. */
const MP_CHUNK = 8 * 1024 * 1024;
/* 확장자 → MIME — 폰·PC 가 type 을 비워 보낼 때(application/octet-stream) 보정합니다 */
const EXT_MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  heic: 'image/heic', heif: 'image/heif', avif: 'image/avif',
  mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm',
  '3gp': 'video/3gpp', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
};
/* 사진·영상 MIME — 비어 있으면 파일 이름 확장자로 채웁니다 */
function typeOf(rawType, name) {
  const t = String(rawType || '').toLowerCase().split(';')[0].trim();
  if (/^(image|video)\//.test(t)) return t;
  const e = (String(name || '').match(/\.([a-z0-9]+)$/i) || [, ''])[1].toLowerCase();
  return EXT_MIME[e] || t || 'application/octet-stream';
}
const COMMENT_MAX = 500;
const AUTHOR_MAX = 20;
const UPLOADER_MAX = 20;
const PLACE_MAX = 60;

/* 📷 사진·영상 등록자 — 제어문자 제거·공백 정리, 최대 20자 (아빠·엄마·선우·은우 등) */
function cleanUploader(v) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, UPLOADER_MAX);
}

/* 장소 이름 — 제어문자·앞뒤 공백 정리, 길이 제한 */
function cleanPlace(v) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, PLACE_MAX);
}
/* 숫자 쿼리를 범위 안에서만 받습니다 (위도 -90~90, 경도 -180~180) */
function numIn(v, min, max) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!isFinite(n) || n < min || n > max) return null;
  return Math.round(n * 1e6) / 1e6;
}
function commentOut(c) {
  if (!c || typeof c !== 'object') return null;
  const id = String(c.id || '').slice(0, 40);
  const text = String(c.text || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, COMMENT_MAX);
  if (!id || !text) return null;
  return {
    id: id,
    author: String(c.author || '가족').trim().slice(0, AUTHOR_MAX) || '가족',
    text: text,
    createdAt: Number(c.createdAt) || 0,
  };
}
function newCommentId() {
  return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
/* meta 파일 모양을 항상 { places:{}, comments:{}, customPlaces:[], uploaders:{} } 로 맞춥니다 */
function normMeta(raw) {
  const out = { v: 1, places: {}, comments: {}, customPlaces: [], uploaders: {} };
  if (!raw || typeof raw !== 'object') return out;
  if (raw.places && typeof raw.places === 'object') {
    for (const k of Object.keys(raw.places).slice(0, 5000)) {
      const p = raw.places[k];
      if (!p || typeof p !== 'object') continue;
      const rec = { place: cleanPlace(p.place) };
      const lat = numIn(p.lat, -90, 90);
      const lng = numIn(p.lng, -180, 180);
      if (lat != null) rec.lat = lat;
      if (lng != null) rec.lng = lng;
      /* place 가 빈 문자열이면 「위치 미분류」로 지정한 것 — 그대로 남깁니다 */
      out.places[k] = rec;
    }
  }
  if (Array.isArray(raw.customPlaces)) {
    raw.customPlaces.slice(0, 200).forEach(n => {
      const v = cleanPlace(n);
      if (v && out.customPlaces.indexOf(v) < 0) out.customPlaces.push(v);
    });
  }
  if (raw.comments && typeof raw.comments === 'object') {
    for (const k of Object.keys(raw.comments).slice(0, 5000)) {
      const list = Array.isArray(raw.comments[k]) ? raw.comments[k] : [];
      const cs = list.slice(-500).map(commentOut).filter(Boolean);
      if (cs.length) out.comments[k] = cs;
    }
  }
  /* 📷 사진별 등록자 이름 — meta 가 있으면 사진의 customMetadata 보다 우선합니다.
     빈 문자열("")은 「등록자 지움」을 뜻하므로 그대로 남깁니다. */
  if (raw.uploaders && typeof raw.uploaders === 'object') {
    for (const k of Object.keys(raw.uploaders).slice(0, 5000)) {
      const n = cleanUploader(raw.uploaders[k]);
      if (n || raw.uploaders[k] === '') out.uploaders[k] = n;
    }
  }
  return out;
}

/* 공유 스냅샷에서 빼야 하는 것 — 예산·집행(정산), 토큰류, 여행 자체의 공유 메타 */
const DROP_KEYS = ['budget', 'spend', 'share', 'r2', 'token', 'uptoken', 'uploadtoken'];
function cleanSnapshot(v) {
  if (Array.isArray(v)) return v.map(cleanSnapshot);
  if (!v || typeof v !== 'object') return v;
  const out = {};
  for (const k of Object.keys(v)) {
    const lk = String(k).toLowerCase();
    if (DROP_KEYS.indexOf(lk) >= 0 || /token|secret/i.test(k)) continue;
    out[k] = cleanSnapshot(v[k]);
  }
  return out;
}
/* 가족 스냅샷용 여행 정리 — 필요한 필드만 남기고, 예산·집행·토큰은 cleanSnapshot 이 지웁니다 */
function familyItem(i) {
  if (!i || typeof i !== 'object') return null;
  const id = String(i.id || '').slice(0, 64);
  if (!id) return null;
  return {
    id: id,
    date: String(i.date || '').slice(0, 10),
    slot: i.slot === '오후' ? '오후' : '오전',
    kind: String(i.kind || '일정').slice(0, 20),
    title: String(i.title || '').slice(0, 200),
    memo: String(i.memo || '').slice(0, 600),
    park: String(i.park || '').slice(0, 60),
    pack: strList(i.pack, 60, 40) || [],
  };
}
function familyTrip(raw) {
  const o = cleanSnapshot(raw) || {};
  const id = String(o.id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  if (!id) return null;
  const t = {
    id: id,
    title: String(o.title || '여행').slice(0, 120),
    start: String(o.start || '').slice(0, 10),
    end: String(o.end || o.start || '').slice(0, 10),
    items: (Array.isArray(o.items) ? o.items : []).slice(0, 800).map(familyItem).filter(Boolean),
    packExtra: strList(o.packExtra, 200, 40) || [],
    packCheck: {},
    created: Number(o.created) || 0,
    updated: Number(o.updated) || 0,
  };
  if (o.packCheck && typeof o.packCheck === 'object') {
    Object.keys(o.packCheck).slice(0, 400).forEach(k => {
      const n = String(k).trim().slice(0, 40);
      if (n && o.packCheck[k] && !t.packCheck[n]) t.packCheck[n] = true;
    });
  }
  return t;
}
/* 관리자 스냅샷을 올릴 때, 그 사이 가족이 바꾼 준비물을 합쳐 보존합니다(지우기 없음) */
function familyMergePacking(incoming, existing, union) {
  if (!union || !Array.isArray(existing)) return incoming;
  const ex = {};
  existing.forEach(t => { if (t && t.id) ex[t.id] = t; });
  incoming.forEach(t => {
    const e = ex[t.id];
    if (!e) return;
    const byId = {};
    (Array.isArray(e.items) ? e.items : []).forEach(i => { if (i && i.id) byId[i.id] = i; });
    t.items.forEach(i => {
      const old = byId[i.id];
      if (old && Array.isArray(old.pack)) old.pack.forEach(n => { if (typeof n === 'string' && i.pack.indexOf(n) < 0) i.pack.push(n); });
    });
    if (Array.isArray(e.packExtra)) e.packExtra.forEach(n => { if (typeof n === 'string' && t.packExtra.indexOf(n) < 0) t.packExtra.push(n); });
    if (e.packCheck && typeof e.packCheck === 'object') Object.keys(e.packCheck).forEach(n => { if (e.packCheck[n]) t.packCheck[n] = true; });
  });
  return incoming;
}
/* 체크 상태는 지금 목록에 있는 이름만 남깁니다 */
function familyTidyChecks(t) {
  const all = [];
  t.items.forEach(i => (i.pack || []).forEach(n => { if (all.indexOf(n) < 0) all.push(n); }));
  (t.packExtra || []).forEach(n => { if (all.indexOf(n) < 0) all.push(n); });
  const chk = {};
  all.forEach(n => { if (t.packCheck && t.packCheck[n]) chk[n] = true; });
  t.packCheck = chk;
  return t;
}
/* 준비물 이름 배열 — 문자열만, 앞뒤 공백 제거, 길이·개수 제한 */
function strList(v, max, len) {
  if (!Array.isArray(v)) return null;
  const out = [];
  for (const x of v) {
    if (typeof x !== 'string') continue;
    const s = x.trim().slice(0, len);
    if (s && out.indexOf(s) < 0) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

/* ============================================================================
   📷 Web Push — RFC 8291(aes128gcm) + VAPID(ES256) 를 Web Crypto 만으로
   · 외부 npm 패키지를 쓰지 않습니다(Worker 번들 없이 단일 파일 배포).
   · VAPID_PUBLIC_KEY  : base64url, 비압축 P-256 점 65바이트(0x04||X||Y)
   · VAPID_PRIVATE_KEY : base64url, 개인키 d 32바이트
   · VAPID_SUBJECT     : mailto:nohhw@naver.com (없으면 기본값)
   ============================================================================ */
const PUSH_SUB_PREFIX = 'push-subs/';
const PUSH_TTL = 86400;

/* base64url ↔ 바이트 */
const PB = {
  enc(buf) {
    const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec(str) {
    try {
      const s = String(str || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
      const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
      const bin = atob(s + pad);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    } catch (e) { return new Uint8Array(0); }
  },
};
function catBytes() {
  let n = 0;
  for (let i = 0; i < arguments.length; i++) n += arguments[i].length;
  const out = new Uint8Array(n);
  let o = 0;
  for (let i = 0; i < arguments.length; i++) { out.set(arguments[i], o); o += arguments[i].length; }
  return out;
}
async function hkdfExtract(salt, ikm) {
  const key = await crypto.subtle.importKey('raw', salt, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, ikm));
}
async function hkdfExpand(prk, info, len) {
  const key = await crypto.subtle.importKey('raw', prk, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  let out = new Uint8Array(0), block = new Uint8Array(0), i = 1;
  while (out.length < len) {
    block = new Uint8Array(await crypto.subtle.sign('HMAC', key, catBytes(block, info, new Uint8Array([i]))));
    out = catBytes(out, block);
    i++;
    if (i > 8) break;
  }
  return out.slice(0, len);
}
/* VAPID P-256 키 쌍 불러오기 */
async function vapidKeysOf(env) {
  const pub = PB.dec(env && env.VAPID_PUBLIC_KEY);
  const d = PB.dec(env && env.VAPID_PRIVATE_KEY);
  if (pub.length !== 65 || pub[0] !== 4 || d.length !== 32) return null;
  const jwk = { kty: 'EC', crv: 'P-256', d: PB.enc(d), x: PB.enc(pub.slice(1, 33)), y: PB.enc(pub.slice(33, 65)), ext: true };
  const priv = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return { priv: priv, pub: pub, publicB64: PB.enc(pub) };
}
/* Authorization: vapid t=<JWT>, k=<공개키> — aud(푸시 서비스 origin)별로 한 번만 서명 */
async function vapidAuthOf(keys, endpoint, subject, cache) {
  const aud = new URL(endpoint).origin;
  if (cache && cache[aud]) return cache[aud];
  const enc = new TextEncoder();
  const head = PB.enc(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const body = PB.enc(enc.encode(JSON.stringify({ aud: aud, exp: exp, sub: subject })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.priv, enc.encode(head + '.' + body));
  const out = 'vapid t=' + head + '.' + body + '.' + PB.enc(sig) + ', k=' + keys.publicB64;
  if (cache) cache[aud] = out;
  return out;
}
/* RFC 8291 aes128gcm — 구독(subscription)의 p256dh·auth 로 암호화한 본문과 헤더 값 */
async function encryptPush(subscription, plaintext) {
  const keys = (subscription && subscription.keys) || {};
  const uaPub = PB.dec(keys.p256dh);
  const auth = PB.dec(keys.auth);
  if (uaPub.length !== 65 || uaPub[0] !== 4) throw new Error('p256dh 가 올바르지 않습니다');
  if (auth.length !== 16) throw new Error('auth 가 올바르지 않습니다');
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  /* ① IKM — PRK_key = HMAC(auth_secret, ecdh_secret), info = "WebPush: info\0"||ua_public||as_public */
  const prkKey = await hkdfExtract(auth, ecdh);
  const info = catBytes(new TextEncoder().encode('WebPush: info'), new Uint8Array([0]), uaPub, asPub);
  const ikm = await hkdfExpand(prkKey, info, 32);
  /* ② 본문 키 — salt 는 매번 새로 */
  const salt = chromeSalt();
  const prk = await hkdfExtract(salt, ikm);
  const cek = await hkdfExpand(prk, catBytes(new TextEncoder().encode('Content-Encoding: aes128gcm'), new Uint8Array([0])), 16);
  const nonce = await hkdfExpand(prk, catBytes(new TextEncoder().encode('Content-Encoding: nonce'), new Uint8Array([0])), 12);
  /* ③ 마지막 레코드 표시 0x02 를 붙여 AES-128-GCM */
  const pt = new TextEncoder().encode(String(plaintext));
  const rec = new Uint8Array(pt.length + 1);
  rec.set(pt, 0); rec[pt.length] = 2;
  const ck = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, ck, rec));
  /* ④ 헤더 — salt(16) || rs(4) || idlen(1=65) || as_public(65) || 암호문 */
  const rs = 4096;
  const head = new Uint8Array(16 + 4 + 1 + 65);
  head.set(salt, 0);
  new DataView(head.buffer).setUint32(16, rs);
  head[20] = 65;
  head.set(asPub, 21);
  return { body: catBytes(head, ct), salt: salt, asPublic: asPub, ciphertext: ct, cek: cek, nonce: nonce };
}
function chromeSalt() { return crypto.getRandomValues(new Uint8Array(16)); }
function pushIdOf(endpoint) {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(endpoint))).then(buf => {
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = env.ALLOWED_ORIGIN || '*';
    const cors = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    const json = (obj, status = 200) =>
      new Response(JSON.stringify(obj), { status, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, cors) });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const path = url.pathname.replace(/\/+$/, '') || '/';

    /* --- 인증 --- */
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim() || url.searchParams.get('token') || '';
    const authed = !env.UPLOAD_TOKEN || token === env.UPLOAD_TOKEN;

    if (path === '/health') return json({ ok: true, bucket: !!(env.BUCKET), auth: !!env.UPLOAD_TOKEN, share: true, family: true, meta: true, multipart: true, uploader: true, push: !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) });

    const safeName = (n) => String(n || '').replace(/[\\/:*?"<>|#%]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || ('file-' + Date.now());
    const safeTrip = (n) => String(n || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'default';

    const listPrefix = async (prefix) => {
      const out = [];
      let cursor;
      do {
        const res = await env.BUCKET.list({ prefix, cursor, limit: 1000, include: ['customMetadata', 'httpMetadata'] });
        for (const o of res.objects) {
          const cm = o.customMetadata || {};
          const lat = numIn(cm.lat, -90, 90);
          const lng = numIn(cm.lng, -180, 180);
          out.push({
            key: o.key,
            name: cm.name || o.key.split('/').pop(),
            size: o.size,
            type: (o.httpMetadata && o.httpMetadata.contentType) || '',
            uploaded: o.uploaded ? new Date(o.uploaded).toISOString() : '',
            /* 📍 올릴 때 함께 보낸 위치·장소·촬영시각 */
            place: cleanPlace(cm.place),
            lat: lat,
            lng: lng,
            takenAt: String(cm.takenAt || '').slice(0, 32),
            /* 📷 올린 사람 (올릴 때 customMetadata 에 함께 저장) */
            uploader: cleanUploader(cm.uploader),
          });
        }
        cursor = res.truncated ? res.cursor : undefined;
      } while (cursor);
      out.sort((a, b) => String(a.uploaded).localeCompare(String(b.uploaded)) || a.key.localeCompare(b.key));
      return out;
    };

    /* 📍 여행별 메타 — 장소 오버라이드 + 사진별 댓글 (meta/<tripId>.json) */
    const metaKeyOf = (trip) => `meta/${safeTrip(trip)}.json`;
    const readMeta = async (trip) => {
      const obj = await env.BUCKET.get(metaKeyOf(trip));
      if (!obj) return normMeta(null);
      try { return normMeta(JSON.parse(await obj.text())); } catch (e) { return normMeta(null); }
    };
    const writeMeta = async (trip, meta) => {
      const clean = normMeta(meta);
      const text = JSON.stringify(clean);
      if (text.length > META_MAX_BYTES) return { err: '장소·댓글 내용이 너무 큽니다 (최대 1MB)', status: 413 };
      await env.BUCKET.put(metaKeyOf(trip), text, {
        httpMetadata: { contentType: 'application/json; charset=utf-8', cacheControl: 'no-store' },
        customMetadata: { name: 'meta-' + safeTrip(trip) + '.json', tripId: safeTrip(trip) },
      });
      return { ok: true, meta: clean };
    };
    /* 목록 아이템에 장소 오버라이드·댓글을 합쳐 돌려줍니다 */
    const applyMeta = (trip, items, meta) => {
      const m = meta || normMeta(null);
      return items.map(it => {
        const ov = m.places[it.key];
        const cs = m.comments[it.key];
        const out = Object.assign({}, it);
        if (ov) {
          out.place = ov.place || '';
          if (ov.lat != null) out.lat = ov.lat;
          if (ov.lng != null) out.lng = ov.lng;
        }
        /* 📷 등록자 — meta 에서 나중에 지정·바꾼 이름이 있으면 그 이름, 없으면 올릴 때 저장한 이름 */
        out.uploader = Object.prototype.hasOwnProperty.call(m.uploaders, it.key)
          ? m.uploaders[it.key] : cleanUploader(it.uploader || '');
        out.comments = Array.isArray(cs) ? cs : [];
        return out;
      });
    };
    /* 댓글·장소 요청 body 읽기 (JSON) */
    const readBody = async (request) => {
      try { const b = await request.json(); return b && typeof b === 'object' ? b : null; } catch (e) { return null; }
    };
    /* 사진 key 가 그 여행 폴더 안인지 — 엉뚱한 key 로 메타가 불어나지 않게 */
    const keyInTrip = (key, trip) => String(key || '').startsWith(`trips/${safeTrip(trip)}/`);
    /* 댓글 한 건 저장 — meta/<trip>.json 의 comments[key] 끝에 붙입니다 */
    const addComment = async (trip, key, author, text) => {
      const a = String(author == null ? '' : author).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, AUTHOR_MAX);
      const t = String(text == null ? '' : text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, COMMENT_MAX);
      if (!keyInTrip(key, trip)) return { err: '사진 key 가 이 여행의 것이 아닙니다', status: 400 };
      if (!a) return { err: '이름을 입력해 주세요', status: 400 };
      if (!t) return { err: '댓글 내용을 입력해 주세요', status: 400 };
      const meta = await readMeta(trip);
      const rec = { id: newCommentId(), author: a, text: t, createdAt: Date.now() };
      const list = String(key);
      meta.comments[list] = (meta.comments[list] || []).concat([rec]).slice(-500);
      const w = await writeMeta(trip, meta);
      if (w.err) return { err: w.err, status: w.status };
      return { ok: true, comment: rec, comments: meta.comments[list] };
    };
    /* 댓글 삭제 — 관리자만. meta 의 comments[key] 에서 id 가 같은 것만 뺍니다 */
    const delComment = async (trip, key, id) => {
      if (!keyInTrip(key, trip)) return { err: '사진 key 가 이 여행의 것이 아닙니다', status: 400 };
      const meta = await readMeta(trip);
      const list = String(key);
      const before = meta.comments[list] || [];
      const after = before.filter(c => c && String(c.id) !== String(id || ''));
      if (after.length === before.length) return { err: '댓글을 찾지 못했습니다', status: 404 };
      if (after.length) meta.comments[list] = after; else delete meta.comments[list];
      const w = await writeMeta(trip, meta);
      if (w.err) return { err: w.err, status: w.status };
      return { ok: true, comments: after };
    };
    /* 장소 지정·패널 추가·삭제·이름 변경 — 관리자 전용
       body  { key|keys, place, lat, lng } | { oldPlace, newPlace } | { addPlace } | { removePlace, keys? } */
    const setPlaces = async (trip, body) => {
      const meta = await readMeta(trip);

      /* 📷 사진 등록자 이름 지정·변경 — body { key|keys, uploader } (uploader 가 빈 문자열이면 지움) */
      if (body.uploader !== undefined) {
        const name = cleanUploader(body.uploader);
        const ukeys = [];
        const addU = k => { if (typeof k === 'string' && keyInTrip(k, trip) && ukeys.indexOf(k) < 0) ukeys.push(k); };
        if (Array.isArray(body.keys)) body.keys.slice(0, 2000).forEach(addU);
        if (typeof body.key === 'string') addU(body.key);
        if (!ukeys.length) return { err: '바꿀 사진 key 가 없습니다', status: 400 };
        for (const k of ukeys) meta.uploaders[k] = name;
        const uw = await writeMeta(trip, meta);
        if (uw.err) return { err: uw.err, status: uw.status };
        return { ok: true, keys: ukeys, uploader: name, customPlaces: meta.customPlaces };
      }

      /* ① 사진이 없어도 장소 패널을 미리 만들기 */
      if (body.addPlace !== undefined) {
        const name = cleanPlace(body.addPlace);
        if (!name) return { err: '장소 이름을 입력해 주세요', status: 400 };
        if (meta.customPlaces.indexOf(name) < 0) meta.customPlaces.push(name);
        meta.customPlaces = meta.customPlaces.slice(0, 200);
        const w = await writeMeta(trip, meta);
        if (w.err) return { err: w.err, status: w.status };
        return { ok: true, place: name, keys: [], customPlaces: meta.customPlaces };
      }

      const place = cleanPlace(body.place != null ? body.place : body.newPlace);
      const oldPlace = body.oldPlace != null ? cleanPlace(body.oldPlace) : '';
      const removeName = body.removePlace != null ? cleanPlace(body.removePlace) : '';
      const keys = [];
      const addKey = k => { if (typeof k === 'string' && keyInTrip(k, trip) && keys.indexOf(k) < 0) keys.push(k); };
      if (Array.isArray(body.keys)) body.keys.slice(0, 2000).forEach(addKey);
      if (typeof body.key === 'string') addKey(body.key);

      /* 패널 삭제·이름 변경은 사진 목록을 보고 그 장소의 사진을 모두 찾습니다 */
      if (removeName || oldPlace) {
        const items = applyMeta(trip, await listPrefix(`trips/${safeTrip(trip)}/`), meta);
        const want = removeName || oldPlace;
        items.forEach(it => { if (cleanPlace(it.place) === want) addKey(it.key); });
      }

      const emptyPanelRename = !!(oldPlace && meta.customPlaces.indexOf(oldPlace) >= 0);
      if (!keys.length && !removeName && !emptyPanelRename) return { err: '바꿀 사진 key 가 없습니다', status: 400 };
      if (oldPlace && !place) return { err: '새 장소 이름을 입력해 주세요', status: 400 };

      for (const k of keys) {
        const prev = meta.places[k] || {};
        if (!place) {
          /* 「위치 미분류」로 — 사진 자체의 위치값(customMetadata)까지 되살아나지 않게 빈 장소로 못박습니다 */
          meta.places[k] = { place: '' };
          if (prev.lat != null) meta.places[k].lat = prev.lat;
          if (prev.lng != null) meta.places[k].lng = prev.lng;
          continue;
        }
        const rec = { place: place };
        const lat = numIn(body.lat, -90, 90), lng = numIn(body.lng, -180, 180);
        const la = lat != null ? lat : numIn(prev.lat, -90, 90);
        const ln = lng != null ? lng : numIn(prev.lng, -180, 180);
        if (la != null) rec.lat = la;
        if (ln != null) rec.lng = ln;
        meta.places[k] = rec;
      }
      /* 빈 패널 목록(customPlaces)도 함께 맞춥니다 */
      if (removeName) meta.customPlaces = meta.customPlaces.filter(n => n !== removeName);
      if (oldPlace) meta.customPlaces = meta.customPlaces.map(n => n === oldPlace ? place : n).filter((n, i, a) => a.indexOf(n) === i);
      if (place && body.keepCustom !== true && meta.customPlaces.indexOf(place) < 0 && !keys.length) meta.customPlaces.push(place);

      const w = await writeMeta(trip, meta);
      if (w.err) return { err: w.err, status: w.status };
      return { ok: true, keys: keys, place: place, customPlaces: meta.customPlaces };
    };

    /* 📍 올릴 때 앱이 같이보낸 위치·장소·촬영시각 → R2 customMetadata */
    const uploadMeta = (name) => {
      const place = cleanPlace(url.searchParams.get('place'));
      const lat = numIn(url.searchParams.get('lat'), -90, 90);
      const lng = numIn(url.searchParams.get('lng'), -180, 180);
      const takenAt = String(url.searchParams.get('takenAt') || '').trim().slice(0, 32);
      const uploader = cleanUploader(url.searchParams.get('uploader'));
      const cm = { name: name };
      if (place) cm.place = place;
      if (lat != null) cm.lat = String(lat);
      if (lng != null) cm.lng = String(lng);
      if (takenAt) cm.takenAt = takenAt;
      if (uploader) cm.uploader = uploader;
      return { cm: cm, place: place, lat: lat, lng: lng, takenAt: takenAt, uploader: uploader };
    };
    /* 📷 등록자 이름을 meta/<trip>.json 의 uploaders 에도 남깁니다(빈 이름이면 지움).
       올리기 자체를 막지 않도록 실패는 무시합니다 — 사진에는 customMetadata.uploader 가 이미 들어 있습니다. */
    const saveUploaders = async (trip, keys, name) => {
      try {
        if (!keys.length) return;
        const meta = await readMeta(trip);
        for (const k of keys) {
          if (!keyInTrip(k, trip)) continue;
          if (name) meta.uploaders[k] = cleanUploader(name); else delete meta.uploaders[k];
        }
        await writeMeta(trip, meta);
      } catch (e) { }
    };
    const newKey = (trip, name) => `trips/${trip}/${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${name}`;

    const putFile = async (trip, name, request) => {
      const key = newKey(trip, name);
      /* 파일 이름 확장자로 MIME 보정 — 아이폰 MOV 는 type 이 빈 채로 오는 일이 있습니다 */
      const type = typeOf(request.headers.get('Content-Type'), name);
      const len = Number(request.headers.get('Content-Length') || 0);
      const MAX = Number(env.MAX_BYTES || 200 * 1024 * 1024);
      if (len && len > MAX) return { err: '파일이 너무 큽니다 (최대 ' + Math.round(MAX / 1048576) + 'MB)', status: 413 };
      const m = uploadMeta(name);
      /* ⚠️ request.arrayBuffer() 로 통째로 받지 않고 body 스트림을 그대로 R2 에 넘깁니다.
         폰 동영상을 통째로 메모리에 올리면 Worker 메모리(128MB)를 넘어 1102(OOM)로 실패했습니다. */
      const obj = await env.BUCKET.put(key, request.body, {
        httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000' },
        customMetadata: m.cm,
      });
      if (m.uploader) await saveUploaders(trip, [key], m.uploader);
      return { key: key, name: name, size: (obj && obj.size) || len || 0, type: type, place: m.place, lat: m.lat, lng: m.lng, takenAt: m.takenAt, uploader: m.uploader };
    };

    /* ===== 🎬 큰 동영상 — R2 멀티파트 업로드 (init → part × N → complete) ===== */
    const mpInit = async (trip, request) => {
      const name = safeName(url.searchParams.get('name'));
      const type = typeOf(url.searchParams.get('type') || request.headers.get('x-file-type'), name);
      if (!/^(image|video)\//i.test(type)) return { err: '사진·영상만 올릴 수 있습니다', status: 415 };
      const key = newKey(trip, name);
      const m = uploadMeta(name);
      const mp = await env.BUCKET.createMultipartUpload(key, {
        httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000' },
        customMetadata: m.cm,
      });
      return { ok: true, key: key, uploadId: mp.uploadId, name: name, type: type, chunk: MP_CHUNK, uploader: m.uploader };
    };
    const mpPart = async (key, uploadId, partNumber, request) => {
      if (!key || !uploadId) return { err: 'key·uploadId 가 없습니다', status: 400 };
      if (!key.startsWith('trips/')) return { err: 'bad key', status: 400 };
      const n = Number(partNumber);
      if (!(n >= 1 && n <= 10000)) return { err: 'partNumber 가 올바르지 않습니다', status: 400 };
      const mp = env.BUCKET.resumeMultipartUpload(key, uploadId);
      const part = await mp.uploadPart(n, request.body);
      return { ok: true, partNumber: part.partNumber, etag: part.etag };
    };
    const mpComplete = async (body) => {
      const key = String((body && body.key) || '');
      const uploadId = String((body && body.uploadId) || '');
      if (!key.startsWith('trips/') || !uploadId) return { err: 'key·uploadId 가 올바르지 않습니다', status: 400 };
      const parts = (Array.isArray(body && body.parts) ? body.parts : []).map(p => ({
        partNumber: Number(p && p.partNumber) || 0,
        etag: String((p && p.etag) || ''),
      })).filter(p => p.partNumber > 0 && p.etag).sort((a, b) => a.partNumber - b.partNumber);
      if (!parts.length) return { err: '올린 조각(part)이 없습니다', status: 400 };
      const mp = env.BUCKET.resumeMultipartUpload(key, uploadId);
      const obj = await mp.complete(parts);
      const name = String(key.split('/').pop() || '').replace(/^\d+-[a-z0-9]{4}-/, '');
      /* 📷 멀티파트로 올린 사진·영상의 등록자 — complete body 의 uploader */
      const uploader = cleanUploader(body && body.uploader);
      const tripId = String(key.split('/')[1] || '');
      if (uploader && tripId) await saveUploaders(tripId, [key], uploader);
      return {
        ok: true, key: (obj && obj.key) || key, name: name,
        size: (obj && obj.size) || 0,
        type: (obj && obj.httpMetadata && obj.httpMetadata.contentType) || '',
        uploader: uploader,
      };
    };

    const sendFile = async (key, request) => {
      const obj = await env.BUCKET.get(key);
      if (!obj) return new Response('not found', { status: 404, headers: cors });
      const h = new Headers(cors);
      if (obj.httpMetadata && obj.httpMetadata.contentType) h.set('Content-Type', obj.httpMetadata.contentType);
      if (obj.httpMetadata && obj.httpMetadata.cacheControl) h.set('Cache-Control', obj.httpMetadata.cacheControl);
      h.set('ETag', obj.httpEtag);
      // 동영상은 Range 요청을 그대로 넘겨 재생/탐색이 되게 합니다
      if (request.headers.get('Range')) h.set('Accept-Ranges', 'bytes');
      return new Response(obj.body, { status: 200, headers: h });
    };

    const readShare = async (shareId) => {
      if (!SHARE_ID_RE.test(shareId)) return null;
      const obj = await env.BUCKET.get(`shares/${shareId}.json`);
      if (!obj) return null;
      try {
        const rec = JSON.parse(await obj.text());
        return rec && typeof rec === 'object' && rec.tripId ? rec : null;
      } catch (e) { return null; }
    };

    /* 👨‍👩‍👧‍👦 가족 전체 공유 저장소 — families/<familyKey>.json */
    const readFamily = async (key) => {
      if (!FAMILY_KEY_RE.test(key)) return null;
      const obj = await env.BUCKET.get(`families/${key}.json`);
      if (!obj) return null;
      try {
        const rec = JSON.parse(await obj.text());
        if (!rec || typeof rec !== 'object' || !Array.isArray(rec.trips)) return null;
        return rec;
      } catch (e) { return null; }
    };
    const writeFamily = async (rec) => {
      const text = JSON.stringify(rec);
      if (text.length > 1024 * 1024) return { err: '가족 공유 내용이 너무 큽니다 (최대 1MB)', status: 413 };
      await env.BUCKET.put(`families/${rec.familyKey}.json`, text, {
        httpMetadata: { contentType: 'application/json; charset=utf-8', cacheControl: 'no-store' },
        customMetadata: { name: 'family-' + rec.familyKey + '.json' },
      });
      return { ok: true, size: text.length };
    };

    try {
      /* ============================================================
         📷 Web Push — 구독 저장 · 알림 발송 (앱·가족 링크·공유 링크)
         ============================================================ */
      const pushEndpointOk = (endpoint) => {
        let u = null;
        try { u = new URL(String(endpoint || '')); } catch (e) { return false; }
        if (u.protocol !== 'https:') return false;
        const h = u.hostname.toLowerCase();
        return /(\.googleapis\.com|\.push\.services\.mozilla\.com|\.push\.apple\.com|\.notify\.windows\.com|\.wns\.windows\.com|\.mozaws\.net)$/.test(h);
      };
      /* 그 링크(가족·공유)의 범위 — 없으면 null(404). 관리자면 scope '' */
      const pushScopeOf = async (kind, id) => {
        if (kind === 'family') {
          const rec = await readFamily(id);
          if (!rec) return null;
          const t = (rec.trips || [])[0];
          return { scope: 'family:' + id, label: t ? String(t.title || '') : '' };
        }
        if (kind === 'share') {
          const rec = await readShare(id);
          if (!rec) return null;
          const t = rec.trip || {};
          return { scope: 'share:' + id, label: String(t.title || '') };
        }
        return { scope: '', label: '' };
      };
      const listPushSubs = async () => {
        const out = [];
        let cursor;
        do {
          const res = await env.BUCKET.list({ prefix: PUSH_SUB_PREFIX, cursor, limit: 100 });
          for (const o of res.objects) {
            if (!o.key.endsWith('.json')) continue;
            try {
              const obj = await env.BUCKET.get(o.key);
              if (!obj) continue;
              const rec = JSON.parse(await obj.text());
              if (rec && rec.endpoint && rec.keys) out.push(rec);
            } catch (e) { }
          }
          cursor = res.truncated ? res.cursor : undefined;
        } while (cursor);
        return out.slice(0, 200);
      };
      /* 구독 하나로 알림 한 건 발송 — 404·410 은 만료된 구독이라 지웁니다 */
      const sendPushOne = async (keys, rec, payloadText, authCache) => {
        const enc = await encryptPush(rec, payloadText);
        const subject = env.VAPID_SUBJECT || 'mailto:nohhw@naver.com';
        const r = await fetch(rec.endpoint, {
          method: 'POST',
          headers: {
            'Authorization': await vapidAuthOf(keys, rec.endpoint, subject, authCache),
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            'TTL': String(PUSH_TTL),
            'Urgency': 'normal',
          },
          body: enc.body,
        });
        if (r.status === 404 || r.status === 410) {
          await env.BUCKET.delete(PUSH_SUB_PREFIX + rec.id + '.json');
          return 'gone';
        }
        return r.ok || r.status === 201 ? 'sent' : 'failed';
      };
      const doNotify = async (body, ctx) => {
        const keys = await vapidKeysOf(env);
        if (!keys) return { err: '알림 키(VAPID)가 설정되지 않았습니다', status: 500 };
        const b = body || {};
        const count = Math.max(1, Math.min(200, Number(b.count) || 1));
        const who = cleanUploader(b.uploader);
        const tripTitle = String(b.tripTitle || '').slice(0, 80);
        const tripId = safeTrip(b.tripId);
        let u = String(b.url || '').slice(0, 400);
        if (u && !/^https?:\/\//i.test(u)) u = '';
        const title = '📷 새 사진이 올라왔어요';
        const msg = (who ? who + ' 님이 ' : '') + (count > 1 ? count + '장을 ' : '1장을 ') +
          '올렸습니다' + (tripTitle ? ' · ' + tripTitle : '');
        const payloadText = JSON.stringify({ title: title, body: msg, tripId: tripId, count: count, url: u });
        const exclude = String(b.excludeEndpoint || '');
        const subs = await listPushSubs();
        const authCache = {};
        let sent = 0, gone = 0, failed = 0, skipped = 0;
        for (const rec of subs) {
          if (exclude && rec.endpoint === exclude) { skipped++; continue; }
          if (ctx.scope && rec.scope && rec.scope !== ctx.scope) { skipped++; continue; }
          try {
            const r = await sendPushOne(keys, rec, payloadText, authCache);
            if (r === 'sent') sent++; else if (r === 'gone') gone++; else failed++;
          } catch (e) { failed++; }
        }
        return { ok: true, sent: sent, gone: gone, failed: failed, skipped: skipped, total: subs.length };
      };

      const mPush = path.match(/^(?:\/(family|share)\/([A-Za-z0-9_-]{16,64}))?\/push\/(vapid-key|subscribe|notify|encrypt-test)$/);
      if (mPush) {
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        const group = mPush[1], gid = mPush[2], act = mPush[3];
        const ctx = await pushScopeOf(group, gid);
        if (!ctx) return json({ ok: false, error: group === 'family' ? '가족 공유가 종료되었거나 없는 링크입니다' : '공유가 종료되었거나 없는 링크입니다' }, 404);
        const keys = await vapidKeysOf(env);
        if (act === 'vapid-key') {
          if (!keys) return json({ ok: false, error: '알림 키(VAPID)가 설정되지 않았습니다' }, 500);
          return json({ ok: true, key: keys.publicB64 });
        }
        /* 구독·발송은 그 링크를 가진 사람(가족·공유) 또는 관리자만 */
        if (!group && !authed) return json({ ok: false, error: 'unauthorized' }, 401);
        if (act === 'encrypt-test' && group) return json({ ok: false, error: 'not found' }, 404);
        if (!keys) return json({ ok: false, error: '알림 키(VAPID)가 설정되지 않았습니다' }, 500);

        if (act === 'subscribe' && request.method === 'POST') {
          const b = await readBody(request);
          const sub = (b && b.subscription) || b || {};
          const endpoint = String(sub.endpoint || '');
          const pk = sub.keys || (b && b.keys) || {};
          if (!pushEndpointOk(endpoint)) return json({ ok: false, error: '구독 주소(endpoint)가 올바르지 않습니다' }, 400);
          const p256 = PB.dec(pk.p256dh), au = PB.dec(pk.auth);
          if (p256.length !== 65 || p256[0] !== 4) return json({ ok: false, error: 'p256dh 가 올바르지 않습니다' }, 400);
          if (au.length !== 16) return json({ ok: false, error: 'auth 가 올바르지 않습니다' }, 400);
          const id = await pushIdOf(endpoint);
          const rec = {
            v: 1, id: id, endpoint: endpoint,
            keys: { p256dh: PB.enc(p256), auth: PB.enc(au) },
            member: cleanUploader(b && b.member),
            deviceId: String((b && b.deviceId) || '').slice(0, 64),
            scope: ctx.scope,
            createdAt: Date.now(), updatedAt: Date.now(),
          };
          await env.BUCKET.put(PUSH_SUB_PREFIX + id + '.json', JSON.stringify(rec), {
            httpMetadata: { contentType: 'application/json; charset=utf-8', cacheControl: 'no-store' },
            customMetadata: { name: 'push-' + id.slice(0, 12) + '.json' },
          });
          return json({ ok: true, id: id, scope: ctx.scope, member: rec.member });
        }

        if (act === 'notify' && request.method === 'POST') {
          if (!group && !authed) return json({ ok: false, error: 'unauthorized' }, 401);
          const b = await readBody(request);
          if (!b) return json({ ok: false, error: 'bad body' }, 400);
          const r = await doNotify(b, ctx);
          if (r.err) return json({ ok: false, error: r.err }, r.status || 400);
          return json(r);
        }

        if (act === 'encrypt-test' && request.method === 'POST') {
          const b = await readBody(request);
          const sub = (b && b.subscription) || {};
          const endpoint = String(sub.endpoint || 'https://fcm.googleapis.com/fcm/send/test');
          if (!pushEndpointOk(endpoint)) return json({ ok: false, error: 'endpoint 가 올바르지 않습니다' }, 400);
          const text = String((b && b.text) || 'test');
          try {
            const enc = await encryptPush(sub, text);
            const subject = env.VAPID_SUBJECT || 'mailto:nohhw@naver.com';
            return json({
              ok: true,
              body: PB.enc(enc.body),
              authorization: await vapidAuthOf(keys, endpoint, subject, {}),
              salt: PB.enc(enc.salt),
              asPublic: PB.enc(enc.asPublic),
              publicKey: keys.publicB64,
            });
          } catch (e) {
            return json({ ok: false, error: '구독 키가 올바르지 않습니다: ' + String((e && e.message) || e) }, 400);
          }
        }
        return json({ ok: false, error: 'not found' }, 404);
      }

      /* ============================================================
         가족 공유 — shareId 로만 (토큰 없이)
         ============================================================ */

      /* 공유 링크 만들기/갱신 — 관리자 토큰 필요 */
      if (path === '/share/create' && request.method === 'POST') {
        if (!authed) return json({ ok: false, error: 'unauthorized' }, 401);
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        let body = null;
        try { body = await request.json(); } catch (e) { body = null; }
        const shareId = String((body && body.shareId) || '');
        const snap = body && body.tripSnapshot;
        if (!SHARE_ID_RE.test(shareId)) return json({ ok: false, error: 'shareId 형식이 올바르지 않습니다' }, 400);
        if (!snap || typeof snap !== 'object' || !snap.id) return json({ ok: false, error: 'tripSnapshot 이 없습니다' }, 400);
        const trip = cleanSnapshot(snap);
        const tripId = safeTrip(trip.id);
        if (!tripId || tripId === 'default') return json({ ok: false, error: 'tripId 가 올바르지 않습니다' }, 400);
        trip.id = tripId;
        const rec = {
          v: 1,
          shareId: shareId,
          tripId: tripId,
          title: String(trip.title || ''),
          updatedAt: Date.now(),
          packingUpdatedAt: Date.now(),
          trip: trip,
        };
        const text = JSON.stringify(rec);
        if (text.length > 1024 * 1024) return json({ ok: false, error: '공유할 내용이 너무 큽니다 (최대 1MB)' }, 413);
        await env.BUCKET.put(`shares/${shareId}.json`, text, {
          httpMetadata: { contentType: 'application/json; charset=utf-8', cacheControl: 'no-store' },
          customMetadata: { tripId: tripId, name: 'share-' + shareId + '.json' },
        });
        return json({ ok: true, shareId: shareId, tripId: tripId, updatedAt: rec.updatedAt, packingUpdatedAt: rec.packingUpdatedAt });
      }

      /* 공유 회수 — 관리자 토큰 필요 */
      const mShareOne = path.match(/^\/share\/([A-Za-z0-9_-]{16,64})$/);
      if (mShareOne && request.method === 'DELETE') {
        if (!authed) return json({ ok: false, error: 'unauthorized' }, 401);
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        await env.BUCKET.delete(`shares/${mShareOne[1]}.json`);
        return json({ ok: true, shareId: mShareOne[1] });
      }

      /* 공유된 여행 보기 */
      if (mShareOne && request.method === 'GET') {
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        const rec = await readShare(mShareOne[1]);
        if (!rec) return json({ ok: false, error: '공유가 종료되었거나 없는 링크입니다' }, 404);
        return json({ ok: true, shareId: mShareOne[1], tripId: rec.tripId, updatedAt: rec.updatedAt || 0, packingUpdatedAt: rec.packingUpdatedAt || 0, trip: rec.trip || null });
      }

      /* 가족이 고친 준비물 반영 — 추가·체크만, 기존 항목은 지우지 않습니다(합집합) */
      const mSharePack = path.match(/^\/share\/([A-Za-z0-9_-]{16,64})\/packing$/);
      if (mSharePack && request.method === 'POST') {
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        const rec = await readShare(mSharePack[1]);
        if (!rec) return json({ ok: false, error: '공유가 종료되었거나 없는 링크입니다' }, 404);
        let body = null;
        try { body = await request.json(); } catch (e) { body = null; }
        if (!body || typeof body !== 'object') return json({ ok: false, error: 'bad body' }, 400);
        const trip = rec.trip && typeof rec.trip === 'object' ? rec.trip : {};
        const items = Array.isArray(trip.items) ? trip.items : [];
        const byId = {};
        items.forEach(it => { if (it && typeof it.id === 'string') byId[it.id] = it; });
        /* 행별 준비물: 기존 + 보낸 것의 합집합 (지우기는 안 됨) */
        if (Array.isArray(body.items)) {
          body.items.slice(0, 500).forEach(e => {
            if (!e || typeof e.id !== 'string') return;
            const it = byId[e.id];
            if (!it) return;
            const add = strList(e.pack, 60, 40);
            if (!add) return;
            const cur = Array.isArray(it.pack) ? it.pack.filter(x => typeof x === 'string') : [];
            add.forEach(n => { if (cur.indexOf(n) < 0) cur.push(n); });
            it.pack = cur;
          });
        }
        /* 여행 준비물 목록도 합집합 */
        if (body.packExtra !== undefined) {
          const add = strList(body.packExtra, 200, 40);
          if (add) {
            const cur = Array.isArray(trip.packExtra) ? trip.packExtra.filter(x => typeof x === 'string') : [];
            add.forEach(n => { if (cur.indexOf(n) < 0) cur.push(n); });
            trip.packExtra = cur;
          }
        }
        /* 체크 상태 — 지금 목록에 있는 이름만 (해제는 빼면 됩니다) */
        const names = [];
        items.forEach(it => (Array.isArray(it.pack) ? it.pack : []).forEach(n => { if (names.indexOf(n) < 0) names.push(n); }));
        (Array.isArray(trip.packExtra) ? trip.packExtra : []).forEach(n => { if (names.indexOf(n) < 0) names.push(n); });
        if (body.packCheck && typeof body.packCheck === 'object') {
          const chk = {};
          Object.keys(body.packCheck).slice(0, 400).forEach(k => {
            const n = String(k).trim().slice(0, 40);
            if (n && names.indexOf(n) >= 0 && body.packCheck[k]) chk[n] = true;
          });
          trip.packCheck = chk;
        }
        rec.trip = trip;
        rec.packingUpdatedAt = Date.now();
        const text = JSON.stringify(rec);
        if (text.length > 1024 * 1024) return json({ ok: false, error: '공유할 내용이 너무 큽니다 (최대 1MB)' }, 413);
        await env.BUCKET.put(`shares/${mSharePack[1]}.json`, text, {
          httpMetadata: { contentType: 'application/json; charset=utf-8', cacheControl: 'no-store' },
          customMetadata: { tripId: rec.tripId, name: 'share-' + mSharePack[1] + '.json' },
        });
        return json({
          ok: true,
          packingUpdatedAt: rec.packingUpdatedAt,
          packExtra: trip.packExtra || [],
          packCheck: trip.packCheck || {},
          items: items.map(i => ({ id: i.id, pack: i.pack || [] })),
        });
      }

      /* 공유된 여행의 사진 목록 — 장소 오버라이드·댓글 합쳐서 */
      const mShareList = path.match(/^\/share\/([A-Za-z0-9_-]{16,64})\/list$/);
      if (mShareList && request.method === 'GET') {
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        const rec = await readShare(mShareList[1]);
        if (!rec) return json({ ok: false, error: '공유가 종료되었거나 없는 링크입니다' }, 404);
        const items = await listPrefix(`trips/${rec.tripId}/`);
        const meta = await readMeta(rec.tripId);
        return json({ ok: true, items: applyMeta(rec.tripId, items, meta), customPlaces: meta.customPlaces });
      }

      /* 공유 링크에서 댓글 달기 — 읽기·쓰기만, 삭제는 관리자만 */
      const mShareComment = path.match(/^\/share\/([A-Za-z0-9_-]{16,64})\/comment$/);
      if (mShareComment && request.method === 'POST') {
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        const rec = await readShare(mShareComment[1]);
        if (!rec) return json({ ok: false, error: '공유가 종료되었거나 없는 링크입니다' }, 404);
        const body = await readBody(request);
        if (!body) return json({ ok: false, error: 'bad body' }, 400);
        const r = await addComment(rec.tripId, body.key, body.author, body.text);
        if (r.err) return json({ ok: false, error: r.err }, r.status || 400);
        return json({ ok: true, comment: r.comment, comments: r.comments });
      }

      /* 공유 링크 — 큰 동영상 멀티파트 업로드 (init·part·complete) */
      const mShareMp = path.match(/^\/share\/([A-Za-z0-9_-]{16,64})\/upload\/(init|part|complete)$/);
      if (mShareMp) {
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        const rec = await readShare(mShareMp[1]);
        if (!rec) return json({ ok: false, error: '공유가 종료되었거나 없는 링크입니다' }, 404);
        const step = mShareMp[2];
        if (step === 'init' && request.method === 'POST') {
          const r = await mpInit(rec.tripId, request);
          if (r.err) return json({ ok: false, error: r.err }, r.status || 400);
          return json(r);
        }
        if (step === 'part' && (request.method === 'PUT' || request.method === 'POST')) {
          const key = url.searchParams.get('key') || '';
          if (!key.startsWith(`trips/${rec.tripId}/`)) return json({ ok: false, error: 'bad key' }, 400);
          const r = await mpPart(key, url.searchParams.get('uploadId') || '', url.searchParams.get('part'), request);
          if (r.err) return json({ ok: false, error: r.err }, r.status || 400);
          return json(r);
        }
        if (step === 'complete' && request.method === 'POST') {
          const body = await readBody(request);
          if (!body) return json({ ok: false, error: 'bad body' }, 400);
          if (!String(body.key || '').startsWith(`trips/${rec.tripId}/`)) return json({ ok: false, error: 'bad key' }, 400);
          const r = await mpComplete(body);
          if (r.err) return json({ ok: false, error: r.err }, r.status || 400);
          return json(r);
        }
      }

      /* 공유 링크 — 작은 파일은 한 번에 */
      const mShareUp = path.match(/^\/share\/([A-Za-z0-9_-]{16,64})\/upload$/);
      if (mShareUp && request.method === 'POST') {
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        const rec = await readShare(mShareUp[1]);
        if (!rec) return json({ ok: false, error: '공유가 종료되었거나 없는 링크입니다' }, 404);
        const name = safeName(url.searchParams.get('name'));
        const type = typeOf(request.headers.get('Content-Type'), name);
        if (!/^(image|video)\//i.test(type)) return json({ ok: false, error: '사진·영상만 올릴 수 있습니다' }, 415);
        const res = await putFile(rec.tripId, name, request);
        if (res.err) return json({ ok: false, error: res.err }, res.status || 400);
        return json(Object.assign({ ok: true }, res));
      }

      /* 공유된 여행의 사진 보기 — key 가 그 여행 폴더 안일 때만 */
      const mShareFile = path.match(/^\/sharesub\/([A-Za-z0-9_-]{16,64})\/file\/(.+)$/);
      if (mShareFile && request.method === 'GET') {
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        const rec = await readShare(mShareFile[1]);
        if (!rec) return new Response('not found', { status: 404, headers: cors });
        let key = '';
        try { key = decodeURIComponent(mShareFile[2]); } catch (e) { key = mShareFile[2]; }
        if (!key.startsWith(`trips/${rec.tripId}/`)) return json({ ok: false, error: 'bad key' }, 400);
        return sendFile(key, request);
      }

      /* ============================================================
         👨‍👩‍👧‍👦 가족 전체 공유 — familyKey 로만 (토큰 없이 열람·준비물·사진)
         ============================================================ */

      /* 가족 공유 켜기 / 최신 내용으로 갱신 — 관리자 토큰 필요 */
      if (path === '/family/create' && request.method === 'POST') {
        if (!authed) return json({ ok: false, error: 'unauthorized' }, 401);
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        let body = null;
        try { body = await request.json(); } catch (e) { body = null; }
        const key = String((body && (body.familyKey || body.key)) || '');
        if (!FAMILY_KEY_RE.test(key)) return json({ ok: false, error: 'familyKey 형식이 올바르지 않습니다' }, 400);
        if (!body || !Array.isArray(body.trips)) return json({ ok: false, error: 'trips 가 없습니다' }, 400);
        const seen = {};
        const trips = body.trips.slice(0, 300).map(familyTrip).filter(t => {
          if (!t || seen[t.id]) return false;
          seen[t.id] = true;
          return true;
        });
        const now = Date.now();
        const existing = await readFamily(key);
        const base = Number(body.packingBase) || 0;
        const existingPackAt = existing ? Number(existing.packingUpdatedAt) || 0 : 0;
        /* 그 사이 가족이 준비물을 바꿨으면(내 기준보다 최신) 합쳐서 보존 */
        const union = !!(existing && existingPackAt > 0 && existingPackAt > base);
        if (existing) familyMergePacking(trips, existing.trips, union);
        trips.forEach(familyTidyChecks);
        const rec = {
          v: 1,
          familyKey: key,
          updatedAt: now,
          packingUpdatedAt: existingPackAt || now,
          trips: trips,
        };
        const w = await writeFamily(rec);
        if (w.err) return json({ ok: false, error: w.err }, w.status || 400);
        return json({ ok: true, familyKey: key, updatedAt: rec.updatedAt, packingUpdatedAt: rec.packingUpdatedAt, trips: trips.length, mergedPacking: union });
      }

      /* 가족 공유 끄기 — 링크 즉시 무효 (사진은 관리자 폴더에 그대로) */
      const mFamOne = path.match(/^\/family\/([A-Za-z0-9_-]{16,64})$/);
      if (mFamOne && request.method === 'DELETE') {
        if (!authed) return json({ ok: false, error: 'unauthorized' }, 401);
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        await env.BUCKET.delete(`families/${mFamOne[1]}.json`);
        return json({ ok: true, familyKey: mFamOne[1] });
      }

      /* 가족 화면 — 모든 여행 스냅샷 (공개) */
      if (mFamOne && request.method === 'GET') {
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        const rec = await readFamily(mFamOne[1]);
        if (!rec) return json({ ok: false, error: '가족 공유가 종료되었거나 없는 링크입니다' }, 404);
        return json({
          ok: true,
          familyKey: mFamOne[1],
          updatedAt: Number(rec.updatedAt) || 0,
          packingUpdatedAt: Number(rec.packingUpdatedAt) || 0,
          trips: Array.isArray(rec.trips) ? rec.trips : [],
        });
      }

      /* 가족 화면 — 큰 동영상 멀티파트 업로드 (init·part·complete) */
      const mFamMp = path.match(/^\/family\/([A-Za-z0-9_-]{16,64})\/trip\/([A-Za-z0-9_-]{1,64})\/upload\/(init|part|complete)$/);
      if (mFamMp) {
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        const fkey = mFamMp[1], tripId = mFamMp[2], step = mFamMp[3];
        const rec = await readFamily(fkey);
        if (!rec) return json({ ok: false, error: '가족 공유가 종료되었거나 없는 링크입니다' }, 404);
        if (!(rec.trips || []).some(t => t && t.id === tripId)) return json({ ok: false, error: '이 여행은 가족 공유에 없습니다' }, 404);
        if (step === 'init' && request.method === 'POST') {
          const r = await mpInit(tripId, request);
          if (r.err) return json({ ok: false, error: r.err }, r.status || 400);
          return json(r);
        }
        if (step === 'part' && (request.method === 'PUT' || request.method === 'POST')) {
          const key = url.searchParams.get('key') || '';
          if (!key.startsWith(`trips/${tripId}/`)) return json({ ok: false, error: 'bad key' }, 400);
          const r = await mpPart(key, url.searchParams.get('uploadId') || '', url.searchParams.get('part'), request);
          if (r.err) return json({ ok: false, error: r.err }, r.status || 400);
          return json(r);
        }
        if (step === 'complete' && request.method === 'POST') {
          const body = await readBody(request);
          if (!body) return json({ ok: false, error: 'bad body' }, 400);
          if (!String(body.key || '').startsWith(`trips/${tripId}/`)) return json({ ok: false, error: 'bad key' }, 400);
          const r = await mpComplete(body);
          if (r.err) return json({ ok: false, error: r.err }, r.status || 400);
          return json(r);
        }
      }

      /* 가족 화면의 여행 안에서 — 목록·올리기·준비물 (그 여행이 스냅샷에 있을 때만) */
      const mFamTrip = path.match(/^\/family\/([A-Za-z0-9_-]{16,64})\/trip\/([A-Za-z0-9_-]{1,64})\/(list|upload|packing)$/);
      if (mFamTrip) {
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        const fkey = mFamTrip[1], tripId = mFamTrip[2], action = mFamTrip[3];
        const rec = await readFamily(fkey);
        if (!rec) return json({ ok: false, error: '가족 공유가 종료되었거나 없는 링크입니다' }, 404);
        const trip = (rec.trips || []).find(t => t && t.id === tripId);
        if (!trip) return json({ ok: false, error: '이 여행은 가족 공유에 없습니다' }, 404);

        /* 사진 목록 */
        if (action === 'list' && request.method === 'GET') {
          const items = await listPrefix(`trips/${tripId}/`);
          const meta = await readMeta(tripId);
          return json({ ok: true, tripId: tripId, items: applyMeta(tripId, items, meta), customPlaces: meta.customPlaces });
        }

        /* 사진·영상 올리기 — 삭제는 없습니다 */
        if (action === 'upload' && request.method === 'POST') {
          const name = safeName(url.searchParams.get('name'));
          const type = typeOf(request.headers.get('Content-Type'), name);
          if (!/^(image|video)\//i.test(type)) return json({ ok: false, error: '사진·영상만 올릴 수 있습니다' }, 415);
          const res = await putFile(tripId, name, request);
          if (res.err) return json({ ok: false, error: res.err }, res.status || 400);
          return json(Object.assign({ ok: true }, res));
        }

        /* 준비물 체크·추가 — 기존 항목은 지우지 않고 합칩니다 */
        if (action === 'packing' && request.method === 'POST') {
          let body = null;
          try { body = await request.json(); } catch (e) { body = null; }
          if (!body || typeof body !== 'object') return json({ ok: false, error: 'bad body' }, 400);
          const items = Array.isArray(trip.items) ? trip.items : (trip.items = []);
          const byId = {};
          items.forEach(it => { if (it && typeof it.id === 'string') byId[it.id] = it; });
          if (Array.isArray(body.items)) {
            body.items.slice(0, 800).forEach(e => {
              if (!e || typeof e.id !== 'string') return;
              const it = byId[e.id];
              if (!it) return;
              const add = strList(e.pack, 60, 40);
              if (!add) return;
              const cur = Array.isArray(it.pack) ? it.pack.filter(x => typeof x === 'string') : [];
              add.forEach(n => { if (cur.indexOf(n) < 0) cur.push(n); });
              it.pack = cur;
            });
          }
          if (body.packExtra !== undefined) {
            const add = strList(body.packExtra, 200, 40);
            if (add) {
              const cur = Array.isArray(trip.packExtra) ? trip.packExtra.filter(x => typeof x === 'string') : [];
              add.forEach(n => { if (cur.indexOf(n) < 0) cur.push(n); });
              trip.packExtra = cur;
            }
          }
          /* 체크 — 지금 목록에 있는 이름만, 서버에 있는 기존 체크는 유지 */
          const names = [];
          items.forEach(it => (Array.isArray(it.pack) ? it.pack : []).forEach(n => { if (names.indexOf(n) < 0) names.push(n); }));
          (Array.isArray(trip.packExtra) ? trip.packExtra : []).forEach(n => { if (names.indexOf(n) < 0) names.push(n); });
          if (body.packCheck && typeof body.packCheck === 'object') {
            const chk = {};
            Object.keys(body.packCheck).slice(0, 400).forEach(k => {
              const n = String(k).trim().slice(0, 40);
              if (n && names.indexOf(n) >= 0 && body.packCheck[k]) chk[n] = true;
            });
            trip.packCheck = chk;
          }
          familyTidyChecks(trip);
          rec.packingUpdatedAt = Date.now();
          const w = await writeFamily(rec);
          if (w.err) return json({ ok: false, error: w.err }, w.status || 400);
          return json({
            ok: true,
            tripId: tripId,
            familyKey: fkey,
            updatedAt: Number(rec.updatedAt) || 0,
            packingUpdatedAt: rec.packingUpdatedAt,
            packExtra: trip.packExtra || [],
            packCheck: trip.packCheck || {},
            items: items.map(i => ({ id: i.id, pack: Array.isArray(i.pack) ? i.pack : [] })),
          });
        }

        return json({ ok: false, error: 'not found' }, 404);
      }

      /* 가족 화면에서 댓글 달기 — 가족 누구나. 장소 지정(/meta)은 관리자만이라 여기서 열지 않습니다 */
      const mFamComment = path.match(/^\/family\/([A-Za-z0-9_-]{16,64})\/trip\/([A-Za-z0-9_-]{1,64})\/comment$/);
      if (mFamComment && request.method === 'POST') {
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        const fkey = mFamComment[1], tripId = mFamComment[2];
        const rec = await readFamily(fkey);
        if (!rec) return json({ ok: false, error: '가족 공유가 종료되었거나 없는 링크입니다' }, 404);
        if (!(rec.trips || []).some(t => t && t.id === tripId)) return json({ ok: false, error: '이 여행은 가족 공유에 없습니다' }, 404);
        const body = await readBody(request);
        if (!body) return json({ ok: false, error: 'bad body' }, 400);
        const r = await addComment(tripId, body.key, body.author, body.text);
        if (r.err) return json({ ok: false, error: r.err }, r.status || 400);
        return json({ ok: true, comment: r.comment, comments: r.comments });
      }

      /* 가족 화면의 사진 보기 — key 가 그 여행 폴더 안일 때만 */
      const mFamFile = path.match(/^\/family\/([A-Za-z0-9_-]{16,64})\/trip\/([A-Za-z0-9_-]{1,64})\/file\/(.+)$/);
      if (mFamFile && request.method === 'GET') {
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        const rec = await readFamily(mFamFile[1]);
        if (!rec) return new Response('not found', { status: 404, headers: cors });
        const tripId = mFamFile[2];
        if (!(rec.trips || []).some(t => t && t.id === tripId)) return new Response('not found', { status: 404, headers: cors });
        let key = '';
        try { key = decodeURIComponent(mFamFile[3]); } catch (e) { key = mFamFile[3]; }
        if (!key.startsWith(`trips/${tripId}/`)) return json({ ok: false, error: 'bad key' }, 400);
        return sendFile(key, request);
      }

      /* ============================================================
         관리자 (앱 본체) — 토큰 필요
         ============================================================ */
      /* 장소 지정은 관리자만 — 가족·공유 링크의 /meta 는 열지 않습니다 */
      if (/^\/share\/[A-Za-z0-9_-]{16,64}\/meta$/.test(path) ||
        /^\/family\/[A-Za-z0-9_-]{16,64}\/trip\/[A-Za-z0-9_-]{1,64}\/meta$/.test(path)) {
        return json({ ok: false, error: '장소 지정은 앱에서만 할 수 있습니다' }, 404);
      }
      if (!authed) return json({ ok: false, error: 'unauthorized' }, 401);
      if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);

      /* --- 장소 지정·이름 일괄 변경 (관리자 전용) --- */
      if (path === '/meta' && request.method === 'POST') {
        const trip = safeTrip(url.searchParams.get('trip'));
        const body = await readBody(request);
        if (!body) return json({ ok: false, error: 'bad body' }, 400);
        const r = await setPlaces(trip, body);
        if (r.err) return json({ ok: false, error: r.err }, r.status || 400);
        return json({ ok: true, keys: r.keys, place: r.place, uploader: r.uploader, customPlaces: r.customPlaces || [] });
      }

      /* --- 댓글 (관리자) --- */
      if (path === '/comment' && request.method === 'POST') {
        const trip = safeTrip(url.searchParams.get('trip'));
        const body = await readBody(request);
        if (!body) return json({ ok: false, error: 'bad body' }, 400);
        const r = await addComment(trip, body.key, body.author, body.text);
        if (r.err) return json({ ok: false, error: r.err }, r.status || 400);
        return json({ ok: true, comment: r.comment, comments: r.comments });
      }
      if (path === '/comment' && request.method === 'DELETE') {
        const trip = safeTrip(url.searchParams.get('trip'));
        const r = await delComment(trip, url.searchParams.get('key'), url.searchParams.get('id'));
        if (r.err) return json({ ok: false, error: r.err }, r.status || 400);
        return json({ ok: true, comments: r.comments });
      }

      /* --- 목록 --- */
      if (path === '/list' && request.method === 'GET') {
        const trip = safeTrip(url.searchParams.get('trip'));
        const meta = await readMeta(trip);
        return json({ ok: true, items: applyMeta(trip, await listPrefix(`trips/${trip}/`), meta), customPlaces: meta.customPlaces });
      }

      /* --- 업로드 --- */
      if (path === '/upload' && request.method === 'POST') {
        const trip = safeTrip(url.searchParams.get('trip'));
        const res = await putFile(trip, safeName(url.searchParams.get('name')), request);
        if (res.err) return json({ ok: false, error: res.err }, res.status || 400);
        return json(Object.assign({ ok: true }, res));
      }

      /* --- 🎬 큰 동영상 — 멀티파트 업로드 (init → part×N → complete) --- */
      if (path === '/upload/init' && request.method === 'POST') {
        const trip = safeTrip(url.searchParams.get('trip'));
        const r = await mpInit(trip, request);
        if (r.err) return json({ ok: false, error: r.err }, r.status || 400);
        return json(r);
      }
      if (path === '/upload/part' && (request.method === 'PUT' || request.method === 'POST')) {
        const r = await mpPart(url.searchParams.get('key') || '', url.searchParams.get('uploadId') || '', url.searchParams.get('part'), request);
        if (r.err) return json({ ok: false, error: r.err }, r.status || 400);
        return json(r);
      }
      if (path === '/upload/complete' && request.method === 'POST') {
        const body = await readBody(request);
        if (!body) return json({ ok: false, error: 'bad body' }, 400);
        const r = await mpComplete(body);
        if (r.err) return json({ ok: false, error: r.err }, r.status || 400);
        return json(r);
      }

      /* --- 파일 보기 --- */
      if (path.startsWith('/file/') && request.method === 'GET') {
        const key = decodeURIComponent(path.slice('/file/'.length));
        if (!key.startsWith('trips/')) return json({ ok: false, error: 'bad key' }, 400);
        return sendFile(key, request);
      }

      /* --- 삭제 (관리자만) — 사진(trips/…)과 메타(meta/…)를 지울 수 있습니다 --- */
      if ((path === '/object' || path === '/delete') && (request.method === 'DELETE' || request.method === 'POST')) {
        const key = url.searchParams.get('key') || '';
        if (!key.startsWith('trips/') && !key.startsWith('meta/')) return json({ ok: false, error: 'bad key' }, 400);
        await env.BUCKET.delete(key);
        return json({ ok: true, key });
      }

      return json({ ok: false, error: 'not found' }, 404);
    } catch (e) {
      return json({ ok: false, error: String(e && e.message || e) }, 500);
    }
  },
};
