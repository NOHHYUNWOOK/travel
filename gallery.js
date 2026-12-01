'use strict';
/* =========================================================================
   여행 갤러리 — Cloudflare R2 Worker 업로드/조회/삭제 + 이 기기(IndexedDB) 미리보기
   Worker: worker/travel-r2-worker.js
   ========================================================================= */
(function () {
  const T = () => window.__travel;
  const G = { cache: {}, loading: {}, urls: {}, status: '', viewer: null, pending: 0 };

  function cfg() { return T().GAL; }
  /* 🔗 가족 공유 링크로 열었을 때 — 토큰 없이 shareId 로만 오갑니다 */
  function shared() { const S = T().SHARE; return !!(S && S.id && S.worker); }
  /* 👨‍👩‍👧‍👦 가족 전체 공유 링크로 열었을 때 — 토큰 없이 familyKey 로만 */
  function fam() { const F = T().FAM; return !!(F && F.key && F.worker); }
  /* 손님 모드(공유·가족 공유)에서는 사진 삭제가 없습니다 */
  function guest() { return shared() || fam(); }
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
  function uploadUrl(tripId, name) {
    if (fam()) return base() + '/family/' + encodeURIComponent(fkey()) + '/trip/' + encodeURIComponent(tripId) + '/upload?name=' + encodeURIComponent(name);
    return shared() ? base() + '/share/' + encodeURIComponent(sid()) + '/upload?name=' + encodeURIComponent(name)
      : base() + '/upload?trip=' + encodeURIComponent(tripId) + '&name=' + encodeURIComponent(name);
  }
  function fileUrl(tripId, key) {
    if (fam()) return base() + '/family/' + encodeURIComponent(fkey()) + '/trip/' + encodeURIComponent(tripId) + '/file/' + encKey(key);
    return shared() ? base() + '/sharesub/' + encodeURIComponent(sid()) + '/file/' + encKey(key)
      : base() + '/file/' + encKey(key) + '?token=' + encodeURIComponent(cfg().token || '');
  }
  function authHeaders() { return guest() ? {} : { Authorization: 'Bearer ' + (cfg().token || '') }; }
  function isVideo(p) { return /^video\//.test(p.type || '') || /\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(p.name || ''); }
  function fmtSize(n) { if (!n) return ''; return n > 1048576 ? (n / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB'; }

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

  /* ---------------- 목록 ---------------- */
  async function load(tripId) {
    if (G.loading[tripId]) return;
    G.loading[tripId] = true;
    try {
      if (on()) {
        const r = await fetch(listUrl(tripId), { headers: authHeaders(), cache: 'no-store' });
        if (!r.ok) throw new Error('목록을 읽지 못했습니다 (HTTP ' + r.status + ')');
        const j = await r.json();
        G.cache[tripId] = (j.items || []).map(x => ({ id: x.key, key: x.key, name: x.name || String(x.key).split('/').pop(), size: x.size, type: x.type, created: x.uploaded || 0, src: fileUrl(tripId, x.key) }));
      } else {
        const rows = await idbAll(tripId);
        G.cache[tripId] = rows.map(p => {
          if (!G.urls[p.id]) G.urls[p.id] = URL.createObjectURL(p.blob);
          return { id: p.id, name: p.name, size: p.blob.size, type: p.type, created: p.created, src: G.urls[p.id] };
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
  }
  async function addFiles(fileList) {
    const t = trip(); if (!t) return;
    const files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    let n = 0, fail = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      setStatus('올리는 중… ' + (i + 1) + ' / ' + files.length + ' · ' + (f.name || ''));
      try {
        let blob = f, name = f.name || ('photo' + Date.now());
        if (/^image\//.test(f.type) && !/gif|svg/i.test(f.type)) {
          const c = await compress(f);
          blob = c.blob;
          name = name.replace(/\.[^.]+$/, '') + '.' + c.ext;
        }
        if (on()) {
          const r = await fetch(uploadUrl(t.id, name), {
            method: 'POST', headers: Object.assign(authHeaders(), { 'Content-Type': blob.type || 'application/octet-stream' }), body: blob,
          });
          if (!r.ok) throw new Error('HTTP ' + r.status);
        } else {
          await idbPut({ id: 'p' + Date.now() + Math.random().toString(36).slice(2, 6), tripId: t.id, name: name, type: blob.type, blob: blob, created: Date.now() });
        }
        n++;
      } catch (e) {
        fail++;
        console.warn('[gallery] upload failed', f.name, e);
      }
    }
    G.cache[t.id] = null; delete G.cache[t.id];
    if (on()) await load(t.id); else { await load(t.id); }
    setStatus('');
    repaint();
    toast(fail ? (n + '개 올림 · ' + fail + '개 실패') : (n + '개 올렸습니다'), { ms: 2600 });
  }

  /* ---------------- 탭 HTML ---------------- */
  function tabHtml(t) {
    if (!G.cache[t.id] && !G.loading[t.id]) load(t.id);
    const sh = guest();
    const photos = G.cache[t.id] || [];
    const notice = on()
      ? (fam()
        ? '<div class="notice blue"><div>👨‍👩‍👧‍👦 <b>가족 공유 갤러리</b> — 여기서 올린 사진·영상은 가족 모두에게 바로 보입니다. 올릴 때 긴 변 2000px·JPEG/WebP로 자동 압축합니다.</div></div>'
        : sh
          ? '<div class="notice blue"><div>🔗 <b>가족 공유 갤러리</b> — 여기서 올린 사진·영상은 가족 모두에게 바로 보입니다. 올릴 때 긴 변 2000px·JPEG/WebP로 자동 압축합니다.</div></div>'
          : '<div class="notice blue"><div>☁ Cloudflare R2에 저장 — 폰·PC 어디서나 같은 사진. 올릴 때 긴 변 2000px·JPEG/WebP로 자동 압축합니다.</div></div>')
      : '<div class="notice"><div><b>R2 미설정</b> — 지금 올리는 사진은 <b>이 기기에만</b> 저장됩니다. ⚙ 설정에서 Worker 주소·토큰을 넣으면 폰·PC에서 함께 봅니다.</div></div>';
    const grid = photos.length ? '<div class="grid3">' + photos.map(p => {
      const vid = isVideo(p);
      const thumb = vid
        ? '<div class="upl" style="background:#0f172a;color:#cfe3f4"><span class="ic">🎬</span><span>' + esc2((p.name || '').slice(-14)) + '</span></div>'
        : '<img src="' + esc2(p.src) + '" loading="lazy" alt="' + esc2(p.name || '') + '">';
      return '<div class="ph" data-act="gal:view" data-id="' + esc2(p.id) + '">' + thumb +
        (vid ? '<span class="vb">▶ 동영상</span>' : '') +
        (sh ? '' : '<button class="del" data-act="gal:del" data-id="' + esc2(p.id) + '" aria-label="삭제">✕</button>') + '</div>';
    }).join('') + '</div>'
      : '<div class="empty" style="margin:12px"><span class="big">📷</span><p>' + (G.loading[t.id] ? '사진을 불러오는 중…' : (sh ? '아직 사진이 없습니다.<br>가족이 찍은 사진·영상을 여기서 바로 올려 보세요.' : '아직 사진이 없습니다.<br>여행 중 찍은 사진·영상을 올려 보세요.')) + '</p>' +
      '<button class="btn primary" data-act="gal:pick">＋ 사진 올리기</button></div>';
    return '<div class="toolbar"><div class="grow"><span class="lbl" id="galStatus" style="font-weight:700">' + esc2(G.status || ('사진 ' + photos.length + '장')) + '</span></div>' +
      (sh ? '' : '<button class="btn ghost sm" data-act="settings:open">⚙️ R2 설정</button>') +
      '<button class="btn primary sm" data-act="gal:pick">＋ 사진·영상</button></div>' +
      '<div class="tabbody"><div class="card gal">' + notice + grid + '</div>' +
      '<input type="file" id="galFile" accept="image/*,video/*" multiple hidden>' +
      '<div style="display:flex;align-items:center;gap:8px;margin:20px 2px 8px"><h3 style="font-size:15px">일정</h3>' +
      '<span style="font-size:12px;color:#93a3b8">사진을 보면서 일정·구분·항목을 같이 봅니다</span></div>' +
      window.__travel.refTable(t) +
      '</div>';
  }

  /* ---------------- 뷰어 ---------------- */
  function openViewer(t, id) {
    const photos = G.cache[t.id] || [];
    const idx = photos.findIndex(p => p.id === id);
    if (idx < 0) return;
    G.viewer = { trip: t, idx: idx };
    drawViewer();
  }
  function drawViewer() {
    const v = G.viewer; if (!v) return;
    const photos = G.cache[v.trip.id] || [];
    const p = photos[v.idx];
    if (!p) { closeViewer(); return; }
    const vid = isVideo(p);
    const body = vid
      ? '<video src="' + esc2(p.src) + '" controls autoplay playsinline></video>'
      : '<img src="' + esc2(p.src) + '" alt="' + esc2(p.name || '') + '">';
    document.getElementById('layer').innerHTML =
      '<div class="viewer"><div class="vtop"><span>' + (v.idx + 1) + ' / ' + photos.length + '</span>' +
      '<span style="opacity:.6">' + esc2(fmtSize(p.size)) + '</span><span class="spacer"></span>' +
      (guest() ? '' : '<button data-act="gal:del" data-id="' + esc2(p.id) + '" aria-label="삭제">🗑</button>') +
      '<button data-act="gal:close" aria-label="닫기">✕</button></div>' +
      '<div class="vbody">' + body + '</div>' +
      '<div class="vnav"><button data-act="gal:prev"' + (v.idx <= 0 ? ' disabled' : '') + '>← 이전</button>' +
      '<a class="btn ghost" style="background:rgba(255,255,255,.12);color:#fff;border:none" href="' + esc2(p.src) + '" target="_blank" rel="noopener">원본 열기</a>' +
      '<button data-act="gal:next"' + (v.idx >= photos.length - 1 ? ' disabled' : '') + '>다음 →</button></div></div>';
    document.body.style.overflow = 'hidden'; document.body.classList.add('has-modal');
  }
  function closeViewer() {
    G.viewer = null;
    document.getElementById('layer').innerHTML = '';
    document.body.style.overflow = '';
    document.body.classList.remove('has-modal');
    repaint();
  }

  async function delPhoto(t, id) {
    if (guest()) { toast('가족 공유 링크에서는 사진을 지울 수 없습니다'); return; }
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
      if (G.viewer) { if (G.cache[t.id].length === 0) closeViewer(); else { G.viewer.idx = Math.min(G.viewer.idx, G.cache[t.id].length - 1); drawViewer(); } }
      repaint();
      toast('삭제했습니다');
    } catch (e) { toast('삭제하지 못했습니다: ' + e.message, { ms: 3600 }); }
  }

  /* ---------------- events ---------------- */
  const GAL_ACTS = ['gal:pick', 'gal:view', 'gal:del', 'gal:close', 'gal:prev', 'gal:next'];
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const a = el.dataset.act;
    /* 갤러리 버튼만 여기서 처리합니다. 설정 모달의 gal:test / gal:save 는 app.js 가 받아야 하므로
       잡아채지 않고 그대로 흘려 보냅니다(예전에는 이 stopPropagation 때문에 연결 테스트가 먹히지 않았음). */
    if (GAL_ACTS.indexOf(a) < 0) return;
    e.preventDefault(); e.stopPropagation();
    const t = trip();
    if (a === 'gal:pick') { const f = document.getElementById('galFile'); if (f) f.click(); }
    else if (a === 'gal:view') { if (t) openViewer(t, el.dataset.id); }
    else if (a === 'gal:del') { if (t) delPhoto(t, el.dataset.id); }
    else if (a === 'gal:close') { closeViewer(); }
    else if (a === 'gal:prev') { if (G.viewer && G.viewer.idx > 0) { G.viewer.idx--; drawViewer(); } }
    else if (a === 'gal:next') { const ps = G.viewer ? (G.cache[G.viewer.trip.id] || []) : []; if (G.viewer && G.viewer.idx < ps.length - 1) { G.viewer.idx++; drawViewer(); } }
  }, true);

  document.addEventListener('change', e => {
    if (e.target && e.target.id === 'galFile') { addFiles(e.target.files); e.target.value = ''; }
  });

  window.TravelGallery = {
    tabHtml: tabHtml,
    load: load,
    refresh: function () { const t = trip(); if (t) { delete G.cache[t.id]; load(t.id); } },
    addFiles: addFiles,
    isOn: on,
    init: function () { },
  };
})();
