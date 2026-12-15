'use strict';
/* =========================================================================
   여행 갤러리 — Cloudflare R2 Worker 업로드/조회/삭제 + 이 기기(IndexedDB) 미리보기
   Worker: worker/travel-r2-worker.js
   ========================================================================= */
(function () {
  const T = () => window.__travel;
  const G = { cache: {}, loading: {}, urls: {}, status: '', viewer: null, pending: 0, sharing: false, places: {}, ui: {}, who: '', pushOn: false, pickAfter: null, batch: {},
    /* ☑ 사진 고르기 — 관리자 잠금해제 상태면 늘 쓸 수 있습니다. ids 는 지금 고른 사진 id */
    sel: { ids: {} },
    /* 🗂 장소 고르기 — 장소 분류 체크박스로 고른 이름들(2곳 이상이면 병합) */
    placeSel: {} };
  /* 📷 등록자 — 가족 네 사람. 댓글 이름과 같은 localStorage(travel.gal.author)를 함께 씁니다 */
  const WHO = ['아빠', '엄마', '선우', '은우'];
  const WHO_CLS = { '아빠': 'dad', '엄마': 'mom', '선우': 'one', '은우': 'two' };
  function whoClass(n) { return WHO_CLS[n] || 'etc'; }
  function whoOf(p) { return String((p && p.uploader) || '').trim(); }
  function myName() { return String(authorName() || '').trim(); }
  function whoCounts(photos) {
    const c = {};
    WHO.forEach(n => { c[n] = 0; });
    (photos || []).forEach(p => { const u = whoOf(p); if (u && c[u] != null) c[u]++; });
    return c;
  }
  function whoFilter(photos) {
    if (!G.who) return photos || [];
    return (photos || []).filter(p => whoOf(p) === G.who);
  }
  function uploaderQuery() {
    const n = myName();
    return n ? '&uploader=' + encodeURIComponent(n) : '';
  }

  function cfg() { return T().GAL; }
  /* 🔗 가족 공유 링크로 열었을 때 — 토큰 없이 shareId 로만 오갑니다 */
  function shared() { const S = T().SHARE; return !!(S && S.id && S.worker); }
  /* 👨‍👩‍👧‍👦 가족 전체 공유 링크로 열었을 때 — 토큰 없이 familyKey 로만 */
  function fam() { const F = T().FAM; return !!(F && F.key && F.worker); }
  /* 손님 모드(공유·가족 공유)에서는 사진 삭제가 없습니다 */
  function guest() { return shared() || fam(); }
  /* 🔒 상단 자물쇠(🔒 탭 줄 맨 오른쪽)가 풀린 동안에만 갤러리의 편집 버튼을 그립니다.
     잠금 상태에서는 사진 보기·올리기(＋ 사진 추가·🎬)·공유·댓글만 되고,
     장소 이름 수정(✏️)·장소 삭제(🗑)·사진별 삭제(×)·장소 지정(📍)·＋ 장소 는 화면에 없습니다.
     가족·공유 화면도 편집 없음(같은 false). */
  function editOn() {
    const S = T();
    if (!S || guest()) return false;
    return typeof S.lockOpen === 'function' ? !!S.lockOpen('gallery') : true;
  }
  function lockedToast() { toast('🔒 잠금 상태입니다 — 탭 줄 오른쪽 자물쇠(🔒)를 누르면 편집할 수 있습니다', { ms: 3400 }); }
  function sid() { return T().SHARE.id; }
  function fkey() { return T().FAM.key; }
  function trip() { const s = T(); return s.ST.trips.find(t => t.id === s.UI.tripId) || null; }
  function esc2(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function toast(msg, opt) {
    const host = document.getElementById('toasts');
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = '<span>' + esc2(msg) + '</span>';
    host.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .2s'; setTimeout(() => el.remove(), 220); }, (opt && opt.ms) || 3000);
  }
  function base() {
    const S = T().SHARE, F = T().FAM;
    return String((S && S.id && S.worker) ? S.worker : (F && F.key && F.worker) ? F.worker : (cfg().url || '')).replace(/\/+$/, '');
  }
  function on() { return !!base(); }
  function encKey(key) { return String(key).split('/').map(encodeURIComponent).join('/'); }
  function listUrl(tripId) {
    if (fam()) return base() + '/family/' + encodeURIComponent(fkey()) + '/trip/' + encodeURIComponent(tripId) + '/list';
    return shared() ? base() + '/share/' + encodeURIComponent(sid()) + '/list'
      : base() + '/list?trip=' + encodeURIComponent(tripId);
  }
  function upBase(tripId) {
    if (fam()) return base() + '/family/' + encodeURIComponent(fkey()) + '/trip/' + encodeURIComponent(tripId) + '/upload';
    return shared() ? base() + '/share/' + encodeURIComponent(sid()) + '/upload'
      : base() + '/upload';
  }
  function uploadUrl(tripId, name) {
    return upBase(tripId) + (fam() || shared() ? '?name=' : '?trip=' + encodeURIComponent(tripId) + '&name=') + encodeURIComponent(name);
  }
  /* 멀티파트(큰 동영상) — /upload/init · /upload/part · /upload/complete */
  function mpUrl(tripId, step, extra) {
    const q = [];
    if (!fam() && !shared()) q.push('trip=' + encodeURIComponent(tripId));
    return upBase(tripId) + '/' + step + '?' + q.concat(extra || []).join('&');
  }
  function geoQuery(geo) {
    if (!geo) return '';
    let q = '';
    if (typeof geo.lat === 'number' && typeof geo.lng === 'number') q += '&lat=' + geo.lat + '&lng=' + geo.lng;
    if (geo.place) q += '&place=' + encodeURIComponent(geo.place);
    if (geo.takenAt) q += '&takenAt=' + encodeURIComponent(geo.takenAt);
    return q;
  }
  function fileUrl(tripId, key) {
    if (fam()) return base() + '/family/' + encodeURIComponent(fkey()) + '/trip/' + encodeURIComponent(tripId) + '/file/' + encKey(key);
    return shared() ? base() + '/sharesub/' + encodeURIComponent(sid()) + '/file/' + encKey(key)
      : base() + '/file/' + encKey(key) + '?token=' + encodeURIComponent(cfg().token || '');
  }
  function authHeaders() { return guest() ? {} : { Authorization: 'Bearer ' + (cfg().token || '') }; }
  /* 💬 댓글 — 가족·공유 링크에서는 각자의 경로로, 앱에서는 관리자 토큰 경로로 */
  function commentUrl(tripId) {
    if (fam()) return base() + '/family/' + encodeURIComponent(fkey()) + '/trip/' + encodeURIComponent(tripId) + '/comment';
    return shared() ? base() + '/share/' + encodeURIComponent(sid()) + '/comment'
      : base() + '/comment?trip=' + encodeURIComponent(tripId);
  }
  /* 📍 장소 지정 — 관리자(앱)만. 가족·공유 링크에는 이 경로를 쓰지 않습니다 */
  function metaUrl(tripId) { return base() + '/meta?trip=' + encodeURIComponent(tripId); }
  /* 업로드 응답 — 실패하면 HTTP 상태와 서버 안내를 함께 돌려줍니다 */
  async function jsonOf(r) {
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    if (!r.ok || !j || j.ok === false) {
      const why = String((j && j.error) || ('HTTP ' + r.status));
      throw new Error(/HTTP\s*\d/.test(why) ? why : (why + ' (HTTP ' + r.status + ')'));
    }
    return j;
  }
  async function postJson(url, body, method) {
    const r = await fetch(url, {
      method: method || 'POST',
      headers: Object.assign(authHeaders(), { 'Content-Type': 'application/json' }),
      body: body == null ? undefined : JSON.stringify(body),
    });
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    if (!r.ok || !j || j.ok === false) throw new Error((j && j.error) || ('HTTP ' + r.status));
    return j;
  }
  function isVideo(p) { return /^video\//.test(p.type || '') || /\.(mp4|mov|m4v|webm|avi|mkv|3gp)$/i.test(p.name || ''); }
  /* ➕ 한 버튼으로 사진·영상을 함께 고르므로, 폰이 type 을 비워 보낼 때 확장자로 MIME 을 보정합니다 */
  const EXT_MIME = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
    heic: 'image/heic', heif: 'image/heif', avif: 'image/avif',
    mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm',
    '3gp': 'video/3gpp', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
  };
  function mimeOf(file) {
    let t = String((file && file.type) || '').toLowerCase().split(';')[0].trim();
    if (/^(image|video)\//.test(t)) return t;
    const e = (String((file && file.name) || '').match(/\.([a-z0-9]+)$/i) || [, ''])[1].toLowerCase();
    return EXT_MIME[e] || t || 'application/octet-stream';
  }
  /* 🎬 이 크기를 넘는 파일은 R2 멀티파트로 8MB 씩 나눠 올립니다(Worker 메모리·요청 한도 회피) */
  const MP_MIN = 8 * 1024 * 1024;
  /* 영상에 GPS 가 없을 때 — 촬영·업로드 시각이 이만큼 가까운 사진의 장소로 함께 묶습니다 */
  const NEAR_TIME_MS = 2 * 60 * 60 * 1000;
  /* 공유할 파일의 확장자 — 받아 온 Blob 의 Content-Type 을 우선합니다 */
  function extFor(type) {
    return ({
      'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
      'image/heic': 'heic', 'image/heif': 'heif', 'image/avif': 'avif', 'image/svg+xml': 'svg',
      'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-m4v': 'm4v',
    }[String(type || '').toLowerCase()] || '');
  }
  function fmtSize(n) { if (!n) return ''; return n > 1048576 ? (n / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB'; }

  /* ======================= 📍 장소(위치) =======================
     올릴 때 사진 원본(EXIF)의 GPS 를 읽어 장소 이름을 붙이고, 갤러리는 그 장소별로
     사진 패널을 나눕니다. 위치가 없는 사진·영상은 「📍 위치 미분류」로 모읍니다. */
  const NO_PLACE = '위치 미분류';
  /* 5장 미만인 장소들은 개별 패널 대신 「기타 일정」 패널 하나로 묶습니다.
     5장을 넘기면 다음 렌더부터 그 장소만 독립 패널로 빠져나옵니다. */
  const MISC_PLACE = '기타 일정';
  const MISC_MIN = 5;
  const NEAR_M = 400;                    /* 같은 여행에서 이미 붙인 장소를 재사용하는 거리 */
  /* 「위치 미분류」·「기타 일정」은 화면이 만드는 묶음 이름 — 장소 이름으로는 쓸 수 없습니다 */
  function reservedPlace(n) { return n === NO_PLACE || n === MISC_PLACE; }

  function placeOf(p) { return String((p && p.place) || '').trim() || NO_PLACE; }
  function haversine(aLat, aLng, bLat, bLng) {
    const R = 6371000, rad = d => d * Math.PI / 180;
    const dLat = rad(bLat - aLat), dLng = rad(bLng - aLng);
    const s = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  /* 이미 같은 여행에서 위치를 아는 사진들의 장소 중 400m 안의 것을 먼저 씁니다 */
  function nearPlace(tripId, lat, lng) {
    const list = G.cache[tripId] || [];
    let best = '', bd = NEAR_M + 1;
    list.forEach(p => {
      if (typeof p.lat !== 'number' || typeof p.lng !== 'number' || !p.place) return;
      const d = haversine(lat, lng, p.lat, p.lng);
      if (d < bd) { bd = d; best = p.place; }
    });
    return best;
  }
  /* OpenStreetMap Nominatim 역지오코딩 — 2.5초 안에 답이 없으면 장소 없이 올립니다 */
  async function revGeo(lat, lng) {
    let ctl = null, to = null;
    try {
      ctl = new AbortController();
      to = setTimeout(() => { try { ctl.abort(); } catch (e) { } }, 2500);
      const r = await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=' + lat + '&lon=' + lng + '&accept-language=ko',
        { signal: ctl.signal, headers: { 'Accept': 'application/json' } });
      clearTimeout(to); to = null;
      if (!r.ok) return '';
      const j = await r.json();
      const a = (j && j.address) || {};
      /* 건물·관광지·식당 같은 짧은 이름을 먼저, 없으면 도로·동네 순서 */
      const short = a.tourism || a.amenity || a.shop || a.leisure || a.building || a.road || a.neighbourhood || a.suburb || a.village || a.town || a.city || a.county;
      const nm = j && j.name && !/^[\d\s-]+$/.test(String(j.name)) ? String(j.name) : '';
      const first = String((j && j.display_name) || '').split(',')[0];
      return String(nm || short || first || '').trim().slice(0, 60);
    } catch (e) {
      if (to) clearTimeout(to);
      return '';
    }
  }

  /* ---------------- EXIF (GPS·촬영시각) — 순수 JS, 원본 앞 128KB 만 읽습니다 ---------------- */
  function parseExif(buf) {
    try {
      const dv = new DataView(buf);
      if (dv.byteLength < 4 || dv.getUint16(0) !== 0xFFD8) return null;
      let off = 2;
      while (off + 4 <= dv.byteLength) {
        if (dv.getUint8(off) !== 0xFF) { off++; continue; }
        const marker = dv.getUint8(off + 1);
        if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { off += 2; continue; }
        if (marker === 0xDA || marker === 0xD9) break;         /* 이미지 데이터 시작 — EXIF 는 그 앞에만 */
        const len = dv.getUint16(off + 2);
        if (len < 2) break;
        if (marker === 0xE1 && off + 4 + 6 <= dv.byteLength) {
          const s = off + 4;
          if (dv.getUint32(s) === 0x45786966 && dv.getUint16(s + 4) === 0) {
            return parseTiff(dv, s + 6, Math.min(off + 2 + len, dv.byteLength));
          }
        }
        off += 2 + len;
      }
      return null;
    } catch (e) { return null; }
  }
  function parseTiff(dv, base, end) {
    const bo = dv.getUint16(base);
    if (bo !== 0x4949 && bo !== 0x4D4D) return null;
    const le = bo === 0x4949;
    const u16 = o => dv.getUint16(o, le), u32 = o => dv.getUint32(o, le);
    if (u16(base + 2) !== 0x2A) return null;
    const ifd = (ptr) => {
      const tags = {};
      if (!ptr || ptr + 2 > end) return tags;
      const n = u16(ptr);
      for (let i = 0; i < n; i++) {
        const e = ptr + 2 + i * 12;
        if (e + 12 > end) break;
        const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
        const size = ({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 }[type] || 1) * count;
        const vo = size <= 4 ? e + 8 : base + u32(e + 8);
        if (vo < 0 || vo + size > end) continue;
        const val = () => {
          if (type === 2) { let s = ''; for (let k = 0; k < count; k++) { const c = dv.getUint8(vo + k); if (!c) break; s += String.fromCharCode(c); } return s; }
          if (type === 1 || type === 7) return count === 1 ? dv.getUint8(vo) : Array.from({ length: count }, (_, k) => dv.getUint8(vo + k));
          if (type === 3) return count === 1 ? u16(vo) : Array.from({ length: count }, (_, k) => u16(vo + k * 2));
          if (type === 4) return count === 1 ? u32(vo) : Array.from({ length: count }, (_, k) => u32(vo + k * 4));
          if (type === 5 || type === 10) {
            const one = o => (type === 5 ? u32(o) / (u32(o + 4) || 1) : dv.getInt32(o, le) / (dv.getInt32(o + 4, le) || 1));
            return count === 1 ? one(vo) : Array.from({ length: count }, (_, k) => one(vo + k * 8));
          }
          return null;
        };
        tags[tag] = val();
      }
      return tags;
    };
    const t0 = ifd(base + u32(base + 4));
    const ex = t0[0x8769] ? ifd(base + t0[0x8769]) : {};
    const gp = t0[0x8825] ? ifd(base + t0[0x8825]) : {};
    const out = {};
    const dms = a => Array.isArray(a) && a.length >= 3 ? (Number(a[0]) || 0) + (Number(a[1]) || 0) / 60 + (Number(a[2]) || 0) / 3600 : null;
    const lat = dms(gp[2]), lng = dms(gp[4]);
    if (lat != null && lng != null && isFinite(lat) && isFinite(lng)) {
      out.lat = Math.round(lat * 1e6) / 1e6 * (String(gp[1] || 'N').toUpperCase() === 'S' ? -1 : 1);
      out.lng = Math.round(lng * 1e6) / 1e6 * (String(gp[3] || 'E').toUpperCase() === 'W' ? -1 : 1);
    }
    const dt = ex[0x9003] || t0[0x0132];
    if (typeof dt === 'string') {
      const m = dt.match(/^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
      if (m) out.takenAt = m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + m[6];
    }
    return (out.lat != null || out.takenAt) ? out : null;
  }
  /* 압축(캔버스) 전에 원본에서 읽어야 합니다 — 캔버스를 거치면 EXIF 가 사라집니다 */
  async function readExif(file) {
    try {
      if (!/^image\//i.test(file.type || '') && !/\.jpe?g$/i.test(file.name || '')) return null;
      const buf = await file.slice(0, 131072).arrayBuffer();
      return parseExif(buf);
    } catch (e) { return null; }
  }

  /* ---------------- 🎬 동영상 GPS(MP4/MOV 의 ©xyz · ISO 6709) --------------
     아이폰 MOV·안드로이드 MP4 는 moov 안 udta 에 위치를 넣기도 합니다. 파일 앞·뒤 512KB 만 훑어
     `©xyz` 표시 뒤의 `+37.2204+128.8166/` 같은 ISO 6709 문자열을 찾습니다. */
  function findIso6709(buf) {
    try {
      const u = new Uint8Array(buf), n = u.length;
      for (let i = 0; i + 4 < n; i++) {
        if (!(u[i] === 0xA9 && u[i + 1] === 0x78 && u[i + 2] === 0x79 && u[i + 3] === 0x7A)) continue;
        let s = '';
        for (let k = i + 4; k < Math.min(n, i + 68); k++) s += String.fromCharCode(u[k]);
        const m = s.match(/([+-]\d{1,3}(?:\.\d+)?)([+-]\d{1,3}(?:\.\d+)?)/);
        if (!m) continue;
        const lat = Number(m[1]), lng = Number(m[2]);
        if (isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
          && !(Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6)) return { lat: lat, lng: lng };
      }
      return null;
    } catch (e) { return null; }
  }
  async function readVideoGeo(file) {
    try {
      if (!/^video\//i.test(mimeOf(file))) return null;
      const size = Number(file.size) || 0;
      const head = Math.min(size, 512 * 1024);
      let hit = findIso6709(await file.slice(0, head).arrayBuffer());
      if (!hit && size > head) {
        const tail = Math.min(size - head, 512 * 1024);
        hit = findIso6709(await file.slice(size - tail).arrayBuffer());
      }
      return hit;
    } catch (e) { return null; }
  }
  /* 영상 기준 시각 — 파일 수정 시각(폰에서 찍은 시각) */
  function videoStamp(f) { const t = Number(f && f.lastModified); return isFinite(t) && t > 0 ? t : Date.now(); }
  /* 사진 기준 시각 — 촬영시각(takenAt) → 업로드 시각 */
  function photoStamp(p) {
    const t = Date.parse(String((p && p.takenAt) || ''));
    if (isFinite(t) && t > 0) return t;
    const c = p && p.created;
    if (typeof c === 'number' && c > 0) return c;
    const d = Date.parse(String(c || ''));
    return isFinite(d) ? d : 0;
  }
  /* 사진 기준 시각(올릴 때) — EXIF 촬영시각, 없으면 파일 수정 시각(폰에서 찍은 시각) */
  function photoFileStamp(takenAt, f) {
    const t = Date.parse(String(takenAt || ''));
    if (isFinite(t) && t > 0) return t;
    const m = Number(f && f.lastModified);
    return isFinite(m) && m > 0 ? m : 0;
  }
  /* ±win 안에서 시각이 가장 가까운, 장소가 있는 사진의 장소 — 사진·영상이 「위치 미분류」로 따로 떨어지지 않게 */
  function nearTimePlace(tripId, ts, win) {
    if (!isFinite(ts) || ts <= 0) return '';
    let best = '', bd = win + 1;
    const scan = list => (list || []).forEach(p => {
      if (!p.place) return;
      const t = photoStamp(p);
      if (!t) return;
      const d = Math.abs(t - ts);
      if (d <= win && d < bd) { bd = d; best = p.place; }
    });
    scan(G.cache[tripId]);
    scan(G.batch[tripId]);          /* 같은 배치에서 방금 올린 사진 — 목록을 다시 읽기 전이라 따로 기억 */
    return best;
  }
  /* 같은 배치(한 번에 고른 여러 장) 안의 매칭 — 사진 73장을 한 번에 올리면 G.cache 는 다 올린 뒤에야
     새로 읽히므로, 그 전에 올린 사진의 장소·시각을 여기에 모아 nearTimePlace 가 함께 보게 합니다.
     화면 목록(G.cache)에는 넣지 않습니다 — load() 가 덮어쓸 필요 없이 배치가 끝나면 지웁니다. */
  function batchAdd(tripId, geo, stamp) {
    if (!geo || !geo.place) return;
    const b = G.batch[tripId] || (G.batch[tripId] = []);
    b.push({ place: geo.place, takenAt: String(geo.takenAt || ''), created: stamp || 0 });
  }
  function batchClear(tripId) { if (G.batch) delete G.batch[tripId]; }

  /* ---------------- IndexedDB (로컬 미리보기) ---------------- */
  function idb() {
    return new Promise((res, rej) => {
      const rq = indexedDB.open('travel-gallery', 1);
      rq.onupgradeneeded = () => { const db = rq.result; if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' }); };
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    });
  }
  async function idbAll(tripId) {
    const db = await idb();
    return new Promise((res, rej) => {
      const rq = db.transaction('photos', 'readonly').objectStore('photos').getAll();
      rq.onsuccess = () => res(rq.result.filter(x => x.tripId === tripId).sort((a, b) => a.created - b.created));
      rq.onerror = () => rej(rq.error);
    });
  }
  async function idbPut(rec) {
    const db = await idb();
    return new Promise((res, rej) => {
      const rq = db.transaction('photos', 'readwrite').objectStore('photos').put(rec);
      rq.onsuccess = () => res(rec); rq.onerror = () => rej(rq.error);
    });
  }
  async function idbDel(id) {
    const db = await idb();
    return new Promise((res, rej) => {
      const rq = db.transaction('photos', 'readwrite').objectStore('photos').delete(id);
      rq.onsuccess = () => res(); rq.onerror = () => rej(rq.error);
    });
  }
  async function idbGet(id) {
    const db = await idb();
    return new Promise((res, rej) => {
      const rq = db.transaction('photos', 'readonly').objectStore('photos').get(id);
      rq.onsuccess = () => res(rq.result || null); rq.onerror = () => rej(rq.error);
    });
  }

  /* ---------------- 목록 ---------------- */
  async function load(tripId) {
    if (G.loading[tripId]) return;
    G.loading[tripId] = true;
    try {
      if (on()) {
        const r = await fetch(listUrl(tripId), { headers: authHeaders(), cache: 'no-store' });
        if (!r.ok) throw new Error('목록을 읽지 못했습니다 (HTTP ' + r.status + ')');
        const j = await r.json();
        /* 사진이 아직 없어도 미리 만들어 둔 장소 패널 */
        G.places[tripId] = Array.isArray(j.customPlaces) ? j.customPlaces.slice(0, 200) : [];
        G.cache[tripId] = (j.items || []).map(x => ({
          id: x.key, key: x.key, name: x.name || String(x.key).split('/').pop(), size: x.size, type: x.type,
          created: x.uploaded || 0, src: fileUrl(tripId, x.key),
          place: String(x.place || ''), lat: typeof x.lat === 'number' ? x.lat : null, lng: typeof x.lng === 'number' ? x.lng : null,
          takenAt: String(x.takenAt || ''), comments: Array.isArray(x.comments) ? x.comments : [],
          uploader: String(x.uploader || ''),
        }));
      } else {
        const rows = await idbAll(tripId);
        G.places[tripId] = localPlacesAll()[tripId] || [];
        G.cache[tripId] = rows.map(p => {
          if (!G.urls[p.id]) G.urls[p.id] = URL.createObjectURL(p.blob);
          return {
            id: p.id, name: p.name, size: p.blob.size, type: p.type, created: p.created, src: G.urls[p.id],
            place: String(p.place || ''), lat: typeof p.lat === 'number' ? p.lat : null, lng: typeof p.lng === 'number' ? p.lng : null,
            takenAt: String(p.takenAt || ''), comments: Array.isArray(p.comments) ? p.comments : [],
            uploader: String(p.uploader || ''),
          };
        });
      }
      G.status = '';
    } catch (e) {
      G.status = '사진 목록을 불러오지 못했습니다: ' + e.message;
      G.cache[tripId] = G.cache[tripId] || [];
    } finally {
      G.loading[tripId] = false;
      repaint();
    }
  }
  function repaint() { try { T().rerender(); } catch (e) { } }

  /* ---------------- 이미지 압축 (긴 변 2000px) ---------------- */
  function compress(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const MAX = 2000;
          let w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
          const scale = Math.min(1, MAX / Math.max(w, h));
          w = Math.max(1, Math.round(w * scale)); h = Math.max(1, Math.round(h * scale));
          const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
          const ctx = cv.getContext('2d');
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, w, h);
          const to = (type, q) => new Promise(r => { try { cv.toBlob(b => r(b), type, q); } catch (e) { r(null); } });
          (async () => {
            const jpg = await to('image/jpeg', 0.86);
            let webp = await to('image/webp', 0.84);
            let out = jpg, ext = 'jpg';
            if (webp && jpg && webp.size < jpg.size) { out = webp; ext = 'webp'; }
            if (!out) { URL.revokeObjectURL(url); rej(new Error('압축 실패')); return; }
            URL.revokeObjectURL(url);
            res({ blob: out, ext: ext, w: w, h: h });
          })();
        } catch (e) { URL.revokeObjectURL(url); rej(e); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('이미지를 읽지 못했습니다')); };
      img.src = url;
    });
  }

  /* ---------------- 업로드 ---------------- */
  function setStatus(msg) {
    G.status = msg;
    const el = document.getElementById('galStatus');
    if (el) el.textContent = msg;
    /* 뷰어를 열어 둔 채 사진을 올릴 때도 진행 상황이 보이게 */
    const vs = document.querySelector('#layer .viewer .vstat');
    if (vs) { vs.textContent = msg; vs.style.display = msg ? '' : 'none'; }
    const ad = document.querySelector('#layer .viewer .vadd');
    if (ad) ad.classList.toggle('busy', !!msg);
  }
  /* 작은 파일 — 한 번에 PUT (Worker 가 body 스트림을 R2 에 그대로 넘깁니다) */
  async function putSingle(tripId, name, blob, mime, geo) {
    const r = await fetch(uploadUrl(tripId, name) + geoQuery(geo) + uploaderQuery(), {
      method: 'POST', headers: Object.assign(authHeaders(), { 'Content-Type': mime }), body: blob,
    });
    return jsonOf(r);
  }
  /* 큰 동영상 — 8MB 씩 나눠 올리고 R2 에서 합칩니다(init → part×N → complete) */
  async function putMultipart(tripId, name, blob, mime, geo) {
    const j0 = await jsonOf(await fetch(
      mpUrl(tripId, 'init', ['name=' + encodeURIComponent(name), 'type=' + encodeURIComponent(mime)]) + geoQuery(geo) + uploaderQuery(),
      { method: 'POST', headers: authHeaders() }));
    const key = String(j0.key || ''), uploadId = String(j0.uploadId || '');
    if (!key || !uploadId) throw new Error('멀티파트 업로드를 시작하지 못했습니다');
    const chunk = Math.max(1024 * 1024, Number(j0.chunk) || MP_MIN);
    const parts = [];
    for (let off = 0, i = 1; off < blob.size; off += chunk, i++) {
      setStatus('올리는 중… ' + name + ' · ' + Math.min(99, Math.round(off / Math.max(1, blob.size) * 100)) + '%');
      const j = await jsonOf(await fetch(mpUrl(tripId, 'part', ['key=' + encodeURIComponent(key), 'uploadId=' + encodeURIComponent(uploadId), 'part=' + i]), {
        method: 'POST', headers: Object.assign(authHeaders(), { 'Content-Type': mime }),
        body: blob.slice(off, Math.min(blob.size, off + chunk)),
      }));
      parts.push({ partNumber: j.partNumber || i, etag: j.etag });
    }
    return jsonOf(await fetch(mpUrl(tripId, 'complete'), {
      method: 'POST', headers: Object.assign(authHeaders(), { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ key: key, uploadId: uploadId, parts: parts, uploader: myName() }),
    }));
  }
  async function addFiles(fileList) {
    const t = trip(); if (!t) return;
    const files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    let n = 0, fail = 0, firstErr = '';
    batchClear(t.id);
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      setStatus('올리는 중… ' + (i + 1) + ' / ' + files.length + ' · ' + (f.name || ''));
      try {
        let blob = f, mime = mimeOf(f), name = f.name || ('photo' + Date.now());
        /* 🎞️ GIF 는 캔버스로 다시 그리면 첫 장면만 남아 멈춘 그림(jpg/webp)이 되므로
           압축하지 않고 원본 그대로(image/gif · .gif) 올립니다. 그래야 움직이는 그림이 그대로 남습니다. */
        const gif = /^image\/gif$/i.test(mime) || (/\.gif$/i.test(String(f.name || '')) && !/^video\//i.test(mime));
        if (gif) mime = 'image/gif';
        const img = /^image\//i.test(mime) && !/svg/i.test(mime);
        const vid = /^video\//i.test(mime);
        if (!img && !vid) throw new Error('사진·영상 파일이 아닙니다 (' + (mime || '형식 없음') + ')');
        let geo = null, stamp = 0;
        if (img) {
          /* ① 압축 전에 원본 EXIF 의 GPS·촬영시각을 먼저 읽습니다 (캔버스를 거치면 사라짐) */
          const ex = await readExif(f);
          /* 0,0 은 위치 정보가 없는 사진 — 0,0 을 저장하지 않습니다 */
          const hasGeo = !!ex && typeof ex.lat === 'number' && typeof ex.lng === 'number'
            && !(Math.abs(ex.lat) < 1e-6 && Math.abs(ex.lng) < 1e-6);
          const exTakenAt = String((ex && ex.takenAt) || '');
          stamp = photoFileStamp(exTakenAt, f);    /* 촬영시각 → 파일 수정 시각 */
          if (hasGeo) {
            geo = { lat: ex.lat, lng: ex.lng, takenAt: exTakenAt, place: '' };
            geo.place = nearPlace(t.id, geo.lat, geo.lng) || await revGeo(geo.lat, geo.lng);
          } else {
            /* ② GPS 가 빠진 사진(안드로이드 포토피커 등) — 촬영시각 ±2시간 안의 사진 장소로 함께 묶습니다.
                  촬영시각이 없으면 파일 수정 시각으로 봅니다. */
            const np = stamp ? nearTimePlace(t.id, stamp, NEAR_TIME_MS) : '';
            if (np) geo = { lat: null, lng: null, takenAt: exTakenAt, place: np };
            else if (exTakenAt) geo = { lat: null, lng: null, takenAt: exTakenAt, place: '' };   /* 촬영시각만 */
          }
          if (gif) {
            /* 🎞️ 원본 GIF 그대로 — 움직임을 살리고 확장자도 .gif 로 */
            blob = f;
            mime = 'image/gif';
            if (!/\.gif$/i.test(name)) name = name.replace(/\.[^.]+$/, '') + '.gif';
          } else {
            const c = await compress(f);
            blob = c.blob;
            mime = c.ext === 'webp' ? 'image/webp' : 'image/jpeg';
            name = name.replace(/\.[^.]+$/, '') + '.' + c.ext;
          }
        } else {
          /* ② 동영상 — 파일 안 GPS(©xyz), 없으면 촬영 시각이 가까운 사진의 장소로 함께 묶습니다 */
          const g = await readVideoGeo(f);
          stamp = videoStamp(f);
          if (g) {
            geo = { lat: g.lat, lng: g.lng, takenAt: '', place: '' };
            geo.place = nearPlace(t.id, geo.lat, geo.lng) || await revGeo(geo.lat, geo.lng);
          } else {
            const np = nearTimePlace(t.id, stamp, NEAR_TIME_MS);
            if (np) geo = { lat: null, lng: null, takenAt: '', place: np };
          }
        }
        if (on()) {
          if (blob.size > MP_MIN) await putMultipart(t.id, name, blob, mime, geo);
          else {
            try { await putSingle(t.id, name, blob, mime, geo); }
            catch (e) {
              /* 한 번에 보내다 한도(413·메모리)에 걸리면 나눠서 다시 */
              if (/413|1102|too large|너무 큽|memory|out of/i.test(String((e && e.message) || e))) await putMultipart(t.id, name, blob, mime, geo);
              else throw e;
            }
          }
        } else {
          await idbPut({
            id: 'p' + Date.now() + Math.random().toString(36).slice(2, 6), tripId: t.id, name: name, type: mime, blob: blob,
            created: Date.now(), place: geo ? (geo.place || '') : '', lat: geo ? geo.lat : null, lng: geo ? geo.lng : null,
            takenAt: geo ? geo.takenAt : '', comments: [], uploader: myName(),
          });
        }
        /* 이번 배치에서 뒤에 오는 사진·영상도 이 장소를 찾을 수 있게 */
        batchAdd(t.id, geo, stamp);
        n++;
      } catch (e) {
        fail++;
        if (!firstErr) firstErr = ((f && f.name) ? f.name + ' — ' : '') + String((e && e.message) || e);
        console.warn('[gallery] upload failed', f && f.name, e);
      }
    }
    batchClear(t.id);
    G.cache[t.id] = null; delete G.cache[t.id];
    await load(t.id);
    setStatus('');
    /* 📷 한 번에 여러 장을 올려도 알림은 1번 — 가족 기기로 (올린 기기는 빼고) */
    if (n) notifyNewPhotos(t.id, t.title, n);
    /* 뷰어를 열어 둔 채 올렸으면 그 자리에서 목록을 따라오게 — 지금 보던 사진은 유지하고 장 수만 갱신 */
    if (G.viewer && G.viewer.trip.id === t.id) {
      const ps = G.cache[t.id] || [];
      if (!ps.length) closeViewer();
      else { G.viewer.idx = Math.max(0, Math.min(G.viewer.idx, ps.length - 1)); drawViewer(0); }
    }
    repaint();
    if (fail) {
      const msg = n ? (n + '개 올림 · ' + fail + '개 실패 — ' + firstErr) : (fail + '개 올리지 못했습니다 — ' + firstErr);
      toast(msg, { ms: 6000 });
    } else {
      toast(n + '개 올렸습니다', { ms: 2600 });
    }
  }

  /* ---------------- 장소별 패널·썸네일 ---------------- */
  function groupPhotos(photos) {
    const map = new Map();
    photos.forEach(p => {
      const k = placeOf(p);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(p);
    });
    return Array.from(map.entries()).map(([place, items]) => ({
      place: place, items: items,
      first: Math.min.apply(null, items.map(i => Number(i.created) || 0)),
    })).sort((a, b) => (a.place === NO_PLACE ? 1 : 0) - (b.place === NO_PLACE ? 1 : 0)
      || a.first - b.first || a.place.localeCompare(b.place, 'ko'));
  }
  /* 썸네일 카드 — 등록자(아빠·엄마…) 배지는 목록에서는 그리지 않습니다(사진만 깔끔하게).
     등록자를 바꾸는 곳은 사진을 눌러 크게 보는 뷰어 상단 하나입니다.
     잠금을 푼 관리자(🔓)면 사진마다 왼쪽 위에 체크 동그라미가 늘 보입니다(☑ 선택 같은 별도 단계 없음).
     · 체크를 누르면 그 사진을 고르고/풀고, 사진 자체를 누르면 크게 보기(뷰어)로 열립니다.
     · 오른쪽 위 ✕ 는 그 사진만 지우는 버튼이고, 체크와 겹치지 않습니다. */
  function thumbHtml(p) {
    const vid = isVideo(p);
    const n = (p.comments || []).length;
    const sel = !!G.sel.ids[p.id];
    const canPick = editOn();
    const thumb = vid
      ? '<div class="upl" style="background:#0f172a;color:#cfe3f4"><span class="ic">🎬</span><span>' + esc2((p.name || '').slice(-14)) + '</span></div>'
      : '<img src="' + esc2(p.src) + '" loading="lazy" draggable="false" alt="' + esc2(p.name || '') + '">';
    return '<div class="ph' + (canPick ? ' selmode' : '') + (sel ? ' sel' : '') + '" data-act="gal:view" data-id="' + esc2(p.id) + '" data-place="' + esc2(placeOf(p)) + '">' + thumb +
      (vid ? '<span class="vb">▶ 동영상</span>' : '') +
      (n ? '<span class="cbdg" aria-label="댓글 ' + n + '개">💬 ' + n + '</span>' : '') +
      (canPick
        ? '<button type="button" class="selbox" data-act="gal:selck" data-id="' + esc2(p.id) + '" role="checkbox" aria-checked="' + (sel ? 'true' : 'false') + '" ' +
          'aria-label="' + esc2(p.name || '사진') + ' 고르기" title="고르기">✓</button>'
        : '') +
      (canPick ? '<button class="del" data-act="gal:del" data-id="' + esc2(p.id) + '" aria-label="삭제">✕</button>' : '') + '</div>';
  }
  /* 화면에 그릴 패널 목록 — 5장 이상 장소는 독립 패널, 1~4장 장소는 「기타 일정」 하나로,
     `＋ 장소`로 만든 빈 패널은 그대로, 「위치 미분류」는 따로 맨 뒤에 둡니다. */
  function panelGroups(photos, custom) {
    const groups = groupPhotos(photos);
    const have = new Set(groups.map(g => g.place));
    const empties = (custom || []).filter(n => n && !reservedPlace(n) && !have.has(n))
      .map(n => ({ place: n, items: [], first: Infinity, empty: true }));
    const full = [], small = [];
    groups.forEach(g => {
      if (g.place === NO_PLACE) return;
      (g.items.length >= MISC_MIN ? full : small).push(g);
    });
    const out = full.slice();
    if (small.length) {
      /* 사진은 원래 장소별 순서 그대로 — 한 장소 사진끼리 붙어 있게 모읍니다 */
      const items = [];
      small.forEach(g => { g.items.forEach(p => items.push(p)); });
      out.push({
        place: MISC_PLACE, items: items, misc: true, places: small.map(g => g.place),
        first: Math.min.apply(null, small.map(g => g.first)),
      });
    }
    out.push.apply(out, empties);
    const noPlace = groups.filter(g => g.place === NO_PLACE)[0];
    if (noPlace) out.push(noPlace);
    return out;
  }
  function panelsHtml(photos) {
    const t = trip();
    const st = uiState(t);
    const groups = panelGroups(photos, t ? G.places[t.id] : []);
    /* 사라진 장소가 체크에 남아 있지 않게 — 그리기 전에 한 번 정리합니다(아래 병합 줄 장수도 여기 맞춰집니다) */
    prunePlaceSel(groups);
    return groups.map(g => {
      /* 장소 이름 수정·패널 추가/삭제는 잠금 해제된 관리자 화면만 — 가족·공유 화면과 잠금 상태에는 그리지 않습니다.
         편집 모드에서는 글자 없이 아이콘(✏️ · 🗑)만 보이고, 설명은 aria-label·title 로 남깁니다. */
      const acts = (editOn() && g.place !== NO_PLACE && !g.misc)
        ? '<button class="gedit" data-act="gal:rename" data-place="' + esc2(g.place) + '" aria-label="장소 이름 수정" title="장소 이름 수정">✏️</button>' +
          '<button class="gdel" data-act="gal:rmplace" data-place="' + esc2(g.place) + '" aria-label="장소 패널 삭제" title="장소 패널 삭제">🗑</button>'
        : '';
      /* 「기타 일정」은 여러 장소를 묶은 패널이라 이름 수정·삭제 대신 안에 든 장소를 title 로 보여 줍니다 */
      const tip = g.misc ? (MISC_PLACE + ' — ' + (g.places || []).join(' · ')) : g.place;
      const open = panelOpen(st, g.place);
      /* 🗂 병합할 장소 고르기 — 체크 동그라미는 상단 장소 칩이 아니라 이 패널 제목 줄 맨 앞에 둡니다.
         잠금을 푼 관리자(🔓)만 보고 누를 수 있고, 「전체」는 패널이 아니라 여기 없습니다 —
         실제 장소·「기타 일정」·「위치 미분류」·빈 패널 모두 고를 수 있습니다.
         체크는 접기(gal:toggle)와 따로 도는 버튼이라 눌러도 패널이 접히지 않습니다. */
      const picked = !!G.placeSel[g.place];
      const ck = editOn()
        ? '<button type="button" class="gjck' + (picked ? ' on' : '') + '" data-act="gal:placeck" data-place="' + esc2(g.place) + '" role="checkbox" ' +
          'aria-checked="' + (picked ? 'true' : 'false') + '" aria-label="' + esc2(g.place) + ' 병합할 장소로 고르기" title="병합할 장소로 고르기">✓</button>'
        : '';
      /* 제목 줄(📍 장소명 · N장)을 누르면 그 패널만 접히고 펼쳐집니다 — ▾ 펼침 / ▸ 접힘 */
      return '<section class="galpanel' + (g.empty ? ' isempty' : '') + (open ? '' : ' isclosed') + (picked ? ' ispicked' : '') + '" data-place="' + esc2(g.place) + '">' +
        '<div class="ghead">' + ck +
        '<span class="gmain" data-act="gal:toggle" data-place="' + esc2(g.place) + '" role="button" tabindex="0" aria-expanded="' + (open ? 'true' : 'false') + '">' +
        '<span class="gc" aria-hidden="true">' + (open ? '▾' : '▸') + '</span>' +
        '<span class="gp" title="' + esc2(tip) + '">📍 ' + esc2(g.place) + '</span>' +
        '<span class="gn">' + g.items.length + '장</span></span>' + acts + '</div>' +
        '<div class="gbody"' + (open ? '' : ' hidden') + '>' +
        (g.items.length
          ? '<div class="grid3">' + g.items.map(thumbHtml).join('') + '</div>'
          : '<div class="gempty">' + (guest() ? '아직 사진이 없습니다.' : '아직 사진이 없습니다 — 뷰어에서 📍 장소를 골라 이 패널로 옮길 수 있습니다.') + '</div>') +
        '</div></section>';
    }).join('');
  }

  /* ---------------- 📍 장소 버튼 줄 · 패널 접기/펼치기 ----------------
     장소 버튼 줄은 스크롤해도 화면 위(탭 줄 바로 아래)에 붙어 있습니다(position: sticky).
     장소 버튼을 누르면 그 장소만 펼치고, 같은 버튼을 한 번 더 누르면 모두 접힙니다.
     각 패널의 제목 줄(▾/▸)로도 하나씩 여닫고, 갤러리에 들어올 때는 모두 접힌 상태로 시작합니다. */
  function uiState(t) {
    const id = t ? t.id : '_';
    if (!G.ui) G.ui = {};
    if (!G.ui[id]) G.ui[id] = { mode: 'none', solo: '', closed: {} };
    return G.ui[id];
  }
  /* mode — none(모두 접힘, 기본) · all(전체 펼침) · solo(한 장소만) · manual(하나씩 여닫음) */
  function panelOpen(st, place) {
    if (st.mode === 'all') return true;
    if (st.mode === 'solo') return st.solo === place;
    if (st.mode === 'manual') return !st.closed[place];
    return false;
  }
  /* 갤러리에 새로 들어올 때(탭 이동·여행 전환) 모두 접힌 상태와 전체 보기로 되돌립니다 */
  function resetPanels() { G.ui = {}; G.who = ''; selReset(); placePickReset(); }
  function jumpGroups(photos) {
    const t = trip();
    return panelGroups(photos, t ? G.places[t.id] : []);
  }
  function jumpBarHtml(photos) {
    const groups = jumpGroups(photos);
    if (!groups.length) return '';
    const st = uiState(trip());
    const allOn = st.mode === 'all';
    /* 상단 고정바는 장소로 보기(필터) 칩만 — 병합할 장소를 고르는 체크는 아래쪽 장소 패널 제목 줄에 있습니다 */
    return '<div id="galJumpBar" role="group" aria-label="장소별로 보기">' +
      '<button type="button" class="gjchip gjall' + (allOn ? ' on' : '') + '" data-act="gal:solo" data-place="" ' +
      'aria-pressed="' + (allOn ? 'true' : 'false') + '">전체</button>' +
      groups.map(g => {
        const on = st.mode === 'solo' && st.solo === g.place;
        return '<button type="button" class="gjchip' + (on ? ' on' : '') + '" data-act="gal:solo" data-place="' + esc2(g.place) + '" ' +
          'aria-pressed="' + (on ? 'true' : 'false') + '">📍 ' + esc2(g.place) + ' <span class="gj-n">(' + (g.misc ? '총 ' : '') + g.items.length + ')</span></button>';
      }).join('') +
      '</div>';
  }
  /* 장소 버튼 줄이 탭 줄 바로 아래에 붙도록 탭 줄 높이를 CSS 변수로 넘깁니다.
     📷 등록자 바도 상단 고정이라, 장소 버튼 줄은 (탭 줄 + 등록자 바) 아래에 붙습니다 —
     두 높이를 재어 --tabbar-h · --whobar-h 로 넘기고 CSS 가 그만큼 내려서 붙습니다. */
  function syncStickyTop() {
    const tb = document.getElementById('tabbar');
    const wb = document.getElementById('galWhoBar');
    const rs = document.documentElement.style;
    const h = tb ? Math.round(tb.getBoundingClientRect().height) : 0;
    const w = wb ? Math.round(wb.getBoundingClientRect().height) : 0;
    rs.setProperty('--tabbar-h', (h || 48) + 'px');
    rs.setProperty('--whobar-h', (wb ? w : 0) + 'px');
  }
  /* 화면에 있는 패널·장소 버튼만 상태에 맞춰 다시 칠합니다(사진은 다시 그리지 않음) */
  function paintPanels() {
    const t = trip(); if (!t) return;
    const st = uiState(t);
    const sections = document.querySelectorAll('#view .galpanel');
    Array.prototype.forEach.call(sections, s => {
      const open = panelOpen(st, s.dataset.place);
      s.classList.toggle('isclosed', !open);
      const head = s.querySelector('.ghead');
      if (head) {
        const main = head.querySelector('.gmain') || head;
        main.setAttribute('aria-expanded', open ? 'true' : 'false');
        const c = head.querySelector('.gc'); if (c) c.textContent = open ? '▾' : '▸';
      }
      const body = s.querySelector('.gbody'); if (body) body.hidden = !open;
    });
    Array.prototype.forEach.call(document.querySelectorAll('#galJumpBar .gjchip'), b => {
      const p = b.dataset.place || '';
      const on = p ? (st.mode === 'solo' && st.solo === p) : (st.mode === 'all');
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  /* 제목 줄 — 그 패널만 접기/펼치기 */
  function togglePanel(place) {
    const t = trip(); if (!t) return;
    const st = uiState(t);
    if (st.mode === 'solo') {
      /* 한 장소만 보던 중 — 그 장소를 다시 누르면 모두 접힘, 다른 곳을 누르면 그곳만 펼침 */
      if (st.solo === place) { st.mode = 'none'; st.solo = ''; }
      else st.solo = place;
    } else if (st.mode === 'all') {
      /* 전체 펼침에서 하나만 접으면 나머지는 그대로 — 이후로는 하나씩 여닫는 상태 */
      st.mode = 'manual'; st.closed = {}; st.closed[place] = true;
    } else if (st.mode === 'manual') {
      st.closed[place] = !st.closed[place];
    } else {
      /* 모두 접힌 상태에서 제목 줄을 누르면 그 패널만 펼침 */
      st.mode = 'solo'; st.solo = place;
    }
    paintPanels();
  }
  /* 장소 버튼 — 그 장소만 펼치고 나머지는 접기 / 같은 버튼을 한 번 더 누르면 모두 접힘
     「전체」는 누를 때마다 전체 펼침 ↔ 전체 접힘 */
  function soloPlace(place) {
    const t = trip(); if (!t) return;
    const st = uiState(t);
    if (!place) {
      st.mode = st.mode === 'all' ? 'none' : 'all';
      st.solo = ''; st.closed = {};
    } else if (st.mode === 'solo' && st.solo === place) {
      st.mode = 'none'; st.solo = '';
    } else {
      st.mode = 'solo'; st.solo = place;
    }
    paintPanels();
    /* 누른 장소 버튼이 줄 안에서 보이게 */
    const bar = document.getElementById('galJumpBar');
    const chip = bar ? Array.prototype.find.call(bar.querySelectorAll('.gjchip'), b => (b.dataset.place || '') === place) : null;
    if (bar && chip) {
      const br = bar.getBoundingClientRect(), cr = chip.getBoundingClientRect();
      if (cr.left < br.left || cr.right > br.right) {
        const left = Math.max(0, Math.round(bar.scrollLeft + (cr.left - br.left) - (br.width - cr.width) / 2));
        try { bar.scrollTo({ left: left, behavior: 'smooth' }); } catch (e) { bar.scrollLeft = left; }
      }
    }
  }

  /* ---------------- 📷 등록자 바 (4명별 업로드 개수 · 내 이름 · 알림) ---------------- */
  function whoBarHtml(all) {
    const c = whoCounts(all);
    const me = myName();
    return '<div id="galWhoBar" class="whobar" role="group" aria-label="등록자별로 보기">' +
      '<button type="button" class="whome' + (me ? ' has' : ' need') + '" data-act="gal:mywho" aria-label="내 이름 고르기" title="내 이름: ' + esc2(me || '아직 없음') + '">👤</button>' +
      WHO.map(n => '<button type="button" class="whochip w-' + whoClass(n) + (G.who === n ? ' on' : '') + (me === n ? ' me' : '') + '" data-act="gal:who" data-who="' + n + '" ' +
        'aria-pressed="' + (G.who === n ? 'true' : 'false') + '" title="' + n + '이(가) 올린 사진만 보기">' +
        '<i aria-hidden="true"></i>' + n + '<span class="who-c">' + c[n] + '</span></button>').join('') +
      '</div>';
  }
  /* 내 이름 표시만 화면에서 바로 바꿉니다(다시 그리면 파일 선택이 끊기므로) */
  function paintMyName() {
    const me = myName();
    const bar = document.getElementById('galWhoBar');
    if (!bar) return;
    Array.prototype.forEach.call(bar.querySelectorAll('.whochip'), b => {
      b.classList.toggle('me', (b.dataset.who || '') === me);
    });
    const mb = bar.querySelector('.whome');
    if (mb) {
      mb.classList.toggle('has', !!me);
      mb.classList.toggle('need', !me);
      mb.title = '내 이름: ' + (me || '아직 없음');
    }
  }

  /* ---------------- 🔔 알림 (Web Push) · 앱 아이콘 배지 ---------------- */
  const PUSH_DB = 'travel-push-db';
  function pushIdb(mode, val) {
    return new Promise((res, rej) => {
      const rq = indexedDB.open(PUSH_DB, 1);
      rq.onupgradeneeded = () => { const d = rq.result; if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv'); };
      rq.onsuccess = () => {
        const d = rq.result;
        try {
          const st = d.transaction('kv', mode === 'get' ? 'readonly' : 'readwrite').objectStore('kv');
          const q = mode === 'get' ? st.get('unread') : st.put(val, 'unread');
          q.onsuccess = () => res(q.result);
          q.onerror = () => rej(q.error);
        } catch (e) { rej(e); }
      };
      rq.onerror = () => rej(rq.error);
    });
  }
  /* 앱을 보는 중에는 아이콘 배지·미확인 개수를 0 으로 */
  async function resetBadge() {
    G.unread = 0;
    try { if (navigator.clearAppBadge) await navigator.clearAppBadge(); } catch (e) { }
    try { await pushIdb('put', 0); } catch (e) { }
  }
  function pushSupported() {
    return ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);
  }
  function b64uToBytes(s) {
    const t = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(t + (t.length % 4 ? '='.repeat(4 - (t.length % 4)) : ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function pushUrls(kind) {
    if (fam()) return base() + '/family/' + encodeURIComponent(fkey()) + '/push/' + kind;
    return base() + '/push/' + kind;
  }
  async function swReg() {
    if (!('serviceWorker' in navigator)) return null;
    try { await navigator.serviceWorker.register('./sw.js'); } catch (e) { }
    try { return await navigator.serviceWorker.ready; } catch (e) { return null; }
  }
  function deviceId() {
    let id = '';
    try { id = localStorage.getItem('travel.deviceId') || ''; } catch (e) { }
    if (!id) {
      id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      try { localStorage.setItem('travel.deviceId', id); } catch (e) { }
    }
    return id;
  }
  async function currentSub() {
    try {
      if (!('serviceWorker' in navigator)) return null;
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg || !reg.pushManager) return null;
      return await reg.pushManager.getSubscription();
    } catch (e) { return null; }
  }
  function paintPushBtn() {
    const b = document.getElementById('galPushBtn');
    if (!b) return;
    b.classList.toggle('on', !!G.pushOn);
    b.setAttribute('aria-pressed', G.pushOn ? 'true' : 'false');
    b.title = G.pushOn ? '새 사진 알림 켜짐' : '새 사진 알림 켜기';
    b.setAttribute('aria-label', G.pushOn ? '새 사진 알림 켜짐' : '새 사진 알림 켜기');
    const l = b.querySelector('.pb-lbl'); if (l) l.textContent = G.pushOn ? ' 알림 켜짐' : ' 알림 켜기';
  }
  async function syncPushBtn() {
    if (!document.getElementById('galPushBtn')) return;
    G.pushOn = false;
    try {
      if (pushSupported() && Notification.permission === 'granted') G.pushOn = !!(await currentSub());
    } catch (e) { }
    paintPushBtn();
  }
  async function togglePush() {
    if (G.pushOn && Notification.permission === 'granted') {
      /* 이미 켜져 있으면 서버 구독만 다시 맞춰 둡니다(가족 링크가 바뀌었을 때) */
      const s = await currentSub();
      if (s) {
        try { await postJson(pushUrls('subscribe'), { subscription: s.toJSON ? s.toJSON() : s, member: myName(), deviceId: deviceId() }); } catch (e) { }
        toast('🔔 새 사진 알림이 켜져 있습니다', { ms: 2600 });
        return;
      }
    }
    if (!on()) { toast('R2 설정이 없어 알림을 켤 수 없습니다'); return; }
    if (shared() && !fam()) { toast('이 공유 링크에서는 알림을 켤 수 없습니다 — 가족 링크로 열어 주세요', { ms: 3800 }); return; }
    if (!pushSupported()) {
      toast('이 브라우저는 앱 알림을 지원하지 않습니다. 아이폰은 홈 화면에 추가한 뒤 열어 주세요.', { ms: 5200 });
      return;
    }
    let perm = Notification.permission;
    if (perm === 'default') { try { perm = await Notification.requestPermission(); } catch (e) { perm = 'denied'; } }
    if (perm !== 'granted') { toast('알림이 차단되어 있습니다 — 브라우저 설정에서 이 사이트의 알림을 허용해 주세요', { ms: 5200 }); return; }
    const reg = await swReg();
    if (!reg) { toast('알림 준비에 실패했습니다 — 새로고침한 뒤 다시 시도해 주세요', { ms: 4200 }); return; }
    let sub = null;
    try { sub = await reg.pushManager.getSubscription(); } catch (e) { sub = null; }
    if (!sub) {
      let key = '';
      try { const j = await jsonOf(await fetch(pushUrls('vapid-key'), { cache: 'no-store' })); key = String(j.key || ''); } catch (e) { key = ''; }
      if (!key) { toast('알림 키를 받지 못했습니다 — 잠시 뒤 다시 시도해 주세요', { ms: 4200 }); return; }
      try {
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(key) });
      } catch (e) {
        toast('알림을 켜지 못했습니다: ' + ((e && e.message) || e), { ms: 4600 });
        return;
      }
    }
    try {
      await postJson(pushUrls('subscribe'), { subscription: sub.toJSON ? sub.toJSON() : sub, member: myName(), deviceId: deviceId() });
    } catch (e) {
      toast('알림 등록에 실패했습니다: ' + e.message, { ms: 4600 });
      return;
    }
    G.pushOn = true;
    paintPushBtn();
    toast('🔔 새 사진이 올라오면 알려 드릴게요', { ms: 3000 });
  }
  /* 올린 배치가 끝나면 가족 폰으로 알림 1회 — 올린 기기는 빼고 */
  async function notifyNewPhotos(tripId, title, count) {
    if (!on() || !count) return;
    if (shared() && !fam()) return;
    let sub = null;
    try { sub = await currentSub(); } catch (e) { }
    try {
      await postJson(pushUrls('notify'), {
        tripId: tripId, tripTitle: String(title || ''), uploader: myName(), count: count,
        url: location.origin + location.pathname + location.search,
        excludeEndpoint: sub ? sub.endpoint : '',
      });
    } catch (e) { }
  }
  /* 알림을 눌러 앱이 열렸거나, 앱을 보는 중 새 사진 알림이 오면 목록을 새로 */
  (function bindPush() {
    if (!('serviceWorker' in navigator)) return;
    try {
      navigator.serviceWorker.addEventListener('message', e => {
        const d = e.data || {};
        if (d.type !== 'TRAVEL_NEW_PHOTOS') return;
        G.unread = Number(d.unread) || 0;
        const t = trip();
        if (t && (!d.tripId || d.tripId === t.id)) {
          delete G.cache[t.id];
          load(t.id);
          toast('📷 새 사진이 올라왔습니다' + (G.unread > 1 ? ' · 새 알림 ' + G.unread + '개' : ''), { ms: 3200 });
        }
        resetBadge();
      });
    } catch (e) { }
    document.addEventListener('visibilitychange', () => { if (!document.hidden) resetBadge(); });
    window.addEventListener('focus', () => { if (!document.hidden) resetBadge(); });
  })();

  /* ---------------- 탭 HTML ---------------- */
  function tabHtml(t) {
    if (!G.cache[t.id] && !G.loading[t.id]) load(t.id);
    /* 갤러리에 들어올 때 앱 아이콘 배지·미확인 개수를 지우고 🔔 상태를 맞춥니다 */
    if (Date.now() - (G.badgeAt || 0) > 20000) { G.badgeAt = Date.now(); resetBadge(); }
    try { setTimeout(syncPushBtn, 0); } catch (e) { }
    /* 장소 버튼 줄(sticky)이 탭 줄 바로 아래에 붙도록 높이를 다시 썹니다 — 줄이 붙기 전 안전하게 */
    try { requestAnimationFrame(syncStickyTop); } catch (e) { setTimeout(syncStickyTop, 0); }
    const sh = guest();
    const allPhotos = G.cache[t.id] || [];
    /* 📷 등록자 칩을 누르면 그 사람이 올린 사진만 (칩 숫자는 항상 전체 기준) */
    const photos = whoFilter(allPhotos);
    const notice = on()
      ? (fam()
        ? '<div class="notice blue"><div>👨‍👩‍👧‍👦 <b>가족 공유 갤러리</b> — 여기서 올린 사진·영상은 가족 모두에게 바로 보입니다. 사진은 올릴 때 긴 변 2000px·JPEG/WebP로 압축하고, 🎞️ GIF 는 움직이는 그대로 올립니다.</div></div>'
        : sh
          ? '<div class="notice blue"><div>🔗 <b>가족 공유 갤러리</b> — 여기서 올린 사진·영상은 가족 모두에게 바로 보입니다. 사진은 올릴 때 긴 변 2000px·JPEG/WebP로 압축하고, 🎞️ GIF 는 움직이는 그대로 올립니다.</div></div>'
        : '')
      : '<div class="notice"><div><b>R2 미설정</b> — 지금 올리는 사진은 <b>이 기기에만</b> 저장됩니다. ⚙ 설정에서 Worker 주소·토큰을 넣으면 폰·PC에서 함께 봅니다.</div></div>';
    const hasPanels = !!(photos.length || (G.places[t.id] || []).length);
    const noMatch = !!G.who && !photos.length;
    const grid = noMatch
      ? '<div class="empty" style="margin:12px"><span class="big">🔎</span><p>' + esc2(G.who) + ' 님이 올린 사진·영상이 없습니다.<br>같은 칩을 한 번 더 누르면 전체로 돌아갑니다.</p></div>'
      : hasPanels ? panelsHtml(photos) : '<div class="empty" style="margin:12px"><span class="big">📷</span><p>' + (G.loading[t.id] ? '사진을 불러오는 중…' : (sh ? '아직 사진이 없습니다.<br>가족이 찍은 사진·영상을 여기서 바로 올려 보세요.' : '아직 사진이 없습니다.<br>여행 중 찍은 사진·영상을 올려 보세요.')) + '</p>' +
      '<button class="btn primary" data-act="gal:pick">＋ 사진·영상</button></div>';
    const statusTxt = G.status || ('사진 ' + photos.length + '장' + (G.who ? ' / 전체 ' + allPhotos.length + '장' : ''));
    const pushBtn = (!on() || (shared() && !fam())) ? ''
      : '<button class="btn ghost sm pushbtn" id="galPushBtn" data-act="gal:push" aria-pressed="false" title="새 사진 알림" aria-label="새 사진 알림"><span class="pb-ic">🔔</span><span class="pb-lbl"> 알림 켜기</span></button>';
    /* 잠금이 다시 걸리면(가족 화면으로 바뀌는 경우 포함) 골라 둔 사진·장소를 비웁니다 */
    if (!editOn() && (selCount() || Object.keys(G.placeSel).length)) { selReset(); placePickReset(); }
    const toolInner = '<div class="grow"><span class="lbl" id="galStatus" style="font-weight:700">' +
      esc2(selCount() ? (selCount() + '장 선택 — 아래 📍 장소 변경을 누르세요') : statusTxt) + '</span></div>' +
      (sh ? '' : '<button class="btn ghost sm" data-act="settings:open">⚙️ R2 설정</button>') +
      pushBtn +
      ((sh || !editOn()) ? '' : '<button class="btn ghost sm" data-act="gal:addplace" title="장소 패널 추가" aria-label="장소 패널 추가">＋ 장소</button>') +
      '<button class="btn primary sm" data-act="gal:pick" title="사진·영상 추가" aria-label="사진·영상 추가">＋ 사진·영상</button>';
    /* 고른 사진·병합할 장소 줄은 화면(body)에 따로 붙으므로, 화면을 다시 그린 뒤 상태를 다시 칠합니다 */
    try { setTimeout(() => { paintSel(); paintPlaceBar(); }, 0); } catch (e) { }
    return '<div class="toolbar">' + toolInner + '</div>' +
      (allPhotos.length ? whoBarHtml(allPhotos) : '') +
      (hasPanels && !noMatch ? jumpBarHtml(photos) : '') +
      '<div class="tabbody"><div class="card gal">' + notice + grid + '</div>' +
      /* 사진은 accept=image/* 로 두어 누르자마자 폰 갤러리(포토피커) 다중 선택이 바로 열립니다. 동영상은 🎬 보조 버튼으로 */
      '<input type="file" id="galFile" accept="image/*,video/*" multiple hidden>' +
      '<div style="display:flex;align-items:center;gap:8px;margin:20px 2px 8px"><h3 style="font-size:15px">일정</h3>' +
      '<span style="font-size:12px;color:#93a3b8">사진을 보면서 일정·구분·항목을 같이 봅니다</span></div>' +
      window.__travel.refTable(t) +
      '</div>';
  }

  /* ---------------- 뷰어 (좌우 슬라이드 연속 보기) ---------------- */
  function vPhotos() { return G.viewer ? (G.cache[G.viewer.trip.id] || []) : []; }
  function openViewer(t, id) {
    const photos = G.cache[t.id] || [];
    const idx = photos.findIndex(p => p.id === id);
    if (idx < 0) return;
    G.viewer = { trip: t, idx: idx };
    drawViewer(0);
  }
  /* 껍데기(.viewer)는 처음 한 번만 만들고, 사진이 바뀔 때는 .vstage 내용·숫자·버튼 상태만 갱신합니다.
     이렇게 하면 리스너를 다시 붙일 일이 없고, 넘길 때 새 장면이 옆에서 미끄러져 들어옵니다. */
  function drawViewer(dir) {
    const v = G.viewer; if (!v) return;
    const photos = vPhotos();
    const p = photos[v.idx];
    if (!p) { closeViewer(); return; }
    const layer = document.getElementById('layer');
    let root = layer.querySelector('.viewer');
    if (!root) {
      layer.innerHTML =
        '<div class="viewer" role="dialog" aria-modal="true" aria-label="사진 보기">' +
        '<div class="vtop"><span class="vcount"></span><span class="vsize"></span><span class="vwho" hidden></span><span class="vstat" style="display:none"></span><span class="spacer"></span>' +
        '<button class="vadd" data-act="gal:pick" aria-label="사진·영상 추가" title="사진·영상 추가">＋</button>' +
        '<button class="vplace" data-act="gal:place" aria-label="장소 지정" title="장소 지정">📍</button>' +
        '<button class="vdel" data-act="gal:del" aria-label="삭제">🗑</button>' +
        '<button data-act="gal:close" aria-label="닫기">✕</button></div>' +
        '<div class="vbody">' +
        '<button class="vsw prev" data-act="gal:prev" aria-label="이전 사진">‹</button>' +
        '<div class="vstage"></div>' +
        '<button class="vsw next" data-act="gal:next" aria-label="다음 사진">›</button></div>' +
        '<div class="cprev" data-act="gal:comments" role="button" tabindex="0"></div>' +
        '<div class="vnav"><button data-act="gal:prev">← 이전</button>' +
        '<button class="vcmt" data-act="gal:comments" aria-label="댓글">💬 댓글 (<span class="vcmtn">0</span>)</button>' +
        '<button class="vshare" data-act="gal:share" aria-label="이 사진 공유">📤 공유</button>' +
        '<a class="vopen" target="_blank" rel="noopener">원본</a>' +
        '<button data-act="gal:next">다음 →</button></div></div>';
      root = layer.querySelector('.viewer');
      document.body.style.overflow = 'hidden'; document.body.classList.add('has-modal');
    }
    root.querySelector('.vcount').textContent = (v.idx + 1) + ' / ' + photos.length;
    root.querySelector('.vsize').textContent = fmtSize(p.size);
    /* 📷 등록자 이름 — 잠금을 풀었으면 이름을 눌러 바로 바꿀 수 있습니다.
       아직 등록자가 없는 사진(예전에 올린 사진)은 `＋ 등록자`로 지정할 수 있게 합니다. */
    const uw = root.querySelector('.vwho');
    if (uw) {
      const un = whoOf(p);
      const can = editOn() && on();
      uw.textContent = un || (can ? '＋ 등록자' : '');
      uw.hidden = !un && !can;
      uw.className = 'vwho' + (un ? ' w-' + whoClass(un) : (can ? ' empty' : ''));
      if (can) {
        uw.dataset.act = 'gal:whoedit';
        uw.setAttribute('role', 'button');
        uw.tabIndex = 0;
        uw.title = un ? '등록자 바꾸기' : '등록자 지정';
      } else {
        delete uw.dataset.act;
        uw.removeAttribute('role');
        uw.removeAttribute('tabindex');
        uw.title = '';
      }
    }
    const del = root.querySelector('.vdel');
    if (del) { del.dataset.id = p.id; del.style.display = editOn() ? '' : 'none'; }
    /* 📍 장소 지정은 잠금 해제된 관리자만 (가족·공유 화면·잠금 상태는 숨김) */
    const pb = root.querySelector('.vplace');
    if (pb) { pb.dataset.id = p.id; pb.style.display = editOn() ? '' : 'none'; }
    root.querySelector('.vopen').href = p.src;
    /* 💬 댓글 수·최근 댓글 미리보기 */
    const cn = (p.comments || []).length;
    const cnEl = root.querySelector('.vcmtn');
    if (cnEl) cnEl.textContent = String(cn);
    const cmt = root.querySelector('.vcmt');
    if (cmt) cmt.classList.toggle('has', cn > 0);
    const prev = root.querySelector('.cprev');
    if (prev) {
      const last = cn ? p.comments[cn - 1] : null;
      prev.style.display = last ? '' : 'none';
      prev.innerHTML = last ? '<b>' + esc2(last.author || '가족') + '</b> ' + esc2(last.text) + (cn > 1 ? ' <span class="more">외 ' + (cn - 1) + '개</span>' : '') : '';
    }
    const first = v.idx <= 0, last = v.idx >= photos.length - 1;
    Array.prototype.forEach.call(root.querySelectorAll('.vsw.prev, .vnav [data-act="gal:prev"]'), b => { b.disabled = first; });
    Array.prototype.forEach.call(root.querySelectorAll('.vsw.next, .vnav [data-act="gal:next"]'), b => { b.disabled = last; });

    const stage = root.querySelector('.vstage');
    if (isVideo(p)) {
      /* 동영상도 사진과 똑같이 손가락으로 넘길 수 있게 — 브라우저 기본 컨트롤은 영상 위 터치를 가로채
         스와이프가 먹지 않습니다. 대신 누르면 재생/멈춤, 앙은 진행바·시간을 직접 그립니다. */
      stage.innerHTML = '<div class="vvideo"><video src="' + esc2(p.src) + '" playsinline preload="metadata"></video>' +
        '<button class="vplay" aria-label="재생·멈춤">▶</button>' +
        '<div class="vbar"><span class="vprog"><i></i></span><span class="vtime">0:00</span></div></div>';
      bindVideo(stage);
    } else {
      stage.innerHTML = '<img src="' + esc2(p.src) + '" alt="' + esc2(p.name || '') + '" draggable="false">';
    }
    stage.style.transition = 'none';
    stage.style.transform = dir ? 'translateX(' + (dir > 0 ? 55 : -55) + '%)' : 'translateX(0)';
    stage.style.opacity = dir ? '.35' : '1';
    requestAnimationFrame(() => requestAnimationFrame(() => {
      stage.style.transition = 'transform .24s cubic-bezier(.22,.7,.3,1), opacity .24s ease-out';
      stage.style.transform = 'translateX(0)'; stage.style.opacity = '1';
    }));
    preloadNear(v.idx);
  }
  /* 동영상 장 — 누르면 재생/멈춤, 진행바·시간은 직접 그립니다 (스와이프를 막지 않게) */
  function bindVideo(stage) {
    const wrap = stage.querySelector('.vvideo'); if (!wrap) return;
    const video = wrap.querySelector('video');
    const btn = wrap.querySelector('.vplay');
    const prog = wrap.querySelector('.vprog i');
    const time = wrap.querySelector('.vtime');
    const mmss = t => {
      if (!isFinite(t) || t < 0) t = 0;
      return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
    };
    const sync = () => {
      const playing = !video.paused && !video.ended;
      wrap.classList.toggle('playing', playing);
      btn.textContent = playing ? '❚❚' : '▶';
      const d = isFinite(video.duration) ? video.duration : 0;
      prog.style.width = d ? Math.min(100, video.currentTime / d * 100) + '%' : '0%';
      time.textContent = mmss(video.currentTime) + (d ? ' / ' + mmss(d) : '');
    };
    ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata', 'durationchange'].forEach(ev => video.addEventListener(ev, sync));
    const toggle = () => {
      /* 방금 밀어서 넘긴 손가락이면 재생/멈춤으로 오해하지 않게 */
      if (G.swipedAt && Date.now() - G.swipedAt < 350) return;
      if (video.paused || video.ended) video.play().catch(() => { }); else video.pause();
      sync();
    };
    video.addEventListener('click', toggle);
    btn.addEventListener('click', e => { e.stopPropagation(); toggle(); });
    /* PC에서 영상을 끌면 브라우저가 영상 자체를 끌어 버려 넘기기가 끊기지 않게 */
    wrap.addEventListener('dragstart', e => e.preventDefault());
    sync();
  }
  /* 다음·이전 장을 미리 받아 두어 넘길 때 바로 뜨게 합니다 */
  function preloadNear(idx) {
    const photos = vPhotos();
    [idx - 1, idx + 1].forEach(i => {
      const q = photos[i];
      if (!q || isVideo(q)) return;
      const im = new Image(); im.src = q.src;
    });
  }
  function stepViewer(dir) {
    const v = G.viewer; if (!v) return;
    const photos = vPhotos();
    const nx = v.idx + dir;
    if (nx < 0 || nx >= photos.length) { nudgeViewer(dir); return; }
    v.idx = nx;
    closeSheets();
    drawViewer(dir);
  }
  /* 끝에서 더 밀면 살짝 튕겼다 돌아오게 해 '더 없다'를 알립니다 */
  function nudgeViewer(dir) {
    const el = document.querySelector('#layer .vstage'); if (!el) return;
    const d = dir > 0 ? 14 : -14;
    el.style.transition = 'transform .11s ease-out';
    el.style.transform = 'translateX(' + d + 'px)';
    setTimeout(() => { el.style.transition = 'transform .17s ease-out'; el.style.transform = 'translateX(0)'; }, 110);
  }
  function closeViewer() {
    closeSheets();
    G.viewer = null;
    document.getElementById('layer').innerHTML = '';
    document.body.style.overflow = '';
    document.body.classList.remove('has-modal');
    repaint();
  }

  /* ===================== 💬 댓글 시트 · 📍 장소 시트 ===================== */
  function curPhoto() { const v = G.viewer; return v ? (vPhotos()[v.idx] || null) : null; }
  function authorName() { try { return localStorage.getItem('travel.gal.author') || ''; } catch (e) { return ''; } }
  function setAuthorName(n) { try { localStorage.setItem('travel.gal.author', String(n || '').slice(0, 20)); } catch (e) { } }
  /* R2 없이 이 기기에만 쓸 때도 장소 패널 목록이 남도록 localStorage 에 */
  function localPlacesAll() {
    try { const j = JSON.parse(localStorage.getItem('travel.gal.places.v1') || '{}'); return j && typeof j === 'object' ? j : {}; } catch (e) { return {}; }
  }
  function saveLocalPlaces(tripId, arr) {
    try { const all = localPlacesAll(); all[tripId] = arr; localStorage.setItem('travel.gal.places.v1', JSON.stringify(all)); } catch (e) { }
  }
  function fmtWhen(ms) {
    const d = new Date(Number(ms) || Date.now()), p = n => String(n).padStart(2, '0');
    return (d.getMonth() + 1) + '/' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function sheetEl() {
    const root = document.querySelector('#layer .viewer'); if (!root) return null;
    let s = root.querySelector('.csheet');
    if (!s) { s = document.createElement('div'); s.className = 'csheet'; s.setAttribute('role', 'dialog'); root.appendChild(s); }
    return s;
  }
  function closeSheets() { const s = document.querySelector('#layer .viewer .csheet'); if (s) s.remove(); }

  /* ---------------- 📷 내 이름 고르기 · 등록자 바꾸기 ---------------- */
  function whoPickHtml() {
    return '<div class="cshead"><b>📷 누가 올리나요?</b><span class="sp"></span><button data-act="gal:whopickclose" aria-label="닫기">✕</button></div>' +
      '<div class="csbody"><div class="pnote">고른 이름이 사진·영상마다 붙습니다. 다음부터는 묻지 않습니다.</div>' +
      '<div class="whopick-row">' + WHO.map(n => '<button class="whochip big w-' + whoClass(n) + '" data-act="gal:whopickset" data-who="' + n + '"><i aria-hidden="true"></i>' + n + '</button>').join('') + '</div></div>';
  }
  function openWhoPick(after) {
    G.pickAfter = after || null;
    if (G.viewer) {
      const s = sheetEl(); if (!s) return;
      s.className = 'csheet who open';
      s.innerHTML = whoPickHtml();
      return;
    }
    const layer = document.getElementById('layer');
    layer.innerHTML = '<div class="mask"><div class="psheet whopick">' + whoPickHtml() + '</div></div>';
    document.body.style.overflow = 'hidden'; document.body.classList.add('has-modal');
  }
  function closeWhoPick() {
    if (G.viewer) { closeSheets(); return; }
    document.getElementById('layer').innerHTML = '';
    document.body.style.overflow = ''; document.body.classList.remove('has-modal');
  }
  /* ＋ 사진·영상 — 내 이름이 없으면 먼저 누구인지 고르고 바로 파일 선택으로 */
  function pickFiles() {
    const f = document.getElementById('galFile');
    if (!f) return;
    if (!myName()) { openWhoPick(() => { try { f.click(); } catch (e) { } }); return; }
    f.click();
  }
  /* 뷰어의 등록자 이름을 눌렀을 때 — 관리자·잠금 해제 상태에서만 */
  function openWhoEdit() {
    const v = G.viewer, p = curPhoto();
    if (!v || !p) return;
    if (!editOn()) { lockedToast(); return; }
    const s = sheetEl(); if (!s) return;
    const cur = whoOf(p);
    s.className = 'csheet who open';
    s.innerHTML = '<div class="cshead"><b>📷 등록자</b><span class="sp"></span><button data-act="gal:cclose" aria-label="닫기">✕</button></div>' +
      '<div class="csbody"><div class="pnote">이 사진·영상을 올린 사람을 고릅니다.</div>' +
      '<div class="whopick-row">' + WHO.map(n => '<button class="whochip big w-' + whoClass(n) + (cur === n ? ' on' : '') + '" data-act="gal:whoset" data-who="' + n + '"><i aria-hidden="true"></i>' + n + '</button>').join('') + '</div>' +
      (cur ? '<div class="csrow end"><button class="btn ghost sm" data-act="gal:whoset" data-who="">등록자 지우기</button></div>' : '') +
      '</div>';
  }
  async function saveUploader(name) {
    const v = G.viewer, p = curPhoto();
    if (!v || !p) return;
    if (!editOn()) { lockedToast(); return; }
    const nm = String(name || '').trim().slice(0, 20);
    try {
      if (on()) await postJson(metaUrl(v.trip.id), { key: p.key, uploader: nm });
      p.uploader = nm;
      closeSheets(); drawViewer(0); repaint();
      toast(nm ? ('등록자를 「' + nm + '」로 바꿨습니다') : '등록자를 지웠습니다', { ms: 2200 });
    } catch (e) { toast('등록자를 바꾸지 못했습니다: ' + e.message, { ms: 3600 }); }
  }

  /* 댓글 시트 — 목록 + 이름(최근 이름 유지·아빠/엄마/선우/은우 칩) + 입력 */
  function openComments() {
    const p = curPhoto(); if (!p) return;
    renderComments();
  }
  function renderComments() {
    const s = sheetEl(); if (!s) return;
    const p = curPhoto(); if (!p) return;
    const list = p.comments || [];
    const who = authorName();
    const rows = list.length ? list.map(c =>
      '<div class="citem" data-id="' + esc2(c.id) + '">' +
      '<div class="cmeta"><b>' + esc2(c.author || '가족') + '</b><span>' + esc2(fmtWhen(c.createdAt)) + '</span>' +
      (guest() ? '' : '<button class="cdel" data-act="gal:cdel" data-id="' + esc2(c.id) + '" aria-label="댓글 삭제">✕</button>') +
      '</div><div class="ctext">' + esc2(c.text) + '</div></div>').join('')
      : '<div class="cempty">아직 댓글이 없습니다.<br>가족에게 한마디 남겨 보세요.</div>';
    s.className = 'csheet open';
    s.innerHTML = '<div class="cshead"><b>💬 댓글</b><span class="csn">' + list.length + '</span><span class="sp"></span>' +
      '<button data-act="gal:cclose" aria-label="댓글 닫기">✕</button></div>' +
      '<div class="cslist">' + rows + '</div>' +
      '<div class="csform">' +
      '<div class="csrow who"><span class="lbl">이름</span><input class="csauthor" maxlength="20" value="' + esc2(who) + '" placeholder="이름"></div>' +
      '<div class="cchips">' + ['아빠', '엄마', '선우', '은우'].map(n =>
        '<button class="cchip' + (n === who ? ' on' : '') + '" data-act="gal:cwho" data-who="' + n + '">' + n + '</button>').join('') + '</div>' +
      '<div class="csrow"><input class="cstext" maxlength="500" placeholder="댓글을 남겨 보세요" enterkeyhint="send">' +
      '<button class="btn primary csend" data-act="gal:csend">등록</button></div>' +
      '</div>';
    const tx = s.querySelector('.cstext');
    if (tx) tx.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); sendComment(); } });
    const au = s.querySelector('.csauthor');
    if (au) au.addEventListener('input', () => setAuthorName(au.value));
    const cl = s.querySelector('.cslist');
    if (cl) cl.scrollTop = cl.scrollHeight;
  }
  async function sendComment() {
    const s = document.querySelector('#layer .viewer .csheet');
    const v = G.viewer, p = curPhoto();
    if (!s || !v || !p) return;
    const t = v.trip;
    const au = s.querySelector('.csauthor'), tx = s.querySelector('.cstext');
    const author = String((au && au.value) || '').trim().slice(0, 20);
    const text = String((tx && tx.value) || '').trim().slice(0, 500);
    if (!author) { toast('이름을 먼저 골라 주세요'); if (au) au.focus(); return; }
    if (!text) { toast('댓글을 입력해 주세요'); if (tx) tx.focus(); return; }
    setAuthorName(author);
    const btn = s.querySelector('.csend');
    if (btn) { btn.disabled = true; btn.textContent = '등록 중…'; }
    try {
      if (on()) {
        const j = await postJson(commentUrl(t.id), { key: p.key, author: author, text: text });
        p.comments = Array.isArray(j.comments) ? j.comments : (p.comments || []).concat(j.comment ? [j.comment] : []);
      } else {
        const rec = { id: 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), author: author, text: text, createdAt: Date.now() };
        p.comments = (p.comments || []).concat([rec]);
        const db = await idbGet(p.id);
        if (db) { db.comments = p.comments; db.place = p.place || ''; db.lat = p.lat; db.lng = p.lng; db.takenAt = p.takenAt || ''; await idbPut(db); }
      }
      renderComments(); drawViewer(0); repaint();
      toast('댓글을 남겼습니다', { ms: 2000 });
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = '등록'; }
      toast('댓글을 남기지 못했습니다: ' + e.message, { ms: 3600 });
    }
  }
  /* 댓글 삭제 — 관리자만(가족·공유 화면에는 삭제 버튼을 그리지 않습니다) */
  async function delComment(id) {
    const v = G.viewer, p = curPhoto();
    if (!v || !p || guest()) return;
    if (!confirm('이 댓글을 삭제할까요?')) return;
    try {
      if (on()) {
        const u = base() + '/comment?trip=' + encodeURIComponent(v.trip.id) + '&key=' + encodeURIComponent(p.key) + '&id=' + encodeURIComponent(id);
        const j = await postJson(u, null, 'DELETE');
        p.comments = Array.isArray(j.comments) ? j.comments : (p.comments || []).filter(c => c.id !== id);
      } else {
        p.comments = (p.comments || []).filter(c => c.id !== id);
        const db = await idbGet(p.id);
        if (db) { db.comments = p.comments; await idbPut(db); }
      }
      renderComments(); drawViewer(0); repaint();
      toast('댓글을 삭제했습니다', { ms: 1800 });
    } catch (e) { toast('삭제하지 못했습니다: ' + e.message, { ms: 3600 }); }
  }

  /* 갤러리 장소 패널에 실제로 있는 장소 이름 — 화면의 패널과 같은 순서, 「위치 미분류」·「기타 일정」 제외.
     「기타 일정」 안에 묶인 장소들도 그대로 칩으로 나옵니다(그 장소로 옮겨 갈 수 있게).
     일정·정산 항목 제목은 넣지 않습니다(사진을 옮겨 갈 곳은 지금 갤러리의 장소뿐). */
  function panelPlaceNames(t) {
    if (!t) return [];
    const seen = {}, out = [];
    const add = n0 => {
      const n = String(n0 || '').trim();
      if (!n || reservedPlace(n) || seen[n]) return;
      seen[n] = 1; out.push(n);
    };
    panelGroups(G.cache[t.id] || [], G.places[t.id] || []).forEach(g => {
      if (g.misc) { (g.places || []).forEach(add); return; }
      add(g.place);
    });
    return out;
  }

  /* 📍 장소 지정 시트 — 갤러리 장소 패널에 등록된 장소 칩 + 직접 입력 (관리자만) */
  function openPlace() {
    const v = G.viewer, p = curPhoto();
    if (!v || !p) return;
    if (!editOn()) { lockedToast(); return; }
    const t = v.trip, s = sheetEl(); if (!s) return;
    const places = panelPlaceNames(t);
    s.className = 'csheet place open';
    s.innerHTML = '<div class="cshead"><b>📍 장소 지정</b><span class="sp"></span><button data-act="gal:cclose" aria-label="닫기">✕</button></div>' +
      '<div class="csbody">' +
      (places.length ? '<div class="cchips wrap">' + places.map(n =>
        '<button class="cchip' + (n === p.place ? ' on' : '') + '" data-act="gal:pset" data-place="' + esc2(n) + '">' + esc2(n) + '</button>').join('') + '</div>'
        : '<div class="pnote">갤러리에 만든 장소 패널이 여기에 나옵니다 — 아래에 새 장소 이름을 직접 입력해도 됩니다.</div>') +
      '<div class="csrow"><input class="cplace" maxlength="60" placeholder="장소 이름 직접 입력" value="' + esc2(p.place || '') + '">' +
      '<button class="btn primary" data-act="gal:psave">저장</button></div>' +
      (p.place ? '<div class="csrow end"><button class="btn ghost sm" data-act="gal:pclear">위치 미분류로</button></div>' : '') +
      '</div>';
    const inp = s.querySelector('.cplace');
    if (inp) inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); savePlace(inp.value); } });
  }
  async function savePlace(name) {
    const v = G.viewer, p = curPhoto();
    if (!v || !p) return;
    const place = String(name || '').trim().slice(0, 60);
    if (place === MISC_PLACE) { toast('「' + MISC_PLACE + '」은 묶음 패널 이름입니다 — 다른 장소 이름을 써 주세요', { ms: 3200 }); return; }
    try {
      let j = null;
      if (on()) j = await postJson(metaUrl(v.trip.id), { key: p.key, place: place, lat: p.lat, lng: p.lng });
      else {
        const db = await idbGet(p.id);
        if (db) { db.place = place; await idbPut(db); }
      }
      p.place = place;
      syncPlaces(v.trip.id, j);
      closeSheets(); repaint();
      toast(place ? ('장소를 「' + place + '」로 바꿨습니다') : '위치 미분류로 옮겼습니다', { ms: 2200 });
    } catch (e) { toast('장소를 저장하지 못했습니다: ' + e.message, { ms: 3600 }); }
  }

  /* ===================== ☑ 사진 골라 장소 한 번에 바꾸기 =====================
     잠금을 푼 관리자(🔓)면 별도 「☑ 선택」 단계 없이 사진마다 체크 동그라미가 바로 보입니다.
       · 체크를 누르면 그 사진을 고르고/풀고, 사진을 누르면 크게 보기(뷰어)가 열립니다.
       · 한 장이라도 고르면 화면 아래에 선택 줄(#galSelBar)이 뜨고, 0장이 되면 사라집니다.
       · 사진을 길게(모바일 380ms·마우스 200ms) 누른 채 옆으로 끌면 지나간 사진이 범위로 연속 선택됩니다.
     선택 줄에서 고른 장수·전체 선택/해제·📍 장소 변경·취소를 합니다. 장소 고르기는 사진 한 장짜리
     「📍 장소 지정」과 같은 장소 목록(panelPlaceNames)과 직접 입력을 씁니다. */
  function selCount() { return Object.keys(G.sel.ids).length; }
  function selReset() {
    G.sel.ids = {};
    const bar = document.getElementById('galSelBar');
    if (bar) bar.remove();
    try { document.body.classList.remove('galsel'); } catch (e) { }
    paintBarSpace();
  }
  /* 지금 화면에 보이는 사진(등록자 필터 포함) — 전체 선택의 기준 */
  function selPool() {
    const t = trip(); if (!t) return [];
    return whoFilter(G.cache[t.id] || []);
  }
  /* 바꿀 항목의 기준 장소 — 모두 같은 장소면 입력값에 미리 보여 줍니다 */
  function selCommonPlace(photos) {
    const set = {};
    photos.forEach(p => { set[placeOf(p)] = 1; });
    const keys = Object.keys(set);
    return (keys.length === 1 && keys[0] !== NO_PLACE) ? keys[0] : '';
  }
  function selEnd() {
    if (!selCount()) return;
    selReset();
    paintSel();
    repaint();
    try { if (T().histSyncSoon) T().histSyncSoon(); } catch (e) { }
  }
  function selToggle(id) {
    if (!id || !editOn()) return;
    if (G.sel.ids[id]) delete G.sel.ids[id]; else G.sel.ids[id] = true;
    paintSel();
  }
  function selAll() {
    const pool = selPool();
    const all = pool.length > 0 && pool.every(p => G.sel.ids[p.id]);
    G.sel.ids = {};
    if (!all) pool.forEach(p => { G.sel.ids[p.id] = true; });
    paintSel();
  }
  /* 고른 장수·전체 버튼 글자·썸네일 체크·선택 줄만 그 자리에서 다시 칠합니다(사진을 다시 그리지 않음) */
  function paintSel() {
    const n = selCount();
    let bar = document.getElementById('galSelBar');
    if (!n) {
      if (bar) bar.remove();
    } else {
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'galSelBar'; bar.className = 'selbar';
        bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', '선택한 사진');
        document.body.appendChild(bar);
      }
      bar.innerHTML = selBarHtml();
    }
    try { document.body.classList.toggle('galsel', n > 0); } catch (e) { }
    paintBarSpace();
    const st = document.getElementById('galStatus');
    if (st) st.textContent = n ? (n + '장 선택') : statusText();
    /* 고르는 동안에는 상태 글자가 밀리지 않게 ⚙️ R2 설정 버튼을 잠시 감춥니다 */
    const sb = document.querySelector('.toolbar [data-act="settings:open"]');
    if (sb) sb.style.display = n ? 'none' : '';
    Array.prototype.forEach.call(document.querySelectorAll('#view .ph'), ph => {
      const on = !!G.sel.ids[ph.dataset.id];
      ph.classList.toggle('sel', on);
      const ck = ph.querySelector('.selbox');
      if (ck) ck.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    try { if (T().histSyncSoon) T().histSyncSoon(); } catch (e) { }
  }
  /* 툴바 기본 상태 글자 — 사진 장수 */
  function statusText() {
    const t = trip();
    const all = t ? (G.cache[t.id] || []) : [];
    return G.status || ('사진 ' + whoFilter(all).length + '장' + (G.who ? ' / 전체 ' + all.length + '장' : ''));
  }
  /* 선택 줄·장소 줄이 화면 아래에 떠 있는 만큼 본문이 가리지 않게 */
  function paintBarSpace() {
    const hp = !!document.getElementById('galPlaceBar');
    const hs = !!document.getElementById('galSelBar');
    try {
      document.body.classList.toggle('galpick', hp);
      document.body.style.setProperty('--galbars', String((hp ? 46 : 0) + (hs ? 54 : 0)) + 'px');
    } catch (e) { }
  }
  function selBarHtml() {
    const n = selCount(), total = selPool().length;
    return '<b class="sel-n">' + n + '장 선택</b><span class="sp"></span>' +
      '<button type="button" class="btn ghost sm" data-act="gal:selall">' + (total > 0 && n >= total ? '전체 해제' : '전체 선택') + '</button>' +
      '<button type="button" class="btn primary sm" data-act="gal:selplace"' + (n ? '' : ' disabled') + '>📍 장소 변경</button>' +
      '<button type="button" class="btn ghost sm selx" data-act="gal:selend" aria-label="선택 취소" title="선택 취소">✕</button>';
  }

  /* ===================== 🗂 장소 분류 체크 → 병합 =====================
     잠금을 푼 관리자(🔓)면 아래쪽 장소 패널 제목 줄 맨 앞에 체크 동그라미가 생깁니다.
     두 곳 이상 체크하면 화면 아래에 「병합」 버튼이 뜨고, 누르면 합칠 장소 이름을 고르거나 직접 입력하는 창이 열립니다.
     확인하면 그 장소들에 든 사진·영상의 place 를 모두 새 이름으로 바꾸고(Worker POST /meta),
     빈 장소 패널 목록(customPlaces)도 함께 정리합니다. */
  function placePickReset() {
    G.placeSel = {};
    const bar = document.getElementById('galPlaceBar');
    if (bar) bar.remove();
    paintBarSpace();
  }
  /* 화면에서 사라진 장소(병합으로 이름이 바뀌었거나 패널을 지움)가 체크에 남아 있지 않게 정리합니다 */
  function prunePlaceSel(groups) {
    const have = {};
    (groups || []).forEach(g => { if (g.place) have[g.place] = 1; });
    Object.keys(G.placeSel).forEach(n => { if (!have[n]) delete G.placeSel[n]; });
  }
  /* 체크한 장소들에 든 사진 수(등록자 필터와 상관없이 전체) — 「기타 일정」은 그 안의 장소 사진까지 */
  function placeSelGroups() {
    const t = trip(); if (!t) return [];
    return panelGroups(G.cache[t.id] || [], G.places[t.id] || []).filter(g => G.placeSel[g.place]);
  }
  function placeSelPhotos() {
    const out = [];
    placeSelGroups().forEach(g => (g.items || []).forEach(p => { if (out.indexOf(p) < 0) out.push(p); }));
    return out;
  }
  function placePickToggle(place) {
    if (!place) return;
    if (!editOn()) { lockedToast(); return; }
    if (G.placeSel[place]) delete G.placeSel[place]; else G.placeSel[place] = true;
    paintPlacePick();
  }
  function paintPlacePick() {
    /* 체크는 아래쪽 장소 패널 제목 줄마다 — 화면에 그려진 체크만 상태에 맞춰 다시 칠합니다 */
    Array.prototype.forEach.call(document.querySelectorAll('#view .galpanel .ghead .gjck'), b => {
      const on = !!G.placeSel[b.dataset.place || ''];
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      const sec = b.closest('.galpanel');
      if (sec) sec.classList.toggle('ispicked', on);
    });
    paintPlaceBar();
  }
  function paintPlaceBar() {
    const names = Object.keys(G.placeSel);
    let bar = document.getElementById('galPlaceBar');
    if (!names.length || !editOn()) {
      if (bar) bar.remove();
      paintBarSpace();
      return;
    }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'galPlaceBar'; bar.className = 'placebar';
      bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', '병합할 장소');
      document.body.appendChild(bar);
    }
    const n = placeSelPhotos().length;
    bar.innerHTML = '<b class="pp-n">📍 ' + names.length + '곳</b>' +
      '<span class="pp-hint">' + (names.length >= 2 ? ('사진 ' + n + '장') : '한 곳 더 고르면 병합') + '</span>' +
      '<span class="sp"></span>' +
      (names.length >= 2 ? '<button type="button" class="btn primary sm" data-act="gal:merge">🗂 병합</button>' : '') +
      '<button type="button" class="btn ghost sm selx" data-act="gal:placeckclear" aria-label="장소 선택 해제" title="장소 선택 해제">✕</button>';
    paintBarSpace();
  }
  /* 기본 이름 — 고른 장소 중 사진이 가장 많은 곳(「위치 미분류」보다는 실제 장소 이름) */
  function mergeDefaultName(groups) {
    /* 기본 이름 — 고른 장소 중 사진이 가장 많은 실제 장소 이름(「기타 일정」·「위치 미분류」는 이름으로 쓰지 않음) */
    const named = groups.filter(g => g.place && !reservedPlace(g.place));
    const pool = named.length ? named : groups;
    return pool.slice().sort((a, b) => (b.items.length || 0) - (a.items.length || 0))[0].place || '';
  }
  function openMerge() {
    const t = trip(); if (!t) return;
    if (!editOn()) { lockedToast(); return; }
    const groups = placeSelGroups();
    if (groups.length < 2) { toast('장소를 2곳 이상 골라 주세요'); return; }
    const total = placeSelPhotos().length;
    const def = mergeDefaultName(groups);
    const layer = document.getElementById('layer');
    layer.innerHTML = '<div class="mask"><div class="psheet merge">' +
      '<div class="cshead"><b>🗂 장소 병합</b><span class="sp"></span><button data-act="gal:mclose" aria-label="닫기">✕</button></div>' +
      '<div class="csbody">' +
      '<div class="pnote">고른 장소 <b>' + groups.length + '곳</b>의 사진·영상 <b>' + total + '장</b>을 하나로 합칩니다.<br>합친 뒤에 쓸 장소 이름을 골라 주세요.</div>' +
      '<div class="cchips wrap">' + groups.map(g =>
        '<button class="cchip' + (g.place === def ? ' on' : '') + '" data-act="gal:mpick" data-place="' + esc2(g.place) + '">' + esc2(g.place) + ' <span class="gj-n">' + (g.items.length || 0) + '</span></button>').join('') + '</div>' +
      '<div class="csrow"><input class="cplace" maxlength="60" placeholder="합칠 장소 이름" value="' + esc2(def) + '" enterkeyhint="done"></div>' +
      '<div class="csrow end"><button class="btn ghost" data-act="gal:mclose">취소</button>' +
      '<button class="btn primary" data-act="gal:msave">병합</button></div>' +
      '</div></div></div>';
    document.body.style.overflow = 'hidden'; document.body.classList.add('has-modal');
    const inp = layer.querySelector('.cplace');
    if (inp) {
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); applyMerge(inp.value); } });
      try { inp.focus(); inp.select(); } catch (e) { }
    }
  }
  function closeMerge() {
    document.getElementById('layer').innerHTML = '';
    document.body.style.overflow = ''; document.body.classList.remove('has-modal');
  }
  /* 병합 실행 — 고른 장소마다 그 장소 사진의 place 를 새 이름으로 옮깁니다.
     · 이름이 있는 장소 → POST /meta { oldPlace, newPlace } 한 번(사진·빈 패널 목록이 함께 정리됩니다)
     · 「위치 미분류」 → 사진 key 들을 POST /meta { keys, place } 로 옮깁니다(사진의 place 가 빈 값이라 oldPlace 로는 못 찾습니다) */
  /* 병합 실행 — 고른 장소마다 그 장소 사진의 place 를 새 이름으로 옮깁니다.
     · 이름이 있는 장소 → POST /meta { oldPlace, newPlace } 한 번(사진·빈 판넼 목록이 함께 정리됩니다)
     · 「위치 미분류」 → 사진 key 들을 POST /meta { keys, place } 로 옮깁니다(사진의 place 가 빈 값이라 oldPlace 로는 못 찾습니다)
     · 「기타 일정」 → 그 안에 모인 1~4장짜리 장소들을 하나씩 옮깁니다 */
  async function applyMerge(name) {
    const t = trip(); if (!t) return;
    if (!editOn()) { lockedToast(); return; }
    const target = String(name || '').trim().slice(0, 60);
    if (!target) { toast('합칠 장소 이름을 입력해 주세요'); return; }
    if (target === MISC_PLACE) { toast('「' + MISC_PLACE + '」은 묶음 패널 이름입니다 — 다른 장소 이름을 써 주세요', { ms: 3200 }); return; }
    const groups = placeSelGroups();
    if (groups.length < 2) { toast('장소를 2곳 이상 골라 주세요'); return; }
    const all = G.cache[t.id] || [];
    /* 실제로 옮길 장소 이름 목록 — 「기타 일정」은 안의 장소들로 풀어서 */
    const moves = [];
    const seen = {};
    const addMove = nm => {
      const n = String(nm || '').trim();
      if (!n || n === target || seen[n]) return;
      seen[n] = 1; moves.push(n);
    };
    groups.forEach(g => {
      if (g.misc) { (g.places || []).forEach(addMove); return; }
      if (g.place !== NO_PLACE) addMove(g.place);
    });
    const noPlaceOn = groups.some(g => g.place === NO_PLACE);
    const noPlaceItems = noPlaceOn ? (all.filter(p => placeOf(p) === NO_PLACE)) : [];
    const btn = document.querySelector('#layer .psheet.merge [data-act="gal:msave"]');
    if (btn) { btn.disabled = true; btn.textContent = '합치는 중…'; }
    let moved = 0, last = null;
    try {
      if (on()) {
        const custom = G.places[t.id] || [];
        for (const nm of moves) {
          const count = all.filter(p => placeOf(p) === nm).length;
          /* 사진이 있거나 빈 패널로 만들어 둔 장소만 서버에 보냅니다 */
          if (!count && custom.indexOf(nm) < 0) continue;
          last = await postJson(metaUrl(t.id), { oldPlace: nm, newPlace: target });
          moved += count;
        }
        if (noPlaceItems.length) {
          last = await postJson(metaUrl(t.id), { keys: noPlaceItems.map(p => p.key || p.id), place: target });
          moved += noPlaceItems.length;
        }
        /* 사진이 한 장도 없는 빈 패널끼리 합칠 때 — 새 이름 패널을 만들어 둡니다 */
        if (!last) last = await postJson(metaUrl(t.id), { addPlace: target });
      } else {
        /* R2 없이 이 기기에만 쓰는 경우 — IndexedDB 의 사진 장소를 바꿉니다 */
        for (const p of all) {
          const k = placeOf(p);
          if (groups.some(g => g.place === k || (g.misc && (g.places || []).indexOf(k) >= 0))) {
            const db = await idbGet(p.id);
            if (db) { db.place = target; await idbPut(db); }
            moved++;
          }
        }
      }
      groups.forEach(g => (g.items || []).forEach(p => { p.place = target; }));
      /* 화면의 빈 패널 목록도 새 상태에 맞춥니다 */
      if (last && Array.isArray(last.customPlaces)) G.places[t.id] = last.customPlaces.slice(0, 200);
      else {
        const old = [];
        groups.forEach(g => { old.push(g.place); (g.places || []).forEach(n => old.push(n)); });
        const cur = (G.places[t.id] || []).map(n => (old.indexOf(n) >= 0 ? target : n)).filter((n, i, a) => a.indexOf(n) === i);
        G.places[t.id] = cur;
        if (!on()) saveLocalPlaces(t.id, cur);
      }
      placePickReset();
      closeMerge();
      repaint();
      toast('장소 ' + groups.length + '곳 · 사진 ' + moved + '장을 「' + target + '」로 합쳤습니다', { ms: 3000 });
      try { if (T().histSyncSoon) T().histSyncSoon(); } catch (e) { }
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = '병합'; }
      toast('장소를 합치지 못했습니다: ' + e.message, { ms: 4000 });
      /* 서버에는 일부만 바뀌었올 수 있으니 목록을 다시 읽어 화면을 사실과 맞춤니다 */
      if (on()) { try { delete G.cache[t.id]; load(t.id); } catch (_) { } }
    }
  }
  /* ===================== ✋ 꾹 눌러 끌어 연속 선택 =====================
     잠금을 푼 화면에서 사진을 꾹 누르고(모바일 380ms·마우스 200ms) 손가락을 떼지 않은 채 옆으로 끌면
     처음 누른 사진부터 지금 손가락이 닿은 사진까지가 한 번에 골라집니다(범위 선택 — 빨리 끌어도 중간 사진이 빠지지 않음).
     · 누른 채 10px 넘게 움직이면 일반 스크롤로 보고 연속 선택을 시작하지 않습니다.
     · 시작한 뒤에는 touchmove 를 막아 화면이 스크롤되지 않고, 손을 떼면 고른 결과만 남깁니다.
     · 시작 사진이 이미 골라져 있었으면 같은 범위를 도리어 풉니다.
     · 끝난 직후의 click(뷰어 열기)은 G.dragSuppress 로 막습니다. */
  const DRAG = { armed: false, on: false, pid: null, x: 0, y: 0, lx: 0, ly: 0, idx: -1, mode: 'add', base: null, timer: 0, raf: 0 };
  /* 화면에 실제로 보이는 썸네일만, 화면에 그려진 순서대로 */
  function phOrder() {
    const out = [];
    Array.prototype.forEach.call(document.querySelectorAll('#view .galpanel .ph'), el => {
      if (!el.getClientRects().length) return;      /* 접힌 패널·필터로 가려진 사진은 빼고 */
      out.push({ id: el.dataset.id, el: el });
    });
    return out;
  }
  function dragIndex(id) {
    const order = phOrder();
    for (let i = 0; i < order.length; i++) if (order[i].id === id) return i;
    return -1;
  }
  function dragHit(x, y) {
    let el = null;
    try { el = document.elementFromPoint(x, y); } catch (e) { el = null; }
    const ph = el && el.closest ? el.closest('#view .galpanel .ph') : null;
    return ph ? dragIndex(ph.dataset.id) : -1;
  }
  function dragBegin() {
    const order = phOrder();
    if (DRAG.idx < 0 || !order[DRAG.idx]) return;
    DRAG.on = true;
    /* 시작 사진이 골라져 있었으면 풀기, 아니면 고르기 */
    DRAG.mode = G.sel.ids[order[DRAG.idx].id] ? 'remove' : 'add';
    DRAG.base = Object.assign({}, G.sel.ids);
    try { document.body.classList.add('galdrag'); } catch (e) { }
    try { if (navigator.vibrate) navigator.vibrate(20); } catch (e) { }
    dragPaint(DRAG.idx);
    dragTick();
  }
  function dragPaint(toIdx) {
    const order = phOrder();
    if (!order.length) return;
    const a = Math.max(0, Math.min(DRAG.idx, toIdx));
    const b = Math.min(order.length - 1, Math.max(DRAG.idx, toIdx));
    const ids = {};
    order.forEach((o, i) => {
      const v = (i >= a && i <= b) ? (DRAG.mode === 'add') : !!DRAG.base[o.id];
      if (v) ids[o.id] = true;
    });
    G.sel.ids = ids;
    paintSel();
  }
  /* 손가락이 화면 가장자리에 닿으면 그 방향으로 조금씩 스크롤하며 계속 고릅니다 */
  function dragTick() {
    DRAG.raf = 0;
    if (!DRAG.on) return;
    const H = window.innerHeight, m = 88;
    let dy = 0;
    if (DRAG.ly && DRAG.ly < m) dy = -Math.ceil((m - DRAG.ly) / 7);
    else if (DRAG.ly && DRAG.ly > H - m) dy = Math.ceil((DRAG.ly - (H - m)) / 7);
    if (dy) {
      try { window.scrollBy(0, dy); } catch (e) { }
      const i = dragHit(DRAG.lx, DRAG.ly);
      if (i >= 0) dragPaint(i);
    }
    DRAG.raf = requestAnimationFrame(dragTick);
  }
  function dragAbort() {
    clearTimeout(DRAG.timer); DRAG.timer = 0;
    DRAG.armed = false; DRAG.pid = null; DRAG.idx = -1;
  }
  function dragEnd() {
    const was = DRAG.on;
    dragAbort();
    DRAG.on = false; DRAG.base = null;
    if (DRAG.raf) { try { cancelAnimationFrame(DRAG.raf); } catch (e) { } DRAG.raf = 0; }
    try { document.body.classList.remove('galdrag'); } catch (e) { }
    if (was) G.dragSuppress = Date.now();
  }

  /* 📍 선택 사진 장소 변경 — 사진 한 장짜리 장소 지정과 같은 목록·직접 입력 */
  function openBulkPlace() {
    const t = trip(); if (!t) return;
    if (!editOn()) { lockedToast(); return; }
    const photos = (G.cache[t.id] || []).filter(p => G.sel.ids[p.id]);
    if (!photos.length) { toast('장소를 바꿀 사진을 먼저 골라 주세요'); return; }
    const places = panelPlaceNames(t);
    const cur = selCommonPlace(photos);
    const layer = document.getElementById('layer');
    layer.innerHTML = '<div class="mask"><div class="psheet">' +
      '<div class="cshead"><b>📍 장소 변경</b><span class="sp"></span><button data-act="gal:bsclose" aria-label="닫기">✕</button></div>' +
      '<div class="csbody"><div class="pnote">고른 사진·영상 <b>' + photos.length + '장</b>의 장소를 한 번에 바꿉니다.</div>' +
      (places.length
        ? '<div class="cchips wrap">' + places.map(n =>
          '<button class="cchip' + (n === cur ? ' on' : '') + '" data-act="gal:bset" data-place="' + esc2(n) + '">' + esc2(n) + '</button>').join('') + '</div>'
        : '<div class="pnote">갤러리에 만든 장소 패널이 여기에 나옵니다 — 아래에 새 장소 이름을 직접 입력해도 됩니다.</div>') +
      '<div class="csrow"><input class="cplace" maxlength="60" placeholder="장소 이름 직접 입력" value="' + esc2(cur) + '">' +
      '<button class="btn primary" data-act="gal:bssave">저장</button></div>' +
      '<div class="csrow end"><button class="btn ghost sm" data-act="gal:bsclear">위치 미분류로</button></div>' +
      '</div></div></div>';
    document.body.style.overflow = 'hidden'; document.body.classList.add('has-modal');
    const inp = layer.querySelector('.cplace');
    if (inp) {
      if (!cur) inp.value = '';
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); applyBulkPlace(inp.value); } });
    }
  }
  function closeBulkPlace() {
    const L = document.getElementById('layer');
    if (!L || !L.querySelector('.psheet')) return;
    L.innerHTML = '';
    document.body.style.overflow = ''; document.body.classList.remove('has-modal');
  }
  /* 고른 사진 전부의 place 를 POST /meta { keys, place } 한 번으로 바꿉니다 */
  async function applyBulkPlace(name) {
    const t = trip(); if (!t) return;
    if (!editOn()) { lockedToast(); return; }
    const place = String(name || '').trim().slice(0, 60);
    if (place === MISC_PLACE) { toast('「' + MISC_PLACE + '」은 묶음 패널 이름입니다 — 다른 장소 이름을 써 주세요', { ms: 3200 }); return; }
    const photos = (G.cache[t.id] || []).filter(p => G.sel.ids[p.id]);
    if (!photos.length) { toast('장소를 바꿀 사진을 먼저 골라 주세요'); return; }
    const keys = photos.map(p => p.key || p.id);
    try {
      let j = null;
      if (on()) j = await postJson(metaUrl(t.id), { keys: keys, place: place });
      else {
        for (const p of photos) { const db = await idbGet(p.id); if (db) { db.place = place; await idbPut(db); } }
      }
      photos.forEach(p => { p.place = place; });
      syncPlaces(t.id, j);
      closeBulkPlace();
      selReset();
      repaint();
      toast(place
        ? ('사진 ' + photos.length + '장의 장소를 「' + place + '」로 바꿨습니다')
        : ('사진 ' + photos.length + '장을 「' + NO_PLACE + '」로 옮겼습니다'), { ms: 2600 });
      try { if (T().histSyncSoon) T().histSyncSoon(); } catch (e) { }
    } catch (e) { toast('장소를 바꾸지 못했습니다: ' + e.message, { ms: 3600 }); }
  }

  /* ✏️ 장소 패널 이름 한 번에 바꾸기 (관리자만) */
  function openRename(oldPlace) {
    if (!oldPlace || reservedPlace(oldPlace)) return;
    if (!editOn()) { lockedToast(); return; }
    const t = trip(); if (!t) return;
    const n = (G.cache[t.id] || []).filter(p => placeOf(p) === oldPlace).length;
    const layer = document.getElementById('layer');
    layer.innerHTML = '<div class="mask"><div class="psheet">' +
      '<div class="cshead"><b>✏️ 장소 이름 수정</b><span class="sp"></span><button data-act="gal:rclose" aria-label="닫기">✕</button></div>' +
      '<div class="csbody"><div class="pnote">이 장소 패널의 사진 <b>' + n + '장</b>의 장소 이름을 한 번에 바꿉니다.</div>' +
      '<input class="cplace" maxlength="60" value="' + esc2(oldPlace) + '" placeholder="장소 이름">' +
      '<div class="csrow end"><button class="btn ghost" data-act="gal:rclose">취소</button>' +
      '<button class="btn primary" data-act="gal:rsave" data-place="' + esc2(oldPlace) + '">저장</button></div></div></div></div>';
    document.body.style.overflow = 'hidden'; document.body.classList.add('has-modal');
    const inp = layer.querySelector('.cplace');
    if (inp) { inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doRename(oldPlace, inp.value); } }); inp.focus(); }
  }
  function closeRename() {
    document.getElementById('layer').innerHTML = '';
    document.body.style.overflow = ''; document.body.classList.remove('has-modal');
  }
  async function doRename(oldPlace, name) {
    const t = trip(); if (!t) return;
    const place = String(name || '').trim().slice(0, 60);
    if (!place) { toast('새 장소 이름을 입력해 주세요'); return; }
    if (place === MISC_PLACE) { toast('「' + MISC_PLACE + '」은 묶음 패널 이름입니다 — 다른 이름을 써 주세요', { ms: 3200 }); return; }
    const mine = (G.cache[t.id] || []).filter(p => placeOf(p) === oldPlace);
    const keys = mine.map(p => p.key || p.id);
    try {
      let j = null;
      if (on()) j = await postJson(metaUrl(t.id), { oldPlace: oldPlace, newPlace: place, keys: keys });
      else {
        for (const p of mine) { const db = await idbGet(p.id); if (db) { db.place = place; await idbPut(db); } }
      }
      mine.forEach(p => { p.place = place; });
      syncPlaces(t.id, j);
      closeRename(); repaint();
      toast('장소 이름을 「' + place + '」로 바꿨습니다', { ms: 2400 });
    } catch (e) { toast('이름을 바꾸지 못했습니다: ' + e.message, { ms: 3600 }); }
  }
  /* 응답에 따라 빈 패널 목록(customPlaces)을 맞춥니다 */
  function syncPlaces(tripId, j) {
    if (j && Array.isArray(j.customPlaces)) { G.places[tripId] = j.customPlaces.slice(0, 200); return; }
    /* 로컬 모드 — 화면의 사진이 있는 장소만 남깁니다 */
    const cur = G.places[tripId] || [];
    const have = new Set((G.cache[tripId] || []).map(placeOf));
    G.places[tripId] = cur.filter(n => !have.has(n));
    saveLocalPlaces(tripId, G.places[tripId]);
  }

  /* ＋ 장소 — 사진이 없어도 장소 패널을 미리 만듭니다 (관리자만) */
  function openAddPlace() {
    if (!editOn()) { lockedToast(); return; }
    const t = trip(); if (!t) return;
    const places = [];
    (t.items || []).forEach(i => { const n = String(i.title || '').trim(); if (n && !reservedPlace(n) && places.indexOf(n) < 0) places.push(n); });
    (G.cache[t.id] || []).forEach(x => { const n = String(x.place || '').trim(); if (n && !reservedPlace(n) && places.indexOf(n) < 0) places.push(n); });
    (G.places[t.id] || []).forEach(n => { if (n && !reservedPlace(n) && places.indexOf(n) < 0) places.push(n); });
    const layer = document.getElementById('layer');
    layer.innerHTML = '<div class="mask"><div class="psheet">' +
      '<div class="cshead"><b>＋ 장소 추가</b><span class="sp"></span><button data-act="gal:rclose" aria-label="닫기">✕</button></div>' +
      '<div class="csbody"><div class="pnote">사진이 아직 없어도 장소 패널을 미리 만들어 둘 수 있습니다.</div>' +
      (places.length ? '<div class="cchips wrap">' + places.slice(0, 24).map(n =>
        '<button class="cchip" data-act="gal:addset" data-place="' + esc2(n) + '">' + esc2(n) + '</button>').join('') + '</div>' : '') +
      '<div class="csrow"><input class="cplace" maxlength="60" placeholder="새 장소 이름" enterkeyhint="done">' +
      '<button class="btn primary" data-act="gal:addsave">만들기</button></div></div></div></div>';
    document.body.style.overflow = 'hidden'; document.body.classList.add('has-modal');
    const inp = layer.querySelector('.cplace');
    if (inp) { inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addPlace(inp.value); } }); inp.focus(); }
  }
  async function addPlace(name) {
    const t = trip(); if (!t) return;
    const place = String(name || '').trim().slice(0, 60);
    if (!place) { toast('장소 이름을 입력해 주세요'); return; }
    if (place === NO_PLACE) { toast('「' + NO_PLACE + '」는 기본 패널입니다'); return; }
    if (place === MISC_PLACE) { toast('「' + MISC_PLACE + '」는 묶음 패널 이름입니다 — 다른 이름을 써 주세요', { ms: 3200 }); return; }
    try {
      let j = null;
      if (on()) j = await postJson(metaUrl(t.id), { addPlace: place });
      const cur = G.places[t.id] || [];
      G.places[t.id] = (j && Array.isArray(j.customPlaces)) ? j.customPlaces.slice(0, 200)
        : (cur.indexOf(place) < 0 ? cur.concat([place]) : cur);
      if (!on()) saveLocalPlaces(t.id, G.places[t.id]);
      /* 방금 만든 패널은 바로 펼쳐서 보여 줍니다(그 외 패널은 그대로) */
      const st = uiState(t); st.mode = 'solo'; st.solo = place;
      closeRename(); repaint();
      toast('「' + place + '」 패널을 만들었습니다', { ms: 2200 });
    } catch (e) { toast('장소를 추가하지 못했습니다: ' + e.message, { ms: 3600 }); }
  }
  /* 🗑 장소 패널 삭제 — 사진은 지우지 않고 「위치 미분류」로 (관리자만) */
  async function removePlace(name) {
    if (!name || reservedPlace(name)) return;
    if (!editOn()) { lockedToast(); return; }
    const t = trip(); if (!t) return;
    const mine = (G.cache[t.id] || []).filter(p => placeOf(p) === name);
    const msg = mine.length
      ? ('「' + name + '」 패널을 지울까요?\n사진 ' + mine.length + '장은 지우지 않고 「' + NO_PLACE + '」로 옮깁니다.')
      : ('「' + name + '」 빈 패널을 지울까요?');
    if (!confirm(msg)) return;
    try {
      let j = null;
      if (on()) j = await postJson(metaUrl(t.id), { removePlace: name, keys: mine.map(p => p.key || p.id) });
      else {
        for (const p of mine) { const db = await idbGet(p.id); if (db) { db.place = ''; await idbPut(db); } }
      }
      mine.forEach(p => { p.place = ''; });
      if (j && Array.isArray(j.customPlaces)) G.places[t.id] = j.customPlaces.slice(0, 200);
      else G.places[t.id] = (G.places[t.id] || []).filter(n => n !== name);
      if (!on()) saveLocalPlaces(t.id, G.places[t.id]);
      repaint();
      toast('패널을 지웠습니다 — 사진은 「' + NO_PLACE + '」로 옮겼습니다', { ms: 2600 });
    } catch (e) { toast('패널을 지우지 못했습니다: ' + e.message, { ms: 3600 }); }
  }

  /* ---------------- 공유 (카카오톡·인스타그램 등 시스템 공유 시트) ----------------
     링크가 아니라 실제 사진/영상 파일로 보내야 카톡·인스타에 바로 올라가므로
     지금 보는 사진을 fetch → Blob → File 로 만들어 navigator.share({ files }) 로 넘깁니다.
     파일 공유를 못 하는 브라우저(PC 크롬 등)에서는 원본 열기/저장을 안내합니다
     — 관리자 화면의 파일 주소에는 업로드 토큰이, 공유 화면의 주소에는 가족 앨범 전체 열람 권한이
       들어 있어 링크를 그대로 넘기면 의도보다 많은 것이 열리기 때문입니다. */
  async function shareCurrent() {
    const v = G.viewer; if (!v || G.sharing) return;
    const p = vPhotos()[v.idx]; if (!p) return;
    const btn = document.querySelector('#layer .vnav [data-act="gal:share"]');
    const LABEL = '📤 공유';
    G.sharing = true;
    if (btn) { btn.disabled = true; btn.classList.add('busy'); btn.textContent = '준비 중…'; }
    const restore = () => {
      G.sharing = false;
      if (btn) { btn.disabled = false; btn.classList.remove('busy'); btn.textContent = LABEL; }
    };
    try {
      const r = await fetch(p.src, { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const blob = await r.blob();
      const type = blob.type || (isVideo(p) ? 'video/mp4' : 'image/jpeg');
      let name = p.name || ('photo.' + (extFor(type) || 'jpg'));
      const ext = extFor(type);
      if (ext && !new RegExp('\\.' + ext + '$', 'i').test(name)) name = name.replace(/\.[^.]+$/, '') + '.' + ext;
      let file = null;
      try { file = new File([blob], name, { type: type }); } catch (e) { file = null; }
      if (file && navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        restore();                       /* 공유 창이 뜨기 전에 버튼을 원래대로 */
        await navigator.share({ files: [file] });
        return;
      }
      toast('이 브라우저에서는 파일 공유를 지원하지 않아요. 아래 「원본 열기」로 저장한 뒤 보내 주세요.', { ms: 4200 });
    } catch (e) {
      /* 사용자가 공유 창을 닫은 경우(AbortError)는 조용히 넘어갑니다 */
      if (e && (e.name === 'AbortError' || e.name === 'NotAllowedError')) return;
      toast('공유하지 못했습니다: ' + ((e && e.message) || e), { ms: 3600 });
    } finally { restore(); }
  }

  async function delPhoto(t, id) {
    if (guest()) { toast('가족 공유 링크에서는 사진을 지울 수 없습니다'); return; }
    if (!editOn()) { lockedToast(); return; }
    const photos = G.cache[t.id] || [];
    const p = photos.find(x => x.id === id);
    if (!p) return;
    if (!confirm('이 사진을 삭제할까요?')) return;
    try {
      if (on()) {
        const r = await fetch(base() + '/object?key=' + p.key.split('/').map(encodeURIComponent).join('/'), { method: 'DELETE', headers: { Authorization: 'Bearer ' + (cfg().token || '') } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
      } else {
        await idbDel(p.id);
      }
      G.cache[t.id] = photos.filter(x => x.id !== id);
      /* 고른 사진을 지웠으면 선택에서도 뺍니다(고른 장수·장소 변경이 어긋나지 않게) */
      if (G.sel.ids[id]) { delete G.sel.ids[id]; paintSel(); }
      if (G.viewer) { if (G.cache[t.id].length === 0) closeViewer(); else { G.viewer.idx = Math.min(G.viewer.idx, G.cache[t.id].length - 1); drawViewer(); } }
      repaint();
      toast('삭제했습니다');
    } catch (e) { toast('삭제하지 못했습니다: ' + e.message, { ms: 3600 }); }
  }

  /* ---------------- 스와이프·키보드 (한 번만 등록) ---------------- */
  const SW = { id: null, x: 0, y: 0, dx: 0, axis: '', stage: null };
  (function bindOnce() {
    const layerEl = document.getElementById('layer');
    if (!layerEl) return;
    layerEl.addEventListener('pointerdown', e => {
      if (!G.viewer) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const tgt = e.target;
      if (!tgt.closest || !tgt.closest('.vbody') || tgt.closest('.vsw')) return;
      const stage = layerEl.querySelector('.vstage'); if (!stage) return;
      SW.id = e.pointerId; SW.x = e.clientX; SW.y = e.clientY; SW.dx = 0; SW.axis = ''; SW.stage = stage;
    }, true);
    layerEl.addEventListener('pointermove', e => {
      if (SW.id == null || e.pointerId !== SW.id) return;
      const dx = e.clientX - SW.x, dy = e.clientY - SW.y;
      if (!SW.axis) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        SW.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        if (SW.axis === 'x') { try { SW.stage.setPointerCapture(e.pointerId); } catch (_) { } }
      }
      if (SW.axis !== 'x') return;
      if (e.cancelable) e.preventDefault();
      SW.dx = dx;
      SW.stage.style.transition = 'none';
      SW.stage.style.transform = 'translateX(' + dx + 'px)';
      SW.stage.style.opacity = String(Math.max(.55, 1 - Math.abs(dx) / 420));
    }, true);
    const endSwipe = e => {
      if (SW.id == null) return;
      if (e && e.pointerId != null && e.pointerId !== SW.id) return;
      const dx = SW.dx, axis = SW.axis, stage = SW.stage;
      SW.id = null; SW.axis = ''; SW.dx = 0; SW.stage = null;
      if (!stage || axis !== 'x') return;
      if (dx <= -45) { G.swipedAt = Date.now(); stepViewer(1); return; }
      if (dx >= 45) { G.swipedAt = Date.now(); stepViewer(-1); return; }
      stage.style.transition = 'transform .2s cubic-bezier(.22,.7,.3,1), opacity .2s ease-out';
      stage.style.transform = 'translateX(0)'; stage.style.opacity = '1';
    };
    layerEl.addEventListener('pointerup', endSwipe, true);
    layerEl.addEventListener('pointercancel', endSwipe, true);
    /* 화면 폭·글자 크기가 바뀌면 탭 줄 높이도 바뀌므로 장소 버튼 줄 붙는 자리를 다시 재겠습니다 */
    window.addEventListener('resize', syncStickyTop);
    window.addEventListener('orientationchange', syncStickyTop);

    /* ✋ 꾹 눌러 끌어 연속 선택 — 썸네일 위에서만 동작합니다(잠금 해제 상태) */
    document.addEventListener('pointerdown', e => {
      const tgt = e.target;
      if (!tgt || !tgt.closest) return;
      const ph = tgt.closest('#view .galpanel .ph');
      if (!ph || !editOn()) return;
      /* 체크·삭제 버튼은 그 버튼이 직접 처리합니다 */
      if (tgt.closest('[data-act="gal:selck"], [data-act="gal:del"]')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      DRAG.armed = true; DRAG.on = false; DRAG.pid = e.pointerId;
      DRAG.x = DRAG.lx = e.clientX; DRAG.y = DRAG.ly = e.clientY;
      DRAG.idx = dragIndex(ph.dataset.id);
      clearTimeout(DRAG.timer);
      DRAG.timer = setTimeout(() => { if (DRAG.armed) dragBegin(); }, e.pointerType === 'mouse' ? 200 : 380);
    }, true);
    document.addEventListener('pointermove', e => {
      if (DRAG.pid == null || e.pointerId !== DRAG.pid) return;
      DRAG.lx = e.clientX; DRAG.ly = e.clientY;
      if (!DRAG.on) {
        /* 꾹 누르기 전에 손가락이 움직이면 일반 스크롤로 보고 연속 선택을 시작하지 않습니다 */
        if (DRAG.armed && (Math.abs(e.clientX - DRAG.x) > 10 || Math.abs(e.clientY - DRAG.y) > 10)) dragAbort();
        return;
      }
      const i = dragHit(e.clientX, e.clientY);
      if (i >= 0) dragPaint(i);
    }, true);
    /* 끌고 있는 동안에는 화면이 스크롤되지 않게 — 터치는 pointermove 의 preventDefault 로는 막히지 않습니다 */
    document.addEventListener('touchmove', e => {
      if (!DRAG.on) return;
      if (e.cancelable) e.preventDefault();
      const t = e.touches && e.touches[0];
      if (!t) return;
      DRAG.lx = t.clientX; DRAG.ly = t.clientY;
      const i = dragHit(t.clientX, t.clientY);
      if (i >= 0) dragPaint(i);
    }, { passive: false, capture: true });
    document.addEventListener('pointerup', e => { if (DRAG.pid != null && e.pointerId === DRAG.pid) dragEnd(); }, true);
    document.addEventListener('pointercancel', e => { if (DRAG.pid != null && e.pointerId === DRAG.pid) dragEnd(); }, true);
    /* 길게 누르면 뜨는 브라우저 메뉴(이미지 저장)도 막습니다 */
    document.addEventListener('contextmenu', e => {
      if (!DRAG.on && !DRAG.armed) return;
      const ph = e.target && e.target.closest ? e.target.closest('#view .galpanel .ph') : null;
      if (ph) e.preventDefault();
    }, true);

    document.addEventListener('keydown', e => {
      if (!G.viewer) return;
      /* 시트의 입력창에 타이핑 중에는 사진 넘기기·닫기 키를 가로채지 않습니다 */
      const el = e.target;
      const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
      if (typing) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSheets(); }
        return;
      }
      if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); stepViewer(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); stepViewer(1); }
      else if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        if (document.querySelector('#layer .viewer .csheet')) closeSheets(); else closeViewer();
      }
    });
  })();

  /* ---------------- events ---------------- */
  const GAL_ACTS = ['gal:pick', 'gal:view', 'gal:del', 'gal:close', 'gal:prev', 'gal:next', 'gal:share',
    'gal:comments', 'gal:cclose', 'gal:cwho', 'gal:csend', 'gal:cdel', 'gal:place', 'gal:psave', 'gal:pset', 'gal:pclear',
    'gal:rename', 'gal:rclose', 'gal:rsave', 'gal:rmplace', 'gal:addplace', 'gal:addsave', 'gal:addset', 'gal:solo', 'gal:toggle',
    'gal:who', 'gal:mywho', 'gal:whopickset', 'gal:whopickclose', 'gal:whoedit', 'gal:whoset', 'gal:push',
    'gal:selck', 'gal:selend', 'gal:selall', 'gal:selplace', 'gal:bsclose', 'gal:bset', 'gal:bssave', 'gal:bsclear',
    'gal:placeck', 'gal:placeckclear', 'gal:merge', 'gal:mclose', 'gal:mpick', 'gal:msave'];
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const a = el.dataset.act;
    /* 갤러리 버튼만 여기서 처리합니다. 설정 모달의 gal:test / gal:save 는 app.js 가 받아야 하므로
       잡아채지 않고 그대로 흘려 보냅니다(예전에는 이 stopPropagation 때문에 연결 테스트가 먹히지 않았음). */
    if (GAL_ACTS.indexOf(a) < 0) return;
    e.preventDefault(); e.stopPropagation();
    const t = trip();
    if (a === 'gal:pick') { pickFiles(); }
    else if (a === 'gal:view') {
      /* 방금 꾹 눌러 끌어 고른 손가락·마우스면 뷰어가 열리지 않게 */
      if (G.dragSuppress && Date.now() - G.dragSuppress < 700) return;
      if (t) openViewer(t, el.dataset.id);
    }
    else if (a === 'gal:selck') { selToggle(el.dataset.id); }
    else if (a === 'gal:placeck') { placePickToggle(el.dataset.place || ''); }
    else if (a === 'gal:placeckclear') { placePickReset(); repaint(); }
    else if (a === 'gal:merge') { openMerge(); }
    else if (a === 'gal:mclose') { closeMerge(); }
    else if (a === 'gal:mpick') {
      const inp = document.querySelector('#layer .psheet.merge .cplace');
      if (inp) inp.value = el.dataset.place || '';
      Array.prototype.forEach.call(document.querySelectorAll('#layer .psheet.merge .cchip'), b => b.classList.toggle('on', b === el));
    }
    else if (a === 'gal:msave') {
      const inp = document.querySelector('#layer .psheet.merge .cplace');
      applyMerge(inp ? inp.value : '');
    }
    else if (a === 'gal:selend') { selEnd(); }
    else if (a === 'gal:selall') { selAll(); }
    else if (a === 'gal:selplace') { openBulkPlace(); }
    else if (a === 'gal:bsclose') { closeBulkPlace(); }
    else if (a === 'gal:bset') { applyBulkPlace(el.dataset.place || ''); }
    else if (a === 'gal:bssave') {
      const inp = document.querySelector('#layer .psheet .cplace');
      applyBulkPlace(inp ? inp.value : '');
    }
    else if (a === 'gal:bsclear') { applyBulkPlace(''); }
    else if (a === 'gal:del') { if (t) delPhoto(t, el.dataset.id); }
    else if (a === 'gal:close') { closeViewer(); }
    else if (a === 'gal:prev') { stepViewer(-1); }
    else if (a === 'gal:next') { stepViewer(1); }
    else if (a === 'gal:share') { shareCurrent(); }
    else if (a === 'gal:comments') { openComments(); }
    else if (a === 'gal:cclose') { closeSheets(); }
    else if (a === 'gal:cwho') {
      const inp = document.querySelector('#layer .viewer .csheet .csauthor');
      const who = el.dataset.who || '';
      if (inp) inp.value = who;
      setAuthorName(who); paintMyName();
      Array.prototype.forEach.call(document.querySelectorAll('#layer .viewer .csheet .cchip'), b => b.classList.toggle('on', b === el));
    }
    else if (a === 'gal:who') {
      /* ☑ 사진을 골라 둔 채 등록자 필터를 바꾸면 화면에 안 보이는 사진이 선택에 남지 않게 선택을 비웁니다. */
      const who = el.dataset.who || '';
      G.who = (G.who === who) ? '' : who;
      if (selCount()) selReset();
      /* 필터를 걸면 그 사람 사진이 바로 보이게 모든 패널을 펼칩니다 */
      if (G.who && t) { const st = uiState(t); st.mode = 'all'; st.solo = ''; st.closed = {}; }
      repaint();
    }
    else if (a === 'gal:mywho') { openWhoPick(null); }
    else if (a === 'gal:whopickset') {
      const who = el.dataset.who || '';
      if (who) setAuthorName(who);
      paintMyName();
      const cb = G.pickAfter; G.pickAfter = null;
      closeWhoPick();
      /* 탭 안에서 고른 경우 — 같은 탭에서 바로 파일 선택 창을 엽니다(사용자 제스처 유지) */
      if (cb) cb();
    }
    else if (a === 'gal:whopickclose') { G.pickAfter = null; closeWhoPick(); }
    else if (a === 'gal:whoedit') { openWhoEdit(); }
    else if (a === 'gal:whoset') { saveUploader(el.dataset.who || ''); }
    else if (a === 'gal:push') { togglePush(); }
    else if (a === 'gal:csend') { sendComment(); }
    else if (a === 'gal:cdel') { delComment(el.dataset.id); }
    else if (a === 'gal:place') { openPlace(); }
    else if (a === 'gal:psave') {
      const inp = document.querySelector('#layer .viewer .csheet .cplace');
      savePlace(inp ? inp.value : '');
    }
    else if (a === 'gal:pset') { savePlace(el.dataset.place || ''); }
    else if (a === 'gal:pclear') { savePlace(''); }
    else if (a === 'gal:rename') { openRename(el.dataset.place || ''); }
    else if (a === 'gal:rclose') { closeRename(); }
    else if (a === 'gal:rsave') {
      const inp = document.querySelector('#layer .psheet .cplace');
      doRename(el.dataset.place || '', inp ? inp.value : '');
    }
    else if (a === 'gal:rmplace') { removePlace(el.dataset.place || ''); }
    else if (a === 'gal:addplace') { openAddPlace(); }
    else if (a === 'gal:addsave') {
      const inp = document.querySelector('#layer .psheet .cplace');
      addPlace(inp ? inp.value : '');
    }
    else if (a === 'gal:addset') { addPlace(el.dataset.place || ''); }
    else if (a === 'gal:solo') { soloPlace(el.dataset.place || ''); }
    else if (a === 'gal:toggle') { togglePanel(el.dataset.place || ''); }
  }, true);

  /* 제목 줄은 버튼처럼 키보드로도 접고 펼칩니다 (Enter·Space) — 제목 줄 안의 체크·✏️·🗑 은 제 키를 씁니다 */
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target && e.target.closest ? e.target.closest('[data-act="gal:toggle"]') : null;
    if (!el) return;
    if (e.target !== el && e.target.closest('[data-act]:not([data-act="gal:toggle"])')) return;
    e.preventDefault(); e.stopPropagation();
    togglePanel(el.dataset.place || '');
  }, true);

  document.addEventListener('change', e => {
    if (!e.target) return;
    if (e.target.id === 'galFile') { addFiles(e.target.files); e.target.value = ''; }
  });

  window.TravelGallery = {
    tabHtml: tabHtml,
    load: load,
    refresh: function () { const t = trip(); if (t) { delete G.cache[t.id]; load(t.id); } },
    addFiles: addFiles,
    isOn: on,
    exif: parseExif,
    paintPanels: paintPanels,
    resetPanels: resetPanels,
    syncStickyTop: syncStickyTop,
    /* ☑ 사진 고르기 — 고른 사진이 있으면 app.js 의 폰 뒤로가기가 먼저 선택을 풉습니다 */
    selOn: function () { return selCount() > 0; },
    selEnd: function () { selEnd(); },
    /* 화면을 다시 그리는 중(탭 이동·여행 닫기)에는 다시 그리지 않고 선택 상태만 정리 */
    selQuit: function () { selReset(); placePickReset(); },
    selCount: selCount,
    /* 🗂 장소 병합 — 테스트·검증용 */
    placePick: function () { return Object.keys(G.placeSel); },
    selIds: function () { return Object.keys(G.sel.ids); },
    /* 📱 뒤로가기 한 번으로 갤러리의 가장 위 레이어를 닫기 — 닫았으면 true */
    backClose: function () {
      if (document.querySelector('#layer .viewer .csheet')) { closeSheets(); return true; }
      if (G.viewer) { closeViewer(); return true; }
      return false;
    },
    groups: function () {
      const t = trip();
      return t ? panelGroups(G.cache[t.id] || [], G.places[t.id] || []).map(g => ({
        place: g.place, count: g.items.length, empty: !!g.empty, misc: !!g.misc,
        places: (g.places || []).slice(), ids: g.items.map(i => i.id),
      })) : [];
    },
    init: function () { },
  };
})();
