/**
 * 여행(Travel) 갤러리 — Cloudflare Worker + R2
 * ------------------------------------------------------------------
 * 웹앱(https://nohhyunwook.github.io/travel/)의 📷 갤러리가 이 Worker로 사진·영상을 올리고
 * 목록을 읽고 삭제합니다. 사진은 여행(trip)별 폴더(trips/<여행ID>/)에 저장됩니다.
 *
 * [관리자 · 앱을 쓰는 노현욱 님]  Authorization: Bearer <UPLOAD_TOKEN> 필요
 *   GET    /health                              → { ok:true }
 *   GET    /list?trip=<tripId>                   → { ok:true, items:[{key,name,size,type,uploaded}] }
 *   POST   /upload?trip=<tripId>&name=<파일명>   (body = 파일 원본, Content-Type 그대로)
 *   GET    /file/<key>?token=<업로드토큰>        → 파일 (이미지 <img> 용, 토큰은 쿼리로도 허용)
 *   DELETE /object?key=<key>                     → { ok:true }
 *
 * [가족 공유 · 링크를 받은 사람] 토큰 없이 shareId 만으로 (삭제 불가)
 *   POST   /share/create                         (관리자 토큰 필요) body { shareId, tripSnapshot }
 *   DELETE /share/<shareId>                      (관리자 토큰 필요) 공유 회수
 *   GET    /share/<shareId>                      → { ok:true, tripId, updatedAt, packingUpdatedAt, trip:<스냅샷> }
 *   GET    /share/<shareId>/list                 → 그 여행 폴더의 사진 목록
 *   POST   /share/<shareId>/upload?name=<파일명> → 그 여행 폴더로 사진·영상 올리기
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = env.ALLOWED_ORIGIN || '*';
    const cors = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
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

    if (path === '/health') return json({ ok: true, bucket: !!(env.BUCKET), auth: !!env.UPLOAD_TOKEN, share: true });

    const safeName = (n) => String(n || '').replace(/[\\/:*?"<>|#%]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || ('file-' + Date.now());
    const safeTrip = (n) => String(n || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'default';

    const listPrefix = async (prefix) => {
      const out = [];
      let cursor;
      do {
        const res = await env.BUCKET.list({ prefix, cursor, limit: 1000, include: ['customMetadata', 'httpMetadata'] });
        for (const o of res.objects) {
          out.push({
            key: o.key,
            name: (o.customMetadata && o.customMetadata.name) || o.key.split('/').pop(),
            size: o.size,
            type: (o.httpMetadata && o.httpMetadata.contentType) || '',
            uploaded: o.uploaded ? new Date(o.uploaded).toISOString() : '',
          });
        }
        cursor = res.truncated ? res.cursor : undefined;
      } while (cursor);
      out.sort((a, b) => String(a.uploaded).localeCompare(String(b.uploaded)) || a.key.localeCompare(b.key));
      return out;
    };

    const putFile = async (trip, name, request) => {
      const key = `trips/${trip}/${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${name}`;
      const type = request.headers.get('Content-Type') || 'application/octet-stream';
      const len = Number(request.headers.get('Content-Length') || 0);
      const MAX = Number(env.MAX_BYTES || 200 * 1024 * 1024);
      if (len && len > MAX) return { err: '파일이 너무 큽니다 (최대 ' + Math.round(MAX / 1048576) + 'MB)', status: 413 };
      const body = await request.arrayBuffer();
      if (body.byteLength > MAX) return { err: '파일이 너무 큽니다', status: 413 };
      await env.BUCKET.put(key, body, {
        httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000' },
        customMetadata: { name },
      });
      return { key, name, size: body.byteLength, type };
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

    try {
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

      /* 공유된 여행의 사진 목록 */
      const mShareList = path.match(/^\/share\/([A-Za-z0-9_-]{16,64})\/list$/);
      if (mShareList && request.method === 'GET') {
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        const rec = await readShare(mShareList[1]);
        if (!rec) return json({ ok: false, error: '공유가 종료되었거나 없는 링크입니다' }, 404);
        return json({ ok: true, items: await listPrefix(`trips/${rec.tripId}/`) });
      }

      /* 가족 폰에서 사진·영상 올리기 */
      const mShareUp = path.match(/^\/share\/([A-Za-z0-9_-]{16,64})\/upload$/);
      if (mShareUp && request.method === 'POST') {
        if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);
        const rec = await readShare(mShareUp[1]);
        if (!rec) return json({ ok: false, error: '공유가 종료되었거나 없는 링크입니다' }, 404);
        const type = request.headers.get('Content-Type') || 'application/octet-stream';
        if (!/^(image|video)\//i.test(type)) return json({ ok: false, error: '사진·영상만 올릴 수 있습니다' }, 415);
        const res = await putFile(rec.tripId, safeName(url.searchParams.get('name')), request);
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
         관리자 (앱 본체) — 토큰 필요
         ============================================================ */
      if (!authed) return json({ ok: false, error: 'unauthorized' }, 401);
      if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);

      /* --- 목록 --- */
      if (path === '/list' && request.method === 'GET') {
        const trip = safeTrip(url.searchParams.get('trip'));
        return json({ ok: true, items: await listPrefix(`trips/${trip}/`) });
      }

      /* --- 업로드 --- */
      if (path === '/upload' && request.method === 'POST') {
        const trip = safeTrip(url.searchParams.get('trip'));
        const res = await putFile(trip, safeName(url.searchParams.get('name')), request);
        if (res.err) return json({ ok: false, error: res.err }, res.status || 400);
        return json(Object.assign({ ok: true }, res));
      }

      /* --- 파일 보기 --- */
      if (path.startsWith('/file/') && request.method === 'GET') {
        const key = decodeURIComponent(path.slice('/file/'.length));
        if (!key.startsWith('trips/')) return json({ ok: false, error: 'bad key' }, 400);
        return sendFile(key, request);
      }

      /* --- 삭제 (관리자만) --- */
      if ((path === '/object' || path === '/delete') && (request.method === 'DELETE' || request.method === 'POST')) {
        const key = url.searchParams.get('key') || '';
        if (!key.startsWith('trips/')) return json({ ok: false, error: 'bad key' }, 400);
        await env.BUCKET.delete(key);
        return json({ ok: true, key });
      }

      return json({ ok: false, error: 'not found' }, 404);
    } catch (e) {
      return json({ ok: false, error: String(e && e.message || e) }, 500);
    }
  },
};
