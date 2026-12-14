'use strict';
/* =========================================================================
   여행 앱 service worker — 새 사진 알림(Web Push)만 담당합니다.
   ⚠️ fetch 이벤트를 등록하지 않습니다 — 요청을 가로채거나 캐시하지 않습니다.
      (앱은 index.html 의 ?v= 쿼리로 캐시를 무효화하므로, 여기서 캐시하면
       새 버전이 늦게 뜹니다. install/activate/push/notificationclick 만 처리)
   ========================================================================= */
const DB = 'travel-push-db';
const STORE = 'kv';
const ICON = './icons/icon-192.png';

function dbOpen() {
  return new Promise((res, rej) => {
    const rq = indexedDB.open(DB, 1);
    rq.onupgradeneeded = () => {
      const d = rq.result;
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE);
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}
function kvGet(key) {
  return dbOpen().then(d => new Promise((res, rej) => {
    const rq = d.transaction(STORE, 'readonly').objectStore(STORE).get(key);
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  })).catch(() => 0);
}
function kvSet(key, val) {
  return dbOpen().then(d => new Promise((res, rej) => {
    const rq = d.transaction(STORE, 'readwrite').objectStore(STORE).put(val, key);
    rq.onsuccess = () => res(val);
    rq.onerror = () => rej(rq.error);
  })).catch(() => null);
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

/* 📷 새 사진·영상 알림 — 미확인 개수를 IndexedDB 에 쌓고 앱 아이콘 배지(Badging API)에 표시 */
self.addEventListener('push', event => {
  let d = {};
  try { d = event.data ? (event.data.json() || {}) : {}; } catch (e) { d = {}; }
  const title = String(d.title || '📷 새 사진이 올라왔어요');
  const body = String(d.body || '새 사진·영상이 등록되었습니다');
  const count = Math.max(1, Number(d.count) || 1);
  const tripId = String(d.tripId || '');
  const url = String(d.url || './');
  event.waitUntil((async () => {
    const prev = Number(await kvGet('unread')) || 0;
    const unread = prev + count;
    await kvSet('unread', unread);
    try {
      if ('setAppBadge' in self.registration) await self.registration.setAppBadge(unread);
    } catch (e) { }
    try {
      await self.registration.showNotification(title, {
        body: body,
        icon: ICON,
        badge: ICON,
        tag: 'travel-gallery-new',
        renotify: true,
        data: { url: url, tripId: tripId, unread: unread },
      });
    } catch (e) { }
    try {
      const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      cs.forEach(c => {
        try { c.postMessage({ type: 'TRAVEL_NEW_PHOTOS', unread: unread, tripId: tripId }); } catch (e) { }
      });
    } catch (e) { }
  })());
});

/* 알림을 누르면 앱 창을 앞으로 (없으면 새로 엽니다) */
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const data = event.notification.data || {};
  const url = String(data.url || './');
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (!c.url || c.url.indexOf('sw.js') >= 0) continue;
      try {
        if ('focus' in c) { await c.focus(); return; }
      } catch (e) { }
    }
    if (self.clients.openWindow) await self.clients.openWindow(url);
  })());
});
