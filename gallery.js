'use strict';
/* =========================================================================
   여행 갤러리 — Cloudflare R2 Worker 업로드/조회/삭제 + 이 기기(IndexedDB) 미리보기
   Worker: worker/travel-r2-worker.js
   ========================================================================= */
(function () {
  const T = () => window.__travel;
  const G = { cache: {}, loading: {}, urls: {}, status: '', viewer: null, pending: 0, sharing: false };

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
  /* 공유할 파일의 확장자 — 받아 온 Blob 의 Content-Type 을 우선합니다 */
  function extFor(type) {
    return ({
      'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
      'image/heic': 'heic', 'image/heif': 'heif', 'image/avif': 'avif', 'image/svg+xml': 'svg',
      'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-m4v': 'm4v',
    }[String(type || '').toLowerCase()] || '');
  }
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
    /* 뷰어를 열어 둔 채 사진을 올릴 때도 진행 상황이 보이게 */
    const vs = document.querySelector('#layer .viewer .vstat');
    if (vs) { vs.textContent = msg; vs.style.display = msg ? '' : 'none'; }
    const ad = document.querySelector('#layer .viewer .vadd');
    if (ad) ad.classList.toggle('busy', !!msg);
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
    /* 뷰어를 열어 둔 채 올렸으면 그 자리에서 목록을 따라오게 — 지금 보던 사진은 유지하고 장 수만 갱신 */
    if (G.viewer && G.viewer.trip.id === t.id) {
      const ps = G.cache[t.id] || [];
      if (!ps.length) closeViewer();
      else { G.viewer.idx = Math.max(0, Math.min(G.viewer.idx, ps.length - 1)); drawViewer(0); }
    }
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
        : '')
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
      '<button class="btn primary" data-act="gal:pick">＋ 사진 추가</button></div>';
    return '<div class="toolbar"><div class="grow"><span class="lbl" id="galStatus" style="font-weight:700">' + esc2(G.status || ('사진 ' + photos.length + '장')) + '</span></div>' +
      (sh ? '' : '<button class="btn ghost sm" data-act="settings:open">⚙️ R2 설정</button>') +
      '<button class="btn primary sm" data-act="gal:pick">＋ 사진 추가</button>' +
      '<button class="btn ghost sm galvid" data-act="gal:pickvid" aria-label="동영상 추가" title="동영상 추가">🎬</button></div>' +
      '<div class="tabbody"><div class="card gal">' + notice + grid + '</div>' +
      /* 사진은 accept=image/* 로 두어 누르자마자 폰 갤러리(포토피커) 다중 선택이 바로 열립니다. 동영상은 🎬 보조 버튼으로 */
      '<input type="file" id="galFile" accept="image/*" multiple hidden>' +
      '<input type="file" id="galVideo" accept="video/*" multiple hidden>' +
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
        '<div class="vtop"><span class="vcount"></span><span class="vsize"></span><span class="vstat" style="display:none"></span><span class="spacer"></span>' +
        '<button class="vadd" data-act="gal:pick" aria-label="사진 추가" title="사진 추가">＋</button>' +
        '<button class="vdel" data-act="gal:del" aria-label="삭제">🗑</button>' +
        '<button data-act="gal:close" aria-label="닫기">✕</button></div>' +
        '<div class="vbody">' +
        '<button class="vsw prev" data-act="gal:prev" aria-label="이전 사진">‹</button>' +
        '<div class="vstage"></div>' +
        '<button class="vsw next" data-act="gal:next" aria-label="다음 사진">›</button></div>' +
        '<div class="vnav"><button data-act="gal:prev">← 이전</button>' +
        '<button class="vshare" data-act="gal:share" aria-label="이 사진 공유">📤 공유</button>' +
        '<a class="vopen" target="_blank" rel="noopener">원본 열기</a>' +
        '<button data-act="gal:next">다음 →</button></div></div>';
      root = layer.querySelector('.viewer');
      document.body.style.overflow = 'hidden'; document.body.classList.add('has-modal');
    }
    root.querySelector('.vcount').textContent = (v.idx + 1) + ' / ' + photos.length;
    root.querySelector('.vsize').textContent = fmtSize(p.size);
    const del = root.querySelector('.vdel');
    if (del) { del.dataset.id = p.id; del.style.display = guest() ? 'none' : ''; }
    root.querySelector('.vopen').href = p.src;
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
    G.viewer = null;
    document.getElementById('layer').innerHTML = '';
    document.body.style.overflow = '';
    document.body.classList.remove('has-modal');
    repaint();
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

    document.addEventListener('keydown', e => {
      if (!G.viewer) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); stepViewer(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); stepViewer(1); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeViewer(); }
    });
  })();

  /* ---------------- events ---------------- */
  const GAL_ACTS = ['gal:pick', 'gal:pickvid', 'gal:view', 'gal:del', 'gal:close', 'gal:prev', 'gal:next', 'gal:share'];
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
    else if (a === 'gal:pickvid') { const f = document.getElementById('galVideo'); if (f) f.click(); }
    else if (a === 'gal:view') { if (t) openViewer(t, el.dataset.id); }
    else if (a === 'gal:del') { if (t) delPhoto(t, el.dataset.id); }
    else if (a === 'gal:close') { closeViewer(); }
    else if (a === 'gal:prev') { stepViewer(-1); }
    else if (a === 'gal:next') { stepViewer(1); }
    else if (a === 'gal:share') { shareCurrent(); }
  }, true);

  document.addEventListener('change', e => {
    if (!e.target) return;
    if (e.target.id === 'galFile' || e.target.id === 'galVideo') { addFiles(e.target.files); e.target.value = ''; }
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
