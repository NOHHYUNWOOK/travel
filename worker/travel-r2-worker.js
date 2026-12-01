/**
 * 여행(Travel) 갤러리 — Cloudflare Worker + R2
 * ------------------------------------------------------------------
 * 웹앱(https://nohhyunwook.github.io/travel/)의 📷 갤러리가 이 Worker로 사진·영상을 올리고
 * 목록을 읽고 삭제합니다. 사진은 여행(trip)별 폴더(trips/<여행ID>/)에 저장됩니다.
 *
 * API
 *   GET    /health                     → { ok:true }
 *   GET    /list?trip=<tripId>         → { ok:true, items:[{key,name,size,type,uploaded}] }
 *   POST   /upload?trip=<tripId>&name=<파일명>   (body = 파일 원본, Content-Type 그대로)
 *   GET    /file/<key>?token=<업로드토큰>        → 파일 (이미지 <img> 용, 토큰은 쿼리로도 허용)
 *   DELETE /object?key=<key>           → { ok:true }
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

    if (path === '/health') return json({ ok: true, bucket: !!(env.BUCKET), auth: !!env.UPLOAD_TOKEN });
    if (!authed) return json({ ok: false, error: 'unauthorized' }, 401);
    if (!env.BUCKET) return json({ ok: false, error: 'R2 바인딩(BUCKET)이 없습니다' }, 500);

    const safeName = (n) => String(n || '').replace(/[\\/:*?"<>|#%]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || ('file-' + Date.now());
    const safeTrip = (n) => String(n || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'default';

    try {
      /* --- 목록 --- */
      if (path === '/list' && request.method === 'GET') {
        const trip = safeTrip(url.searchParams.get('trip'));
        const prefix = `trips/${trip}/`;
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
        return json({ ok: true, items: out });
      }

      /* --- 업로드 --- */
      if (path === '/upload' && request.method === 'POST') {
        const trip = safeTrip(url.searchParams.get('trip'));
        const name = safeName(url.searchParams.get('name'));
        const key = `trips/${trip}/${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${name}`;
        const type = request.headers.get('Content-Type') || 'application/octet-stream';
        const len = Number(request.headers.get('Content-Length') || 0);
        const MAX = Number(env.MAX_BYTES || 200 * 1024 * 1024);
        if (len && len > MAX) return json({ ok: false, error: '파일이 너무 큽니다 (최대 ' + Math.round(MAX / 1048576) + 'MB)' }, 413);
        const body = await request.arrayBuffer();
        if (body.byteLength > MAX) return json({ ok: false, error: '파일이 너무 큽니다' }, 413);
        await env.BUCKET.put(key, body, {
          httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000' },
          customMetadata: { name },
        });
        return json({ ok: true, key, name, size: body.byteLength, type });
      }

      /* --- 파일 보기 --- */
      if (path.startsWith('/file/') && request.method === 'GET') {
        const key = decodeURIComponent(path.slice('/file/'.length));
        if (!key.startsWith('trips/')) return json({ ok: false, error: 'bad key' }, 400);
        const obj = await env.BUCKET.get(key);
        if (!obj) return new Response('not found', { status: 404, headers: cors });
        const h = new Headers(cors);
        if (obj.httpMetadata && obj.httpMetadata.contentType) h.set('Content-Type', obj.httpMetadata.contentType);
        if (obj.httpMetadata && obj.httpMetadata.cacheControl) h.set('Cache-Control', obj.httpMetadata.cacheControl);
        h.set('ETag', obj.httpEtag);
        // 동영상은 Range 요청을 그대로 넘겨 재생/탐색이 되게 합니다
        if (request.headers.get('Range')) h.set('Accept-Ranges', 'bytes');
        return new Response(obj.body, { status: 200, headers: h });
      }

      /* --- 삭제 --- */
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
