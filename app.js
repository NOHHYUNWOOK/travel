'use strict';
/* =========================================================================
   여행(Travel) — 노현욱 님의 여행 노트
   · 연도별 여행 목록 → 여행 상세(📅 일정 · 🅿️ 주차 · 🎒 준비물 · 📷 갤러리 · 💰 정산)
   · 메모는 따로 탭을 두지 않고 📅 일정 탭 항목 아래에 함께 보입니다.
   · 자료: 이 브라우저(localStorage) + GitHub 비공개 저장소(NOHHYUNWOOK/travel-data) 동기화
   · 사진: Cloudflare R2 Worker(worker/travel-r2-worker.js) — 미설정 시 이 기기(IndexedDB)에만
   ========================================================================= */

/* ---------------- utils ---------------- */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));
const uid = p => (p || 'i') + Date.now().toString(36).slice(-4) + Math.random().toString(36).slice(2, 6);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WDAY = ['일', '월', '화', '수', '목', '금', '토'];
const SLOTS = ['오전', '오후'];
const SETTLE_PW = '1019';
/* 이동방법 — 일정 편집 창에서 아이콘으로 고릅니다.
   고르지 않을 수 있고(빈 값 '') 그때는 아이콘도 비고줄 표기도 없습니다.
   이동방법 칸이 생기기 전(2026-12-04 이전) 자료는 칸 자체가 없어, 이동시간이 있으면 예전처럼 차량(🚗)으로 봅니다 */
const MOVEBY = [
  { v: 'walk', ic: '🚶', nm: '도보' },
  { v: 'car', ic: '🚗', nm: '차량' },
  { v: 'train', ic: '🚆', nm: '기차' },
  { v: 'bus', ic: '🚌', nm: '버스' },
  { v: 'flight', ic: '✈️', nm: '비행기' },
];
function moveByOf(it) {
  if (!it) return '';
  const raw = it.moveBy;
  /* 칸이 아예 없는 예전 항목 — 이동시간이 있으면 차량, 없으면 고르지 않은 상태 */
  if (raw == null) return String(it.moveTime || '').trim() ? 'car' : '';
  const v = String(raw).trim();
  return MOVEBY.some(m => m.v === v) ? v : '';
}
function moveById(it) { const v = moveByOf(it); return v ? (MOVEBY.find(m => m.v === v) || null) : null; }
function moveByIcon(it) { const m = moveById(it); return m ? m.ic : ''; }
function moveByLabel(it) { const m = moveById(it); return m ? m.nm : ''; }
const BUILD = '2026-12-15';   /* 빌드 표시 — 새로고침이 안 되었는지 ⚙️ 설정에서 확인 */

function parseDate(s) { const p = String(s || '').split('-').map(Number); return new Date(p[0], (p[1] || 1) - 1, p[2] || 1); }
function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function todayStr() { return ymd(new Date()); }
function dLabel(s) { const d = parseDate(s); return (d.getMonth() + 1) + '/' + d.getDate() + '(' + WDAY[d.getDay()] + ')'; }
function dNum(s) { const d = parseDate(s); return (d.getMonth() + 1) + '/' + d.getDate(); }
function dDayName(s) { return WDAY[parseDate(s).getDay()]; }
function nights(a, b) { return Math.max(0, Math.round((parseDate(b) - parseDate(a)) / 86400000)); }
function dateRange(a, b) {
  const out = []; if (!a || !b) return out;
  let d = parseDate(a); const end = parseDate(b);
  if (end < d) return [a];
  let guard = 0;
  while (d <= end && guard++ < 400) { out.push(ymd(d)); d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1); }
  return out;
}
function fmtWon(n) { return n == null || !isFinite(n) ? '–' : '₩' + Math.round(n).toLocaleString('ko-KR'); }
function fmtDiff(n) { if (n == null || !isFinite(n)) return '–'; const sign = n > 0 ? '+' : n < 0 ? '−' : ''; return sign + '₩' + Math.abs(Math.round(n)).toLocaleString('ko-KR'); }
function nowStamp() { const d = new Date(); return d.toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }

/* 금액: "=12000+3500" 같은 수식 지원 */
function evalExpr(src) {
  const s = String(src).replace(/[,\s₩원]/g, '');
  let i = 0;
  const peek = () => s[i];
  function num() {
    const st = i;
    while (i < s.length && /[0-9.]/.test(s[i])) i++;
    if (st === i) throw new Error('n');
    return parseFloat(s.slice(st, i));
  }
  function factor() {
    if (peek() === '(') { i++; const v = expr(); if (peek() === ')') i++; return v; }
    if (peek() === '-') { i++; return -factor(); }
    if (peek() === '+') { i++; return factor(); }
    return num();
  }
  function term() { let v = factor(); while (peek() === '*' || peek() === '/') { const op = peek(); i++; const r = factor(); v = op === '*' ? v * r : (r ? v / r : NaN); } return v; }
  function expr() { let v = term(); while (peek() === '+' || peek() === '-') { const op = peek(); i++; const r = term(); v = op === '+' ? v + r : v - r; } return v; }
  const v = expr();
  if (i < s.length) throw new Error('e');
  return isFinite(v) ? v : null;
}
function moneyVal(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (s.charAt(0) === '=') { try { return evalExpr(s.slice(1)); } catch (e) { return null; } }
  const n = Number(s.replace(/[,\s₩원]/g, ''));
  return isFinite(n) ? n : null;
}

/* ---------------- data model ---------------- */
const LS_KEY = 'travel.state.v1';
const LS_SYNC = 'travel.sync.v1';
const SS_UNLOCK = 'travel.unlock';
const DATA_URL_DEFAULT = 'https://api.github.com/repos/NOHHYUNWOOK/travel-data/contents/data';
const DATA_FILE = 'trips.json';

const ST = { v: 1, years: [], trips: [], kinds: ['이동', '식사', '일정'], parks: ['도보', '매장앞'], updatedAt: 0, r2: null, shares: {}, family: null };
const UI = { view: 'home', year: null, tripId: null, tab: 'schedule', settled: false, mobile: false, itemModal: null,
  /* 탭 이동 기록 — 폰 뒤로가기가 직전에 보던 탭으로 돌아가게 (trip:open·trip:back 에서 비웁니다) */
  tabHist: [],
  /* 💰 정산 탭 체크 선택 — 여행별로 항목 id 를 담아 두고, 다시 그려도 그대로 유지합니다 */
  settleSel: { trip: '', ids: {} } };
/* 🔒 편집 잠금 — 상단 탭 줄 맨 오른쪽(💰 정산 옆)의 자물쇠 하나로 모든 탭의 편집 모드를 함께 켜고 끕니다(기본은 잠금).
   잠금을 푼 동안에만 일정·주차·준비물의 수정(편집·추가·삭제·끌어서 순서·칸 너비·인라인 입력)이 됩니다.
   💰 정산은 지문(WebAuthn)·비밀번호로 여는 보안 잠금이 따로 있어, 그것을 풀고 편집까지 풀어야 고칠 수 있습니다.
   📷 갤러리도 같은 자물쇠를 따릅니다 — 잠금 상태에서는 사진 보기·올리기·공유·댓글만 되고,
   장소 이름 수정(✏️)·장소 삭제(🗑)·사진별 삭제(×) 버튼은 화면에 그리지 않습니다. */
const LOCK = { on: false };
const TABNAME = { schedule: '일정', memo: '메모', park: '주차', packing: '준비물', gallery: '갤러리', settle: '정산' };
function lockOpen(tab) {
  if (shareMode()) return false;
  const k = tab || UI.tab;
  if (k === 'settle') return !!UI.settled && LOCK.on;   /* 정산은 지문·비밀번호로 열고, 편집 자물쇠까지 풀어야 고칩니다 */
  return LOCK.on;                                       /* 갤러리도 자물쇠를 따릅니다 — 잠금이면 편집 버튼을 안 그립니다 */
}
function editMode() { return lockOpen(UI.tab); }                 /* 지금 보고 있는 탭이 편집 모드인지 */
function tabLocked(tab) {
  return !lockOpen(tab || UI.tab);
}
function resetLocks() { LOCK.on = false; }
function lockToast(tab) {
  const k = tab || UI.tab;
  if (k === 'settle') { toast('🔒 정산은 지문·비밀번호로 열고, 상단 자물쇠(🔒)로 편집까지 풀어야 고칠 수 있습니다', { ms: 3600 }); return; }
  toast('🔒 편집 잠금 상태입니다 — 탭 줄 오른쪽 자물쇠(🔒)를 눌러 ' + (TABNAME[k] || '') + ' 탭을 고칠 수 있습니다', { ms: 3600 });
}
/* 상단 탭 줄 오른쪽에 함께 붙는 통합 자물쇠 — 이 하나로 모든 탭의 편집 모드를 켜고 끕니다 */
function tabLockBtn() {
  const on = LOCK.on;
  return '<button class="lockbtn tablock' + (on ? ' on' : '') + '" data-act="tab:lock" aria-label="' +
    (on ? '모든 탭 편집 잠그기' : '모든 탭 편집 잠금 풀기') + '" title="' +
    (on ? '편집 중 — 누르면 모든 탭을 잠급니다' : '잠금 — 누르면 모든 탭을 편집할 수 있습니다') + '">' + (on ? '🔓' : '🔒') + '</button>';
}
const SYNC = { url: DATA_URL_DEFAULT, token: '', auto: true, lastSync: 0, lastMsg: '', sha: null, state: '', pushing: false, needPush: false };
const GAL = { url: '', token: '' };
/* 🔗 가족 공유 — 링크를 받은 가족 기기에서는 토큰이 없어도 이 여행 하나만 열립니다 */
const SHARE = { id: '', worker: '', updatedAt: 0, packingUpdatedAt: 0, error: '', note: '', fromLink: false, saving: false, savedAt: 0, packError: '' };
const SHARE_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
/* 👨‍👩‍👧‍👦 가족 전체 공유 — 가족 기기에서는 이 키 하나로 모든 여행을 봅니다 */
const LS_FAMILY = 'travel.family.v1';
const FAMILY_KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;
const FAM = { key: '', worker: '', fromLink: false, updatedAt: 0, packingUpdatedAt: 0, error: '', note: '', loading: false, fetchedAt: 0, saving: false, savedAt: 0, packError: '' };

function blankTrip(title, start, end) {
  return { id: uid('t'), title: title || '새 여행', start: start, end: end, items: [], packExtra: [], packCheck: {}, created: Date.now(), updated: Date.now() };
}
function normItem(o) {
  const exp = o.spendOnly === true || o.isExpense === true;
  const it = {
    id: o.id || uid('it'),
    date: o.date || todayStr(),
    slot: SLOTS.indexOf(o.slot) >= 0 ? o.slot : '오전',
    kind: o.kind || '일정',
    title: o.title || '',
    memo: o.memo || '',
    moveTime: o.moveTime == null ? '' : String(o.moveTime),   /* 이동시간 — 예: 1시간 30분 */
    /* 이동방법 — 고르지 않은 상태('')가 기본. 칸이 없던 예전 항목은 이동시간이 있을 때만 차량으로 봅니다 */
    moveBy: o.moveBy == null ? (String(o.moveTime || '').trim() ? 'car' : '') : String(o.moveBy),   /* walk·car·train·bus·flight·'' */
    park: o.park || '',
    parkFee: o.parkFee == null ? '' : String(o.parkFee),
    pack: Array.isArray(o.pack) ? o.pack.filter(Boolean) : [],
    budget: o.budget == null ? '' : String(o.budget),
    spend: o.spend == null ? '' : String(o.spend),
    /* 💰 정산 탭에서만 보이는 집행내역 메모 — 일정 탭 메모(it.memo)와 완전히 따로 둡니다.
       일정 탭·가족/공유 화면은 it.memo 만 쓰고, 공유 스냅샷도 이 칸을 담지 않습니다. */
    settleMemo: o.settleMemo == null ? '' : String(o.settleMemo),
  };
  /* 결제건 행 — 일정·주차·준비물 탭에는 나오지 않고 정산 탭과 정산 통계에만 들어갑니다 */
  if (exp) it.spendOnly = true;
  if (o.sourceRowId != null && o.sourceRowId !== '') it.sourceRowId = String(o.sourceRowId);
  if (o.card) it.card = String(o.card);
  return it;
}
function normTrip(o) {
  if (!o || typeof o !== 'object') return null;
  const t = {
    id: o.id || uid('t'),
    title: o.title || '여행',
    start: o.start || todayStr(),
    end: o.end || o.start || todayStr(),
    items: Array.isArray(o.items) ? o.items.map(normItem) : [],
    packExtra: Array.isArray(o.packExtra) ? o.packExtra.filter(Boolean) : [],
    packCheck: o.packCheck && typeof o.packCheck === 'object' ? o.packCheck : {},
    created: o.created || Date.now(),
    updated: o.updated || Date.now(),
  };
  if (parseDate(t.end) < parseDate(t.start)) t.end = t.start;
  return t;
}
function normState(o) {
  const s = { v: 1, years: [], trips: [], kinds: ['이동', '식사', '일정'], parks: ['도보', '매장앞'], updatedAt: 0, r2: null, shares: {}, family: null };
  if (!o || typeof o !== 'object') return s;
  if (Array.isArray(o.trips)) s.trips = o.trips.map(normTrip).filter(Boolean);
  if (Array.isArray(o.years)) s.years = o.years.map(Number).filter(n => n > 1990 && n < 2200);
  if (Array.isArray(o.kinds)) { const k = o.kinds.filter(x => typeof x === 'string' && x.trim()); if (k.length) s.kinds = k; }
  if (Array.isArray(o.parks)) s.parks = o.parks.filter(x => typeof x === 'string' && x.trim());
  /* 빈 목록도 그대로 둡니다 — 사용자가 주차 옵션을 모두 지웠을 때 기본값이 되살아나지 않게 */
  s.updatedAt = Number(o.updatedAt) || 0;
  /* 갤러리(R2) 설정 — 비공개 저장소로만 다니고 공개 저장소에는 절대 들어가지 않습니다 */
  if (o.r2 && typeof o.r2 === 'object') {
    const url = String(o.r2.url || '').replace(/\/+$/, '');
    if (url) s.r2 = { url: url, token: String(o.r2.token || ''), updatedAt: Number(o.r2.updatedAt) || 0 };
  }
  /* 여행별 가족 공유 링크(shareId) — 링크를 잃지 않게 같은 비공개 저장소로 함께 다닙니다 */
  if (o.shares && typeof o.shares === 'object') {
    Object.keys(o.shares).forEach(k => {
      const sh = o.shares[k];
      const id = sh && String(sh.id || '');
      if (!id || !SHARE_ID_RE.test(id)) return;
      s.shares[k] = { id: id, w: String(sh.w || '').replace(/\/+$/, ''), updatedAt: Number(sh.updatedAt) || 0, packingUpdatedAt: Number(sh.packingUpdatedAt) || 0 };
    });
  }
  /* 가족 전체 공유 키 — 같은 비공개 저장소로 다녀 다른 기기에서도 같은 링크를 씁니다 */
  if (o.family && typeof o.family === 'object' && FAMILY_KEY_RE.test(String(o.family.key || ''))) {
    s.family = {
      key: String(o.family.key),
      w: String(o.family.w || '').replace(/\/+$/, ''),
      updatedAt: Number(o.family.updatedAt) || 0,
      packingUpdatedAt: Number(o.family.packingUpdatedAt) || 0,
      created: Number(o.family.created) || 0,
      savedAt: Number(o.family.savedAt) || 0,
    };
  }
  return s;
}
function applyState(o) {
  const s = normState(o);
  ST.years = s.years; ST.trips = s.trips; ST.kinds = s.kinds; ST.parks = s.parks; ST.updatedAt = s.updatedAt; ST.r2 = s.r2; ST.shares = s.shares; ST.family = s.family;
}
function exportObj() {
  const o = { v: 1, app: 'travel', updatedAt: ST.updatedAt, years: ST.years, kinds: ST.kinds, parks: ST.parks, trips: ST.trips };
  const sh = ST.shares || {};
  if (Object.keys(sh).length) o.shares = sh;
  if (ST.family && ST.family.key) o.family = ST.family;
  const r2 = ST.r2 || (GAL.url ? { url: GAL.url, token: GAL.token, updatedAt: 0 } : null);
  /* updatedAt 이 있는(=저장·연결 테스트로 확인된) 설정만 실어 보냅니다 — 오타 난 채로 실패한 값이 다른 기기로 번지지 않게 */
  if (r2 && r2.url && (Number(r2.updatedAt) || 0) > 0) o.r2 = { url: String(r2.url).replace(/\/+$/, ''), token: String(r2.token || ''), updatedAt: Number(r2.updatedAt) || 0 };
  return o;
}

function loadLocal() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) applyState(JSON.parse(raw));
  } catch (e) { console.warn('[travel] local load failed', e); }
  try {
    const raw = localStorage.getItem(LS_SYNC);
    if (raw) { const o = JSON.parse(raw); if (o.url != null) SYNC.url = o.url; if (o.token != null) SYNC.token = o.token; if (o.auto != null) SYNC.auto = !!o.auto; SYNC.lastSync = o.lastSync || 0; SYNC.lastMsg = o.lastMsg || ''; }
  } catch (e) { }
  try {
    const raw = localStorage.getItem('travel.gal.v1');
    if (raw) {
      const o = JSON.parse(raw);
      GAL.url = o.url || ''; GAL.token = o.token || '';
      /* 이 기기에 저장된 R2 설정이 저장소 쪽보다 최신이면 그대로 유지 */
      const t = Number(o.updatedAt) || 0;
      if (GAL.url && t >= ((ST.r2 && Number(ST.r2.updatedAt)) || 0)) ST.r2 = { url: GAL.url, token: GAL.token, updatedAt: t };
    }
  } catch (e) { }
  try { UI.settled = sessionStorage.getItem(SS_UNLOCK) === '1'; } catch (e) { }
  loadLedgerCfg();
}
function saveSyncCfg() {
  try { localStorage.setItem(LS_SYNC, JSON.stringify({ url: SYNC.url, token: SYNC.token, auto: SYNC.auto, lastSync: SYNC.lastSync, lastMsg: SYNC.lastMsg })); } catch (e) { }
}
function saveGalCfg() {
  try { localStorage.setItem('travel.gal.v1', JSON.stringify({ url: GAL.url, token: GAL.token, updatedAt: (ST.r2 && Number(ST.r2.updatedAt)) || 0 })); } catch (e) { }
}
/* R2 설정을 이 기기 기준으로 '바뀐 것'으로 표시 — 로컬 저장 + 비공개 저장소(travel-data) 업로드 예약
   단, 아직 저장소 자료를 받기 전인 빈 기기에서는 updatedAt 을 올리지 않습니다. 빈 목록이 '최신'이 되어
   다음 syncPull 이 원격 여행을 통째로 지워버리기 때문입니다(2026-12-03 사고). 그때는 이 기기에만 저장합니다. */
function stampGalCfg() {
  ST.r2 = GAL.url ? { url: GAL.url, token: GAL.token, updatedAt: Date.now() } : null;
  saveGalCfg();
  if (!ST.trips.length || (SYNC.url && SYNC.token && !SYNC.lastSync)) {
    saveLocal(); paintSyncDot();
    console.log('[travel] galCfg · 이 기기에만 저장(빈 기기) — 저장소 업로드 예약 안 함');
    return;
  }
  touch('galCfg');
}
/* 비공개 저장소의 r2 설정을 이 기기에 반영 — 이 기기 GAL 이 비었거나 원격이 더 최신일 때만 채웁니다.
   채운 뒤에는 로컬 저장만 하고(업로드 예약 X) 갤러리를 새로 고칩니다. */
function mergeR2(remote, localR2) {
  const r = remote && remote.r2 && typeof remote.r2 === 'object' ? remote.r2 : null;
  const ru = r ? String(r.url || '').replace(/\/+$/, '') : '';
  const rTok = r ? String(r.token || '') : '';
  const rt = r ? Number(r.updatedAt) || 0 : 0;
  const local = localR2 || ST.r2 || (GAL.url ? { url: GAL.url, token: GAL.token, updatedAt: 0 } : null);
  const lu = local ? Number(local.updatedAt) || 0 : -1;
  if (ru && (!GAL.url || !GAL.token || rt > lu)) {
    const same = GAL.url === ru && GAL.token === rTok;
    GAL.url = ru; GAL.token = rTok;
    ST.r2 = { url: ru, token: rTok, updatedAt: rt || Date.now() };
    saveGalCfg();
    if (!same && window.TravelGallery) window.TravelGallery.refresh();
    return { changed: !same, keep: null };
  }
  return { changed: false, keep: local };
}
let saveTimer = null;
function saveLocal() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(LS_KEY, JSON.stringify(exportObj())); } catch (e) { toast('이 기기에 저장하지 못했습니다 (용량 초과)'); }
  }, 120);
}
let pushTimer = null;
function schedulePush() {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => syncPush('auto'), 1400);
}
function touch(reason) {
  if (shareMode()) { if (reason) console.log('[travel] share-mode · 보기 전용이라 저장하지 않음 ·', reason); return; }
  ST.updatedAt = Date.now(); saveLocal(); schedulePush(); paintSyncDot();
  if (reason) console.log('[travel] touch ·', reason);
  scheduleShareRefresh(reason);
  scheduleFamilyRefresh();
}

/* ---------------- 🔗 가족 공유 링크 ---------------- */
/* 가족 공유도 '손님 모드' — 링크로 연 화면은 저장·수정 없이 보기 전용입니다 */
function shareMode() { return !!SHARE.id || !!FAM.key; }
function familyMode() { return !!FAM.key; }
function newShareId() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let s = '';
  try {
    const buf = new Uint8Array(24); crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length; i++) s += A[buf[i] % A.length];
  } catch (e) {
    for (let i = 0; i < 24; i++) s += A[Math.floor(Math.random() * A.length)];
  }
  return s;
}
/* 공유 스냅샷 — 예산·집행(정산)과 토큰은 절대 넣지 않습니다 */
function shareSnapshot(t) {
  return {
    v: 1, id: t.id, title: t.title, start: t.start, end: t.end,
    items: (t.items || []).filter(i => !isExp(i)).map(i => ({
      id: i.id, date: i.date, slot: i.slot, kind: i.kind, title: i.title,
      memo: i.memo || '', moveTime: i.moveTime || '', moveBy: moveByOf(i), park: i.park || '', parkFee: i.parkFee == null ? '' : String(i.parkFee), pack: (i.pack || []).slice(),
    })),
    packExtra: (t.packExtra || []).slice(),
    packCheck: Object.assign({}, t.packCheck || {}),
    created: t.created || 0, updated: t.updated || 0, sharedAt: Date.now(),
  };
}
function sharePageUrl() { return location.origin + location.pathname.replace(/[^/]*$/, ''); }
function shareLinkOf(s) { return sharePageUrl() + '?share=' + encodeURIComponent(s.id) + '&w=' + encodeURIComponent(s.w || ''); }
function shareStateText(s) {
  if (!s) return '아직 공유 링크가 없습니다.';
  const when = s.updatedAt ? new Date(s.updatedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  return '공유 중' + (when ? ' · 마지막 갱신 ' + when : '') + ' — 링크를 아는 사람은 누구나 볼 수 있습니다.';
}
/* 공유 만들기/갱신 — 관리자 토큰으로 POST /share/create */
async function shareCreate(t) {
  const w = String(GAL.url || '').replace(/\/+$/, '');
  if (!w) throw new Error('먼저 ⚙️ 설정의 갤러리(R2) Worker 주소를 넣어 주세요');
  const cur = (ST.shares || {})[t.id];
  const id = (cur && cur.id) || newShareId();
  const r = await fetch(w + '/share/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + (GAL.token || '') },
    body: JSON.stringify({ shareId: id, tripSnapshot: shareSnapshot(t) }),
  });
  let j = null; try { j = await r.json(); } catch (e) { j = null; }
  if (r.status === 401 || r.status === 403) throw new Error('업로드 토큰이 맞지 않습니다 — ⚙️ 설정의 R2 토큰을 확인해 주세요');
  if (r.status === 404) throw new Error('Worker에 공유 기능이 없습니다 — worker/travel-r2-worker.js 를 새 버전으로 올려 주세요');
  if (!r.ok || !j || j.ok !== true) throw new Error((j && j.error) || ('HTTP ' + r.status));
  ST.shares = ST.shares || {};
  ST.shares[t.id] = { id: id, w: w, updatedAt: Number(j.updatedAt) || Date.now(), packingUpdatedAt: Number(j.packingUpdatedAt) || 0 };
  saveLocal(); schedulePush();
  return ST.shares[t.id];
}
/* 공유 끄기 — DELETE /share/<shareId> (링크 즉시 무효) */
async function shareRemove(t) {
  const s = (ST.shares || {})[t.id];
  if (!s) return;
  const w = String(s.w || GAL.url || '').replace(/\/+$/, '');
  const r = await fetch(w + '/share/' + encodeURIComponent(s.id), {
    method: 'DELETE', headers: { 'Authorization': 'Bearer ' + (GAL.token || '') },
  });
  let j = null; try { j = await r.json(); } catch (e) { j = null; }
  if (!r.ok || !j || j.ok !== true) throw new Error((j && j.error) || ('HTTP ' + r.status));
  delete ST.shares[t.id];
  saveLocal(); schedulePush();
}
/* 여행을 고치면 공유 스냅샷도 조용히 따라 갱신 */
let shareTimer = null;
function scheduleShareRefresh() {
  if (shareMode()) return;
  const t = currentTrip(); if (!t) return;
  const s = ST.shares && ST.shares[t.id];
  if (!s || !s.w) return;
  clearTimeout(shareTimer);
  shareTimer = setTimeout(() => {
    const tt = ST.trips.find(x => x.id === t.id);
    if (!tt || shareMode()) return;
    /* 가족이 그사이 고친 준비물을 먼저 합친 뒤에 공유 스냅샷을 올립니다 */
    syncSharePack(tt).catch(() => { }).then(() => {
      shareCreate(tt).then(() => { SHARE.note = '공유 내용을 최신으로 갱신했습니다'; }).catch(() => { });
    });
  }, 2500);
}
function packChecks(t) { return (t && t.packCheck) || {}; }
/* 가족이 고친 준비물을 Worker에 저장 — 체크·추가만 (지우기 없음). 0.5초 모아서 한 번 */
let packTimer = null;
function guestPackUrl(t) {
  if (FAM.key && t) return familyBase() + '/family/' + encodeURIComponent(FAM.key) + '/trip/' + encodeURIComponent(t.id) + '/packing';
  if (SHARE.id) return SHARE.worker + '/share/' + encodeURIComponent(SHARE.id) + '/packing';
  return '';
}
function queueSharePackSave(t) {
  if (!shareMode() || !guestPackUrl(t)) return;
  SHARE.saving = true; FAM.saving = true;
  clearTimeout(packTimer);
  packTimer = setTimeout(() => { postSharePacking(t); }, 500);
  paintPackStatus();
}
async function postSharePacking(t) {
  const u = guestPackUrl(t);
  if (!u || !t) return false;
  try {
    const r = await fetch(u, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: (t.items || []).map(i => ({ id: i.id, pack: (i.pack || []).slice() })),
        packExtra: (t.packExtra || []).slice(),
        packCheck: Object.assign({}, t.packCheck || {}),
      }),
    });
    let j = null; try { j = await r.json(); } catch (e) { j = null; }
    if (!r.ok || !j || j.ok !== true) throw new Error((j && j.error) || ('HTTP ' + r.status));
    /* 서버가 합쳐 준 결과를 그대로 반영합니다 */
    const map = {};
    (j.items || []).forEach(i => { if (i && i.id) map[i.id] = Array.isArray(i.pack) ? i.pack : []; });
    (t.items || []).forEach(it => { if (map[it.id]) it.pack = map[it.id].slice(); });
    if (Array.isArray(j.packExtra)) t.packExtra = j.packExtra.slice();
    if (j.packCheck && typeof j.packCheck === 'object') t.packCheck = Object.assign({}, j.packCheck);
    if (FAM.key) { FAM.packingUpdatedAt = Number(j.packingUpdatedAt) || Date.now(); FAM.saving = false; FAM.savedAt = Date.now(); FAM.packError = ''; }
    else { SHARE.packingUpdatedAt = Number(j.packingUpdatedAt) || Date.now(); SHARE.saving = false; SHARE.savedAt = Date.now(); }
    paintPackStatus();
    rerenderTrip();
    return true;
  } catch (e) {
    SHARE.saving = false; FAM.saving = false;
    SHARE.packError = e.message; FAM.packError = e.message;
    paintPackStatus();
    toast('준비물을 저장하지 못했습니다: ' + e.message, { ms: 3800 });
    return false;
  }
}
function paintPackStatus() {
  const el = document.getElementById('packStatus');
  if (!el) return;
  const saving = FAM.key ? FAM.saving : SHARE.saving;
  const err = FAM.key ? FAM.packError : SHARE.packError;
  const when0 = FAM.key ? FAM.savedAt : SHARE.savedAt;
  const when = when0 ? new Date(when0).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : '';
  el.textContent = saving ? '저장 중…' : err ? ('저장 실패: ' + err) : (when ? '가족과 함께 고치는 중 · ' + when + ' 저장됨' : '가족과 함께 고치는 중 — 체크·추가가 바로 저장됩니다');
  el.className = 'packstat' + (err ? ' err' : '');
}
/* 노현욱 님 앱: 가족이 고친 준비물을 가져와 합칩니다 (최신 packingUpdatedAt 기준) */
function applyPackingFromShare(t, trip) {
  if (!t || !trip) return;
  const map = {};
  (trip.items || []).forEach(i => { if (i && i.id) map[i.id] = Array.isArray(i.pack) ? i.pack.filter(Boolean) : []; });
  (t.items || []).forEach(it => { if (map[it.id]) it.pack = map[it.id].slice(); });
  if (Array.isArray(trip.packExtra)) t.packExtra = trip.packExtra.filter(Boolean);
  if (trip.packCheck && typeof trip.packCheck === 'object') t.packCheck = Object.assign({}, trip.packCheck);
}
async function syncSharePack(t) {
  if (shareMode() || !t) return false;
  const s = ST.shares && ST.shares[t.id];
  if (!s || !s.w) return false;
  try {
    const r = await fetch(s.w + '/share/' + encodeURIComponent(s.id), { cache: 'no-store' });
    if (!r.ok) return false;
    const j = await r.json();
    if (!j || j.ok !== true || !j.trip) return false;
    const remoteAt = Number(j.packingUpdatedAt) || 0;
    const localAt = Number(s.packingUpdatedAt) || 0;
    if (remoteAt <= localAt) return false;
    applyPackingFromShare(t, j.trip);
    s.packingUpdatedAt = remoteAt;
    ST.updatedAt = Date.now();
    saveLocal(); schedulePush();
    return true;
  } catch (e) { return false; }
}
async function copyText(txt) {
  try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(txt); return true; } } catch (e) { }
  try {
    const ta = document.createElement('textarea');
    ta.value = txt; ta.style.position = 'fixed'; ta.style.top = '-100px'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  } catch (e) { return false; }
}

/* ---------------- 👨‍👩‍👧‍👦 가족 전체 공유 (관리자 쪽) ---------------- */
function newFamilyKey() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let s = '';
  try {
    const buf = new Uint8Array(24); crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length; i++) s += A[buf[i] % A.length];
  } catch (e) {
    for (let i = 0; i < 24; i++) s += A[Math.floor(Math.random() * A.length)];
  }
  return s;
}
function familyBase() {
  if (FAM.worker) return String(FAM.worker).replace(/\/+$/, '');
  return String((ST.family && ST.family.w) || GAL.url || '').replace(/\/+$/, '');
}
/* 가족에게 보내는 여행 한 개 — 예산·집행(정산)과 토큰류는 넣지 않습니다 */
function familyTripSnap(t) {
  return {
    id: t.id, title: t.title, start: t.start, end: t.end,
    items: (t.items || []).filter(i => !isExp(i)).map(i => ({
      id: i.id, date: i.date, slot: i.slot, kind: i.kind, title: i.title,
      memo: i.memo || '', moveTime: i.moveTime || '', moveBy: moveByOf(i), park: i.park || '', parkFee: i.parkFee == null ? '' : String(i.parkFee), pack: (i.pack || []).slice(),
    })),
    packExtra: (t.packExtra || []).slice(),
    packCheck: Object.assign({}, t.packCheck || {}),
    created: t.created || 0, updated: t.updated || 0,
  };
}
function familySnapshot() { return (ST.trips || []).map(familyTripSnap); }
function familyLinkOf(f) { return sharePageUrl() + '?family=' + encodeURIComponent(f.key) + '&w=' + encodeURIComponent(f.w || ''); }
/* 가족 공유 켜기 / 최신 내용으로 갱신 — POST /family/create (모든 여행 한 번에) */
async function familyCreate() {
  const f = ST.family;
  if (!f || !f.key) throw new Error('가족 공유가 꺼져 있습니다');
  const w = familyBase();
  if (!w) throw new Error('먼저 ⚙️ 설정의 갤러리(R2) Worker 주소를 넣어 주세요');
  const r = await fetch(w + '/family/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + (GAL.token || '') },
    body: JSON.stringify({ familyKey: f.key, packingBase: Number(f.packingUpdatedAt) || 0, trips: familySnapshot() }),
  });
  let j = null; try { j = await r.json(); } catch (e) { j = null; }
  if (r.status === 401 || r.status === 403) throw new Error('업로드 토큰이 맞지 않습니다 — ⚙️ 설정의 R2 토큰을 확인해 주세요');
  if (r.status === 404) throw new Error('Worker에 가족 공유 기능이 없습니다 — worker/travel-r2-worker.js 를 새 버전으로 올려 주세요');
  if (!r.ok || !j || j.ok !== true) throw new Error((j && j.error) || ('HTTP ' + r.status));
  ST.family = {
    key: f.key, w: w, created: Number(f.created) || Date.now(),
    updatedAt: Number(j.updatedAt) || Date.now(),
    packingUpdatedAt: Number(j.packingUpdatedAt) || Number(f.packingUpdatedAt) || 0,
    savedAt: Date.now(),
  };
  saveLocal();
  return ST.family;
}
async function familyTurnOn() {
  if (ST.family && ST.family.key) return familyCreate();
  const w = String(GAL.url || '').replace(/\/+$/, '');
  if (!w) throw new Error('먼저 갤러리(R2) Worker 주소를 넣어 주세요');
  ST.family = { key: newFamilyKey(), w: w, created: Date.now(), updatedAt: 0, packingUpdatedAt: 0, savedAt: 0 };
  try { return await familyCreate(); } catch (e) { ST.family = null; throw e; }
}
/* 가족 공유 끄기 — families/<familyKey>.json 삭제로 링크 즉시 무효 */
async function familyRemove() {
  const f = ST.family;
  if (!f) return;
  const w = familyBase();
  if (w) {
    const r = await fetch(w + '/family/' + encodeURIComponent(f.key), {
      method: 'DELETE', headers: { 'Authorization': 'Bearer ' + (GAL.token || '') },
    });
    let j = null; try { j = await r.json(); } catch (e) { j = null; }
    if (!r.ok || !j || j.ok !== true) throw new Error((j && j.error) || ('HTTP ' + r.status));
  }
  ST.family = null; saveLocal(); schedulePush();
}
/* 가족이 고친 준비물을 내 여행에 합칩니다 — 이름은 더하기만(지우기 없음), 체크는 켜기만 */
function mergeFamilyPackingLocal(lt, rt) {
  if (!lt || !rt) return false;
  let changed = false;
  const byId = {};
  (rt.items || []).forEach(i => { if (i && i.id) byId[i.id] = i; });
  (lt.items || []).forEach(it => {
    const r = byId[it.id];
    if (!r || !Array.isArray(r.pack)) return;
    r.pack.forEach(n => {
      if (typeof n === 'string' && n && (it.pack || []).indexOf(n) < 0) { (it.pack = it.pack || []).push(n); changed = true; }
    });
  });
  (Array.isArray(rt.packExtra) ? rt.packExtra : []).forEach(n => {
    if (typeof n === 'string' && n && (lt.packExtra || []).indexOf(n) < 0) { (lt.packExtra = lt.packExtra || []).push(n); changed = true; }
  });
  lt.packCheck = lt.packCheck || {};
  if (rt.packCheck && typeof rt.packCheck === 'object') {
    Object.keys(rt.packCheck).forEach(n => { if (rt.packCheck[n] && !lt.packCheck[n]) { lt.packCheck[n] = true; changed = true; } });
  }
  return changed;
}
/* 가족 공유 스냅샷 읽기 — 앱을 열거나 동기화할 때 가족 준비물 변경분을 합칩니다 */
async function familyPull() {
  const f = ST.family;
  if (!f || !f.key) return null;
  const w = familyBase();
  if (!w) return null;
  const r = await fetch(w + '/family/' + encodeURIComponent(f.key), { cache: 'no-store' });
  if (r.status === 404) return { gone: true };
  if (!r.ok) throw new Error('HTTP ' + r.status);
  let j = null; try { j = await r.json(); } catch (e) { j = null; }
  if (!j || j.ok !== true) throw new Error((j && j.error) || 'bad response');
  const remoteAt = Number(j.updatedAt) || 0;
  const packAt = Number(j.packingUpdatedAt) || 0;
  let changed = false;
  if (packAt > (Number(f.packingUpdatedAt) || 0) && Array.isArray(j.trips)) {
    j.trips.forEach(rt => {
      const lt = (ST.trips || []).find(x => x.id === rt.id);
      if (lt && mergeFamilyPackingLocal(lt, rt)) changed = true;
    });
  }
  f.updatedAt = Math.max(Number(f.updatedAt) || 0, remoteAt);
  f.packingUpdatedAt = Math.max(Number(f.packingUpdatedAt) || 0, packAt);
  if (changed) { ST.updatedAt = Date.now(); saveLocal(); schedulePush(); }
  return { changed: changed, updatedAt: remoteAt, packingUpdatedAt: packAt };
}
let famTimer = null;
/* 여행을 추가·수정·삭제하면 잠깐 모았다가 가족 스냅샷도 최신으로 */
function scheduleFamilyRefresh() {
  if (shareMode()) return;
  const f = ST.family;
  if (!f || !f.key || !familyBase()) return;
  clearTimeout(famTimer);
  famTimer = setTimeout(() => { familyPush('auto'); }, 2200);
}
async function familyPush(reason) {
  if (shareMode()) return false;
  const f = ST.family;
  if (!f || !f.key) return false;
  try { await familyPull(); } catch (e) { }
  try {
    await familyCreate();
    if (reason && reason !== 'auto') toast('가족 공유를 최신으로 갱신했습니다');
    return true;
  } catch (e) {
    console.warn('[travel] family push failed', e);
    if (reason && reason !== 'auto') toast('가족 공유를 갱신하지 못했습니다: ' + e.message, { ms: 3800 });
    return false;
  }
}

/* ---------------- state helpers ---------------- */
function yearList() {
  const set = new Set();
  ST.trips.forEach(t => set.add(parseDate(t.start).getFullYear()));
  ST.years.forEach(y => set.add(y));
  set.add(new Date().getFullYear());
  return Array.from(set).sort((a, b) => b - a);
}
function tripsOfYear(y) { return ST.trips.filter(t => parseDate(t.start).getFullYear() === y).sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0); }
function currentTrip() { return ST.trips.find(t => t.id === UI.tripId) || null; }
function findItem(t, id) { return t.items.find(i => i.id === id) || null; }
/* 결제건 행(정산 전용) — 일정 탭·주차 탭·준비물 탭에서는 감춥니다 */
function isExp(it) { return !!(it && (it.spendOnly || it.isExpense)); }
function groupsOf(t, withExp) {
  const items = withExp ? t.items : t.items.filter(i => !isExp(i));
  const dates = new Set(dateRange(t.start, t.end));
  items.forEach(i => dates.add(i.date));
  return Array.from(dates).sort().map(d => ({
    date: d,
    slots: SLOTS.map(s => ({ slot: s, items: items.filter(i => i.date === d && i.slot === s) })),
  }));
}
function packNames(t) {
  const out = [];
  const add = n => { const v = String(n || '').trim(); if (v && out.indexOf(v) < 0) out.push(v); };
  t.items.forEach(i => (i.pack || []).forEach(add));
  (t.packExtra || []).forEach(add);
  return out;
}
function packDoneCount(t) { const n = packNames(t), chk = t.packCheck || {}; return n.filter(x => chk[x]).length; }
function splitPack(str) { return String(str || '').split(/[,，、\n]/).map(s => s.trim()).filter(Boolean); }

/* ---------------- toast / dialog ---------------- */
function toast(msg, opt) {
  const host = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = '<span>' + esc(msg) + '</span>' + (opt && opt.action ? '<button class="undo">' + esc(opt.action.label) + '</button>' : '');
  host.appendChild(el);
  while (host.children.length > 3) host.removeChild(host.firstChild);
  let done = false;
  const close = () => { if (done) return; done = true; el.style.opacity = '0'; el.style.transform = 'translateY(6px)'; el.style.transition = 'all .18s'; setTimeout(() => el.remove(), 200); };
  if (opt && opt.action) $('.undo', el).addEventListener('click', () => { close(); opt.action.fn(); });
  setTimeout(close, (opt && opt.ms) || 3200);
  return el;
}
function openLayer(html) { const L = $('#layer'); L.innerHTML = html; document.body.style.overflow = 'hidden'; document.body.classList.add('has-modal'); histSyncSoon(); }
function closeLayer() { /* 모달은 자기 것만 닫는다 */ }
function closeModal() { $('#layer').innerHTML = ''; document.body.style.overflow = ''; document.body.classList.remove('has-modal'); histSyncSoon(); }

/* ---------------- 📱 폰 뒤로가기 — history 한 칸씩 되돌리기 ----------------
   안드로이드 폰의 뒤로가기 버튼·제스처는 history 를 한 칸 되돌립니다. 예전에는 앱 안에서 쌓는 history 가
   없어서, 사진 뷰어나 모달을 보다가 뒤로가기를 누르면 앱이 그대로 종료됐습니다.
   그래서 앱이 여는 레이어마다 history 항목을 하나씩 쌓아 두고, popstate 가 오면 그 항목에 맞는 화면을 닫습니다.
     · 사진 뷰어 · 댓글/장소 시트 · 등록자·일정·설정·가계부 가져오기 같은 모달 → 그것만 닫기
     · ☑ 갤러리 다중선택 → 선택 모드 닫기
     · 다른 탭(갤러리·주차·준비물·정산) → 이전 탭(없으면 📅 일정)으로
     · 📅 일정 탭에 아무것도 없으면 → 앱 나가기(더 쌓을 항목이 없어 브라우저 기본 동작)
   ✕·바깥 닫기로 직접 닫을 때는 쌓아 둔 항목을 history.back() 으로 조용히 걷어, 뒤로가기가 두 번 먹지 않게 맞춥니다. */
const HIST = { n: 0, internal: 0, popping: false, timer: 0 };
/* 지금 화면 위에 떠 있는 레이어 수 — 뷰어 1, 그 위 시트 2, 그 밖의 모달 1 */
function layerDepth() {
  const L = $('#layer');
  if (!L || !L.firstElementChild) return 0;
  if (L.querySelector('.viewer')) return L.querySelector('.viewer .csheet') ? 2 : 1;
  return 1;
}
function selOpen() { try { return !!(window.TravelGallery && window.TravelGallery.selOn && window.TravelGallery.selOn()); } catch (e) { return false; } }
function wantBackEntry() {
  /* 한 단계씩 닫을 수 있는 만큼 쌓습니다 — 다른 탭(1) + 레이어(뷰어 1 · 그 위 시트 2) + 다중선택(1) */
  let n = 0;
  if (UI.view === 'trip' && currentTrip() && UI.tab !== 'schedule') n += 1;
  n += layerDepth();
  if (selOpen()) n += 1;
  return n;
}
function histSyncSoon() { if (HIST.timer) return; HIST.timer = setTimeout(histSync, 40); }
function histSync() {
  HIST.timer = 0;
  if (HIST.popping) return;              /* 되돌리는 중 — popstate 가 오면 그때 다시 맞춥니다 */
  const want = wantBackEntry();
  if (want > HIST.n) {
    let add = Math.min(want - HIST.n, 3);
    while (add-- > 0) {
      HIST.n++;
      try { history.pushState({ travelBack: HIST.n }, ''); } catch (e) { HIST.n--; break; }
    }
  } else if (want < HIST.n) {
    /* 한 번에 하나씩 — go(-n) 은 popstate 를 한 번만 주기 때문에 하나씩 걷어냅니다 */
    HIST.popping = true; HIST.internal++; HIST.n--;
    try { history.back(); } catch (e) { HIST.popping = false; HIST.internal--; HIST.n++; }
  }
}
/* 다른 탭에서 뒤로가기 — 직전에 보던 탭으로 (없으면 📅 일정) */
function backToPrevTab() {
  const hist = (UI.tabHist || []).slice();
  let target = 'schedule';
  while (hist.length) {
    const k = hist.pop();
    if (k && k !== UI.tab && TABNAME[k] && !(shareMode() && k === 'settle')) { target = k; break; }
  }
  UI.tabHist = [];
  UI.tab = target;
  renderTripView();
  try { window.scrollTo(0, 0); } catch (e) { }
}
/* 뒤로가기 한 번에 닫을 것 — 레이어 → 다중선택 → 탭 순서 */
function histBack() {
  if (layerDepth() > 0) {
    try { if (window.TravelGallery && window.TravelGallery.backClose && window.TravelGallery.backClose()) { histSyncSoon(); return; } } catch (e) { }
    closeModal(); UI.itemModal = null; UI.memoItem = null;
    histSyncSoon();
    return;
  }
  if (selOpen()) { try { window.TravelGallery.selEnd(); } catch (e) { } histSyncSoon(); return; }
  if (UI.view === 'trip' && currentTrip() && UI.tab !== 'schedule') { backToPrevTab(); histSyncSoon(); return; }
  histSyncSoon();
}
window.addEventListener('popstate', () => {
  HIST.popping = false;
  if (HIST.internal > 0) {              /* ✕ 로 닫은 레이어의 항목을 걷어낸 것 — 아무것도 닫지 않습니다 */
    HIST.internal--;
    if (HIST.n < 0) HIST.n = 0;
  } else if (HIST.n > 0) {              /* 사용자가 누른 뒤로가기 — 쌓아 둔 항목 하나를 씀 */
    HIST.n--;
    histBack();
  }
  histSyncSoon();
});

/* ---------------- sync (GitHub) ---------------- */
function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let s = '';
  bytes.forEach(b => { s += String.fromCharCode(b); });
  return btoa(s);
}
function apiHeaders() {
  const h = { 'Accept': 'application/vnd.github+json' };
  if (SYNC.token) h['Authorization'] = 'Bearer ' + SYNC.token;
  return h;
}
function syncUrl() { return String(SYNC.url || '').replace(/\/+$/, ''); }
function paintSyncDot() {
  const d = $('#sdot');
  if (d) {
    d.className = 'sdot ' + (SYNC.url && SYNC.token ? (SYNC.state === 'err' ? 'err' : SYNC.state === 'busy' ? 'busy' : 'ok') : '');
    d.title = SYNC.url && SYNC.token ? (SYNC.lastMsg || '저장소와 연결됨') : '이 기기에만 저장 중';
  }
  /* 상단 🔄 버튼도 동기화 중이면 돌립니다 */
  const b = document.querySelector('[data-act="sync:header"]');
  if (b) { b.classList.toggle('spin', SYNC.state === 'busy'); b.classList.toggle('err', SYNC.state === 'err'); }
}
function syncStateText() {
  if (!SYNC.url) return '저장소 주소가 없어 이 기기에만 저장합니다.';
  if (!SYNC.token) return '토큰이 없어 이 기기에만 저장합니다. 설정에서 GitHub 토큰(Contents: Read and write)을 넣으면 폰·PC가 같은 자료를 봅니다.';
  const when = SYNC.lastSync ? ' (' + new Date(SYNC.lastSync).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) + ')' : '';
  return (SYNC.lastMsg || '연결됨') + when;
}
async function syncPull(silent) {
  if (!SYNC.url) { paintSyncDot(); return; }
  SYNC.state = 'busy'; paintSyncDot();
  try {
    const r = await fetch(syncUrl(), { headers: apiHeaders(), cache: 'no-store' });
    if (r.status === 404) throw new Error('데이터 폴더를 찾을 수 없습니다 (주소 확인)');
    if (r.status === 401 || r.status === 403) throw new Error(SYNC.token ? '토큰 권한이 부족합니다' : '비공개 저장소입니다 — 토큰이 필요합니다');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const list = await r.json();
    const file = Array.isArray(list) ? (list.find(x => x.name === DATA_FILE) || list.find(x => /\.json$/.test(x.name))) : null;
    if (!file) { SYNC.state = 'ok'; SYNC.lastMsg = '저장소가 비어 있어 이 기기 자료를 올립니다'; saveSyncCfg(); paintSyncDot(); await syncPush('init'); return; }
    SYNC.sha = file.sha;
    const fr = await fetch(file.url, { headers: Object.assign(apiHeaders(), { 'Accept': 'application/vnd.github.raw+json' }), cache: 'no-store' });
    if (!fr.ok) throw new Error('파일을 읽지 못했습니다 (HTTP ' + fr.status + ')');
    const txt = await fr.text();
    let remote = null;
    try { remote = JSON.parse(txt); } catch (e) { throw new Error('저장소 파일 형식이 올바르지 않습니다'); }
    const rt = Number(remote && remote.updatedAt) || 0;
    const prevR2 = ST.r2 ? { url: ST.r2.url, token: ST.r2.token, updatedAt: Number(ST.r2.updatedAt) || 0 } : (GAL.url ? { url: GAL.url, token: GAL.token, updatedAt: 0 } : null);
    /* 안전장치 — 이 기기가 아직 자료를 못 받은 빈 목록인데 원격에 여행이 있으면, 이 기기 updatedAt 이
       앞서 있어도 빈 목록으로 원격을 덮어쓰지 않고 원격을 받아옵니다(2026-12-03 사고). mergeR2 는 기존대로 최신 R2 유지. */
    const emptyLocal = !ST.trips.length;
    const remoteHasTrips = Array.isArray(remote.trips) && remote.trips.length > 0;
    if (rt >= (ST.updatedAt || 0) || (emptyLocal && remoteHasTrips)) {
      const rescue = !(rt >= (ST.updatedAt || 0));
      applyState(remote);
      const merged = mergeR2(remote, prevR2);
      if (merged.keep) ST.r2 = merged.keep;
      saveLocal(); renderAll();
      SYNC.state = 'ok';
      SYNC.lastMsg = (rescue ? '빈 기기 — 저장소 자료로 채움 · 여행 ' : '저장소 자료로 맞춤 · 여행 ') + ST.trips.length + '개' + (merged.changed ? ' · R2 설정도 받음' : '');
      if (rescue) console.log('[travel] syncPull · 빈 기기라 원격 여행을 살림(덮어쓰기 방지)');
    } else {
      const merged = mergeR2(remote, prevR2);
      if (merged.keep) ST.r2 = merged.keep;
      SYNC.lastMsg = '이 기기 자료가 더 최신 — 올립니다';
      await syncPush('newer');
    }
    SYNC.lastSync = Date.now(); saveSyncCfg(); paintSyncDot();
    if (ST.family && ST.family.key) scheduleFamilyRefresh();
  } catch (e) {
    SYNC.state = 'err'; SYNC.lastMsg = '불러오지 못했습니다: ' + e.message;
    paintSyncDot();
    if (!silent) toast('저장소에서 불러오지 못했습니다: ' + e.message, { ms: 4200 });
  }
}
async function syncPush(reason) {
  if (!SYNC.url || !SYNC.token) { SYNC.state = ''; paintSyncDot(); return; }
  if (SYNC.pushing) { SYNC.needPush = true; return; }
  SYNC.pushing = true; SYNC.state = 'busy'; paintSyncDot();
  try {
    /* 안전장치 — 저장소 자료를 한 번도 받아 본 적 없는 기기(SYNC.lastSync=0)가 빈 목록을 올리면
       원격 여행이 통째로 지워집니다. 그 경우 원격에 여행이 있으면 올리지 않고 원격을 먼저 받아옵니다. */
    if (!ST.trips.length && !SYNC.lastSync && reason !== 'init') {
      try {
        const rv = await fetch(syncUrl() + '/' + DATA_FILE, { headers: Object.assign(apiHeaders(), { 'Accept': 'application/vnd.github.raw+json' }), cache: 'no-store' });
        if (rv.ok) {
          const rd = JSON.parse(await rv.text());
          if (rd && Array.isArray(rd.trips) && rd.trips.length) {
            SYNC.lastMsg = '빈 기기 — 저장소 자료를 먼저 받아옵니다';
            console.log('[travel] syncPush · 빈 기기라 올리지 않고 원격을 받아옴(덮어쓰기 방지)');
            await syncPull(true);
            return;
          }
        }
      } catch (e) { console.warn('[travel] syncPush · 원격 확인 실패', e); }
    }
    /* 이 기기에 R2 설정이 없어도, 저장소에 있는 설정을 지우지 않도록 한 번 읽어 함께 실어 보냅니다 */
    if (!ST.r2) {
      try {
        const rr = await fetch(syncUrl() + '/' + DATA_FILE, { headers: Object.assign(apiHeaders(), { 'Accept': 'application/vnd.github.raw+json' }), cache: 'no-store' });
        if (rr.ok) {
          const rd = JSON.parse(await rr.text());
          const r = rd && rd.r2;
          if (r && r.url && (Number(r.updatedAt) || 0) > 0) ST.r2 = { url: String(r.url).replace(/\/+$/, ''), token: String(r.token || ''), updatedAt: Number(r.updatedAt) };
        }
      } catch (e) { }
    }
    const body = {
      message: '여행 자료 ' + new Date().toLocaleString('ko-KR'),
      content: b64encode(JSON.stringify(exportObj(), null, 1)),
      committer: { name: 'travel app', email: 'travel@users.noreply.github.com' },
    };
    if (SYNC.sha) body.sha = SYNC.sha;
    let r = await fetch(syncUrl() + '/' + DATA_FILE, { method: 'PUT', headers: Object.assign(apiHeaders(), { 'Content-Type': 'application/json' }), body: JSON.stringify(body) });
    if (r.status === 409 || r.status === 422 || r.status === 404) {
      const g = await fetch(syncUrl(), { headers: apiHeaders(), cache: 'no-store' });
      if (g.ok) { const list = await g.json(); const f = Array.isArray(list) ? list.find(x => x.name === DATA_FILE) : null; if (f) { SYNC.sha = f.sha; body.sha = f.sha; r = await fetch(syncUrl() + '/' + DATA_FILE, { method: 'PUT', headers: Object.assign(apiHeaders(), { 'Content-Type': 'application/json' }), body: JSON.stringify(body) }); } }
    }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (j && j.content && j.content.sha) SYNC.sha = j.content.sha;
    SYNC.state = 'ok'; SYNC.lastMsg = '저장소에 저장됨'; SYNC.lastSync = Date.now(); saveSyncCfg(); paintSyncDot();
  } catch (e) {
    SYNC.state = 'err'; SYNC.lastMsg = '올리지 못했습니다: ' + e.message; paintSyncDot();
  } finally {
    SYNC.pushing = false;
    if (SYNC.needPush) { SYNC.needPush = false; schedulePush(); }
  }
}

/* ---------------- 💳 가계부(Finance)에서 결제 가져오기 --------------
   여행 기간에 Finance(card-budget-data)에 올라온 카드·현금 결제를 읽어,
   고른 건만 정산 탭에 결제건 한 줄(spendOnly + sourceRowId)로 넣습니다.
   매일 밤 22:00 자동 반영과 같은 sourceRowId 를 쓰므로 둘이 겹쳐도 한 줄만 남습니다. */
const LEDGER_KEY = 'travel.ledger.v1';
const LEDGER = { url: '', cache: {}, busy: false, err: '', rows: null, from: '', to: '', trip: '', at: 0, docs: {} };
const LEDGER_KINDS = ['식사', '일정', '숙박', '이동'];
/* 여행 제목·일정에 없어도 여행 결제로 보이는 말들 */
const LEDGER_HINT = ['정선', '영월', '사북', '고한', '하이원', '치악', '휴게소', '주유', '주유소', '스키', '리조트', '콘도', '펜션', '숙소', '케이블카', '운탄고도', '리프트', '렌탈', '하이패스', '톨게이트', '충전', '주차', '관광'];
/* 여행 이름·일정에서 빼는 흔한 말 — 이것까지 결제와 맞추면 아무거나 걸립니다 */
const LEDGER_STOP = ['여행', '가족', '도착', '출발', '집출발', '집으로', '조식', '점심', '저녁', '식사', '일정', '이동', '오전', '오후', '체크인', '체크아웃', '준비물', '당일치기', '관광', '식당', '카페', '및'];

function loadLedgerCfg() {
  try { const o = JSON.parse(localStorage.getItem(LEDGER_KEY) || 'null'); if (o && o.url) LEDGER.url = String(o.url); } catch (e) { }
}
function saveLedgerCfg() { try { localStorage.setItem(LEDGER_KEY, JSON.stringify({ v: 1, url: LEDGER.url })); } catch (e) { } }
/* 가계부 저장소 주소 — 직접 넣은 값이 없으면 자료 주소(SYNC.url)의 주인으로 card-budget-data 를 찾습니다.
   「https://api.github.com/repos/…/contents/data」·「https://github.com/주인/저장소」·「주인/저장소」 모두 받습니다. */
function ledgerBase() {
  const raw = String(LEDGER.url || '').trim();
  let owner = '', repo = '';
  let m = raw.match(/repos\/([^/\s]+)\/([^/\s]+)/);
  if (m) { owner = m[1]; repo = m[2]; }
  if (!owner) { m = raw.match(/github\.com\/([^/\s]+)\/([^/\s#?]+)/); if (m) { owner = m[1]; repo = m[2]; } }
  if (!owner) { m = raw.match(/^\s*([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\s*$/); if (m) { owner = m[1]; repo = m[2]; } }
  if (!owner) { m = String(SYNC.url || '').match(/repos\/([^/\s]+)\//); owner = m ? m[1] : 'NOHHYUNWOOK'; }
  if (!repo || /contents/i.test(repo)) repo = 'card-budget-data';
  return 'https://api.github.com/repos/' + owner + '/' + repo.replace(/\.git$/, '').replace(/\/+$/, '') + '/contents/data';
}
function ledgerRepoName() { return ledgerBase().replace('https://api.github.com/repos/', '').replace('/contents/data', ''); }
function ledgerHeaders(raw) {
  const h = { 'Accept': raw ? 'application/vnd.github.raw' : 'application/vnd.github+json' };
  if (SYNC.token) h['Authorization'] = 'Bearer ' + SYNC.token;
  return h;
}
function monthsBetween(a, b) {
  const out = [];
  let y = Number(String(a).slice(0, 4)), m = Number(String(a).slice(5, 7));
  const ey = Number(String(b).slice(0, 4)), em = Number(String(b).slice(5, 7));
  let guard = 0;
  while ((y < ey || (y === ey && m <= em)) && guard++ < 48) { out.push(y + '-' + (m < 10 ? '0' + m : m)); m++; if (m > 12) { m = 1; y++; } }
  return out;
}
async function ledgerList(base, force) {
  const c = LEDGER.cache[base];
  if (!force && c && c.list && Date.now() - c.at < 60000) return c.list;
  const r = await fetch(base, { headers: ledgerHeaders(false), cache: 'no-store' });
  if (r.status === 401 || r.status === 403) throw new Error('이 GitHub 토큰으로는 가계부 저장소를 읽을 수 없습니다 — 토큰에 card-budget-data Contents: Read 권한을 넣어 주세요');
  if (r.status === 404) throw new Error('가계부 저장소를 찾을 수 없습니다 — ⚙️ 설정의 가계부 주소를 확인해 주세요');
  if (!r.ok) throw new Error('가계부 목록을 읽지 못했습니다 (HTTP ' + r.status + ')');
  const list = await r.json();
  if (!Array.isArray(list)) throw new Error('가계부 저장소 응답이 올바르지 않습니다');
  LEDGER.cache[base] = { list: list, at: Date.now() };
  return list;
}
async function ledgerDoc(base, file) {
  const key = base + '/' + file.name;
  const c = LEDGER.docs[key];
  if (c && c.sha === file.sha) return c.data;
  const r = await fetch(base + '/' + encodeURIComponent(file.name), { headers: ledgerHeaders(true), cache: 'no-store' });
  if (!r.ok) throw new Error(file.name + ' 을(를) 읽지 못했습니다 (HTTP ' + r.status + ')');
  let data = null;
  try { data = JSON.parse(await r.text()); } catch (e) { throw new Error(file.name + ' 형식이 올바르지 않습니다'); }
  LEDGER.docs[key] = { sha: file.sha, data: data };
  return data;
}
/* 월 파일이 먼저, 그다음 --patch·--patch-1·--patch-2 순서로 얹습니다 */
function ledgerRank(name) {
  if (!/--patch/.test(name)) return -1;
  const m = name.match(/--patch(?:-(\d+))?\.json$/);
  return m && m[1] ? Number(m[1]) : 0;
}
function ledgerSort(names) { return names.slice().sort((a, b) => ledgerRank(a) - ledgerRank(b) || (a < b ? -1 : a > b ? 1 : 0)); }
function ledgerCardKey(r) {
  return [String(r.month || ''), String(r.card || ''), String(r.date || ''), String(r.merchant || ''), String(r.amount == null ? '' : r.amount)].join('|');
}
function ledgerBankKey(r) {
  return [String(r.account || ''), String(r.date || ''), String(r.name || ''), String(r.amount == null ? '' : r.amount)].join('|');
}
/* 통장 안에서 오간 돈(모으기·이체)·카드대금 납부는 여행 지출이 아닙니다 */
function ledgerBankIsMove(r) {
  if (r.carry) return true;
  const s = String(r.item || '') + ' ' + String(r.name || '');
  if (/받기|보내기|꺼내기|채우기|모으기|이체|이월|정산\s*조정/.test(s)) return true;
  if (/카드요금|카드대금|카드결제/.test(s)) return true;
  return false;
}
function ledgerTok(s) { return String(s == null ? '' : s).split(/[^가-힣A-Za-z0-9]+/).filter(x => x.length >= 2); }
function ledgerPickKw(t) {
  const out = LEDGER_HINT.slice();
  const add = v => { const s = String(v || '').trim(); if (s.length < 2) return; if (LEDGER_STOP.indexOf(s) >= 0) return; if (out.indexOf(s) < 0) out.push(s); };
  ledgerTok(t.title).forEach(add);
  t.items.forEach(it => { if (isExp(it)) return; ledgerTok(it.title).forEach(add); ledgerTok(it.memo).forEach(add); ledgerTok(it.park).forEach(add); });
  return out;
}
function ledgerMatch(r, kw) {
  const s = (r.title + ' ' + r.memo).toLowerCase();
  return kw.some(k => s.indexOf(String(k).toLowerCase()) >= 0);
}
function ledgerSlot(t, r) {
  const toks = ledgerTok(r.title + ' ' + r.memo);
  const hit = t.items.filter(it => !isExp(it) && it.date === r.date)
    .find(it => ledgerTok(it.title + ' ' + it.memo + ' ' + it.park).some(x => toks.indexOf(x) >= 0));
  if (hit) return hit.slot;
  const h = Number(String(r.time || '').slice(0, 2));
  if (r.time && isFinite(h)) return h < 12 ? '오전' : '오후';
  return '오후';
}
function ledgerMemo(r) {
  if (r.src === 'cash') return [r.card, r.memo].filter(Boolean).join(' · ').slice(0, 70);
  return ['결제' + (r.time ? ' ' + r.time : ''), r.card, r.memo].filter(Boolean).join(' · ').slice(0, 70);
}
/* 가계부에서 여행 기간 결제를 읽어 옵니다 (카드: data/YYYY-MM(.--patch).json · 현금: bank-YYYY-MM...) */
async function ledgerFetch(t, from, to, force) {
  const base = ledgerBase();
  const list = await ledgerList(base, force);
  const byName = {};
  list.forEach(f => { if (f && f.name) byName[f.name] = f; });
  const out = [];
  const months = monthsBetween(from, to);
  for (let mi = 0; mi < months.length; mi++) {
    const mo = months[mi];
    /* 카드 결제 */
    const names = ledgerSort(Object.keys(byName).filter(n => new RegExp('^' + mo + '(--patch(-\\d+)?)?\\.json$').test(n)));
    if (names.length) {
      const byId = new Map(), del = new Set();
      for (let i = 0; i < names.length; i++) {
        let d = null;
        try { d = await ledgerDoc(base, byName[names[i]]); } catch (e) { console.warn('[travel] ledger ·', e.message); }
        if (!d) continue;
        (Array.isArray(d.rows) ? d.rows : []).forEach(r => {
          if (!r || !r.id) return;
          const prev = byId.get(r.id);
          byId.set(r.id, prev ? Object.assign({}, prev, r) : r);
        });
        (Array.isArray(d.deleted) ? d.deleted : []).forEach(x => {
          if (typeof x === 'string') del.add(x);
          else if (x && typeof x === 'object' && x.k) del.add(String(x.k));
        });
      }
      byId.forEach(r => {
        if (del.has(ledgerCardKey(r))) return;
        const amt = Number(r.amount);
        if (!isFinite(amt) || amt <= 0) return;       /* 취소·환불(-)은 여행 지출이 아닙니다 */
        const date = String(r.date || '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > to) return;
        const title = String(r.merchant || '').trim();
        if (!title) return;
        out.push({
          id: String(r.id), src: 'card', date: date, time: String(r.time || ''),
          card: String(r.card || '카드'), title: title, amount: amt,
          memo: String(r.memo || ''), kind: guessKind(title + ' ' + String(r.memo || '')),
        });
      });
    }
    /* 현금(통장 출금) */
    const bnames = ledgerSort(Object.keys(byName).filter(n => new RegExp('^bank-' + mo + '(--patch(-\\d+)?)?\\.json$').test(n)));
    if (bnames.length) {
      const byId = new Map(), del = new Set(), delIds = new Set();
      for (let i = 0; i < bnames.length; i++) {
        let d = null;
        try { d = await ledgerDoc(base, byName[bnames[i]]); } catch (e) { console.warn('[travel] ledger ·', e.message); }
        if (!d) continue;
        (Array.isArray(d.rows) ? d.rows : []).forEach(r => {
          if (!r || !r.id) return;
          const prev = byId.get(r.id);
          byId.set(r.id, prev ? Object.assign({}, prev, r) : r);
        });
        (Array.isArray(d.deleted) ? d.deleted : []).forEach(x => {
          if (typeof x === 'string') del.add(x);
          else if (x && typeof x === 'object') { if (x.k) del.add(String(x.k)); if (x.id) delIds.add(String(x.id)); }
        });
      }
      byId.forEach(r => {
        if (delIds.has(String(r.id))) return;
        if (del.has(ledgerBankKey(r))) return;
        const amt = Number(r.amount);
        if (!isFinite(amt) || amt >= 0) return;        /* 들어온 돈(+)은 지출이 아닙니다 */
        const date = String(r.date || '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > to) return;
        if (ledgerBankIsMove(r)) return;
        const title = String(r.name || r.item || '').trim();
        if (!title) return;
        const item = String(r.item || '');
        out.push({
          id: String(r.id), src: 'cash', date: date, time: String(r.time || ''),
          card: String(r.account || '현금'), title: title, amount: -amt,
          memo: [item && item !== title ? item : '', String(r.memo || '')].filter(Boolean).join(' · '),
          kind: guessKind(title + ' ' + item + ' ' + String(r.memo || '')),
        });
      });
    }
  }
  return out;
}
function ledgerDecorate(t, rows) {
  const used = {};
  t.items.forEach(it => { if (it.sourceRowId) used[String(it.sourceRowId)] = true; });
  const kw = ledgerPickKw(t);
  rows.forEach(r => {
    r.used = !!used[r.id];
    r.pick = !r.used && ledgerMatch(r, kw);
  });
  return rows;
}
function ledgerRowHtml(r) {
  return '<label class="lgrow' + (r.used ? ' used' : '') + '">' +
    '<input type="checkbox" data-ledgerpick="' + esc(r.id) + '"' + (r.pick && !r.used ? ' checked' : '') + (r.used ? ' disabled' : '') + '>' +
    '<div class="lgt"><div class="lgtop"><b>' + esc(r.title) + '</b>' + (r.used ? '<span class="lgused">이미 반영됨</span>' : '') + '</div>' +
    '<div class="lgsub">' + dLabel(r.date) + ' · ' + esc(r.card) + ' · ' + (r.src === 'cash' ? '현금' : '카드') + (r.memo ? ' · ' + esc(r.memo) : '') + '</div></div>' +
    '<div class="lgr"><span class="lgamt">' + fmtWon(r.amount) + '</span>' +
    (r.used ? '' : '<select class="lgkind" data-ledgerkind="' + esc(r.id) + '" aria-label="' + esc(r.title) + ' 구분">' +
      LEDGER_KINDS.map(x => '<option' + (x === r.kind ? ' selected' : '') + '>' + x + '</option>').join('') + '</select>') +
    '</div></label>';
}
function ledgerCount() {
  const add = $('#lgAdd');
  if (!add) return;
  const n = (LEDGER.rows || []).filter(r => r.pick && !r.used).length;
  add.disabled = !n;
  add.textContent = '선택한 ' + n + '건 정산에 넣기';
}
function ledgerPaint() {
  const stat = $('#lgStat'), list = $('#lgList');
  if (!stat || !list) return;
  if (LEDGER.busy) {
    stat.className = 'lgstat busy'; stat.textContent = '가계부에서 결제를 불러오는 중…';
    list.innerHTML = '<div class="lgempty">잠시만 기다려 주세요.</div>';
    ledgerCount();
    return;
  }
  if (LEDGER.err) {
    stat.className = 'lgstat err'; stat.textContent = '불러오지 못했습니다: ' + LEDGER.err;
    list.innerHTML = '<div class="lgempty">⚙️ 설정에서 <b>GitHub 토큰</b>에 card-budget-data <b>Contents: Read</b> 권한이 있는지, <b>가계부 저장소 주소</b>가 맞는지 확인해 주세요.</div>';
    ledgerCount();
    return;
  }
  const rows = LEDGER.rows || [];
  const used = rows.filter(r => r.used).length;
  const picked = rows.filter(r => r.pick && !r.used).length;
  stat.className = 'lgstat';
  stat.innerHTML = '<b>' + dLabel(LEDGER.from) + ' ~ ' + dLabel(LEDGER.to) + '</b> 결제 <b>' + rows.length + '건</b>' +
    (picked ? ' · 여행 관련 <b>' + picked + '건</b> 미리 체크' : '') +
    (used ? ' · 이미 반영 <b>' + used + '건</b>' : '') +
    '<span class="from">' + esc(ledgerRepoName()) + ' · 필요하면 위 날짜를 넓혀 여행 전 예약 결제도 찾을 수 있습니다</span>';
  if (!rows.length) {
    list.innerHTML = '<div class="lgempty">이 기간에 가져올 카드·현금 결제가 없습니다.<br>시작일을 앞으로 당겨 여행 전 예약 결제도 찾아보세요.</div>';
    ledgerCount();
    return;
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (b.amount - a.amount)));
  list.innerHTML = rows.map(ledgerRowHtml).join('');
  ledgerCount();
}
async function ledgerLoad(force) {
  const t = currentTrip();
  if (!t) return;
  const from = ($('#lgFrom') && $('#lgFrom').value) || t.start;
  const to = ($('#lgTo') && $('#lgTo').value) || t.end;
  if (to < from) { toast('종료일이 시작일보다 빠릅니다'); return; }
  LEDGER.from = from; LEDGER.to = to; LEDGER.trip = t.id;
  LEDGER.busy = true; LEDGER.err = ''; LEDGER.rows = null;
  ledgerPaint();
  try {
    const rows = await ledgerFetch(t, from, to, force);
    if (LEDGER.trip !== t.id) return;          /* 그사이 다른 여행으로 옮겼으면 버립니다 */
    LEDGER.rows = ledgerDecorate(t, rows);
    LEDGER.at = Date.now();
  } catch (e) {
    console.warn('[travel] ledger load failed', e);
    LEDGER.err = e.message || String(e);
    LEDGER.rows = null;
  }
  LEDGER.busy = false;
  ledgerPaint();
}
function ledgerModal(t) {
  if (!SYNC.token) {
    toast('⚙️ 설정에서 GitHub 토큰을 넣으면 가계부 결제를 가져올 수 있습니다', { ms: 4200 });
    settingsModal();
    return;
  }
  LEDGER.trip = t.id; LEDGER.from = t.start; LEDGER.to = t.end;
  LEDGER.rows = null; LEDGER.err = ''; LEDGER.busy = false;
  openLayer('<div class="mask" data-mask><div class="modal"><div class="mhead"><h3>💳 가계부에서 가져오기</h3><button class="iconbtn ghost" data-act="modal:close">✕</button></div>' +
    '<div class="mbody">' +
    '<div class="two"><div class="field"><label>시작일</label><input class="txt" id="lgFrom" type="date" value="' + esc(t.start) + '"></div>' +
    '<div class="field"><label>종료일</label><input class="txt" id="lgTo" type="date" value="' + esc(t.end) + '"></div></div>' +
    '<p class="hint" style="margin:-4px 0 0">여행 기간(<b>' + dLabel(t.start) + ' ~ ' + dLabel(t.end) + '</b>) 결제를 보여 줍니다. 여행 전에 예약한 결제도 가져오려면 시작일을 앞당기세요. 넣은 결제는 매일 밤 자동 반영과 겹쳐도 한 번만 들어갑니다.</p>' +
    '<div class="lgstat busy" id="lgStat">가계부에서 결제를 불러오는 중…</div>' +
    '<div class="lglist" id="lgList"></div>' +
    '</div>' +
    '<div class="mfoot"><div class="spacer"></div><button class="btn ghost" data-act="modal:close">취소</button>' +
    '<button class="btn primary" id="lgAdd" data-act="ledger:add" disabled>선택한 0건 정산에 넣기</button></div>' +
    '</div></div>');
  ledgerLoad(true);
}
function ledgerAdd() {
  const t = currentTrip();
  if (!t) return;
  const rows = (LEDGER.rows || []).filter(r => r.pick && !r.used);
  if (!rows.length) { toast('정산에 넣을 결제를 골라 주세요'); return; }
  const have = {};
  t.items.forEach(it => { if (it.sourceRowId) have[String(it.sourceRowId)] = true; });
  let n = 0, sum = 0;
  rows.forEach(r => {
    if (have[r.id]) { r.used = true; return; }
    t.items.push(normItem({
      date: r.date, slot: ledgerSlot(t, r), kind: r.kind, title: r.title,
      memo: ledgerMemo(r), spend: String(r.amount), budget: '',
      spendOnly: true, sourceRowId: r.id, card: r.card,
    }));
    have[r.id] = true; r.used = true; r.pick = false;
    n++; sum += r.amount;
  });
  if (n) { t.updated = Date.now(); touch('ledgerImport'); }
  rerenderTrip();
  closeModal();
  toast(n ? n + '건을 정산에 넣었습니다 · ' + fmtWon(sum) : '이미 정산에 들어 있는 결제입니다', { ms: 3600 });
  console.log('[travel] ledgerImport ·', n, '건', sum, '원');
}

/* ---------------- 🔄 수동·자동 동기화 ---------------- */
/* 상단 헤더의 🔄 버튼 — 저장소에서 최신 자료를 받아오고, 이 기기 자료가 더 최신이면 올립니다 */
function syncBtnHtml() {
  return '<button class="iconbtn syncbtn" data-act="sync:header" aria-label="동기화" title="저장소와 지금 동기화">🔄</button>';
}
async function manualSync() {
  if (!SYNC.url || !SYNC.token) {
    toast('이 기기에만 저장 중입니다 — ⚙️ 설정에서 GitHub 토큰을 넣으면 폰·PC가 같은 자료를 봅니다', { ms: 4200 });
    return;
  }
  if (SYNC.state === 'busy') return;
  const btn = document.querySelector('[data-act="sync:header"]');
  if (btn) btn.classList.add('spin');
  try {
    await syncPull(false);
    if (SYNC.state === 'ok') {
      const when = SYNC.lastSync ? new Date(SYNC.lastSync).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : '';
      toast('동기화했습니다 · ' + (SYNC.lastMsg || '저장소와 맞췄습니다') + (when ? ' (' + when + ')' : ''), { ms: 3000 });
      if (ST.family && ST.family.key && familyBase()) familyPush('manual');
    }
  } finally {
    if (btn) btn.classList.remove('spin');
  }
}
/* 지금 자동으로 확인해도 되는 순간인지 — 편집 창·입력 중에는 건드리지 않습니다(수정 덮어쓰기 방지) */
function autoSyncAllowed() {
  if (document.hidden) return false;
  if (document.body.classList.contains('has-modal')) return false;
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return false;
  if (SYNC.pushing || SYNC.needPush) return false;
  return true;
}
let lastHiddenAt = 0;
function autoSyncTick() {
  if (familyMode()) { familyCheck(); return; }
  if (shareMode()) return;
  if (!SYNC.url || !SYNC.token) return;
  if (!SYNC.auto) return;
  if (SYNC.state === 'busy') return;
  if (!autoSyncAllowed()) return;
  syncPull(true);
}
/* 가족 화면 — 바뀐 시각만 먼저 보고, 새 내용이 있으면 그때만 다시 그립니다 */
let famChecking = false;
async function familyCheck() {
  if (!familyMode() || !FAM.key || !familyBase()) return;
  if (document.hidden || famChecking) return;
  if (document.body.classList.contains('has-modal')) return;
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
  famChecking = true;
  try {
    const r = await fetch(familyBase() + '/family/' + encodeURIComponent(FAM.key), { cache: 'no-store' });
    if (!r.ok) return;
    let j = null; try { j = await r.json(); } catch (e) { j = null; }
    if (!j || j.ok !== true) return;
    if ((Number(j.updatedAt) || 0) > (FAM.updatedAt || 0)) await familyLoad(true, true);
    else FAM.fetchedAt = Date.now();
  } catch (e) { }
  finally { famChecking = false; }
}
/* 화면으로 돌아올 때(카톡 보고 다시 열 때 등) — 10초 이상 비어 있었으면 바로 한 번 확인 */
function onVisibilityChange() {
  if (document.hidden) { lastHiddenAt = Date.now(); return; }
  if (!lastHiddenAt) { autoSyncTick(); return; }
  if (Date.now() - lastHiddenAt < 10000) return;
  autoSyncTick();
}

/* ---------------- trip actions ---------------- */
/* 새 여행의 기본 틀 — 날짜별 식사·일정을 미리 넣어 둡니다 (기존 여행은 건드리지 않음)
   당일치기: 오전 집출발·오전 일정 / 오후 점심·오후 일정·집으로
   2일 이상: 첫날(집출발·점심·오후 일정·저녁) · 중간 날(조식·오전 일정·점심 / 오후 일정·저녁) · 마지막 날(조식·오전 일정·점심 / 오후 일정·집으로) */
function defaultTripItems(start, end) {
  const days = dateRange(start, end);
  const out = [];
  const add = (date, slot, kind, title, pack) => out.push(normItem({ date: date, slot: slot, kind: kind, title: title, pack: pack || [] }));
  if (!days.length) return out;
  if (days.length === 1) {
    const d = days[0];
    add(d, '오전', '이동', '집출발', ['옷', '속옷', '양말']);
    add(d, '오전', '일정', '오전 일정');
    add(d, '오후', '식사', '점심 식사');
    add(d, '오후', '일정', '오후 일정');
    add(d, '오후', '이동', '집으로');
    return out;
  }
  const first = days[0], last = days[days.length - 1];
  /* 첫날 */
  add(first, '오전', '이동', '집출발', ['옷', '속옷', '양말']);
  add(first, '오후', '식사', '점심 식사');
  add(first, '오후', '일정', '오후 일정');
  add(first, '오후', '식사', '저녁 식사');
  /* 중간 날 */
  days.slice(1, -1).forEach(d => {
    add(d, '오전', '식사', '조식');
    add(d, '오전', '일정', '오전 일정');
    add(d, '오전', '식사', '점심 식사');
    add(d, '오후', '일정', '오후 일정');
    add(d, '오후', '식사', '저녁 식사');
  });
  /* 마지막 날 */
  add(last, '오전', '식사', '조식');
  add(last, '오전', '일정', '오전 일정');
  add(last, '오전', '식사', '점심 식사');
  add(last, '오후', '일정', '오후 일정');
  add(last, '오후', '이동', '집으로');
  return out;
}
function createTrip(title, start, end, withDefaults) {
  const t = blankTrip(title, start, end);
  if (withDefaults !== false) t.items = defaultTripItems(start, end);
  ST.trips.push(t);
  touch('createTrip');
  return t;
}
function addItem(t, pre) {
  const it = normItem(pre || {});
  t.items.push(it); t.updated = Date.now();
  touch('addItem');
  return it;
}
function removeItem(t, id) {
  const idx = t.items.findIndex(i => i.id === id);
  if (idx < 0) return null;
  const [it] = t.items.splice(idx, 1); t.updated = Date.now(); touch('removeItem');
  return { item: it, idx: idx };
}
function moveItem(t, id, dir) {
  const it = findItem(t, id);
  if (!it) return false;
  const same = t.items.filter(i => i.date === it.date && i.slot === it.slot);
  const pos = same.indexOf(it);
  const target = same[pos + dir];
  if (!target) return false;
  const a = t.items.indexOf(it), b = t.items.indexOf(target);
  t.items[a] = target; t.items[b] = it;
  t.updated = Date.now(); touch('moveItem');
  return true;
}

/* ---------------- top bar / year bar ---------------- */
function renderTopbar() {
  const t = currentTrip();
  const dot = '<span class="sdot" id="sdot"></span>';
  if (familyMode()) {
    /* 가족 화면 상단 — 📲 앱으로 설치 + 🔄 새로고침 (설정·수정 없음) */
    if (UI.view === 'trip' && t) {
      const n = nights(t.start, t.end);
      $('#topbar').innerHTML =
        '<div class="appbar fam"><button class="back" data-act="fam:home" aria-label="뒤로">←</button>' +
        '<div class="t-head"><div class="ttl">' + esc(t.title) + '</div>' +
        '<div class="sub">' + dLabel(t.start) + ' ~ ' + dLabel(t.end) + ' · ' + (n === 0 ? '당일' : n + '박 ' + (n + 1) + '일') + ' · 가족 공유</div></div>' +
        installBtnHtml() + '<button class="iconbtn" data-act="fam:reload" aria-label="새로고침" title="새로고침">🔄</button></div>';
    } else {
      $('#topbar').innerHTML =
        '<div class="appbar fam"><div class="brand">👨‍👩‍👧‍👦 <b>가족 여행</b></div><div class="spacer"></div>' +
        installBtnHtml() + '<button class="iconbtn" data-act="fam:reload" aria-label="새로고침" title="새로고침">🔄</button></div>';
    }
    paintInstallBtn();
    return;
  }
  if (SHARE.id) {
    if (!t) { $('#topbar').innerHTML = '<div class="appbar"><div class="brand">🔗 <b>가족 공유</b></div></div>'; return; }
    const n = nights(t.start, t.end);
    $('#topbar').innerHTML =
      '<div class="appbar share"><div class="brand">🔗</div>' +
      '<div class="t-head"><div class="ttl">' + esc(t.title) + '</div>' +
      '<div class="sub">' + dLabel(t.start) + ' ~ ' + dLabel(t.end) + ' · ' + (n === 0 ? '당일' : n + '박 ' + (n + 1) + '일') + ' · 가족 공유</div></div>' +
      '<button class="iconbtn" data-act="share:reload" aria-label="새로고침" title="새로고침">🔄</button></div>';
    return;
  }
  if (!t) {
    $('#topbar').innerHTML =
      '<div class="appbar"><div class="brand">✈️ <b>여행</b></div><div class="spacer"></div>' + dot +
      syncBtnHtml() +
      '<button class="iconbtn" data-act="family:open" aria-label="가족 공유" title="가족 공유">👨‍👩‍👧‍👦</button>' +
      '<button class="iconbtn" data-act="settings:open" aria-label="설정">⚙️</button></div>';
  } else {
    const n = nights(t.start, t.end);
    $('#topbar').innerHTML =
      '<div class="appbar"><button class="back" data-act="trip:back" aria-label="뒤로">←</button>' +
      '<div class="t-head"><div class="ttl">' + esc(t.title) + '</div>' +
      '<div class="sub">' + dLabel(t.start) + ' ~ ' + dLabel(t.end) + ' · ' + (n === 0 ? '당일' : n + '박 ' + (n + 1) + '일') + '</div></div>' + dot +
      syncBtnHtml() +
      '<button class="iconbtn" data-act="share:open" aria-label="가족 공유" title="가족 공유 링크">🔗</button>' +
      '<button class="iconbtn" data-act="trip:edit" aria-label="여행 수정">✏️</button></div>';
  }
  paintSyncDot();
}
function renderYearbar() {
  const el = $('#yearbar');
  if (UI.view !== 'home' || (shareMode() && !familyMode())) { el.innerHTML = ''; el.style.display = 'none'; return; }
  el.style.display = '';
  const years = yearList();
  const actName = familyMode() ? 'fam:year' : 'year:set';
  el.innerHTML = years.map(y => {
    const c = tripsOfYear(y).length;
    return '<button class="ychip' + (y === UI.year ? ' on' : '') + '" data-act="' + actName + '" data-y="' + y + '">' +
      '<span class="n">' + y + '</span>' + (c ? '<span class="cnt">' + c + '</span>' : '') + '</button>';
  }).join('') + (familyMode() ? '' : '<button class="ychip add" data-act="year:add">＋ 연도</button>');
}

/* ---------------- home ---------------- */
function renderHome() {
  const years = yearList();
  if (!UI.year || years.indexOf(UI.year) < 0) UI.year = years.indexOf(new Date().getFullYear()) >= 0 ? new Date().getFullYear() : years[0];
  const list = tripsOfYear(UI.year);
  const today = todayStr();
  const cards = list.map(t => {
    const n = nights(t.start, t.end);
    const dleft = Math.round((parseDate(t.start) - parseDate(today)) / 86400000);
    const dd = dleft > 0 ? '<span class="dday">D-' + dleft + '</span>' : (parseDate(today) >= parseDate(t.start) && parseDate(today) <= parseDate(t.end)) ? '<span class="dday">여행 중</span>' : '<span class="dday past">지난 여행</span>';
    const pk = packNames(t).length;
    return '<article class="trip-card" data-act="trip:open" data-id="' + t.id + '">' +
      '<div class="row1"><div class="ttl">' + esc(t.title) + '</div>' + dd + '</div>' +
      '<div class="tm"><span>' + dLabel(t.start) + ' ~ ' + dLabel(t.end) + '</span><span class="dot"></span><span>' + (n === 0 ? '당일' : n + '박 ' + (n + 1) + '일') + '</span></div>' +
      '<div class="chips"><span class="mini blue">일정 ' + t.items.length + '개</span>' + (pk ? '<span class="mini">준비물 ' + packDoneCount(t) + '/' + pk + '</span>' : '') +
      ((ST.shares && ST.shares[t.id]) ? '<span class="mini share">🔗 가족 공유 중</span>' : '') + '</div>' +
      '<div class="acts"><button class="iconbtn" data-act="trip:edit" data-id="' + t.id + '" aria-label="수정">✏️</button>' +
      '<button class="iconbtn" data-act="trip:del" data-id="' + t.id + '" aria-label="삭제">🗑</button></div>' +
      '</article>';
  }).join('');
  $('#view').innerHTML =
    '<div class="year-head"><h2>' + UI.year + '년</h2><span class="cnt">' + (list.length ? list.length + '개 여행' : '') + '</span><div class="spacer"></div>' +
    '<button class="btn primary" data-act="trip:new">＋ 여행 추가</button></div>' +
    (ST.family && ST.family.key ? '<button class="fambar" data-act="family:open"><span class="ic">👨‍👩‍👧‍👦</span><span class="tx">가족 공유 중 — 여행 <b>' + ST.trips.length + '개</b>를 한 링크로</span><span class="go">›</span></button>' : '') +
    (list.length ? '<div class="trip-list">' + cards + '</div>' :
      '<div class="empty"><span class="big">🧳</span><p>' + UI.year + '년에 등록된 여행이 없습니다.<br>여행을 추가하면 날짜별 오전·오후 일정이 자동으로 만들어집니다.</p>' +
      '<button class="btn primary" data-act="trip:new">＋ 여행 추가</button></div>') +
    '<div style="margin-top:18px;font-size:12px;color:#93a3b8;display:flex;gap:6px;align-items:center"><span class="sdot" style="width:6px;height:6px" data-sdot-mini></span>' +
    esc(SYNC.url ? (SYNC.token ? (SYNC.lastMsg || 'GitHub 비공개 저장소와 연결됨') : '이 기기에만 저장 중 — 설정에서 GitHub 토큰을 넣으면 폰·PC 동기화') : '이 기기에만 저장 중') + '</div>';
}

/* ---------------- 👨‍👩‍👧‍👦 가족 화면 — 모든 여행 목록 ---------------- */
function famDefaultYear(years) {
  const cur = new Date().getFullYear();
  if (tripsOfYear(cur).length) return cur;
  const today = todayStr();
  const upcoming = ST.trips.filter(t => t.start >= today).sort((a, b) => (a.start < b.start ? -1 : 1))[0];
  if (upcoming) return parseDate(upcoming.start).getFullYear();
  const past = ST.trips.slice().sort((a, b) => (a.start < b.start ? 1 : -1))[0];
  if (past) return parseDate(past.start).getFullYear();
  return years[0] || cur;
}
function famCard(t) {
  const n = nights(t.start, t.end);
  const today = todayStr();
  const dleft = Math.round((parseDate(t.start) - parseDate(today)) / 86400000);
  const dd = dleft > 0 ? '<span class="dday">D-' + dleft + '</span>' : (parseDate(today) >= parseDate(t.start) && parseDate(today) <= parseDate(t.end)) ? '<span class="dday">여행 중</span>' : '<span class="dday past">지난 여행</span>';
  const pk = packNames(t).length;
  return '<article class="trip-card" data-act="fam:trip" data-id="' + t.id + '">' +
    '<div class="row1"><div class="ttl">' + esc(t.title) + '</div>' + dd + '</div>' +
    '<div class="tm"><span>' + dLabel(t.start) + ' ~ ' + dLabel(t.end) + '</span><span class="dot"></span><span>' + (n === 0 ? '당일' : n + '박 ' + (n + 1) + '일') + '</span></div>' +
    '<div class="chips"><span class="mini blue">일정 ' + t.items.length + '개</span>' + (pk ? '<span class="mini">준비물 ' + packDoneCount(t) + '/' + pk + '</span>' : '') + '</div>' +
    '</article>';
}
function renderFamilyHome() {
  const years = yearList();
  if (UI.year == null || years.indexOf(UI.year) < 0) UI.year = famDefaultYear(years);
  const list = tripsOfYear(UI.year);
  const when = FAM.updatedAt ? new Date(FAM.updatedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  /* 상단 설명 패널(`우리 가족 여행`)은 없앴습니다 — 앱 설치·새로고침은 위 헤더에 있고,
     연도 칩 바로 아래로 여행 목록이 올라옵니다. */
  $('#view').innerHTML =
    '<div class="year-head"><h2>' + UI.year + '년</h2><span class="cnt">' + (list.length ? list.length + '개 여행' : '') + '</span></div>' +
    (list.length ? '<div class="trip-list">' + list.map(famCard).join('') + '</div>' :
      '<div class="empty"><span class="big">🧳</span><p>' + UI.year + '년에는 아직 여행이 없습니다.<br>여행을 만든 분이 여행을 추가하면 여기에 바로 보입니다.</p></div>') +
    (when ? '<div style="margin-top:18px;font-size:12px;color:#93a3b8">가족 공유 · 마지막 갱신 ' + esc(when) + '</div>' : '');
  paintInstallBtn();
}

/* ---------------- 📲 홈 화면에 앱으로 추가 (PWA) ---------------- */
const INSTALL = { evt: null, installed: false };
function installBtnHtml() {
  if (INSTALL.installed) return '';
  return '<button class="iconbtn ibtn" id="installBtn" data-act="fam:install" aria-label="앱으로 설치하기" title="앱으로 설치하기">📲</button>';
}
function paintInstallBtn() {
  const b = document.getElementById('installBtn');
  if (b) b.style.display = INSTALL.installed ? 'none' : '';
}
function initInstall() {
  window.addEventListener('beforeinstallprompt', e => { try { e.preventDefault(); } catch (er) { } INSTALL.evt = e; });
  window.addEventListener('appinstalled', () => { INSTALL.evt = null; INSTALL.installed = true; paintInstallBtn(); toast('앱을 설치했습니다 — 홈 화면 아이콘으로 바로 열립니다', { ms: 4400 }); });
  try { if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) INSTALL.installed = true; } catch (e) { }
  try { if (navigator.standalone === true) INSTALL.installed = true; } catch (e) { }
}
function installApp() {
  if (INSTALL.installed) { toast('이미 홈 화면 앱으로 열고 있습니다'); return; }
  if (INSTALL.evt) {
    const evt = INSTALL.evt; INSTALL.evt = null;
    try {
      evt.prompt();
      if (evt.userChoice && evt.userChoice.then) evt.userChoice.then(c => { if (c && c.outcome === 'accepted') toast('앱을 설치했습니다'); }).catch(() => { });
    } catch (e) { toast('설치 창을 열지 못했습니다 — 브라우저 메뉴에서 「홈 화면에 추가」를 눌러 주세요', { ms: 4200 }); }
    return;
  }
  const ua = navigator.userAgent || '';
  const ios = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /android/i.test(ua);
  const steps = ios
    ? '<ol class="steps"><li>사파리 아래쪽 <b>공유</b> 버튼(⬆️)을 누릅니다</li><li>목록에서 <b>홈 화면에 추가</b>를 고릅니다</li><li>오른쪽 위 <b>추가</b>를 누르면 끝</li></ol>'
    : android
      ? '<ol class="steps"><li>크롬 오른쪽 위 <b>⋮</b> 메뉴를 누릅니다</li><li><b>앱 설치</b> 또는 <b>홈 화면에 추가</b>를 고릅니다</li><li><b>설치</b>를 누르면 끝</li></ol>'
      : '<ol class="steps"><li>브라우저 메뉴에서 <b>앱 설치</b> 또는 <b>홈 화면에 추가</b>를 고릅니다</li><li>추가를 누르면 끝</li></ol>';
  openLayer('<div class="mask" data-mask><div class="modal" style="max-width:430px"><div class="mhead"><h3>📲 앱으로 설치하기</h3><button class="iconbtn ghost" data-act="modal:close">✕</button></div>' +
    '<div class="mbody"><p style="font-size:13.5px;color:#475569;line-height:1.65;margin:2px 0 10px">홈 화면에 아이콘으로 두면, 앱을 누를 때 <b>가족 여행 화면이 바로</b> 열립니다.</p>' + steps +
    '<p class="hint" style="margin-top:12px">이미 설치한 뒤라면 홈 화면의 여행 아이콘을 눌러 주세요. 가족 공유 모드가 그대로 기억됩니다.</p></div>' +
    '<div class="mfoot"><div class="spacer"></div><button class="btn primary" data-act="modal:close">알겠습니다</button></div></div></div>');
}

/* ---------------- trip view ---------------- */
/* 📝 메모 탭은 없앴습니다 — 메모는 📅 일정 탭에 항목 아래로 함께 보입니다. 💰 정산은 맨 오른쪽 끝. */
const TABS = [['schedule', '📅 일정'], ['park', '🅿️ 주차'], ['packing', '🎒 준비물'], ['gallery', '📷 갤러리'], ['settle', '💰 정산']];
/* 안내 배너 — 단일 공유 링크(`?share=`)로 열었을 때만 씁니다.
   가족 공유(`?family=`)에는 배너를 그리지 않습니다(일정·주차·준비물·갤러리 어느 탭에서도) —
   탭 줄 바로 아래로 `항목 n개`·`🔒 보기 전용`과 본문이 올라옵니다. */
function shareBar() {
  const when = SHARE.updatedAt ? ' · ' + new Date(SHARE.updatedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' 갱신' : '';
  return '<div class="sharebar"><span class="ic">🔗</span><div>가족 공유 모드<b> · 일정 보기 · 사진 올리기</b><span class="sub">보기 전용 (수정·삭제·정산 없음)' + esc(when) + '</span></div></div>';
}
/* 상단 고정 탭 줄 — #view 밖(#tabbar)에 그려서 스크롤해도 화면 맨 위에 붙습니다.
   맨 오른쪽 자물쇠 하나가 모든 탭의 편집 모드를 함께 켜고 끕니다(가족 화면에는 없음). */
function tabsHtml() {
  const tabs = TABS.filter(([k]) => !(shareMode() && k === 'settle')).map(([k, label]) => '<button class="tab' + (UI.tab === k ? ' on' : '') + '" data-act="tab:set" data-tab="' + k + '">' + label + '</button>').join('');
  return '<nav class="tabs" aria-label="여행 탭"><div class="tablist">' + tabs + '</div>' + (shareMode() ? '' : tabLockBtn()) + '</nav>';
}
function renderTabbar() {
  const el = $('#tabbar'); if (!el) return;
  el.innerHTML = (UI.view === 'trip' && currentTrip()) ? tabsHtml() : '';
}
function renderTripView() {
  const t = currentTrip();
  if (!t) { if (!shareMode()) { UI.view = 'home'; renderAll(); } return; }
  renderTabbar();
  /* 가족 공유 모드에는 안내 배너를 그리지 않습니다 — 모든 탭 공통 */
  const bar = (shareMode() && !familyMode()) ? shareBar() : '';
  $('#view').innerHTML = bar + tabContent(t);
  if (shareMode() && UI.tab === 'packing') paintPackStatus();
  /* 정산 잠금 화면이면 지문 칸을 같은 차례에 바로 그립니다 — 지연을 두지 않아야 탭 클릭 제스처
     안에서 navigator.credentials.get() 을 실행할 수 있습니다. */
  if (!shareMode() && UI.tab === 'settle') {
    if (!UI.settled) bioPaint();
    /* 정산 화면 — 상단 고정 바로가기는 탭 줄 높이를 재서 붙이고, 체크 선택 표시를 그 위에 다시 칩니다 */
    else { syncTabbarH(); paintSettleSel(); }
  }
  /* 화면이 바뀌면 폰 뒤로가기용 history 항목 수도 맞춥니다 */
  histSyncSoon();
}

function grid(t, variant) { return UI.mobile ? mobileSchedule(t, variant) : tableHtml(t, variant); }
function tabContent(t) {
  switch (UI.tab) {
    case 'memo': return toolbarText(t, shareMode() ? '메모 · 보기 전용' : (editMode() ? '메모 · 바로 입력해서 저장' : '메모')) + '<div class="tabbody">' + grid(t, 'memo') + '</div>';
    case 'park': return toolbarText(t, shareMode() ? '주차 · 보기 전용' : (!editMode() ? '주차' : (UI.mobile ? '주차장 이름 · 요금을 바로 입력' : '주차장 이름을 적으면 📍 지도로 네이버 지도에서 바로 찾습니다'))) + '<div class="tabbody">' + grid(t, 'park') + '</div>';
    case 'packing': return packingTab(t);
    case 'settle': return shareMode() ? '' : settleTab(t);
    case 'gallery': return galleryTab(t);
    default: return '<div class="toolbar"><div class="grow"><span class="lbl">' + (t.items.length ? '항목 ' + t.items.length + '개' : '아직 항목이 없습니다') + '</span></div>' +
      (shareMode() ? '<span class="tagro">🔒 보기 전용</span>' : (editMode() ? '<button class="btn primary sm" data-act="item:new">＋ 일정 추가</button>' : '')) + '</div><div class="tabbody">' + grid(t, 'schedule') + '</div>';
  }
}
/* 주차 탭 같은 안내 줄 — 편집은 상단 통합 자물쇠 하나로만 켭니다 */
function toolbarText(t, msg) {
  return '<div class="toolbar"><div class="grow"><span class="lbl" style="font-weight:500">' + esc(msg) + '</span></div></div>';
}

/* ---------------- table ---------------- */
const COLS = {
  schedule: [{ key: 'moveTime', label: '이동시간', cls: 'c-move' }],
  memo: [{ key: 'memo', label: '메모' }],
  park: [{ key: 'park', label: '주차장', cls: 'c-park' }, { key: 'parkfee', label: '주차요금', cls: 'c-parkfee' }],
  packing: [{ key: 'pack', label: '준비물', cls: 'c-pack' }],
  settle: [{ key: 'budget', label: '예산', cls: 'c-money' }, { key: 'spend', label: '집행', cls: 'c-money' }, { key: 'diff', label: '차액', cls: 'c-money' }],
};
/* 표 칸 너비 — 머리글 경계를 끌어서 조절하고, 탭별·칸별로 기억합니다 */
const COLW_KEY = 'travel.colw.v1';
let COLW = null;
function colwAll() {  if (!COLW) { try { COLW = JSON.parse(localStorage.getItem(COLW_KEY) || '{}') || {}; } catch (e) { COLW = {}; } }
  return COLW;
}
function colwOf(v) { const a = colwAll(); return (a[v] && typeof a[v] === 'object') ? a[v] : {}; }
function colwSet(v, obj) {
  const a = colwAll();
  if (obj && Object.keys(obj).length) a[v] = obj; else delete a[v];
  try { localStorage.setItem(COLW_KEY, JSON.stringify(a)); } catch (e) { }
}
function colwStyle(v, key) {
  if (!pcTable()) return '';
  const w = colwOf(v)[key];
  return w > 0 ? ' style="width:' + Math.round(w) + 'px"' : '';
}
/* 칸 너비 조절은 PC 화면의 표에서만 — 모바일은 카드 목록 그대로 */
function pcTable() {
  if (UI.mobile) return false;
  try { return !/Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(navigator.userAgent || ''); } catch (e) { return true; }
}
function kindClass(k) { return k === '이동' ? 'move' : k === '식사' ? 'meal' : k === '일정' ? 'plan' : 'etc'; }
function badge(k) { return '<span class="badge ' + kindClass(k) + '">' + esc(k) + '</span>'; }
/* 정산 탭의 구분 칸 — 누르면 그 자리에서 식사·일정·숙박·이동으로 바꿉니다 (통계도 바로 따라감) */
function kindSelect(it, cls) {
  const cur = String(it.kind || '');
  const list = ['식사', '일정', '숙박', '이동'];
  if (cur && list.indexOf(cur) < 0) list.push(cur);
  return '<select class="kindsel k-' + kindClass(cur) + (cls ? ' ' + cls : '') + '" data-kindsel="' + it.id + '" aria-label="' + esc(it.title) + ' 구분">' +
    list.map(k => '<option value="' + esc(k) + '"' + (k === cur ? ' selected' : '') + '>' + esc(k) + '</option>').join('') + '</select>';
}
function isMobileView() {
  try {
    return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') || window.innerWidth < 820;
  } catch (e) { return false; }
}
/* 지도 검색어 — 항목 이름이 아니라 '내가 적은 주차장'을 먼저 씁니다.
   도보·매장앞은 장소 이름이 아니라 주차 방식이라 그때만 항목 이름으로 찾습니다. */
function mapQuery(it) {
  const park = String((it && it.park) || '').trim();
  const title = String((it && it.title) || '').trim();
  const memo = String((it && it.memo) || '').trim();
  if (park && ['도보', '매장앞'].indexOf(park) < 0) return park;
  return (title + ' ' + memo).trim() || title;
}
/* 바로 네이버 지도 — 고르는 화면 없이 검색 결과가 열립니다 */
function mapHref(it) {
  const q = encodeURIComponent(mapQuery(it));
  return isMobileView()
    ? 'https://m.map.naver.com/search?query=' + q
    : 'https://map.naver.com/p/search/' + q;
}
function parkFeeText(it) {
  const v = moneyVal(it.parkFee);
  if (v == null) return '<span style="color:#c6d3e2">—</span>';
  return '<span class="money">' + fmtWon(v) + '</span>';
}
/* 이동시간 칸 — 편집 창에 적은 글자 그대로(예: 1시간 30분, 45분) 보입니다 */
function moveTimeCell(it) {
  const v = String((it && it.moveTime) || '').trim();
  if (!v) return '<span style="color:#c6d3e2">—</span>';
  const icon = moveByIcon(it);
  /* 이동방법을 고르지 않았으면 아이콘 없이 적은 시간만 보입니다 */
  if (!icon) return '<span class="mvt" title="이동시간">' + esc(v) + '</span>';
  return '<span class="mvt" title="이동방법 · ' + moveByLabel(it) + '">' + icon + ' ' + esc(v) + '</span>';
}
function parkLink(it) {
  const label = String(it.park || '').trim();
  if (!label) return '<span style="color:#c6d3e2">—</span>';
  return '<a class="parkchip map" href="' + esc(mapHref(it)) + '" target="_blank" rel="noopener" title="네이버 지도에서 찾기"><span class="pin">📍</span>' + esc(label) + '</a>';
}
/* 수정 모드 — 이름을 적는 칸 + 바로 지도로 가는 버튼 */
function parkEditor(it) {
  return '<div class="parkedit"><input class="cell-input parkname" data-park="' + it.id + '" value="' + esc(it.park || '') + '" placeholder="주차장 이름" autocomplete="off" aria-label="주차장 이름">' +
    '<a class="parkgo" data-mapgo="' + it.id + '" href="' + esc(mapHref(it)) + '" target="_blank" rel="noopener" title="네이버 지도에서 찾기">📍 지도</a></div>';
}
function parkChip(it) {
  return parkLink(it);
}
/* 모바일 참조 표 등에서 쓰는 호환용 */
function packChips(t, it) {
  const ro = shareMode(), locked = !ro && tabLocked('packing');
  if (!it.pack || !it.pack.length) return (ro || locked) ? '<span style="color:#c6d3e2">—</span>' : '<span class="addslot" data-act="item:edit" data-id="' + it.id + '">＋ 준비물</span>';
  const chk = packChecks(t);
  /* 체크는 잠금 상태에서도 — 추가(＋ 준비물)만 편집 모드에서 */
  return '<div class="pchips">' + it.pack.map(n => '<button class="pchip' + (chk[n] ? ' done' : '') + '" data-act="' + (ro ? 'share:pack' : 'pack:toggle') + '" data-name="' + esc(n) + '">' + esc(n) + '</button>').join('') + '</div>';
}
function moneyInput(it, f, ph) {
  const raw = it[f] == null ? '' : String(it[f]);
  const v = moneyVal(raw);
  const isF = raw.charAt(0) === '=';
  return '<div class="minput"><input data-money="' + it.id + '" data-f="' + f + '" value="' + esc(raw) + '" inputmode="decimal" placeholder="' + ph + '" aria-label="' + ph + '"' + (isF ? ' class="hasf"' : '') + '>' +
    '<button class="eq" data-act="money:eq" data-id="' + it.id + '" data-f="' + f + '" title="=금액+ 수식">=</button></div>' +
    (isF && v != null ? '<div class="fexpr">' + fmtWon(v) + '</div>' : '');
}
function moneyText(it, f) {
  const v = moneyVal(it[f]);
  return '<span class="money' + (v == null ? ' na' : '') + '">' + (v == null ? '–' : fmtWon(v)) + '</span>';
}
function diffOf(it) {
  const b = moneyVal(it.budget), s = moneyVal(it.spend);
  if (b == null && s == null) return null;
  return (s || 0) - (b || 0);
}
function diffSpan(d) {
  const cls = d == null ? 'zero' : d > 0 ? 'red' : d < 0 ? 'blue' : 'zero';
  return '<span class="money ' + cls + '">' + fmtDiff(d) + '</span>';
}
/* 💰 정산 — 한 날짜(날짜 패널)의 예산 합계·집행 합계·차액.
   그 날짜에 붙은 항목만 세고, 결제건(spendOnly)도 집행 쪽에 그대로 더합니다.
   차액은 표의 항목 줄·맨 아래 총합과 같은 셈(집행 − 예산)입니다. */
function daySums(t, date) {
  let b = 0, s = 0, hasB = false, hasS = false, n = 0;
  (t.items || []).forEach(it => {
    if (it.date !== date) return;
    n++;
    const bv = moneyVal(it.budget), sv = moneyVal(it.spend);
    if (bv != null) { b += bv; hasB = true; }
    if (sv != null) { s += sv; hasS = true; }
  });
  return { n: n, b: b, s: s, hasB: hasB, hasS: hasS, d: (hasB || hasS) ? s - b : null };
}
/* 소계 한 벌 — 글자(모바일 줄)와 칸(PC 표)에서 같은 값을 씁니다 */
function daySumCells(t, date) {
  const v = daySums(t, date);
  return { b: v.hasB ? fmtWon(v.b) : '–', s: v.hasS ? fmtWon(v.s) : '–', d: diffSpan(v.d) };
}
/* 소계 줄 안쪽 글자 — 모바일 날짜 패널 맨 아래(예산 · 집행 · 차액) */
function daySumInner(v) {
  return '<span class="lb">합계</span>' +
    '<span class="v"><em>예산</em><b>' + v.b + '</b></span>' +
    '<span class="v"><em>집행</em><b>' + v.s + '</b></span>' +
    '<span class="v d"><em>차액</em>' + v.d + '</span>';
}
function daySumBox(t, date) {
  return '<div class="mdsum" data-daysum="' + date + '">' + daySumInner(daySumCells(t, date)) + '</div>';
}
/* 체크·금액이 바뀌었을 때 다시 그리지 않고 소계 글자만 새로 칠합니다 */
function paintDaySums() {
  const t = currentTrip(); if (!t) return;
  Array.prototype.forEach.call(document.querySelectorAll('[data-daysum]'), el => {
    const date = el.dataset.daysum;
    if (!date) return;
    const v = daySumCells(t, date);
    if (el.tagName === 'TR') {
      const b = el.querySelector('.dsb'), s = el.querySelector('.dss'), d = el.querySelector('.dsd');
      if (b) b.innerHTML = v.b;
      if (s) s.innerHTML = v.s;
      if (d) d.innerHTML = v.d;
      return;
    }
    el.innerHTML = daySumInner(v);
  });
}

function tableHtml(t, variantIn) {
  const readOnly = variantIn === 'ref' || shareMode();
  const variant = variantIn === 'ref' ? 'schedule' : variantIn;
  const editOn = editMode();
  /* 주차·준비물 탭은 ✎ 편집 버튼이 없어져 열 자체를 만들지 않고(칸에 바로 입력·행을 눌러 편집 창),
     관리 열은 일정 탭의 ⠿ 순서 손잡이 하나뿐입니다. 잠금(🔒)이면 어느 탭이든 열이 없습니다 */
  const hasActCol = variant === 'schedule' && !readOnly && editOn;   /* ⠿ 순서 손잡이만 있는 슬림 열 */
  /* 💰 정산 탭에서만 — 잠금을 풀었을 때(🔓) 항목을 골라 체크하는 칸(글자 없이 상자 하나) */
  const selCol = variant === 'settle' && editOn && !readOnly;
  const groups = groupsOf(t, variant === 'settle');
  const cols = COLS[variant] || [];
  const heads = (selCol ? [{ key: 'sel', label: '', cls: 'c-sel' }] : []).concat([{ key: 'date', label: '일정', cls: 'c-date', span: 2 },
    { key: 'kind', label: '구분', cls: 'c-kind' }, { key: 'title', label: '항목', cls: '' }])
    .concat(cols.map(c => ({ key: c.key, label: c.label, cls: c.cls || '' })))
    .concat(hasActCol ? [{ key: 'act', label: '관리', cls: 'c-act slim' }] : []);
  /* 칸 너비 손잡이는 편집 모드(🔓)에서만 — 잠금 상태에서는 실수로 너비가 바뀌지 않습니다 */
  const showGrip = pcTable() && editOn;
  let h = '<div class="gridwrap"><table class="grid' + (hasActCol ? ' hasact' : '') + '"><thead><tr>' +
    heads.map((c, i) => '<th class="' + c.cls + '" data-key="' + c.key + '"' + (c.span ? ' colspan="' + c.span + '"' : '') + colwStyle(variant, c.key) + '>' + c.label +
      (showGrip && i < heads.length - 1 ? '<span class="colgrip" data-grip="' + variant + '" title="끌어서 칸 너비 조절 · 두 번 누르면 처음 폭으로"></span>' : '') + '</th>').join('') +
    '</tr></thead><tbody>';
  let sumB = 0, sumS = 0, hasMoney = false, sumP = 0, hasP = false;
  groups.forEach(g => {
    const rows = [];
    const spans = {};
    g.slots.forEach(s => {
      spans[s.slot] = Math.max(1, s.items.length);
      if (!s.items.length) rows.push({ slot: s.slot, item: null });
      else s.items.forEach(it => rows.push({ slot: s.slot, item: it }));
    });
    /* 💰 정산 — 날짜 묶음의 마지막 줄 아래에 그 날 소계 행을 하나 둡니다(날짜 칸 rowspan 에 함께 묶음) */
    const daySumOn = variant === 'settle' && rows.some(r => r.item);
    const dspan = rows.length + (daySumOn ? 1 : 0);
    rows.forEach((r, idx) => {
      /* 잠금을 풀었을 때는 일정·주차 행 아무 데나 눌러 그 항목 편집 창이 열립니다 —
         안쪽의 주차요금 입력·주차장 이름·📍 지도 링크 클릭은 그대로 통과시킵니다(클릭 처리부에서 걸러 냄) */
      const rowTap = r.item && !readOnly && editOn && (variant === 'schedule' || variant === 'park' || variant === 'packing' || variant === 'settle');
      h += '<tr' + (r.item ? ' data-id="' + r.item.id + '"' : '') + (rowTap ? ' data-act="item:edit"' : '') + (idx === 0 ? ' class="daytop"' : '') + '>';
      if (selCol) h += '<td class="c-sel">' + (r.item ? settleCkHtml(t, r.item) : '') + '</td>';
      if (idx === 0) h += '<td class="datecell"' + (variant === 'settle' ? ' id="settleDay-' + g.date + '"' : '') + ' rowspan="' + dspan + '">' + dNum(g.date) + '<span class="dw">(' + dDayName(g.date) + ')</span></td>';
      if (idx === 0 || rows[idx - 1].slot !== r.slot) h += '<td class="slotcell" rowspan="' + spans[r.slot] + '">' + r.slot + '</td>';
      if (!r.item) {
        const canAdd = !readOnly && editOn && variant === 'schedule';   /* 항목 추가는 일정 탭에서만 */
        h += '<td class="c-kind"></td><td class="tcell" colspan="' + (1 + cols.length + (hasActCol ? 1 : 0)) + '">' +
          (canAdd ? '<button class="addslot" data-act="item:new" data-date="' + g.date + '" data-slot="' + r.slot + '">＋ ' + r.slot + ' 항목 추가</button>' : '<span class="addslot off">—</span>') + '</td>';
        return;
      }
      const it = r.item;
      /* 항목 아래 비고 줄은 메모만 — 주차는 🅿️ 주차 탭에서 봅니다 */
      const preview = (variant === 'schedule') && it.memo
        ? '<span class="tsub">' + esc(it.memo) + '</span>' : '';
      const expTag = (variant === 'settle' && isExp(it)) ? '<span class="exptag">💳 결제</span>' : '';
      h += '<td class="c-kind">' + (variant === 'settle' && editOn ? kindSelect(it) : badge(it.kind)) + '</td>' +
        '<td class="tcell">' + (variant === 'settle' && editOn ? settleMemoBtn(it) : '') + expTag + esc(it.title) + (variant === 'settle' ? settleMemoText(it) : '') + preview + '</td>';
      if (variant === 'memo') h += '<td>' + ((readOnly || !editOn)
        ? (it.memo ? '<span class="roc roc-memo">' + esc(it.memo) + '</span>' : '<span style="color:#c6d3e2">—</span>')
        : '<textarea class="cell-input cell-memo" data-memo="' + it.id + '" rows="1" placeholder="메모">' + esc(it.memo) + '</textarea>') + '</td>';
      else if (variant === 'park') {
        const fv = moneyVal(it.parkFee);
        if (fv != null) { sumP += fv; hasP = true; }
        h += '<td class="c-park">' + (readOnly || !editOn ? parkLink(it) : parkEditor(it)) + '</td>' +
          '<td class="c-parkfee">' + (readOnly || !editOn ? parkFeeText(it) : moneyInput(it, 'parkFee', '–')) + '</td>';
      }
      else if (variant === 'schedule') h += '<td class="c-move">' + moveTimeCell(it) + '</td>';
      else if (variant === 'packing') {
        /* 잠금(🔒)에는 칩을 눌러 체크만, 잠금을 풀면(🔓) 칸에 바로 적습니다 — 쉼표로 구분 */
        h += '<td class="c-pack">' + ((readOnly || !editOn)
          ? packChips(t, it)
          : '<input class="cell-input packin" data-pack="' + it.id + '" value="' + esc((it.pack || []).join(', ')) + '" placeholder="옷, 속옷, 양말" aria-label="준비물" autocomplete="off">') + '</td>';
      }
      else if (variant === 'settle') {
        const d = diffOf(it);
        const b = moneyVal(it.budget), s = moneyVal(it.spend);
        if (b != null) { sumB += b; hasMoney = true; }
        if (s != null) { sumS += s; hasMoney = true; }
        /* 결제건 행은 예산 없이 집행만 있는 줄 — 예산·차액 칸은 비워 둡니다 */
        h += '<td class="c-money">' + (isExp(it) ? '<span class="money na">–</span>' : (editOn ? moneyInput(it, 'budget', '–') : moneyText(it, 'budget'))) + '</td>' +
          '<td class="c-money">' + (editOn ? moneyInput(it, 'spend', '–') : moneyText(it, 'spend')) + '</td>' +
          '<td class="c-money">' + (isExp(it) ? '<span class="money na">–</span>' : diffSpan(d)) + '</td>';
      }
      if (hasActCol) {
        /* 일정 탭 — 순서를 바꾸는 ⠿ 손잡이만 (수정·삭제는 행을 눌러 편집 창에서) */
        h += '<td class="c-act"><div class="rowacts edt">' +
          '<span class="rdrag" data-drag="' + it.id + '" role="button" aria-label="끌어서 순서 바꾸기" title="끌어서 순서 바꾸기">⠿</span></div></td>';
      }
      h += '</tr>';
    });
    /* 💰 정산 — 그 날짜 묶음의 예산 합계·집행 합계·차액 줄 */
    if (daySumOn) {
      const v = daySumCells(t, g.date);
      h += '<tr class="daysum" data-daysum="' + g.date + '">' +
        (selCol ? '<td class="c-sel"></td>' : '') +
        '<td class="daysum-lb" colspan="3">' + dNum(g.date) + ' 합계</td>' +
        '<td class="c-money dsb">' + v.b + '</td>' +
        '<td class="c-money dss">' + v.s + '</td>' +
        '<td class="c-money dsd">' + v.d + '</td></tr>';
    }
  });
  h += '</tbody>';
  if (variant === 'settle') {
    const total = sumS - sumB;
    h += '<tfoot><tr><td colspan="' + (4 + (selCol ? 1 : 0)) + '" style="text-align:right;color:#475569">총합</td>' +
      '<td class="c-money">' + fmtWon(sumB) + '</td><td class="c-money">' + fmtWon(sumS) + '</td>' +
      '<td class="c-money">' + (hasMoney ? diffSpan(total) : '–') + '</td></tr></tfoot>';
  } else if (variant === 'park') {
    /* 주차요금 합계 — 주차장 칸까지 묶고, 관리 열이 있으면 빈 칸 하나 더 */
    h += '<tfoot><tr><td colspan="5" style="text-align:right;color:#475569">주차요금 합계</td>' +
      '<td class="c-parkfee">' + (hasP ? '<span class="money">' + fmtWon(sumP) + '</span>' : '<span style="color:#a8b4c4">–</span>') + '</td>' +
      (hasActCol ? '<td class="c-act"></td>' : '') + '</tr></tfoot>';
  }
  const hint = readOnly ? '' : tableHint(variant, editOn);
  h += '</table></div>' + (hint ? '<p class="hint" style="font-size:11.5px;color:#a8b4c4;margin:8px 2px 0">' + hint + '</p>' : '');
  return h;
}
/* 표 아래 안내 — 편집 모드에서 쓰는 방법만 짧게 (잠금 상태 안내 문구는 두지 않습니다) */
function tableHint(variant, editOn) {
  if (!editOn) return '';
  if (variant === 'schedule') return '· 행을 누르면 편집 창이 열리고(삭제도 편집 창에서), 오른쪽 끝 <b>⠿</b> 를 끌면 순서가 바뀝니다.' + (pcTable() ? '<br>· 머리글 경계를 끌면 칸 너비가 바뀌고, 두 번 누르면 처음 폭으로 돌아갑니다.' : '');
  if (variant === 'park') return '· 행을 누르면 주차 정보 편집 창이 열립니다 — 주차장 이름·주차요금은 칸에서 바로 고칠 수도 있습니다.' + (pcTable() ? '<br>· 머리글 경계를 끌면 칸 너비가 바뀌고, 두 번 누르면 처음 폭으로 돌아갑니다.' : '');
  if (variant === 'packing') return '· 준비물 칸을 눌러 바로 적으면(쉼표로 구분) 그대로 저장되고, 행을 누르면 그 항목 편집 창이 열립니다. 칩을 눌러 체크하는 건 잠금(🔒) 상태에서도 됩니다.' + (pcTable() ? '<br>· 머리글 경계를 끌면 칸 너비가 바뀌고, 두 번 누르면 처음 폭으로 돌아갑니다.' : '');
  return pcTable() ? '· 머리글 경계를 끌면 칸 너비가 바뀌고, 두 번 누르면 처음 폭으로 돌아갑니다.' : '';
}

/* ---------------- mobile rows ---------------- */
function mobileDays(t, variantIn) {
  const readOnly = variantIn === 'ref' || shareMode();
  const variant = variantIn === 'ref' ? 'schedule' : variantIn;
  const editOn = editMode();
  const groups = groupsOf(t, variant === 'settle');
  const chk = packChecks(t);
  return groups.map(g => {
    const cnt = g.slots.reduce((n, s) => n + s.items.length, 0);
    let h = '<div class="mday"' + (variant === 'settle' ? ' id="settleDay-' + g.date + '"' : '') + '><div class="mdate">' + dNum(g.date) + ' <span class="dw">(' + dDayName(g.date) + ')</span><span class="spacer"></span><span class="cnt">' + cnt + '개</span></div>';
    g.slots.forEach(s => {
      h += '<div class="mslot-h"><span>' + s.slot + '</span><span class="ln"></span>' +
        (readOnly || !editOn || variant !== 'schedule' ? '' : '<button class="adds" data-act="item:new" data-date="' + g.date + '" data-slot="' + s.slot + '">＋</button>') + '</div>';
      s.items.forEach(it => {
        /* 📅 일정 탭 — 큰 편집 버튼 하나 + 왼쪽 손잡이로 끌어서 순서 바꾸기 (삭제는 편집 창에서) */
        if (variant === 'schedule') {
          /* 비고 줄은 이동수단+이동시간 · 메모만 — 주차는 🅿️ 주차 탭에서 봅니다.
             이동방법을 고르지 않은 항목은 이동시간이 적혀 있어도 비고 줄에 넣지 않습니다 */
          const parts = [];
          const mvIcon = moveByIcon(it);
          if (mvIcon && String(it.moveTime || '').trim()) parts.push(mvIcon + ' ' + esc(String(it.moveTime).trim()));
          if (it.memo) parts.push(esc(it.memo));
          const sub = parts.length ? '<span class="sub">' + parts.join(' · ') + '</span>' : '';
          h += '<div class="mrow sch' + (readOnly ? ' ro' : '') + '" data-id="' + it.id + '"' + (!readOnly && editOn ? ' data-act="item:edit"' : '') + '>' +
            (readOnly || !editOn ? '' : '<span class="mgrip" data-drag="' + it.id + '" role="button" aria-label="끌어서 순서 바꾸기" title="끌어서 순서 바꾸기">⠿</span>') +
            badge(it.kind) + '<div class="mt">' + esc(it.title) + sub + '</div></div>';
          return;
        }
        let sub = '', mv = '';
        if (variant === 'schedule') sub = it.memo ? '<span class="sub">' + esc(it.memo) + '</span>' : '';
        if (variant === 'memo') mv = it.memo ? esc(it.memo) : '<span style="color:#c6d3e2">메모</span>';
        else if (variant === 'packing') {
          const chips = it.pack && it.pack.length ? '<div class="pchips">' + it.pack.map(n => '<button class="pchip' + (chk[n] ? ' done' : '') + '" data-act="' + (shareMode() ? 'share:pack' : 'pack:toggle') + '" data-name="' + esc(n) + '">' + esc(n) + '</button>').join('') + '</div>' : '';
          /* 잠금을 풀면(🔓) 칸에 바로 적고, 잠금(🔒)이면 칩을 눌러 체크만 */
          if (!readOnly && editOn) {
            h += '<div class="mrow pk2' + (readOnly ? ' ro' : '') + '"' + (readOnly ? '' : ' data-act="item:edit" data-id="' + it.id + '"') + '>' + badge(it.kind) +
              '<div class="mt">' + esc(it.title) + sub + '</div>' +
              '<div class="mv pk"><input class="cell-input packin" data-pack="' + it.id + '" value="' + esc((it.pack || []).join(', ')) + '" placeholder="옷, 속옷, 양말" aria-label="' + esc(it.title) + ' 준비물" autocomplete="off"></div></div>';
            return;
          }
          mv = chips || '<span style="color:#c6d3e2">—</span>';
        }
        else if (variant === 'settle') {
          const b = moneyVal(it.budget), s2 = moneyVal(it.spend);
          sub = (b == null && s2 == null) ? '' : '<span class="sub">' + (b != null ? '예산 ' + fmtWon(b) : '') + (b != null && s2 != null ? ' · ' : '') + (s2 != null ? '집행 ' + fmtWon(s2) : '') + '</span>';
          /* 💰 정산에서 적은 집행내역은 제목 아래 한 줄로 — 일정 탭 메모와 섞이지 않습니다 */
          sub += settleMemoText(it);
          mv = isExp(it) ? '<span class="money na">–</span>' : diffSpan(diffOf(it));
          const selOn = !readOnly && editOn;
          h += '<div class="mrow' + (isExp(it) ? ' exp' : '') + (selOn ? ' msel' : '') + '"' + (readOnly ? '' : ' data-act="item:edit" data-id="' + it.id + '"') + '>' +
            (selOn ? settleCkHtml(t, it) : '') +
            (variant === 'settle' && !readOnly && editOn ? kindSelect(it, 'mini') : badge(it.kind)) +
            '<div class="mt">' + (isExp(it) ? '<span class="exptag">💳 결제</span>' : '') + esc(it.title) + sub + '</div>' +
            '<div class="mv' + (selOn ? ' sz' : '') + '">' + (selOn ? settleMemoBtn(it) : '') + '<span class="mvv">' + mv + '</span></div></div>';
          return;
        } else mv = readOnly ? '' : '<span style="color:#c6d3e2;font-size:16px">›</span>';
        h += '<div class="mrow' + (isExp(it) ? ' exp' : '') + '"' + (readOnly ? '' : ' data-act="item:edit" data-id="' + it.id + '"') + '>' +
          badge(it.kind) +
          '<div class="mt">' + (isExp(it) ? '<span class="exptag">💳 결제</span>' : '') + esc(it.title) + sub + '</div>' +
          '<div class="mv' + (variant === 'memo' ? ' memo' : '') + '">' + mv + '</div></div>';
      });
    });
    /* 💰 정산 — 그 날짜 패널 맨 아래에 이 날의 예산 합계·집행 합계·차액 */
    if (variant === 'settle' && cnt > 0) h += daySumBox(t, g.date);
    return h + '</div>';
  }).join('<div class="mdaysep"></div>');
}
function mobileSchedule(t, variant) {
  if (variant === 'park') return mobileParkDays(t);
  const on = editMode();
  let hint = '';
  if (!(variant === 'ref' || shareMode())) {
    if (variant === 'schedule') {
      hint = on
        ? '<p class="hint" style="font-size:11px;color:#a8b4c4;margin:10px 4px 0">· 항목을 누르면 편집 창이 열리고(삭제도 편집 창에서), 왼쪽 <b>⠿</b> 를 끌면 순서가 바뀝니다.</p>'
        : '';
    } else if (variant === 'packing') {
      hint = on
        ? '<p style="font-size:11px;color:#a8b4c4;margin:10px 4px 0">· 준비물 칸에 바로 적으면(쉼표로 구분) 저장됩니다. 항목을 누르면 편집 창이 열리고, 칩 체크는 잠금(🔒) 상태에서도 됩니다.</p>'
        : '';
    } else {
    }
  }
  return mobileDays(t, variant) + hint;
}
/* 🅿️ 주차 탭(모바일) — 주차장 이름 + 주차요금을 줄마다 바로 고칩니다 */
function mobileParkDays(t) {
  const readOnly = shareMode();
  const editOn = editMode();
  const groups = groupsOf(t);
  let total = 0, has = false;
  const html = groups.map(g => {
    const cnt = g.slots.reduce((n, s) => n + s.items.length, 0);
    let h = '<div class="mday"><div class="mdate">' + dNum(g.date) + ' <span class="dw">(' + dDayName(g.date) + ')</span><span class="spacer"></span><span class="cnt">' + cnt + '개</span></div>';
    g.slots.forEach(s => {
      h += '<div class="mslot-h"><span>' + s.slot + '</span><span class="ln"></span></div>';
      if (!s.items.length) { h += '<div class="mpk none"><span class="lb">주차</span><span style="color:#c6d3e2">—</span></div>'; return; }
      s.items.forEach(it => {
        const fv = moneyVal(it.parkFee);
        if (fv != null) { total += fv; has = true; }
        h += '<div class="mpk"' + (readOnly || !editOn ? '' : ' data-act="item:edit" data-id="' + it.id + '"') + '><div class="mpk-h">' + badge(it.kind) +
          '<span class="t">' + esc(it.title) + '</span>' +
          (it.memo ? '<span class="m">' + esc(it.memo) + '</span>' : '') + '</div>' +
          '<div class="mpk-f"><span class="lb">주차장</span>' + (readOnly || !editOn ? parkLink(it) : parkEditor(it)) + '</div>' +
          '<div class="mpk-f"><span class="lb">주차요금</span><span class="amtwrap">' + (readOnly || !editOn ? parkFeeText(it) : moneyInput(it, 'parkFee', '–')) + '</span></div></div>';
      });
    });
    return h + '</div>';
  }).join('<div class="mdaysep"></div>');
  return html + '<div class="mpksum">주차요금 합계 <b>' + (has ? fmtWon(total) : '–') + '</b></div>' +
    (readOnly ? '' : editOn
      ? '<p class="hint" style="font-size:11px;color:#a8b4c4;margin:8px 4px 0">· 항목을 누르면 주차 정보 편집 창이 열립니다. 주차장·요금은 칸에서 바로 입력하고, <b>📍 지도</b>로 네이버 지도에서 찾습니다.</p>'
      : '');
}
function refTable(t) { return UI.mobile ? mobileSchedule(t, 'ref') : tableHtml(t, 'ref'); }

/* ---------------- packing tab ---------------- */
function packingTab(t) {
  const t2 = t;
  const names = packNames(t2), chk = packChecks(t2), ro = shareMode();
  const on = editMode();     /* 체크는 잠금 상태에서도 / 추가·빼기는 자물쇠를 풀었을 때만 */
  const bar = '<div class="toolbar"><div class="grow"><span class="lbl">' + (on ? '준비물 · 체크하면 형광펜으로 표시' : '준비물') + '</span></div></div>';
  const done = names.filter(n => chk[n]).length;
  const pct = names.length ? Math.round(done / names.length * 100) : 0;
  const head = '<div class="card"><div class="packhead"><span class="big">🎒</span><div class="ttl">준비물 체크</div><div class="spacer"></div>' +
    '<span class="pct">' + done + ' / ' + names.length + '</span></div>' +
    (ro ? '<div class="packstat" id="packStatus"></div>' : '') +
    '<div style="padding:0 14px"><div class="prog"><i style="width:' + pct + '%"></i></div></div>' +
    '<div class="packlist">' + (names.length ? names.map(n => '<button class="pk' + (chk[n] ? ' on' : '') + '" data-act="' + (ro ? 'share:pack' : 'pack:toggle') + '" data-name="' + esc(n) + '">' +
      '<span class="box">' + (chk[n] ? '✓' : '') + '</span>' + esc(n) +
      (ro || !on ? '' : '<span class="x" data-act="pack:del" data-name="' + esc(n) + '" title="목록에서 빼기">✕</span>') + '</button>').join('') : '<span style="font-size:13px;color:#9aa8bb">아직 준비물이 없습니다.' + (ro || !on ? '' : ' 아래에서 추가하세요.') + '</span>') + '</div>' +
    (ro ? '<div class="packadd"><input id="packNew" placeholder="준비물 추가 (예: 선크림)" enterkeyhint="done"><button class="btn primary sm" data-act="share:packadd">추가</button></div>' +
      '<p class="hint" style="padding:2px 4px 12px;margin:0">체크·추가는 가족 모두에게 바로 저장됩니다. <b>삭제는 여행을 만든 분만</b> 할 수 있습니다.</p>'
      : (on ? '<div class="packadd"><input id="packNew" placeholder="준비물 추가 (예: 충전기)" enterkeyhint="done"><button class="btn primary sm" data-act="pack:add">추가</button></div>'
        : '')) + '</div>';
  return bar + '<div class="tabbody">' + head +
    '<div style="display:flex;align-items:center;gap:8px;margin:16px 2px 8px"><h3 style="font-size:15px">일정별 준비물</h3>' +
    '<span style="font-size:12px;color:#93a3b8">' + (on ? '칸에 바로 입력 · 항목을 누르면 편집 창' : '항목마다 무엇을 챙길지 — 눌러서 체크') + '</span></div>' +
    grid(t, 'packing') + '</div>';
}

/* ---------------- 정산 통계 — 항목별·일자별 도넛 ---------------- */
/* 크게 보는 네 칸: 식사·일정·숙박·이동. In/Out·체크인·체크아웃처럼 숙박에 딸린 구분은 숙박으로 묶고,
   그 밖의 새 구분은 일정으로 안전하게 모읍니다. */
const STAT_CATS = ['식사', '일정', '숙박', '이동'];
const STAT_COLORS = { '식사': '#f59e0b', '일정': '#0ea5e9', '숙박': '#8b5cf6', '이동': '#10b981' };
const STAT_DAY_COLORS = ['#0ea5e9', '#f59e0b', '#10b981', '#8b5cf6', '#ef4444', '#14b8a6', '#6366f1', '#f97316', '#e11d48', '#0d9488'];
function statCatOf(kind) {
  const k = String(kind || '').trim();
  const l = k.toLowerCase();
  if (!k) return '일정';
  if (k === '식사' || /식당|조식|중식|석식|카페|급식|음식/.test(k)) return '식사';
  if (k === '이동' || /이동|교통|주유|주차|렌트/.test(k)) return '이동';
  if (l === 'in' || l === 'out' || k === '체' || /체크|숙박|숙소|호텔|콘도|펜션|리조트|숙/.test(k)) return '숙박';
  return '일정';
}
/* 예산 합계와 실행(집행) 합계 — 두 기준을 따로 모아 나란히 비교합니다 */
function statSums(t) {
  let b = 0, s = 0;
  t.items.forEach(it => {
    const bv = moneyVal(it.budget); if (bv != null) b += bv;
    const sv = moneyVal(it.spend); if (sv != null) s += sv;
  });
  return { b: b, s: s };
}
function statDayLabel(i, date) {
  const p = String(date || '').split('-').map(Number);
  return (i + 1) + '일차 (' + (p[1] || '') + '/' + (p[2] || '') + ')';
}
/* SVG 도넛 — 조각이 0인 칸은 그리지 않고, 가운데에 합계를 적습니다.
   금액이 아직 없으면 회색 빈 링에 「집행 없음 · ₩0」을 적어 두고, 나중에 금액이 채워지면 그대로 차오릅니다. */
function donutSvg(segs, total, emptyNote) {
  const R = 45, C = 2 * Math.PI * R;
  const empty = !(total > 0);
  let off = 0;
  const rings = empty ? '' : segs.filter(x => x.v > 0).map(x => {
    const len = C * (x.v / total);
    const dash = Math.max(len - 1.5, 0.8);
    const el = '<circle cx="60" cy="60" r="' + R + '" fill="none" stroke="' + x.c + '" stroke-width="17" ' +
      'stroke-dasharray="' + dash.toFixed(2) + ' ' + (C - dash).toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) + '" ' +
      'transform="rotate(-90 60 60)"><title>' + esc(x.n) + ' · ' + fmtWon(x.v) + '</title></circle>';
    off += len;
    return el;
  }).join('');
  const cap = fmtWon(total || 0);
  return '<svg class="donut' + (empty ? ' is-empty' : '') + '" viewBox="0 0 120 120" role="img" aria-label="금액 비율 도넛 차트">' +
    '<circle cx="60" cy="60" r="' + R + '" fill="none" stroke="' + (empty ? '#e6ebf2' : '#eef2f7') + '" stroke-width="17"/>' + rings +
    '<text x="60" y="57" text-anchor="middle" font-size="8.5" fill="#94a3b8">' + esc(empty ? (emptyNote || '금액 없음') : '합계') + '</text>' +
    '<text x="60" y="70" text-anchor="middle" font-size="' + (cap.length > 9 ? 9.5 : 11) + '" font-weight="800" fill="' + (empty ? '#b3bfcf' : '#1e293b') + '">' + esc(cap) + '</text>' +
    '</svg>';
}
/* 한 기준(예산 또는 실행)의 도넛 + 범례 한 칸 */
function statCol(segs, key, label) {
  const total = segs.reduce((n, x) => n + x.v, 0);
  const empty = !(total > 0);
  const rows = segs.map(x => {
    const pct = total > 0 && x.v > 0 ? (x.v / total * 100) : 0;
    const ptxt = pct ? (pct >= 10 ? Math.round(pct) : (Math.round(pct * 10) / 10)) + '%' : '';
    return '<div class="lgrow' + (x.v > 0 ? '' : ' zero') + '"><i style="background:' + x.c + '"></i>' +
      '<span class="nm">' + esc(x.n) + '</span>' +
      '<span class="amt">' + (x.v > 0 ? fmtWon(x.v) : '–') + '</span>' +
      '<span class="pc">' + ptxt + '</span></div>';
  }).join('');
  return '<div class="cmpcol cmp-' + key + (empty ? ' is-empty' : '') + '">' +
    '<div class="cmph"><span class="basis b-' + key + '">' + label + ' 기준</span>' +
    '<span class="csum">' + fmtWon(total) + '</span></div>' +
    '<div class="cmpbody"><div class="donutwrap">' + donutSvg(segs, total, label + ' 없음') + '</div>' +
    '<div class="statleg">' + rows + '</div></div></div>';
}
/* 차액 — 예산 − 실행. 남으면 초록(절감), 넘으면 빨강(초과)으로 한 줄에 모아 보여 줍니다 */
function statDiffText(d) {
  if (!d) return '<span class="dv">₩0</span>';
  return '<span class="dv">' + (d > 0 ? '남음 ' + fmtWon(d) : '초과 ' + fmtWon(-d)) + '</span>';
}
function statDiffRow(bSegs, sSegs) {
  const rows = bSegs.map((b, i) => ({ n: b.n, d: (b.v || 0) - ((sSegs[i] && sSegs[i].v) || 0) }));
  const tot = rows.reduce((n, x) => n + x.d, 0);
  const cls = d => d > 0 ? 'good' : d < 0 ? 'over' : 'even';
  return '<div class="statdiff"><span class="lb">차액</span>' +
    rows.map(x => '<span class="dchip ' + cls(x.d) + '"><b>' + esc(x.n) + '</b>' + statDiffText(x.d) + '</span>').join('') +
    '<span class="dchip total ' + cls(tot) + '"><b>합계</b>' + statDiffText(tot) + '</span></div>';
}
function statPanel(title, bSegs, sSegs, anchor) {
  return '<section class="statcard"' + (anchor ? ' id="' + anchor + '"' : '') + '><div class="stathead"><h4>' + title + '</h4></div>' +
    '<div class="statcmp">' + statCol(bSegs, 'budget', '예산') + statCol(sSegs, 'spend', '실행') + '</div>' +
    statDiffRow(bSegs, sSegs) + '</section>';
}
/* 통계 위 한 줄 — 예산 총액 대비 실행 총액과 진행률 */
function statCompareBar(t) {
  const { b, s } = statSums(t);
  const known = b > 0;
  const pct = known ? Math.round(s / b * 100) : 0;
  const over = known && s > b;
  const w = known ? Math.max(0, Math.min(100, pct)) : 0;
  return '<div class="statsum"><span class="lb">예산 대비 실행</span>' +
    '<div class="sbar"><i class="' + (over ? 'over' : '') + '" style="width:' + w + '%"></i></div>' +
    '<span class="spct' + (over ? ' over' : '') + '">' + (known ? pct + '%' : '–') + '</span>' +
    '<span class="samt">' + fmtWon(s) + ' / ' + fmtWon(b) + '</span></div>';
}
function statCatSegs(t, key) {
  const catSum = {}; STAT_CATS.forEach(c => { catSum[c] = 0; });
  t.items.forEach(it => { const n = moneyVal(it[key]); if (n != null) catSum[statCatOf(it.kind)] += n; });
  return STAT_CATS.map(c => ({ n: c, v: catSum[c], c: STAT_COLORS[c] }));
}
function statDaySegs(t, key) {
  const segs = groupsOf(t, true).map((g, i) => ({ n: statDayLabel(i, g.date), v: 0, c: STAT_DAY_COLORS[i % STAT_DAY_COLORS.length], date: g.date }));
  const byDate = {}; segs.forEach(x => { byDate[x.date] = x; });
  t.items.forEach(it => { const n = moneyVal(it[key]); const x = byDate[it.date]; if (x && n != null) x.v += n; });
  return segs;
}
function settleStats(t) {
  return statCompareBar(t) + '<div class="statgrid">' +
    statPanel('항목별 통계', statCatSegs(t, 'budget'), statCatSegs(t, 'spend'), 'settleStatsCat') +
    statPanel('일자별 통계', statDaySegs(t, 'budget'), statDaySegs(t, 'spend'), 'settleStatsDay') + '</div>';
}

/* ---------------- settle tab ---------------- */
function settleLockHtml() {
  return '<div class="tabbody"><div class="lock" id="lockBox"><span class="lk">🔒</span><h3>정산은 잠겨 있습니다</h3>' +
    '<p>지문으로 바로 열거나, 비밀번호 4자리를 넣어 주세요.</p>' +
    '<div class="biowrap" id="bioWrap">' +
      '<button class="btn bio" id="bioBtn" data-act="bio:open" hidden>👆 지문으로 열기</button>' +
      '<button class="btn bio" id="bioReg" data-act="bio:register" hidden>👆 이 기기에 지문 등록</button>' +
      '<button class="biotext" id="bioForget" data-act="bio:forget" hidden>지문 등록 지우기</button>' +
      '<p class="bionote" id="bioNote"></p>' +
    '</div>' +
    '<form class="pinform" data-act="settle:form"><input id="pin" type="password" inputmode="numeric" maxlength="4" placeholder="••••" aria-label="비밀번호">' +
    '<button class="btn primary" type="submit">열기</button></form>' +
    '<p style="font-size:11.5px;color:#a8b4c4;margin-top:2px">이 탭만 잠깁니다 — 일정(메모 포함)·주차·준비물은 그대로 보입니다.</p></div></div>';
}
/* ---------------- 💰 정산 — 체크 선택 합계 · 상단 바로가기 · 집행내역 메모 ----------------
   체크 상자(예산·집행 합계 고르기)와 📝 집행내역 메모는 잠금을 풀었을 때(🔓 editMode)에만 그립니다.
   글자 없이 상자·아이콘만 두고, 고른 항목이 있으면 상단 고정 줄에 예산·집행·차액을 바로 적습니다. */
function settleSelIds(t) {
  if (!UI.settleSel || UI.settleSel.trip !== t.id) UI.settleSel = { trip: t.id, ids: {} };
  const ids = UI.settleSel.ids;
  /* 지워진 항목은 선택에서 빼냅니다 */
  Object.keys(ids).forEach(id => { if (!findItem(t, id)) delete ids[id]; });
  return ids;
}
function settleSelOn(t, id) { return !!settleSelIds(t)[id]; }
function settleSelSums(t) {
  const ids = settleSelIds(t);
  let n = 0, b = 0, s = 0, hasB = false, hasS = false;
  t.items.forEach(it => {
    if (!ids[it.id]) return;
    n++;
    const bv = moneyVal(it.budget), sv = moneyVal(it.spend);
    if (bv != null) { b += bv; hasB = true; }
    if (sv != null) { s += sv; hasS = true; }
  });
  return { n: n, b: b, s: s, hasB: hasB, hasS: hasS, d: (hasB || hasS) ? s - b : null };
}
/* 체크 상자 — 글자 없이 네모 하나. 누를 때 항목 편집 창이 열리지 않게 label·input 이 클릭을 먹습니다. */
function settleCkHtml(t, it) {
  const on = settleSelOn(t, it.id);
  return '<label class="sck"><input type="checkbox" data-settleck="' + it.id + '" aria-label="' + esc(it.title) + ' 선택"' + (on ? ' checked' : '') + '>' +
    '<span class="box" aria-hidden="true">✓</span></label>';
}
/* 📝 집행내역 메모 버튼 — 아이콘만 */
function settleMemoBtn(it, cls) {
  return '<button type="button" class="smic' + (cls ? ' ' + cls : '') + '" data-act="settle:memo" data-id="' + it.id + '"' +
    ' title="집행내역 메모" aria-label="' + esc(it.title) + ' 집행내역 메모"' + (it.settleMemo ? ' data-has="1"' : '') + '>📝</button>';
}
/* 적어 둔 집행내역은 제목 아래 한 줄로 깔끔하게 */
function settleMemoText(it) {
  const v = String((it && it.settleMemo) || '').trim();
  return v ? '<span class="sub smemo">' + esc(v) + '</span>' : '';
}
/* 체크 상자·상단 선택 합계 줄을 화면에 맞춰 다시 칠합니다(다시 그리지 않아 스크롤·입력이 그대로) */
function paintSettleSel() {
  const t = currentTrip(); if (!t) return;
  paintDaySums();   /* 날짜별 합계도 함께 맞춥니다 */
  const ids = settleSelIds(t);
  Array.prototype.forEach.call(document.querySelectorAll('[data-settleck]'), el => {
    const on = !!ids[el.dataset.settleck];
    if (el.checked !== on) el.checked = on;
    const row = el.closest('tr, .mrow');
    if (row) row.classList.toggle('selon', on);
  });
  const n = Object.keys(ids).length;
  const all = document.getElementById('settleAllBtn');
  if (all) {
    const full = t.items.length > 0 && n === t.items.length;
    all.classList.toggle('on', full);
    all.setAttribute('aria-pressed', full ? 'true' : 'false');
    all.setAttribute('aria-label', full ? '전체 해제' : '전체 선택');
    all.title = full ? '전체 해제' : '전체 선택';
  }
  const box = document.getElementById('settleSelSum');
  if (!box) return;
  if (!n) { box.hidden = true; box.innerHTML = ''; return; }
  const sel = settleSelSums(t);
  box.hidden = false;
  box.innerHTML = '<span class="lb">선택 ' + sel.n + '개</span>' +
    '<span class="v">예산 <b>' + (sel.hasB ? fmtWon(sel.b) : '–') + '</b></span>' +
    '<span class="v">집행 <b>' + (sel.hasS ? fmtWon(sel.s) : '–') + '</b></span>' +
    '<span class="v d">차액 ' + (sel.d == null ? '–' : diffSpan(sel.d)) + '</span>';
}
/* 상단 고정 바로가기 줄이 탭 줄 바로 아래에 붙도록 탭 줄 높이를 CSS 변수로 넘깁니다 */
function syncTabbarH() {
  const tb = document.getElementById('tabbar');
  if (!tb) return;
  document.documentElement.style.setProperty('--tabbar-h', Math.round(tb.getBoundingClientRect().height) + 'px');
}
/* 상단 고정 바로가기 — 날짜별 패널·항목별 통계·일자별 통계로 바로 이동(가로 스크롤) */
function settleJumpBar(t) {
  const groups = groupsOf(t, true);
  const on = editMode();
  return '<div id="settleJumpWrap">' +
    '<div id="settleJumpBar" role="group" aria-label="정산 항목 바로가기">' +
      (on ? '<button type="button" class="sjall" id="settleAllBtn" data-act="settle:all" aria-label="전체 선택" aria-pressed="false" title="전체 선택">✓</button>' : '') +
      groups.map(g => {
        const cnt = g.slots.reduce((n, s) => n + s.items.length, 0);
        return '<button type="button" class="sjchip" data-act="settle:jump" data-jump="' + g.date + '">' + dNum(g.date) +
          (cnt ? ' <span class="sj-n">' + cnt + '</span>' : '') + '</button>';
      }).join('') +
      '<button type="button" class="sjchip sjstat" data-act="settle:jump" data-jump="stats">📊 항목별 통계</button>' +
      '<button type="button" class="sjchip sjstat" data-act="settle:jump" data-jump="daystats">📅 일자별 통계</button>' +
    '</div>' +
    '<div id="settleSelSum" class="selsum" hidden></div>' +
  '</div>';
}
function settleJump(key) {
  const id = key === 'stats' ? 'settleStatsCat' : key === 'daystats' ? 'settleStatsDay' : ('settleDay-' + key);
  const el = document.getElementById(id);
  if (!el) return;
  const tb = document.getElementById('tabbar');
  const bar = document.getElementById('settleJumpWrap');
  const off = (tb ? tb.getBoundingClientRect().height : 0) + (bar ? bar.getBoundingClientRect().height : 0) + 6;
  const y = el.getBoundingClientRect().top + (window.scrollY || window.pageYOffset || 0) - off;
  try { window.scrollTo({ top: Math.max(0, Math.round(y)), behavior: 'smooth' }); }
  catch (e) { window.scrollTo(0, Math.max(0, Math.round(y))); }
}
/* 📝 집행내역 메모 — 정산 탭 항목에서만 쓰는 칸(settleMemo). 저장하면 GitHub 동기화까지 그대로 */
function settleMemoModal(t, it) {
  openLayer('<div class="mask" data-mask><div class="modal" role="dialog" aria-modal="true">' +
    '<div class="mhead"><h3>📝 집행내역</h3><button class="iconbtn ghost" data-act="modal:close">✕</button></div>' +
    '<div class="mbody">' +
    '<div class="field"><label>' + esc(it.title) + '</label>' +
    '<textarea class="txt smemo-ta" id="smText" rows="4" placeholder="예: 주차 3,000 · 입장료 12,000 (현금)">' + esc(it.settleMemo || '') + '</textarea>' +
    '<p class="hint">💰 정산 탭에서만 보입니다 — 일정 탭 메모·가족 공유 화면에는 나오지 않습니다.</p></div>' +
    '</div>' +
    '<div class="mfoot"><button class="btn ghost" data-act="settle:memo-clear" data-id="' + it.id + '">지우기</button><div class="spacer"></div>' +
    '<button class="btn ghost" data-act="modal:close">취소</button>' +
    '<button class="btn primary" data-act="settle:memo-save" data-id="' + it.id + '">저장</button></div>' +
    '</div></div>');
  UI.memoItem = it;
  setTimeout(() => {
    const el = $('#smText');
    if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) { } }
  }, 60);
}
function saveSettleMemo() {
  const it = UI.memoItem; if (!it) return;
  const el = $('#smText');
  const v = el ? el.value.trim() : '';
  const t = currentTrip();
  it.settleMemo = v; it.updated = Date.now();
  if (t) t.updated = Date.now();
  UI.memoItem = null;
  touch('settleMemo');
  closeModal(); rerenderTrip();
  toast(v ? '집행내역을 적었습니다' : '집행내역을 지웠습니다');
}

function settleTab(t) {
  /* 잠금 화면의 지문 칸은 renderTripView() 가 DOM 을 그린 직후 같은 차례에 바로 그립니다.
     (여기서 setTimeout 으로 미루면 탭 클릭 제스처(UserActivation)가 끊겨 지문 창이 뜨지 않습니다) */
  if (!UI.settled) return settleLockHtml();
  const items = t.items;
  let sumB = 0, sumS = 0, any = false;
  items.forEach(it => { const b = moneyVal(it.budget), s = moneyVal(it.spend); if (b != null) { sumB += b; any = true; } if (s != null) { sumS += s; any = true; } });
  const diff = any ? sumS - sumB : null;
  const head = '<div class="toolbar settletop"><div class="grow"><span class="lbl">예산 <b style="color:#334155">' + fmtWon(any ? sumB : null) + '</b> · 집행 <b style="color:#334155">' + fmtWon(any ? sumS : null) + '</b></span></div>' +
    '<span class="difftot">' + (diff == null ? '' : diffSpan(diff)) + '</span>' +
    (editMode() ? '<button class="btn sm" data-act="ledger:open" title="가계부(Finance)의 여행 기간 결제에서 골라 넣기">💳 가계부 가져오기</button>' +
      '<button class="btn primary sm" data-act="exp:new">＋ 결제 추가</button>' : '') +
    '<button class="btn ghost sm" data-act="settle:lock">🔒 잠그기</button></div>';
  return head + settleJumpBar(t) + '<div class="tabbody">' + grid(t, 'settle') + settleStats(t) +
    (editMode() ? '<p style="font-size:11.5px;color:#a8b4c4;margin:8px 2px 0">· 잠금을 풀면(🔓) 항목마다 <b>체크 상자</b>와 <b>📝 집행내역</b>이 생깁니다 — 고른 항목만 상단 고정 줄에 예산·집행·차액을 적어 둡니다.<br>· 행을 누르면 편집 창 — <b>결제건</b>은 날짜·구분·가맹점·금액을 고치거나 지우고, <b>일정 항목</b>은 <b>집행 비우기</b>로 일정은 두고 실행 금액만 지웁니다. 구분 칸의 <b>식사▾</b>로 표에서 바로 바꿔도 통계가 따라갑니다.<br>· 예산·집행 칸의 <b>=</b>는 <code>=12000+3500</code> 처럼 더해서 넣습니다. 표의 차액은 <b>집행 − 예산</b>(남으면 파랑·초과는 빨강), 통계 아래 <b>차액</b> 줄은 <b>예산 − 실행</b>을 남음(초록)/초과(빨강)로 적습니다. 여행 기간 결제는 매일 밤 가계부에서 결제건별 한 줄씩 자동으로 들어옵니다.</p>' : '') + '</div>';
}

/* ---------------- gallery tab (구현: gallery.js) ---------------- */
function galleryTab(t) {
  if (window.TravelGallery) return window.TravelGallery.tabHtml(t);
  return '<div class="tabbody"><div class="empty"><span class="big">📷</span><p>갤러리를 불러오지 못했습니다.</p></div></div>';
}

/* ---------------- render ---------------- */
function renderAll() {
  renderTopbar();
  renderYearbar();
  renderTabbar();
  if (UI.view === 'trip' && currentTrip()) renderTripView();
  else if (familyMode()) { UI.view = 'home'; renderFamilyHome(); }
  else if (!shareMode()) { UI.view = 'home'; renderHome(); }
  paintSyncDot();
}
function rerenderTrip() { renderTopbar(); renderTripView(); paintSyncDot(); }

/* ---------------- modals ---------------- */
function tripModal(trip) {
  const isNew = !trip;
  const t = trip || { title: '', start: todayStr(), end: todayStr() };
  openLayer('<div class="mask" data-mask><div class="modal" role="dialog" aria-modal="true">' +
    '<div class="mhead"><h3>' + (isNew ? '여행 추가' : '여행 수정') + '</h3><button class="iconbtn ghost" data-act="modal:close">✕</button></div>' +
    '<div class="mbody">' +
    '<div class="field"><label>여행 제목</label><input class="txt" id="fTitle" value="' + esc(t.title) + '" placeholder="예: 강릉 가족여행" autocomplete="off"></div>' +
    '<div class="two"><div class="field"><label>시작일</label><input class="txt" id="fStart" type="date" value="' + esc(t.start) + '"></div>' +
    '<div class="field"><label>종료일</label><input class="txt" id="fEnd" type="date" value="' + esc(t.end) + '"></div></div>' +
    '<div class="field" id="fHint" style="font-size:12.5px;color:#64748b;margin-top:-4px">날짜를 고르면 날마다 <b>오전·오후</b>가 만들어지고, <b>기본 식사·일정 틀</b>이 자동으로 들어갑니다 — 첫날 오전 <b>이동 · 집출발</b>(준비물 옷, 속옷, 양말), 마지막 날 오후 <b>이동 · 집으로</b>, 사이에는 <b>조식·점심·저녁 식사</b>와 <b>오전/오후 일정</b>(당일치기는 점심·오후 일정). 필요 없는 줄은 지우면 됩니다.</div>' +
    '</div>' +
    '<div class="mfoot">' + (isNew ? '' : '<button class="btn danger" data-act="trip:del" data-id="' + t.id + '">삭제</button>') +
    '<div class="spacer"></div><button class="btn ghost" data-act="modal:close">취소</button>' +
    '<button class="btn primary" data-act="trip:save" data-id="' + (t.id || '') + '">' + (isNew ? '추가' : '저장') + '</button></div>' +
    '</div></div>');
  setTimeout(() => { const el = $('#fTitle'); if (el) el.focus(); }, 60);
  const ss = $('#fStart'), ee = $('#fEnd');
  const sync = () => { if (ss.value && ee.value && ee.value < ss.value) ee.value = ss.value; };
  ss.addEventListener('change', sync); ee.addEventListener('change', sync);
}

/* 주차 칩 줄 — 옵션 고르기·＋ 새 주차 바로 옆에 ✎ 수정·삭제를 두어, 목록이 보이는 자리에서 바로 정리합니다 */
const PARK_BASE = ['도보', '매장앞'];
function parkChipHtml(curIn) {
  const cur = curIn != null ? curIn : ((UI.itemModal && UI.itemModal.park) || '');
  const open = !!UI.parkMgr;
  return ['', ...ST.parks].map(p => '<button type="button" class="sg' + (cur === p ? ' on' : '') + '" data-act="pick:park" data-v="' + esc(p) + '">' + (p || '없음') + '</button>').join('') +
    '<button type="button" class="sg add" data-act="add:park">＋ 새 주차</button>' +
    '<button type="button" class="sg mgr' + (open ? ' on' : '') + '" data-act="park:mgr" aria-expanded="' + (open ? 'true' : 'false') + '" title="주차 옵션 이름 고치기·지우기">✎ 수정·삭제</button>';
}
/* 주차 옵션 관리 — ⚙️ 설정과 항목 편집 창의 주차 칸이 이 목록 하나를 함께 씁니다.
   「없음」은 늘 있는 기본값이라 목록에 넣지 않고, 나머지(도보·매장앞 포함)는 이름을 고치거나 지울 수 있습니다. */
function parkOptsBoxHtml() {
  const rows = ST.parks.map((k, i) => {
    const base = PARK_BASE.indexOf(k) >= 0;
    return '<div class="optrow"><span class="fix' + (base ? '' : ' new') + '">' + (base ? '기본' : '추가함') + '</span>' +
      '<input class="txt optin" id="pkOpt' + i + '" value="' + esc(k) + '" aria-label="주차 옵션 이름 ' + esc(k) + '" enterkeyhint="done">' +
      '<button class="btn ghost sm" data-act="opt:park-save" data-v="' + esc(k) + '" data-i="' + i + '">저장</button>' +
      '<button class="x2" data-act="opt:park-del" data-v="' + esc(k) + '" data-i="' + i + '" title="' + esc(k) + ' 지우기" aria-label="' + esc(k) + ' 지우기">✕</button></div>';
  }).join('');
  return '<div class="optrows">' + (rows || '<p class="opthint">주차 옵션이 없습니다 — 아래에서 추가하세요. 「없음」은 늘 고를 수 있습니다.</p>') + '</div>' +
    '<div class="optadd"><input class="txt" id="pkNew" placeholder="새 주차 옵션 (예: 공영주차장)" enterkeyhint="done"><button class="btn primary sm" data-act="opt:park-add">추가</button></div>';
}
function refreshParkOpts() {
  const box = $('#pkOptsBox');
  if (box) box.innerHTML = parkOptsBoxHtml();
  const chips = $('#iParkChips');
  if (chips) chips.innerHTML = parkChipHtml(($('#iPark') && $('#iPark').value) || '');
}
/* 주차 옵션 이름 바꾸기 — 옵션 목록과 그 옵션을 골라 둔 항목의 주차 이름을 함께 바꿉니다 */
function parkOptRename(oldV, nv) {
  const at = ST.parks.indexOf(oldV);
  if (at < 0) { toast('이미 지워진 주차 옵션입니다'); return false; }
  if (!nv) { toast('옵션 이름을 적어 주세요'); return false; }
  if (nv === oldV) { toast('바뀐 이름이 없습니다'); return false; }
  if (ST.parks.indexOf(nv) >= 0) { toast('이미 있는 주차 옵션입니다'); return false; }
  ST.parks[at] = nv;
  let n = 0;
  ST.trips.forEach(t => (t.items || []).forEach(x => { if ((x.park || '') === oldV) { x.park = nv; n += 1; } }));
  if (UI.itemModal && (UI.itemModal.park || '') === oldV) UI.itemModal.park = nv;
  const pin = $('#iPark'); if (pin && pin.value === oldV) pin.value = nv;
  touch('parkOptRename'); refreshParkOpts();
  toast('주차 옵션 「' + oldV + '」 → 「' + nv + '」' + (n ? ' · 항목 ' + n + '곳도 함께 바꿨습니다' : ''));
  return true;
}
/* 주차 옵션 지우기 — 그 옵션을 골라 둔 항목의 주차는 비웁니다(사라진 이름으로 지도 검색이 남지 않게).
   실행 취소를 누르면 옵션과 그 항목들의 주차가 함께 되살아납니다. */
function parkOptDelete(v) {
  const at = ST.parks.indexOf(v);
  if (at < 0) return;
  const hits = [];
  ST.trips.forEach(t => (t.items || []).forEach(x => { if ((x.park || '') === v) { hits.push(x); x.park = ''; } }));
  const wasPicked = !!(UI.itemModal && (UI.itemModal.park || '') === v);
  ST.parks.splice(at, 1);
  if (wasPicked) {
    UI.itemModal.park = '';
    const pin = $('#iPark'); if (pin && pin.value === v) pin.value = '';
  }
  touch('parkOptDelete'); refreshParkOpts();
  toast('주차 옵션 「' + v + '」을(를) 지웠습니다' + (hits.length ? ' · 항목 ' + hits.length + '곳의 주차를 비웠습니다' : ''), {
    ms: 6000,
    action: { label: '실행 취소', fn: () => {
      ST.parks.splice(Math.min(at, ST.parks.length), 0, v);
      hits.forEach(x => { x.park = v; });
      if (wasPicked && UI.itemModal) { UI.itemModal.park = v; const pin = $('#iPark'); if (pin) pin.value = v; }
      touch('parkOptUndo'); refreshParkOpts();
    } },
  });
}
function itemModal(t, item, pre, fromSettle) {
  const isNew = !item;
  const it = item || { date: (pre && pre.date) || t.start, slot: (pre && pre.slot) || '오전', kind: '일정', title: '', memo: '', moveTime: '', moveBy: '', park: '', parkFee: '', pack: [], budget: '', spend: '', settleMemo: '' };
  const dates = groupsOf(t).map(g => g.date);
  const kindOpts = ST.kinds.map(k => '<button type="button" class="sg' + (k === it.kind ? ' on' : '') + '" data-act="pick:kind" data-v="' + esc(k) + '">' + esc(k) + '</button>').join('');
  /* 이동방법 아이콘 5종 — 도보·차량·기차·버스·비행기. 하나도 고르지 않을 수 있습니다(기본값 = 고르지 않음) */
  const mvNow = moveByOf(it);
  const moveOpts = MOVEBY.map(m => '<button type="button" class="sg ic' + (m.v === mvNow ? ' on' : '') + '" data-act="pick:moveby" data-v="' + m.v + '" title="' + m.nm + '" aria-label="' + m.nm + '" aria-pressed="' + (m.v === mvNow ? 'true' : 'false') + '">' + m.ic + '</button>').join('') +
    /* 고른 아이콘을 다시 누르거나 이 「없음」을 누르면 해제됩니다 */
    '<button type="button" class="sg mvnone" data-act="pick:moveby-none" title="이동방법 없음" aria-label="이동방법 없음"' + (mvNow ? '' : ' hidden') + '>없음</button>';
  UI.parkMgr = false; /* 창을 열 때마다 주차 옵션 정리 칸은 접힌 채로 */
  const parkOpts = parkChipHtml(it.park || '');
  openLayer('<div class="mask" data-mask><div class="modal" role="dialog" aria-modal="true">' +
    '<div class="mhead"><h3>' + (isNew ? '항목 추가' : '항목 수정') + '</h3><button class="iconbtn ghost" data-act="modal:close">✕</button></div>' +
    '<div class="mbody">' +
    '<div class="two"><div class="field"><label>날짜</label><select class="txt" id="iDate">' +
    dates.map(d => '<option value="' + d + '"' + (d === it.date ? ' selected' : '') + '>' + dLabel(d) + '</option>').join('') + '</select></div>' +
    '<div class="field"><label>오전 / 오후</label><div class="seg" id="iSlot">' +
    SLOTS.map(s => '<button type="button" class="sg' + (s === it.slot ? ' on' : '') + '" data-act="pick:slot" data-v="' + s + '">' + s + '</button>').join('') + '</div></div></div>' +
    '<div class="field"><label>구분</label><div class="seg" id="iKind">' + kindOpts + '<button type="button" class="sg add" data-act="add:kind">＋ 새 구분</button></div>' +
    '<div class="chipadd" id="kindAdd" hidden><input id="newKind" placeholder="새 구분 이름 (예: 카페)" enterkeyhint="done"><button type="button" class="btn sm" data-act="add:kind-save">추가</button></div></div>' +
    '<div class="field"><label>항목</label><input class="txt" id="iTitle" value="' + esc(it.title) + '" placeholder="예: 조당피정미소" autocomplete="off"></div>' +
    '<div class="field"><label>메모</label><input class="txt" id="iMemo" value="' + esc(it.memo) + '" placeholder="예: 옥빙수, 올래떡, 옥강정" autocomplete="off"></div>' +
    '<div class="field"><label>이동시간 · 이동방법</label><input class="txt" id="iMove" value="' + esc(it.moveTime || '') + '" placeholder="예: 1시간 30분 · 45분" autocomplete="off">' +
    '<div class="seg movby" id="iMoveBy">' + moveOpts + '</div>' +
    '<p class="hint">고른 아이콘은 일정 탭 비고줄에 <b>🚶 10분</b> 처럼 붙습니다. 고르지 않으면 비고줄에 아무것도 나오지 않습니다 — 고른 아이콘을 다시 누르면 해제됩니다.</p></div>' +
    '<div class="field"><label>주차</label><input class="txt" id="iPark" value="' + esc(it.park || '') + '" placeholder="주차장 이름 (예: 정선공영주차장)" autocomplete="off">' +
    '<div class="seg" id="iParkChips" style="margin-top:8px">' + parkOpts + '</div>' +
    '<div class="optpanel" id="pkOptsBox" hidden>' + parkOptsBoxHtml() + '</div>' +
    '<div class="chipadd" id="parkAdd" hidden><input id="newPark" placeholder="새 주차 옵션 (예: 공영주차장)" enterkeyhint="done"><button type="button" class="btn sm" data-act="add:park-save">추가</button></div>' +
    '<p class="hint"><b>✎ 수정·삭제</b>를 누르면 이 목록의 주차 옵션 이름을 고치거나 지울 수 있습니다. 여기에 적은 <b>주차장 이름</b>으로 주차 탭의 <b>📍 지도</b>가 네이버 지도를 바로 열어 줍니다. 비우면 항목 이름으로 찾습니다.</p></div>' +
    '<div class="field"><label>주차요금</label><div class="minput" style="justify-content:flex-start"><input class="txt" id="iParkFee" value="' + esc(it.parkFee == null ? '' : it.parkFee) + '" inputmode="decimal" placeholder="0" style="text-align:left;max-width:none" aria-label="주차요금"><button type="button" class="eq" data-act="money:eq2" data-f="iParkFee">=</button></div>' +
    '<p class="hint">원 단위로 적습니다. <b>=</b> 를 누르면 <code>=2000+3000</code> 처럼 더해서 넣을 수 있습니다.</p></div>' +
    '<div class="field"><label>준비물</label><input class="txt" id="iPack" value="' + esc((it.pack || []).join(', ')) + '" placeholder="옷, 속옷, 양말" autocomplete="off">' +
    '<p class="hint">쉼표로 구분해 적으면 준비물 탭에서 하나씩 체크할 수 있습니다.</p></div>' +
    '<div class="two"><div class="field"><label>예산</label><div class="minput" style="justify-content:flex-start"><input class="txt" id="iBudget" value="' + esc(it.budget) + '" inputmode="decimal" placeholder="0" style="text-align:left;max-width:none"><button type="button" class="eq" data-act="money:eq2" data-f="iBudget">=</button></div></div>' +
    '<div class="field"><label>집행</label><div class="minput" style="justify-content:flex-start"><input class="txt" id="iSpend" value="' + esc(it.spend) + '" inputmode="decimal" placeholder="0" style="text-align:left;max-width:none"><button type="button" class="eq" data-act="money:eq2" data-f="iSpend">=</button></div></div></div>' +
    /* 💰 정산 탭에서 행을 눌러 연 편집 창에만 — 집행내역 메모(settleMemo) */
    (fromSettle ? '<div class="field"><label>📝 집행내역</label><textarea class="txt" id="iSettleMemo" rows="2" placeholder="예: 주차 3,000 · 입장룰 12,000">' + esc(it.settleMemo || '') + '</textarea>' +
      '<p class="hint">💰 정산 탭에서만 보입니다 — 일정 탭 메모와 따로 저장되고 가족 공유 화면에도 나오지 않습니다.</p></div>' : '') +
    '</div>' +
    '<div class="mfoot">' + (isNew ? '<div class="spacer"></div>'
      : (fromSettle && moneyVal(it.spend) != null ? '<button class="btn ghost" data-act="item:clearspend" data-id="' + it.id + '" title="일정은 그대로 두고 실행 금액만 지웁니다">집행 비우기</button><div class="spacer"></div>'
        : '<button class="btn danger delbig" data-act="item:del" data-id="' + it.id + '" title="이 항목을 지웁니다 (5초 실행 취소)">🗑 삭제</button><div class="spacer"></div>')) +
    '<button class="btn ghost" data-act="modal:close">취소</button>' +
    '<button class="btn primary" data-act="item:save" data-id="' + (it.id || '') + '">' + (isNew ? '추가' : '저장') + '</button></div>' +
    '</div></div>');
  UI.itemModal = { trip: t, item: it, isNew: isNew, slot: it.slot, kind: it.kind, park: it.park || '', moveBy: moveByOf(it), fromSettle: !!fromSettle };
  syncMoveSeg();
  setTimeout(() => { const el = $('#iTitle'); if (el) el.focus(); }, 60);
}

/* 편집 창 이동방법 줄 — 고른 아이콘 하나만 켜고, 고른 것이 있으면 「없음」을 보입니다 */
function syncMoveSeg() {
  const m = UI.itemModal; if (!m) return;
  const v = m.moveBy || '';
  $$('#iMoveBy .sg').forEach(b => {
    if (b.dataset.act !== 'pick:moveby') return;
    const on = b.dataset.v === v;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const none = $('#iMoveBy .mvnone');
  if (none) none.hidden = !v;   /* 하나를 골랐을 때만 「없음」으로 해제할 수 있게 보입니다 */
}
function readItemModal() {
  const m = UI.itemModal; if (!m) return null;
  const parkEl = $('#iPark');
  return {
    date: $('#iDate').value, slot: m.slot, kind: m.kind, title: $('#iTitle').value.trim(),
    memo: $('#iMemo').value.trim(), moveTime: $('#iMove') ? $('#iMove').value.trim() : (m.item && m.item.moveTime) || '',
    /* 고르지 않은 상태('')도 그대로 저장 — 예전 값을 되살리지 않습니다 */
    moveBy: m.moveBy == null ? '' : String(m.moveBy), park: parkEl ? parkEl.value.trim() : (m.park || ''),
    parkFee: $('#iParkFee').value.trim(), pack: splitPack($('#iPack').value),
    budget: $('#iBudget').value.trim(), spend: $('#iSpend').value.trim(),
    /* 집행내역 — 정산 탭 편집 창에서만 고치고, 다른 탭에서 고칠 때는 기존 값을 그대로 둡니다 */
    settleMemo: $('#iSettleMemo') ? $('#iSettleMemo').value.trim() : ((m.item && m.item.settleMemo) || ''),
  };
}
function saveItemModal() {
  const m = UI.itemModal; if (!m) return;
  const v = readItemModal();
  const t = m.trip;
  if (!v.title) { toast('항목 이름을 적어 주세요'); const el = $('#iTitle'); if (el) el.focus(); return; }
  if (m.isNew) {
    const it = addItem(t, v);
    m.item = it;
  } else {
    Object.assign(m.item, v);
    m.item.updated = Date.now();
    t.updated = Date.now(); touch('editItem');
  }
  UI.itemModal = null;
  closeModal();
  rerenderTrip();
  toast(m.isNew ? '항목을 추가했습니다' : '저장했습니다');
}

/* ---------------- 결제건(정산 전용 행) 추가·수정 ----------------
   가계부 결제 한 건이 한 줄로 들어옵니다(spendOnly). 일정 탭에는 나오지 않고
   정산 탭과 정산 통계에만 잡히며, 여기서 구분·날짜·금액을 직접 고칠 수 있습니다. */
function guessKind(str) {
  const s = String(str || '');
  if (/주유|주차|톨게이트|하이패스|기차|KTX|SRT|버스|택시|렌트|셔틀|휴게소|충전|주차장/.test(s)) return '이동';
  if (/호텔|콘도|펜션|리조트|숙소|모텔|게스트|체크인|숙박/.test(s)) return '숙박';
  if (/식당|식사|조식|중식|석식|카페|커피|베이커리|빵|치킨|피자|국밥|분식|편의점|마트|푸드|고기|참숯|호프|주점|아이스|빙수|급식|스타벅스|투썸|이디야|메가커피|컴포즈|커피빈|던킨|배스킨|파리바게|뚜레쥬르|맥도날드|롯데리아|버거|김밥|떡볶이/.test(s)) return '식사';
  return '일정';
}
function slotNow() { return new Date().getHours() < 12 ? '오전' : '오후'; }
function expDefaultDate(t) {
  const today = todayStr();
  return (today >= t.start && today <= t.end) ? today : t.start;
}
function expenseModal(t, item, pre) {
  const isNew = !item;
  const it = item || { date: (pre && pre.date) || expDefaultDate(t), slot: (pre && pre.slot) || slotNow(), kind: '일정', title: '', memo: '', spend: '', settleMemo: '' };
  const days = dateRange(t.start, t.end);
  const kindOpts = ['식사', '일정', '숙박', '이동'].map(k => '<button type="button" class="sg' + (k === it.kind ? ' on' : '') + '" data-act="pick:kind" data-v="' + k + '">' + k + '</button>').join('');
  openLayer('<div class="mask" data-mask><div class="modal" role="dialog" aria-modal="true">' +
    '<div class="mhead"><h3>' + (isNew ? '결제 추가' : '결제 수정') + '</h3><button class="iconbtn ghost" data-act="modal:close">✕</button></div>' +
    '<div class="mbody">' +
    '<div class="two"><div class="field"><label>날짜</label><select class="txt" id="iDate">' +
    days.map((d, i) => '<option value="' + d + '"' + (d === it.date ? ' selected' : '') + '>' + (i + 1) + '일차 · ' + dLabel(d) + '</option>').join('') + '</select></div>' +
    '<div class="field"><label>오전 / 오후</label><div class="seg" id="iSlot">' +
    SLOTS.map(s2 => '<button type="button" class="sg' + (s2 === it.slot ? ' on' : '') + '" data-act="pick:slot" data-v="' + s2 + '">' + s2 + '</button>').join('') + '</div></div></div>' +
    '<div class="field"><label>구분</label><div class="seg" id="iKind">' + kindOpts + '</div>' +
    '<p class="hint">가맹점 이름을 적으면 구분을 알아서 골라 둡니다 — 눌러서 바꾸면 통계에 바로 반영됩니다.</p></div>' +
    '<div class="field"><label>가맹점 · 항목</label><input class="txt" id="iTitle" value="' + esc(it.title) + '" placeholder="예: 하이원리조트 카페" autocomplete="off"></div>' +
    '<div class="field"><label>메모</label><input class="txt" id="iMemo" value="' + esc(it.memo) + '" placeholder="예: 결제 14:32 · 삼성카드" autocomplete="off"></div>' +
    '<div class="field"><label>집행 금액</label><div class="minput" style="justify-content:flex-start"><input class="txt" id="iSpend" value="' + esc(it.spend) + '" inputmode="decimal" placeholder="0" style="text-align:left;max-width:none" aria-label="집행 금액"><button type="button" class="eq" data-act="money:eq2" data-f="iSpend">=</button></div>' +
    '<p class="hint">원 단위로 적습니다. <b>=</b> 를 누르면 <code>=12000+3500</code> 처럼 더해서 넣을 수 있습니다.</p></div>' +
    /* 💰 집행내역 메모(settleMemo) — 정산 탭에서만 보이는 칸 */
    '<div class="field"><label>📝 집행내역</label><textarea class="txt" id="iSettleMemo" rows="2" placeholder="예: 커피 2잔 외 1 · 현금">' + esc(it.settleMemo || '') + '</textarea>' +
    '<p class="hint">💰 정산 탭에서만 보입니다 — 일정 탭 메모와 따로 저장됩니다.</p></div>' +
    (it.sourceRowId ? '<p class="hint">가계부 결제에서 자동으로 들어온 줄입니다 (거래 ' + esc(it.sourceRowId) + ').</p>' : '') +
    '</div>' +
    '<div class="mfoot">' + (isNew ? '<div class="spacer"></div>'
      : '<button class="btn danger delbig" data-act="exp:del" data-id="' + it.id + '" title="이 결제 줄을 지웁니다 (5초 실행 취소)">🗑 삭제</button><div class="spacer"></div>') +
    '<button class="btn ghost" data-act="modal:close">취소</button>' +
    '<button class="btn primary" data-act="exp:save" data-id="' + (it.id || '') + '">' + (isNew ? '추가' : '저장') + '</button></div>' +
    '</div></div>');
  UI.itemModal = { trip: t, item: it, isNew: isNew, slot: it.slot, kind: it.kind, exp: true, kindAuto: isNew };
  setTimeout(() => { const el = $('#iTitle'); if (el) el.focus(); }, 60);
}
function saveExpenseModal() {
  const m = UI.itemModal; if (!m || !m.exp) return;
  const t = m.trip;
  const title = ($('#iTitle').value || '').trim();
  if (!title) { toast('가맹점 이름을 적어 주세요'); const el = $('#iTitle'); if (el) el.focus(); return; }
  const v = {
    date: $('#iDate').value, slot: m.slot, kind: m.kind, title: title,
    memo: ($('#iMemo').value || '').trim(), spend: ($('#iSpend').value || '').trim(),
    settleMemo: $('#iSettleMemo') ? ($('#iSettleMemo').value || '').trim() : ((m.item && m.item.settleMemo) || ''),
  };
  if (m.isNew) {
    const it = addItem(t, Object.assign({ spendOnly: true, budget: '' }, v));
    m.item = it;
  } else {
    Object.assign(m.item, v);
    m.item.updated = Date.now();
    t.updated = Date.now(); touch('editExpense');
  }
  UI.itemModal = null; closeModal(); rerenderTrip();
  toast(m.isNew ? '결제를 추가했습니다' : '저장했습니다');
}

function confirmDialog(title, msg, okLabel, fn, danger) {
  UI.itemModal = null;
  openLayer('<div class="mask" data-mask><div class="modal" style="max-width:400px"><div class="mhead"><h3>' + esc(title) + '</h3></div>' +
    '<div class="mbody"><p style="font-size:14px;color:#475569;line-height:1.6;margin:4px 0 6px">' + msg + '</p></div>' +
    '<div class="mfoot"><div class="spacer"></div><button class="btn ghost" data-act="modal:close">취소</button>' +
    '<button class="btn ' + (danger ? 'danger' : 'primary') + '" data-act="confirm:ok">' + esc(okLabel) + '</button></div></div></div>');
  UI.confirmFn = fn;
}

/* ---------------- 정산 잠금 — 지문·생체인증(WebAuthn) ----------------
   Finance 앱과 같은 방식입니다. 이 기기에 등록한 credential ID 만 localStorage 에 남기고,
   잠금 화면이 뜨면 지문 창을 한 번 자동으로 띄웁니다. 비밀번호(PIN)는 언제나 그대로 쓸 수 있습니다. */
const BIO_KEY = 'travel.bio.v1';
const BIO = { credId: '', at: 0 };
let bioBusy = false, bioAutoOnce = false;
function bioLoad() {
  try { const p = JSON.parse(localStorage.getItem(BIO_KEY) || 'null'); if (p) { BIO.credId = String(p.credId || ''); BIO.at = Number(p.at) || 0; } } catch (e) { }
}
function bioSave() { try { localStorage.setItem(BIO_KEY, JSON.stringify({ v: 1, credId: BIO.credId, at: BIO.at })); } catch (e) { } }
function bioB64(u8) {
  let s = ''; u8 = new Uint8Array(u8);
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function bioFromB64(v) {
  const b = atob(String(v).replace(/-/g, '+').replace(/_/g, '/'));
  const u8 = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u8[i] = b.charCodeAt(i);
  return u8;
}
async function bioReady() {
  if (!window.PublicKeyCredential || !navigator.credentials || !PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable) return false;
  try { return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch (e) { return false; }
}
function unlockSettle(msg) {
  UI.settled = true;
  try { sessionStorage.setItem(SS_UNLOCK, '1'); } catch (er) { }
  renderTripView();
  if (msg) toast(msg);
}
/* 잠금 화면의 지문 칸 — 등록돼 있으면 '지문으로 열기', 아니면 '지문 등록'.
   자동 1회 시도는 여기서 하지 않습니다. 탭 클릭 핸들러가 이 함수가 true 를 돌려주면
   같은 클릭 제스처 안에서 곧바로 bioUnlock() 을 부릅니다(setTimeout 을 끼우면 지문 창이 막힘). */
function bioPaint() {
  const wrap = $('#bioWrap'); if (!wrap || UI.settled) return false;
  const b = $('#bioBtn'), r = $('#bioReg'), f = $('#bioForget'), note = $('#bioNote');
  const mob = isMobileView();
  if (BIO.credId) {
    wrap.hidden = false;
    b.hidden = false; r.hidden = true; f.hidden = false;
    b.textContent = mob ? '👆 지문으로 열기' : '👆 생체인증(Windows Hello)으로 열기';
    if (note && !note.textContent) note.textContent = '지문으로 열거나 비밀번호를 넣어 주세요';
    return true;
  }
  wrap.hidden = true;
  bioReady().then(ok => {
    if (!ok || UI.settled || !$('#bioWrap')) return;
    $('#bioWrap').hidden = false;
    b.hidden = true; r.hidden = false; f.hidden = true;
    r.textContent = mob ? '👆 이 기기에 지문 등록하기' : '👆 이 기기에 생체인증 등록하기';
    if (note) note.textContent = '한 번 등록해 두면 다음부터 정산 탭에서 지문으로 바로 열립니다';
  }).catch(() => { });
  return false;
}
/* 탭을 눌러 정산으로 들어올 때 — 같은 클릭 제스처 안에서 지문 창을 한 번 띄웁니다.
   setTimeout 으로 미루면 브라우저의 사용자 활성화(UserActivation)가 끊겨
   '👆 지문으로 열기' 버튼을 따로 눌러야만 지문 창이 떴습니다. */
function bioAutoTry() {
  if (bioAutoOnce || bioBusy || UI.settled || shareMode()) return;
  if (!BIO.credId || !navigator.credentials) return;
  bioAutoOnce = true;
  bioUnlock(true);
}
async function bioUnlock(auto) {
  if (bioBusy || UI.settled) return;
  if (!BIO.credId || !navigator.credentials) return;
  bioBusy = true;
  const note = $('#bioNote');
  if (note) { note.classList.remove('err'); note.textContent = '지문을 확인하는 중…'; }
  let ok = false;
  try {
    const cred = await navigator.credentials.get({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      timeout: 60000,
      userVerification: 'required',
      allowCredentials: [{ type: 'public-key', id: bioFromB64(BIO.credId) }],
    } });
    ok = !!cred;
  } catch (e) { ok = false; }
  bioBusy = false;
  if (ok) { bioAutoOnce = false; unlockSettle('지문으로 정산을 열었습니다'); return; }
  if (note) {
    if (auto) { note.textContent = '지문 창이 뜨지 않으면 아래 버튼을 누르거나 비밀번호를 넣어 주세요'; }
    else { note.textContent = '지문 인증을 마치지 못했습니다 — 비밀번호로 열어 주세요'; note.classList.add('err'); }
  }
}
async function bioRegister() {
  if (bioBusy) return;
  if (!(await bioReady())) { toast('이 기기에서는 지문·생체인증을 쓸 수 없습니다 — 비밀번호로 열어 주세요'); return; }
  bioBusy = true;
  try {
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: '여행' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'travel-' + Date.now().toString(36), displayName: '여행 정산' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      timeout: 60000, attestation: 'none',
    } });
    if (!cred || !cred.rawId) throw new Error('no credential');
    BIO.credId = bioB64(new Uint8Array(cred.rawId)); BIO.at = Date.now(); bioSave();
    bioBusy = false;
    unlockSettle('지문을 등록하고 정산을 열었습니다');
  } catch (e) {
    bioBusy = false;
    toast('지문 등록을 마치지 못했습니다 — 비밀번호로는 그대로 쓸 수 있어요');
    const note = $('#bioNote'); if (note) note.textContent = '등록이 취소되었습니다 — 비밀번호로 열 수 있어요';
  }
}
function bioForget() {
  confirmDialog('지문 등록 지우기', '이 기기에 등록한 지문을 지웁니다. 정산은 비밀번호로 열 수 있고, 지문은 다시 등록할 수 있습니다.', '지우기', () => {
    BIO.credId = ''; BIO.at = 0; bioSave(); bioAutoOnce = false;
    closeModal(); renderTripView(); toast('지문 등록을 지웠습니다');
  }, true);
}

/* ---------------- R2(갤러리 저장소) 연결 테스트 ---------------- */
function setGalState(cls, msg) {
  const st = $('#gState');
  if (!st) return;
  st.className = 'syncstate' + (cls ? ' ' + cls : '');
  st.textContent = String(msg == null ? '' : msg);
  /* 모달이 길어 결과가 화면 아래로 밀릴 수 있으니 보이는 자리까지 살짝 올려 줍니다 */
  try {
    const box = st.closest('.mbody');
    if (box) {
      const r = st.getBoundingClientRect(), c = box.getBoundingClientRect();
      if (r.bottom > c.bottom - 6) box.scrollTop += (r.bottom - c.bottom) + 10;
    }
  } catch (e) { }
}
function galStateText() {
  if (!GAL.url) return 'Worker 주소·토큰을 넣고 「연결 테스트」를 누르면 결과가 여기에 남습니다.';
  const t = ST.r2 && Number(ST.r2.updatedAt) || 0;
  const when = t ? ' · ' + new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' 저장' : '';
  return '설정됨 · ' + GAL.url + when + ' — 「연결 테스트」로 주소·토큰을 함께 확인하세요.';
}
/* /health 는 토큰이 틀려도 ok:true 를 줄 수 있습니다.
   그래서 인증 헤더를 요구하는 /list 도 함께 불러 UPLOAD_TOKEN 불일치(401)까지 확인합니다. */
async function galTest() {
  const t0 = Date.now();
  const hdr = GAL.token ? { Authorization: 'Bearer ' + GAL.token } : {};
  const getJson = async (path) => {
    const r = await fetch(GAL.url + path, { headers: hdr, cache: 'no-store' });
    let body = null;
    try { body = await r.json(); } catch (e) { body = null; }
    return { status: r.status, ok: r.ok, body: body };
  };
  let health;
  try { health = await getJson('/health'); }
  catch (e) { return { ok: false, cls: 'err', msg: '연결 실패: ' + (e && e.message ? e.message : e) + ' — 주소와 네트워크를 확인해 주세요' }; }
  if (health.status === 404) return { ok: false, cls: 'err', msg: '연결 실패: Worker 주소가 아닌 것 같습니다 (404) — https://<이름>.<계정>.workers.dev 형태로 넣어 주세요' };
  let list;
  try { list = await getJson('/list?trip=_healthcheck'); }
  catch (e) { return { ok: false, cls: 'err', msg: '연결 실패: ' + (e && e.message ? e.message : e) }; }
  const ms = Date.now() - t0;
  const noToken = !!(health.body && health.body.auth === false);
  if (list.status === 401 || list.status === 403) {
    return { ok: false, cls: 'err', msg: '업로드 토큰이 일치하지 않습니다 (401) — Cloudflare Worker 의 UPLOAD_TOKEN 값과 똑같이 넣어 주세요' + (noToken ? ' (지금 Worker 에는 UPLOAD_TOKEN 이 없습니다)' : '') };
  }
  if (list.status === 404) return { ok: false, cls: 'err', msg: '연결 실패: /list 주소가 없습니다 (404) — worker/travel-r2-worker.js 를 배포했는지 확인해 주세요' };
  if (!list.ok) return { ok: false, cls: 'err', msg: '연결 실패: HTTP ' + list.status + (list.body && list.body.error ? ' · ' + list.body.error : '') };
  if (!list.body || list.body.ok !== true) return { ok: false, cls: 'err', msg: 'Worker 응답을 확인해 주세요: ' + JSON.stringify(list.body) };
  const n = Array.isArray(list.body.items) ? list.body.items.length : 0;
  return { ok: true, cls: 'ok', msg: 'R2 Worker 연결 성공 · 주소·토큰·버킷 정상 (' + ms + 'ms, 사진 ' + n + '장)' + (noToken ? ' · Worker 에 UPLOAD_TOKEN 이 없어 토큰 검사는 꺼져 있습니다' : '') };
}

/* ---------------- settings ---------------- */
function settingsModal() {
  UI.itemModal = null;
  openLayer('<div class="mask" data-mask><div class="modal"><div class="mhead"><h3>⚙️ 설정</h3><button class="iconbtn ghost" data-act="modal:close">✕</button></div>' +
    '<div class="mbody">' +
    '<div class="set-sec"><h4>GitHub 저장소 동기화 (폰·PC 같은 자료)</h4>' +
    '<div class="field"><label>자료 주소</label><input class="txt" id="sUrl" value="' + esc(SYNC.url) + '" placeholder="' + DATA_URL_DEFAULT + '"></div>' +
    '<div class="field"><label>GitHub 토큰 (비공개 저장소)</label><input class="txt" id="sToken" type="password" value="' + esc(SYNC.token) + '" placeholder="github_pat_…" autocomplete="off">' +
    '<p class="hint">토큰은 이 브라우저(localStorage)에만 저장되고 다른 곳으로 보내지 않습니다. <code>travel-data</code> 저장소만 지정하고 Contents: <b>Read and write</b> 로 만들어 주세요. 💳 가계부 가져오기도 이 토큰을 씁니다(아래 주소의 저장소 Contents: <b>Read</b> 필요).</p></div>' +
    '<div class="field"><label>가계부 저장소 주소 (선택)</label><input class="txt" id="sLedger" value="' + esc(LEDGER.url) + '" placeholder="https://api.github.com/repos/NOHHYUNWOOK/card-budget-data/contents/data" autocomplete="off">' +
    '<p class="hint">💳 <b>가계부 가져오기</b>가 읽을 <b>Finance</b> 저장소입니다. 비워 두면 위 자료 주소에서 <code>card-budget-data</code>를 자동으로 찾습니다. <code>주인/저장소</code>나 <code>https://github.com/주인/저장소</code> 로 적어도 됩니다.</p></div>' +
    '<label class="checkline" style="display:flex;gap:8px;align-items:center;font-size:13px;font-weight:700;color:#334155"><input type="checkbox" id="sAuto"' + (SYNC.auto ? ' checked' : '') + '> 앱을 열 때 자동으로 불러오기</label>' +
    '<div class="syncstate" id="sState">' + esc(syncStateText()) + '</div>' +
    '<div style="display:flex;gap:8px;margin-top:10px"><button class="btn ghost sm" data-act="sync:test">연결 테스트</button><button class="btn sm" data-act="sync:now">지금 동기화</button><button class="btn primary sm" data-act="sync:save">저장</button></div>' +
    '<details class="help"><summary>travel-data 토큰 만드는 법</summary><ol>' +
    '<li>GitHub → Settings → Developer settings → <b>Fine-grained tokens</b> → Generate new token</li>' +
    '<li>Repository access: <b>Only select repositories → travel-data</b></li>' +
    '<li>Permissions → Repository permissions → <b>Contents: Read and write</b></li>' +
    '<li>만든 토큰(<code>github_pat_…</code>)을 위 칸에 붙여넣고 저장</li></ol></details></div>' +
    '<div class="set-sec"><h4>갤러리 사진 저장소 (Cloudflare R2)</h4>' +
    '<div class="field"><label>Worker 주소</label><input class="txt" id="gUrl" value="' + esc(GAL.url) + '" placeholder="https://travel-r2.아이디.workers.dev" autocomplete="off"></div>' +
    '<div class="field"><label>업로드 토큰</label><input class="txt" id="gToken" type="password" value="' + esc(GAL.token) + '" placeholder="Worker에 넣은 UPLOAD_TOKEN" autocomplete="off">' +
    '<p class="hint">비워 두면 사진은 <b>이 기기(브라우저)에만</b> 저장됩니다. 저장한 주소·토큰은 <b>비공개 <code>travel-data</code></b> 로 함께 동기화되어, GitHub 토큰이 있는 다른 기기에서는 자동으로 채워집니다. Worker 배포 방법은 <code>worker/README.md</code> 참고.</p></div>' +
    '<div style="display:flex;gap:8px"><button class="btn ghost sm" data-act="gal:test">연결 테스트</button><button class="btn primary sm" data-act="gal:save">저장</button></div>' +
    '<div class="syncstate" id="gState">' + esc(galStateText()) + '</div></div>' +
    '<div class="set-sec"><h4>구분 · 주차 옵션</h4>' +
    '<div style="font-size:12.5px;font-weight:800;color:#475569;margin-bottom:4px">구분</div><div class="optlist">' +
    ST.kinds.map(k => '<span class="opt">' + esc(k) + (['이동', '식사', '일정'].indexOf(k) < 0 ? '<button class="x" data-act="opt:del" data-type="kind" data-v="' + esc(k) + '">✕</button>' : '') + '</span>').join('') + '</div>' +
    '<div style="font-size:12.5px;font-weight:800;color:#475569;margin:12px 0 4px">주차</div>' +
    '<p class="hint" style="margin:0 0 6px">주차 빠른 선택 목록입니다. 이름을 고치거나 ✕로 지울 수 있습니다. (도보·매장앞은 처음 목록)</p>' +
    '<div id="pkOptsBox">' + parkOptsBoxHtml() + '</div></div>' +
    '<div class="set-sec"><h4>데이터</h4>' +
    '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn ghost sm" data-act="data:export">JSON 내보내기</button>' +
    '<button class="btn ghost sm" data-act="data:import">JSON 가져오기</button>' +
    '<button class="btn danger sm" data-act="data:reset">전체 초기화</button></div>' +
    '<input type="file" id="importFile" accept="application/json,.json" hidden>' +
    '<p class="hint" style="margin-top:8px">여행 ' + ST.trips.length + '개 · 마지막 동기화 ' + (SYNC.lastSync ? new Date(SYNC.lastSync).toLocaleString('ko-KR') : '없음') + '</p></div>' +
    '<div class="set-sec"><h4>👨‍👩‍👧‍👦 가족 전체 공유</h4>' +
    '<p class="hint" style="margin:0 0 8px">' + (ST.family && ST.family.key ? '가족 공유 중 — 여행 <b>' + ST.trips.length + '개</b>가 링크 하나로 보입니다.' : '링크 하나로 지난 여행부터 모두 (가족은 보기 + 준비물 체크·사진 올리기만).') + '</p>' +
    '<button class="btn ghost sm" data-act="family:open">' + (ST.family && ST.family.key ? '가족 공유 링크 보기' : '👨‍👩‍👧‍👦 가족 공유 켜기') + '</button></div>' +
    '<div class="set-sec" style="text-align:center;color:#a8b4c4;font-size:11.5px">여행 노트 · 버전 1.1 · 빌드 ' + BUILD + ' · 노현욱 님 전용</div>' +
    '</div></div></div>');
}

/* ---------------- 🔗 가족 공유 링크 모달 ---------------- */
function setShareState(cls, msg) {
  const el = $('#shareState');
  if (!el) return;
  el.className = 'syncstate' + (cls ? ' ' + cls : '');
  el.textContent = String(msg == null ? '' : msg);
}
function shareModal(t) {
  if (!t) return;
  UI.itemModal = null;
  const s = (ST.shares || {})[t.id] || null;
  const r2ok = !!String(GAL.url || '').trim();
  const lead = '가족에게는 <b>일정(메모 포함)·주차·준비물·갤러리</b>만 보입니다. <b>💰 정산(예산·집행)</b>은 공유되지 않고, 고치거나 지우는 버튼도 없습니다. 가족이 올린 사진은 같은 여행 폴더에 쌓여 내 앱에도 바로 보입니다.';
  let body;
  if (!r2ok) {
    body = '<div class="notice"><div><b>갤러리(R2)부터 연결해 주세요.</b> 공유 링크와 가족이 올린 사진은 Cloudflare R2에 저장됩니다. ⚙️ 설정에서 Worker 주소·업로드 토큰을 넣으면 여기서 링크를 만들 수 있습니다.</div></div>' +
      '<div style="display:flex;gap:8px;margin-top:12px"><button class="btn primary sm" data-act="settings:open">⚙️ 설정 열기</button></div>';
  } else if (s) {
    body = '<p class="sharelead">' + lead + '</p>' +
      '<div class="field"><label>공유 링크</label><input class="txt" id="shareLink" value="' + esc(shareLinkOf(s)) + '" readonly></div>' +
      '<div class="shareacts"><button class="btn primary sm" data-act="share:copy">📋 링크 복사</button>' +
      '<a class="btn ghost sm" href="' + esc(shareLinkOf(s)) + '" target="_blank" rel="noopener">열어 보기</a>' +
      '<button class="btn ghost sm" data-act="share:refresh">최신 내용으로 갱신</button></div>' +
      '<div class="syncstate" id="shareState">' + esc(SHARE.note || shareStateText(s)) + '</div>' +
      '<div class="shareoff"><button class="btn danger sm" data-act="share:off">공유 끄기 (링크 무효화)</button></div>';
  } else {
    body = '<p class="sharelead">' + lead + '</p>' +
      '<div class="notice blue"><div>링크를 만들면 클립보드에 복사됩니다. 카톡방에 붙여 넣기만 하면 끝.</div></div>' +
      '<div class="shareacts" style="margin-top:12px"><button class="btn primary" data-act="share:make">🔗 공유 링크 만들기</button></div>' +
      '<div class="syncstate" id="shareState"></div>';
  }
  openLayer('<div class="mask" data-mask><div class="modal" style="max-width:520px"><div class="mhead"><h3>🔗 가족 공유 링크</h3><button class="iconbtn ghost" data-act="modal:close">✕</button></div>' +
    '<div class="mbody">' + body + '</div>' +
    '<div class="mfoot"><div class="spacer"></div><button class="btn ghost" data-act="modal:close">닫기</button></div></div></div>');
  const inp = $('#shareLink');
  if (inp) setTimeout(() => { try { inp.focus(); inp.setSelectionRange(0, inp.value.length); } catch (e) { } }, 80);
}

/* ---------------- 👨‍👩‍👧‍👦 가족 전체 공유 모달 (관리자) ---------------- */
function setFamState(cls, msg) {
  const el = $('#famState');
  if (!el) return;
  el.className = 'syncstate' + (cls ? ' ' + cls : '');
  el.textContent = String(msg == null ? '' : msg);
}
function familyModal() {
  UI.itemModal = null;
  const f = ST.family && ST.family.key ? ST.family : null;
  const r2ok = !!String(GAL.url || '').trim();
  const lead = '링크 <b>하나</b>로 <b>지난 여행부터 앞으로 추가할 여행까지 전부</b> 가족에게 보입니다. 가족은 <b>일정(메모 포함)·주차·준비물·갤러리</b>를 보고, <b>준비물 체크·추가</b>와 <b>사진 올리기</b>를 함께 할 수 있습니다. <b>💰 정산(예산·집행)</b>은 보이지 않고, 여행을 고치거나 지우는 버튼도 없습니다.';
  let body;
  if (!r2ok) {
    body = '<div class="notice"><div><b>갤러리(R2)부터 연결해 주세요.</b> 가족 공유 링크와 가족이 올린 사진은 Cloudflare R2에 저장됩니다. ⚙️ 설정에서 Worker 주소·업로드 토큰을 넣으면 여기서 켤 수 있습니다.</div></div>' +
      '<div style="display:flex;gap:8px;margin-top:12px"><button class="btn primary sm" data-act="settings:open">⚙️ 설정 열기</button></div>';
  } else if (f) {
    const when = f.savedAt || f.updatedAt ? new Date(f.savedAt || f.updatedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    body = '<p class="sharelead">' + lead + '</p>' +
      '<div class="field"><label>가족 공유 링크 (이 하나만 보내면 됩니다)</label><input class="txt" id="famLink" value="' + esc(familyLinkOf(f)) + '" readonly></div>' +
      '<div class="famcount">👨‍👩‍👧‍👦 지금 공유 중인 여행 <b>' + ST.trips.length + '개</b> — 여행을 추가하거나 일정을 고치면 자동으로 최신이 됩니다.</div>' +
      '<div class="shareacts"><button class="btn primary sm" data-act="family:copy">📋 링크 복사</button>' +
      '<a class="btn ghost sm" href="' + esc(familyLinkOf(f)) + '" target="_blank" rel="noopener">열어 보기</a>' +
      '<button class="btn ghost sm" data-act="family:refresh">최신 내용으로 갱신</button></div>' +
      '<div class="syncstate" id="famState">' + esc(when ? '가족 공유 중 · ' + when + ' 갱신 · 링크를 아는 사람은 누구나 볼 수 있습니다.' : '가족 공유 중') + '</div>' +
      '<div class="shareoff"><button class="btn danger sm" data-act="family:off">가족 공유 끄기 (링크 무효화)</button></div>';
  } else {
    body = '<p class="sharelead">' + lead + '</p>' +
      '<div class="notice blue"><div>켜면 <b>24자 가족 키</b>가 만들어지고, 지금까지의 여행 <b>' + ST.trips.length + '개</b>가 모두 담깁니다. 링크는 클립보드로 바로 복사됩니다.</div></div>' +
      '<div class="shareacts" style="margin-top:12px"><button class="btn primary" data-act="family:on">👨‍👩‍👧‍👦 가족 공유 켜기</button></div>' +
      '<div class="syncstate" id="famState"></div>';
  }
  openLayer('<div class="mask" data-mask><div class="modal" style="max-width:540px"><div class="mhead"><h3>👨‍👩‍👧‍👦 가족 전체 공유</h3><button class="iconbtn ghost" data-act="modal:close">✕</button></div>' +
    '<div class="mbody">' + body + '</div>' +
    '<div class="mfoot"><div class="spacer"></div><button class="btn ghost" data-act="modal:close">닫기</button></div></div></div>');
  const inp = $('#famLink');
  if (inp) setTimeout(() => { try { inp.focus(); inp.setSelectionRange(0, inp.value.length); } catch (e) { } }, 80);
}

/* ---------------- events ---------------- */
function act(name, el, e) {
  const t = currentTrip();
  switch (name) {
    /* --- modal --- */
    case 'modal:close': closeModal(); UI.itemModal = null; UI.memoItem = null; break;
    case 'confirm:ok': { const fn = UI.confirmFn; UI.confirmFn = null; closeModal(); if (fn) fn(); break; }
    /* --- settings --- */
    case 'settings:open': settingsModal(); break;
    /* --- 👨‍👩‍👧‍👦 가족 전체 공유 --- */
    case 'family:open': familyModal(); break;
    case 'family:on': {
      setFamState('', '가족 공유를 켜는 중…');
      familyTurnOn().then(f => {
        familyModal();
        copyText(familyLinkOf(f)).then(ok => {
          toast(ok ? '가족 공유 링크를 만들었습니다 · 클립보드에 복사했어요' : '가족 공유를 켰습니다 — 링크 칸을 길게 눌러 복사해 주세요', { ms: 4400 });
        });
        if (window.TravelGallery) window.TravelGallery.refresh();
      }).catch(e => setFamState('err', '켜지 못했습니다: ' + e.message));
      break;
    }
    case 'family:refresh': {
      setFamState('', '최신 내용으로 갱신하는 중…');
      familyPush('manual').then(ok => {
        if (!ok) { setFamState('err', '갱신하지 못했습니다 — R2 설정과 네트워크를 확인해 주세요'); return; }
        const el = $('#famState');
        if (el) { el.className = 'syncstate ok'; el.textContent = '최신 내용으로 갱신했습니다 · 여행 ' + ST.trips.length + '개'; }
      });
      break;
    }
    case 'family:copy': {
      if (!ST.family) break;
      copyText(familyLinkOf(ST.family)).then(ok => toast(ok ? '가족 공유 링크를 복사했습니다' : '복사하지 못했습니다 — 링크 칸을 길게 눌러 복사해 주세요', { ms: 3600 }));
      break;
    }
    case 'family:off': {
      confirmDialog('가족 공유 끄기', '이 링크로는 더 이상 볼 수 없습니다. 가족 화면에는 “공유가 끝났습니다”가 되고, 가족이 올린 사진은 내 갤러리에 남습니다.', '가족 공유 끄기', () => {
        familyRemove().then(() => { toast('가족 공유를 꾼습니다'); familyModal(); })
          .catch(e => toast('공유를 끄지 못했습니다: ' + e.message, { ms: 4200 }));
      }, true);
      break;
    }
    /* --- 👨‍👩‍👧‍👦 가족 화면 --- */
    case 'fam:year': UI.year = Number(el.dataset.y); renderYearbar(); renderFamilyHome(); break;
    case 'fam:trip': {
      UI.view = 'trip'; UI.tripId = el.dataset.id; UI.tab = 'schedule'; UI.tabHist = []; renderAll(); famRefreshIfStale(); break;
    }
    case 'fam:home':
      UI.view = 'home'; UI.tripId = null; UI.tabHist = [];
      try { if (window.TravelGallery && window.TravelGallery.selQuit) window.TravelGallery.selQuit(); } catch (e) { }
      renderAll(); break;
    case 'fam:reload': {
      const b = document.querySelector('[data-act="fam:reload"]');
      if (b) b.classList.add('spin');
      familyLoad(false).finally(() => { if (b) b.classList.remove('spin'); });
      break;
    }
    case 'sync:header': manualSync(); break;
    case 'fam:retry': FAM.error = ''; familyLoad(false); break;
    case 'fam:install': installApp(); break;
    /* --- 🔗 가족 공유 링크 --- */
    case 'share:open': shareModal(t || currentTrip()); break;
    case 'share:make':
    case 'share:refresh': {
      const tr = t || currentTrip();
      if (!tr) break;
      const creating = !((ST.shares || {})[tr.id]);
      setShareState('', creating ? '공유 링크를 만드는 중…' : '최신 내용으로 고치는 중…');
      shareCreate(tr).then(s => {
        SHARE.note = '';
        shareModal(tr);
        if (creating) {
          copyText(shareLinkOf(s)).then(ok => {
            toast(ok ? '가족 공유 링크를 만들었습니다 · 클립보드에 복사했어요' : '링크를 만들었습니다 — 링크 칸을 길게 눌러 복사해 주세요', { ms: 4200 });
          });
        } else {
          toast('공유 내용을 최신으로 갱신했습니다');
        }
      }).catch(e => setShareState('err', (creating ? '만들지 못했습니다: ' : '갱신하지 못했습니다: ') + e.message));
      break;
    }
    case 'share:copy': {
      const s = (ST.shares || {})[t.id];
      if (!s) break;
      copyText(shareLinkOf(s)).then(ok => toast(ok ? '공유 링크를 복사했습니다' : '복사하지 못했습니다 — 링크 칸을 길게 눌러 복사해 주세요', { ms: 3600 }));
      break;
    }
    case 'share:off': {
      confirmDialog('공유 끄기', '이 링크로는 더 이상 볼 수 없습니다. 가족 화면에는 “공유가 끝났습니다”가 되고, 이미 올린 사진은 남습니다.', '공유 끄기', () => {
        shareRemove(t).then(() => { SHARE.note = ''; toast('가족 공유를 꾼습니다'); shareModal(t); })
          .catch(e => toast('공유를 끄지 못했습니다: ' + e.message, { ms: 4200 }));
      }, true);
      break;
    }
    case 'share:reload': shareLoad(true); break;
    case 'share:retry': SHARE.error = ''; shareLoad(false); break;
    case 'share:packadd': {
      if (!t) break;
      const inp = $('#packNew');
      const v = ((inp && inp.value) || '').trim();
      if (!v) break;
      const have = packNames(t);
      const add = splitPack(v).filter(n => have.indexOf(n) < 0);
      if (add.length) t.packExtra = (t.packExtra || []).concat(add);
      if (inp) inp.value = '';
      rerenderTrip();
      if (add.length) { queueSharePackSave(t); toast('준비물에 넣었습니다'); }
      break;
    }
    case 'share:pack': {
      const n = el.dataset.name;
      if (!n) break;
      if (!t) break;
      t.packCheck = t.packCheck || {};
      if (t.packCheck[n]) delete t.packCheck[n]; else t.packCheck[n] = true;
      rerenderTrip();
      queueSharePackSave(t);
      break;
    }
    case 'sync:save': {
      SYNC.url = $('#sUrl').value.trim(); SYNC.token = $('#sToken').value.trim(); SYNC.auto = $('#sAuto').checked;
      if ($('#sLedger')) { LEDGER.url = $('#sLedger').value.trim(); saveLedgerCfg(); }
      saveSyncCfg(); toast('동기화 설정을 저장했습니다'); $('#sState').textContent = syncStateText(); paintSyncDot();
      if (SYNC.token) syncPull(true); break;
    }
    case 'sync:test': {
      SYNC.url = $('#sUrl').value.trim(); SYNC.token = $('#sToken').value.trim();
      if ($('#sLedger')) { LEDGER.url = $('#sLedger').value.trim(); saveLedgerCfg(); }
      saveSyncCfg();
      const st = $('#sState'); st.className = 'syncstate'; st.textContent = '연결 확인 중…';
      syncPull(false).then(() => { st.className = 'syncstate ' + (SYNC.state === 'err' ? 'err' : 'ok'); st.textContent = SYNC.lastMsg || syncStateText(); });
      break;
    }
    case 'sync:now': { SYNC.url = $('#sUrl').value.trim(); SYNC.token = $('#sToken').value.trim(); if ($('#sLedger')) { LEDGER.url = $('#sLedger').value.trim(); saveLedgerCfg(); } saveSyncCfg(); syncPull(false); break; }
    case 'gal:save': {
      GAL.url = $('#gUrl').value.trim().replace(/\/+$/, ''); GAL.token = $('#gToken').value.trim();
      stampGalCfg();
      setGalState('ok', GAL.url ? 'R2 설정을 저장했습니다 · 다른 기기에도 자동으로 채워집니다' : 'R2 설정을 비웠습니다 · 사진은 이 기기에만 저장됩니다');
      toast(GAL.url ? '갤러리 설정을 저장했습니다' : '갤러리 설정을 비웠습니다');
      if (window.TravelGallery) window.TravelGallery.refresh();
      break;
    }
    case 'gal:test': {
      GAL.url = $('#gUrl').value.trim().replace(/\/+$/, ''); GAL.token = $('#gToken').value.trim();
      if (!GAL.url) { saveGalCfg(); setGalState('err', 'Worker 주소를 넣어 주세요'); toast('Worker 주소를 넣어 주세요'); break; }
      if (!/^https?:\/\//i.test(GAL.url)) { saveGalCfg(); setGalState('err', '주소는 https:// 로 시작해야 합니다 — 예: https://travel-r2.계정.workers.dev'); break; }
      saveGalCfg();
      setGalState('', '확인 중…');
      galTest().then(res => {
        setGalState(res.cls, res.msg);
        /* 성공한 설정만 다른 기기로 퍼뜨립니다(오타 난 토큰이 저장소로 번지지 않게) */
        if (res.ok) { stampGalCfg(); if (window.TravelGallery) window.TravelGallery.refresh(); }
        else toast(res.msg, { ms: 4200 });
      });
      break;
    }
    case 'opt:del': {
      const type = el.dataset.type, v = el.dataset.v;
      if (type === 'kind') ST.kinds = ST.kinds.filter(x => x !== v); else ST.parks = ST.parks.filter(x => x !== v);
      touch('optDel'); settingsModal(); break;
    }
    case 'park:mgr': {
      /* 주차 칩 옆 ✎ 수정·삭제 — 목록 바로 아래에서 이름을 고치고 지웁니다 */
      const box = $('#pkOptsBox');
      if (!box) break;
      box.hidden = !box.hidden;
      UI.parkMgr = !box.hidden;
      el.classList.toggle('on', !box.hidden);
      el.setAttribute('aria-expanded', box.hidden ? 'false' : 'true');
      if (!box.hidden) { box.innerHTML = parkOptsBoxHtml(); box.scrollIntoView({ block: 'nearest' }); }
      break;
    }
    case 'opt:park-add': {
      const inp = $('#pkNew'); const v = ((inp && inp.value) || '').trim();
      if (!v) { toast('옵션 이름을 적어 주세요'); break; }
      if (ST.parks.indexOf(v) >= 0) { toast('이미 있는 주차 옵션입니다'); break; }
      ST.parks.push(v); touch('parkOptAdd'); refreshParkOpts(); toast('주차 옵션을 추가했습니다 · 「' + v + '」');
      const again = $('#pkNew'); if (again) again.focus();
      break;
    }
    case 'opt:park-save': {
      const i = Number(el.dataset.i);
      const oldV = ST.parks[i] != null ? ST.parks[i] : el.dataset.v;
      const inp = $('#pkOpt' + i);
      parkOptRename(oldV, ((inp && inp.value) || '').trim());
      break;
    }
    case 'opt:park-del': {
      const i = Number(el.dataset.i);
      parkOptDelete(ST.parks[i] != null ? ST.parks[i] : el.dataset.v);
      break;
    }
    case 'data:export': {
      const blob = new Blob([JSON.stringify(exportObj(), null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = 'travel-' + todayStr() + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      toast('JSON으로 내보냈습니다'); break;
    }
    case 'data:import': { const f = $('#importFile'); if (f) f.click(); break; }
    case 'data:reset': {
      confirmDialog('전체 초기화', '이 기기의 여행 자료를 모두 지웁니다. 저장소(GitHub)의 자료는 그대로 남습니다. 계속할까요?', '지우기', () => {
        /* 안내문대로 이 기기만 지웁니다 — updatedAt 을 0 으로 두고 올리지 않아야 저장소(GitHub) 자료가 남습니다 */
        ST.trips = []; ST.years = []; ST.updatedAt = 0; saveLocal(); paintSyncDot(); UI.view = 'home'; UI.tripId = null; renderAll(); toast('초기화했습니다');
      }, true);
      break;
    }
    /* --- year / trip --- */
    case 'year:set': UI.year = Number(el.dataset.y); renderYearbar(); renderHome(); break;
    case 'year:add': {
      const ys = yearList(); const next = Math.max.apply(null, ys) + 1;
      if (ST.years.indexOf(next) < 0) ST.years.push(next);
      UI.year = next; touch('yearAdd'); renderYearbar(); renderHome(); break;
    }
    case 'trip:new': tripModal(null); break;
    case 'trip:edit': { const tr = ST.trips.find(x => x.id === el.dataset.id) || t; if (tr) tripModal(tr); break; }
    case 'trip:save': {
      const title = $('#fTitle').value.trim() || '새 여행';
      const start = $('#fStart').value, end = $('#fEnd').value || start;
      if (!start) { toast('시작일을 골라 주세요'); break; }
      const id = el.dataset.id;
      if (id) {
        const tr = ST.trips.find(x => x.id === id);
        if (tr) { tr.title = title; tr.start = start; tr.end = end < start ? start : end; tr.updated = Date.now(); }
        touch('tripEdit'); closeModal(); rerenderTrip(); toast('여행 정보를 저장했습니다');
      } else {
        const tr = createTrip(title, start, end < start ? start : end, true);
        resetLocks(); closeModal(); UI.view = 'trip'; UI.tripId = tr.id; UI.tab = 'schedule'; UI.settled = false;
        try { sessionStorage.removeItem(SS_UNLOCK); } catch (e) { }
        renderAll();
        toast('여행을 만들었습니다 · ' + dLabel(tr.start) + '~' + dLabel(tr.end) + ' 일정 자동 생성');
      }
      break;
    }
    case 'trip:del': {
      const id = el.dataset.id;
      const tr = ST.trips.find(x => x.id === id);
      if (!tr) break;
      confirmDialog('여행 삭제', '「' + esc(tr.title) + '」 여행과 일정·메모·정산을 모두 지웁니다.', '삭제', () => {
        const backup = JSON.parse(JSON.stringify(tr));
        ST.trips = ST.trips.filter(x => x.id !== id);
        touch('tripDel'); UI.view = 'home'; UI.tripId = null; renderAll();
        toast('여행을 삭제했습니다', { ms: 5000, action: { label: '실행 취소', fn: () => { ST.trips.push(backup); touch('tripUndo'); renderAll(); toast('되살렸습니다'); } } });
      }, true);
      break;
    }
    case 'trip:open': {
      resetLocks();   /* 여행을 열면 모든 탭이 잠금(보기) 상태에서 시작합니다 */
      UI.view = 'trip'; UI.tripId = el.dataset.id; UI.tab = 'schedule'; UI.tabHist = []; renderAll();
      const op = currentTrip();
      if (op) syncSharePack(op).then(ch => { if (ch) { rerenderTrip(); toast('가족이 고친 준비물을 가져왔습니다'); } });
      break;
    }
    case 'trip:back':
      resetLocks(); UI.view = 'home'; UI.tripId = null; UI.tabHist = [];
      try { if (window.TravelGallery && window.TravelGallery.selQuit) window.TravelGallery.selQuit(); } catch (e) { }
      renderAll(); break;
    /* --- tabs --- */
    case 'tab:set': {
      const changed = UI.tab !== el.dataset.tab;
      const prevTab = UI.tab;
      UI.tab = el.dataset.tab;
      /* 갤러리에 들어올 때는 장소 패널/선택을 접힌 기본으로 — 같은 탭을 다시 눌러도 그대로 둠.
         다른 탭으로 옴 때는 ☑ 선택을 정리하고, 뒤로가기가 돌아갈 수 있게 탭 이동을 기록합니다. */
      if (changed && UI.tab === 'gallery' && window.TravelGallery) window.TravelGallery.resetPanels();
      if (changed && window.TravelGallery && window.TravelGallery.selQuit) { try { window.TravelGallery.selQuit(); } catch (e) { } }
      if (changed && prevTab && prevTab !== UI.tab) {
        UI.tabHist = (UI.tabHist || []).filter(k => k !== prevTab).concat([prevTab]).slice(-8);
      }
      if (UI.tab === 'settle') bioAutoOnce = false;   /* 정산 탭에 들어올 때마다 지문 자동 시도 1회 */
      renderTripView();
      /* 💰 정산 탭을 누른 바로 그 클릭 제스처 안에서(await·setTimeout 없이) 지문 창을 띄웁니다 */
      if (UI.tab === 'settle') bioAutoTry();
      /* 탭을 바꾸면 그 탭의 첫 부분부터 보이게 — 상단 자물쇠는 화면 맨 위에 그대로 떠 있습니다 */
      if (changed) { try { window.scrollTo(0, 0); } catch (e) { } }
      if (UI.tab === 'packing' && !shareMode()) {
        const op = currentTrip();
        if (op) syncSharePack(op).then(ch => { if (ch) { rerenderTrip(); } });
      }
      break;
    }
    /* --- 🔒 상단 통합 편집 자물쇠 — 모든 탭의 편집 모드를 함께 켜고 끕니다 --- */
    case 'tab:lock': {
      if (shareMode()) { toast('가족 공유 화면에서는 편집할 수 없습니다'); break; }
      LOCK.on = !LOCK.on;
      renderTripView();
      if (LOCK.on && UI.tab === 'settle' && !UI.settled) {
        /* 정산은 보안 잠금이 따로 — 편집을 켜려 할 때 지문·비밀번호로 먼저 엽니다 */
        toast('🔓 편집 모드 — 정산은 지문·비밀번호로 열어야 고칠 수 있습니다', { ms: 3200 });
        if (BIO.credId) bioUnlock(false);
        break;
      }
      if (UI.tab === 'settle' && !UI.settled) { toast('🔒 편집 잠금 — 정산 화면 자체는 그대로입니다', { ms: 2400 }); break; }
      toast(LOCK.on ? '🔓 편집 모드 — 일정·주차·준비물·갤러리·정산을 함께 고칠 수 있습니다' : '🔒 편집 잠금 — 모든 탭이 보기 상태입니다', { ms: LOCK.on ? 3200 : 2400 });
      break;
    }
    /* --- items --- */
    case 'item:new': { if (tabLocked()) { lockToast(); break; } itemModal(t, null, { date: el.dataset.date, slot: el.dataset.slot }); break; }
    case 'item:edit': {
      if (tabLocked()) { lockToast(); break; }
      const it = findItem(t, el.dataset.id);
      if (!it) break;
      if (isExp(it)) expenseModal(t, it);
      else itemModal(t, it, null, UI.tab === 'settle');
      break;
    }
    /* --- 정산 탭: 결제건 추가·저장·삭제 / 일정 항목의 실행 금액만 비우기 --- */
    case 'exp:new': { if (tabLocked('settle')) { lockToast('settle'); break; } expenseModal(t, null, { date: expDefaultDate(t), slot: slotNow() }); break; }
    /* --- 💳 가계부(Finance)에서 여행 기간 결제 가져오기 --- */
    case 'ledger:open': { if (tabLocked('settle')) { lockToast('settle'); break; } ledgerModal(t); break; }
    case 'ledger:add': { ledgerAdd(); break; }
    case 'exp:save': saveExpenseModal(); break;
    case 'exp:del': {
      const id = el.dataset.id, tr = t;
      confirmDialog('결제 삭제', '이 결제 줄을 정산에서 지웁니다. (일정 탭의 일정은 그대로입니다)', '삭제', () => {
        const res = removeItem(tr, id);
        UI.itemModal = null; closeModal(); rerenderTrip();
        if (res) toast('삭제했습니다', { ms: 5000, action: { label: '실행 취소', fn: () => { tr.items.splice(res.idx, 0, res.item); touch('expUndo'); rerenderTrip(); toast('되살렸습니다'); } } });
      }, true);
      break;
    }
    case 'item:clearspend': {
      const it2 = findItem(t, el.dataset.id);
      if (!it2) break;
      const tr = t, before = it2.spend;
      it2.spend = ''; it2.updated = Date.now(); tr.updated = Date.now();
      UI.itemModal = null; closeModal(); touch('clearSpend'); rerenderTrip();
      toast('실행 금액을 비웠습니다 (일정은 그대로)', { ms: 5000, action: { label: '실행 취소', fn: () => { it2.spend = before; tr.updated = Date.now(); touch('clearSpendUndo'); rerenderTrip(); } } });
      break;
    }
    case 'item:save': saveItemModal(); break;
    case 'item:del': {
      if (shareMode()) { toast('가족 공유 화면에서는 지울 수 없습니다'); break; }
      const id = el.dataset.id, tr = t;
      confirmDialog('항목 삭제', '이 항목을 모든 탭(일정·주차·준비물·정산)에서 지웁니다.', '삭제', () => {
        const res = removeItem(tr, id);
        UI.itemModal = null; closeModal(); rerenderTrip();
        if (res) toast('삭제했습니다', { ms: 5000, action: { label: '실행 취소', fn: () => { tr.items.splice(res.idx, 0, res.item); touch('itemUndo'); rerenderTrip(); toast('되살렸습니다'); } } });
      }, true);
      break;
    }
    case 'item:up': { if (moveItem(t, el.dataset.id, -1)) { rerenderTrip(); const it2 = findItem(t, el.dataset.id); if (UI.itemModal && it2) itemModal(t, it2); } break; }
    case 'item:down': { if (moveItem(t, el.dataset.id, 1)) { rerenderTrip(); const it2 = findItem(t, el.dataset.id); if (UI.itemModal && it2) itemModal(t, it2); } break; }
    /* --- pick / add options in modal --- */
    case 'pick:slot': { UI.itemModal.slot = el.dataset.v; $$('#iSlot .sg').forEach(b => b.classList.toggle('on', b.dataset.v === el.dataset.v)); break; }
    /* 같은 아이콘을 다시 누르면 해제 — 아무 이동수단도 고르지 않은 상태로 돌아갑니다 */
    case 'pick:moveby': {
      const v = el.dataset.v; if (!MOVEBY.some(m => m.v === v)) break;
      UI.itemModal.moveBy = (UI.itemModal.moveBy === v) ? '' : v;
      syncMoveSeg();
      break;
    }
    case 'pick:moveby-none': { UI.itemModal.moveBy = ''; syncMoveSeg(); break; }
    case 'pick:kind': {
      const v = el.dataset.v; UI.itemModal.kind = v; UI.itemModal.kindAuto = false;
      $$('#iKind .sg').forEach(b => { if (b.dataset.v != null) b.classList.toggle('on', b.dataset.v === v); });
      break;
    }
    case 'pick:park': {
      const v = el.dataset.v;
      UI.itemModal.park = v;
      const inp = $('#iPark'); if (inp) inp.value = v;
      $$('#iParkChips .sg').forEach(b => { if (b.dataset.act === 'pick:park') b.classList.toggle('on', (b.dataset.v || '') === v); });
      break;
    }
    case 'add:kind': { $('#kindAdd').hidden = false; const i = $('#newKind'); if (i) i.focus(); break; }
    case 'add:kind-save': {
      const v = ($('#newKind').value || '').trim();
      if (!v) break;
      if (ST.kinds.indexOf(v) < 0) ST.kinds.push(v);
      UI.itemModal.kind = v; touch('addKind');
      $('#kindAdd').hidden = true; $('#newKind').value = '';
      const box = document.querySelector('#iKind');
      const html = ST.kinds.map(k => '<button type="button" class="sg' + (k === v ? ' on' : '') + '" data-act="pick:kind" data-v="' + esc(k) + '">' + esc(k) + '</button>').join('') + '<button type="button" class="sg add" data-act="add:kind">＋ 새 구분</button>';
      if (box) box.innerHTML = html;
      break;
    }
    case 'add:park': { $('#parkAdd').hidden = false; const i = $('#newPark'); if (i) i.focus(); break; }
    case 'add:park-save': {
      const v = ($('#newPark').value || '').trim();
      if (!v) break;
      if (ST.parks.indexOf(v) < 0) ST.parks.push(v);
      UI.itemModal.park = v; touch('addPark');
      $('#parkAdd').hidden = true; $('#newPark').value = '';
      const pin = $('#iPark'); if (pin) pin.value = v;
      refreshParkOpts();
      break;
    }
    case 'money:eq': {
      const it = findItem(t, el.dataset.id), f = el.dataset.f;
      if (!it) break;
      const inp = document.querySelector('[data-money="' + it.id + '"][data-f="' + f + '"]');
      if (!inp) break;
      const cur = moneyVal(inp.value);
      inp.value = '=' + (cur != null && !isNaN(cur) ? cur : '') + '+';
      inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length);
      break;
    }
    case 'bio:open': { bioUnlock(false); break; }
    case 'bio:register': { bioRegister(); break; }
    case 'bio:forget': { bioForget(); break; }
    case 'money:eq2': {
      const inp = document.getElementById(el.dataset.f);
      const cur = moneyVal(inp.value);
      inp.value = '=' + (cur != null && !isNaN(cur) ? cur : '') + '+';
      inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length);
      break;
    }
    /* --- packing --- */
    case 'pack:toggle': {
      /* 준비물 체크는 잠금 상태에서도 저장·동기화됩니다 — 추가·빼기만 편집 모드 */
      const n = el.dataset.name;
      t.packCheck = t.packCheck || {};
      if (t.packCheck[n]) delete t.packCheck[n]; else t.packCheck[n] = true;
      touch('packToggle'); rerenderTrip();
      break;
    }
    case 'pack:add': {
      if (tabLocked('packing')) { lockToast('packing'); break; }
      const inp = $('#packNew'); const v = (inp.value || '').trim();
      if (!v) break;
      splitPack(v).forEach(n => { if (packNames(t).indexOf(n) < 0) t.packExtra.push(n); });
      inp.value = ''; touch('packAdd'); rerenderTrip(); toast('준비물에 넣었습니다');
      break;
    }
    case 'pack:del': {
      if (tabLocked('packing')) { lockToast('packing'); break; }
      const n = el.dataset.name;
      confirmDialog('준비물 빼기', '「' + esc(n) + '」 을(를) 이 여행의 준비물 목록에서 뺍니다.', '빼기', () => {
        t.items.forEach(i => { i.pack = (i.pack || []).filter(x => x !== n); });
        t.packExtra = (t.packExtra || []).filter(x => x !== n);
        if (t.packCheck) delete t.packCheck[n];
        touch('packDel'); rerenderTrip(); toast('뺐습니다');
      }, true);
      break;
    }
    /* --- settle --- */
    case 'settle:lock': {
      UI.settled = false; bioAutoOnce = false;
      UI.settleSel = { trip: '', ids: {} };   /* 잠그면 체크 선택도 함께 지웁니다 */
      try { sessionStorage.removeItem(SS_UNLOCK); } catch (e) { }
      renderTripView();
      break;
    }
    /* 잠금을 풀었을 때만 — 체크 상자 전체 선택/해제 (아이콘 하나) */
    case 'settle:all': {
      if (tabLocked('settle')) { lockToast('settle'); break; }
      if (!t) break;
      const ids = settleSelIds(t);
      const allOn = t.items.length > 0 && Object.keys(ids).length === t.items.length;
      UI.settleSel.ids = {};
      if (!allOn) t.items.forEach(it2 => { UI.settleSel.ids[it2.id] = true; });
      paintSettleSel();
      break;
    }
    /* 상단 고정 바로가기 — 날짜 패널·통계로 바로 이동 */
    case 'settle:jump': { settleJump(el.dataset.jump); break; }
    /* 📝 집행내역 메모 — 정산 탭에서만 */
    case 'settle:memo': {
      if (tabLocked('settle')) { lockToast('settle'); break; }
      const it2 = findItem(t, el.dataset.id);
      if (it2) settleMemoModal(t, it2);
      break;
    }
    case 'settle:memo-save': { saveSettleMemo(); break; }
    case 'settle:memo-clear': {
      const ta = $('#smText'); if (ta) ta.value = '';
      saveSettleMemo();
      break;
    }
    /* --- map: 주차 탭의 📍 지도는 링크(a)가 네이버 지도를 바로 엽니다 --- */
    /* --- gallery: gallery.js 가 자체 처리 --- */
    default: break;
  }
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;   /* 배경(마스크)을 잘못 눌러도 편집 창이 닫히지 않습니다 — ✕·취소·저장으로만 닫힘 */
  const name = el.dataset.act;
  /* 💰 정산 체크 상자는 자기 일(체크)만 하고, 항목 편집 창은 열지 않습니다 */
  if (e.target.closest('.sck, input[data-settleck]')) return;
  if (name === 'pack:del') e.stopPropagation();
  /* 항목 행·카드 어디를 눌러도 편집 창이 열리되, 안쪽의 주차장 이름·주차요금 입력과
     📍 지도 링크·준비물 체크칩·드래그 손잡이는 각자 하던 대로 동작하게 통과시킵니다 */
  if (name === 'item:edit' && el.matches('tr, .mrow, .mpk') &&
      e.target.closest('input, textarea, select, a, button, label, .pchip, .colgrip')) return;
  act(name, el, e);
});
document.addEventListener('submit', e => {
  const f = e.target;
  if (f.dataset && f.dataset.act === 'settle:form') {
    e.preventDefault();
    const pin = ($('#pin') && $('#pin').value) || '';
    if (pin === SETTLE_PW) {
      unlockSettle('정산을 열었습니다');
    } else {
      const box = $('#lockBox'); if (box) { box.classList.add('shake'); setTimeout(() => box.classList.remove('shake'), 400); }
      const inp = $('#pin'); if (inp) { inp.value = ''; inp.focus(); }
      toast('비밀번호가 맞지 않습니다');
    }
  }
});
document.addEventListener('change', e => {
  const el = e.target;
  /* 💰 정산 체크 상자 — 고른 항목만 상단 줄에 예산·집행·차액으로 합산합니다 */
  if (el.dataset && el.dataset.settleck != null) {
    const tr = currentTrip(), it = tr && findItem(tr, el.dataset.settleck);
    if (!it) return;
    const ids = settleSelIds(tr);
    if (el.checked) ids[it.id] = true; else delete ids[it.id];
    paintSettleSel();
    return;
  }
  /* 💳 가계부 가져오기 — 고르기·구분·조회 기간 */
  if (el.dataset && el.dataset.ledgerpick != null) {
    const r = (LEDGER.rows || []).find(x => x.id === el.dataset.ledgerpick);
    if (r) { r.pick = !!el.checked; ledgerCount(); }
    return;
  }
  if (el.dataset && el.dataset.ledgerkind != null) {
    const r = (LEDGER.rows || []).find(x => x.id === el.dataset.ledgerkind);
    if (r) r.kind = el.value;
    return;
  }
  if (el.id === 'lgFrom' || el.id === 'lgTo') { ledgerLoad(false); return; }
  if (el.dataset && el.dataset.money != null) {
    const tr = currentTrip(), it = tr && findItem(tr, el.dataset.money);
    if (it) { it[el.dataset.f] = el.value.trim(); tr.updated = Date.now(); touch('money'); rerenderTrip(); }
    return;
  }
  /* 정산 탭 구분 칸 — 바로 바꾸면 통계·차액도 그 자리에서 다시 그립니다 */
  if (el.dataset && el.dataset.kindsel) {
    const tr = currentTrip(), it = tr && findItem(tr, el.dataset.kindsel);
    if (it) {
      it.kind = el.value; it.updated = Date.now(); tr.updated = Date.now();
      touch('kindChange'); rerenderTrip();
      toast('구분을 「' + el.value + '」로 바꿨습니다');
    }
    return;
  }
  if (el.id === 'importFile' && el.files && el.files[0]) {
    const fr = new FileReader();
    fr.onload = () => {
      try {
        const o = JSON.parse(String(fr.result));
        confirmDialog('JSON 가져오기', '이 파일의 여행 ' + ((o.trips || []).length) + '개로 이 기기 자료를 바꿉니다.', '가져오기', () => {
          applyState(o); ST.updatedAt = Date.now(); saveLocal(); schedulePush(); closeModal(); UI.view = 'home'; renderAll(); toast('가져왔습니다');
        });
      } catch (er) { toast('JSON 파일을 읽지 못했습니다'); }
    };
    fr.readAsText(el.files[0]);
  }
});
document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset && el.dataset.park != null) {
    /* 주차 탭에서 주차장 이름을 치는 동안 — 저장은 0.5초 모아서, 지도 링크는 바로 따라갑니다 */
    const it = findItem(currentTrip(), el.dataset.park);
    if (it) { it.park = el.value; clearTimeout(el._t); el._t = setTimeout(() => touch('parkChange'), 500); }
    const box = el.closest('.parkedit') || el.closest('.mpk-f');
    const go = box && box.querySelector('a.parkgo');
    if (go && it) { go.href = mapHref(it); go.classList.toggle('on', !!String(it.park || '').trim()); }
    return;
  }
  if (el.dataset && el.dataset.memo != null) {
    const it = findItem(currentTrip(), el.dataset.memo);
    if (it) { it.memo = el.value; clearTimeout(el._t); el._t = setTimeout(() => touch('memo'), 500); }
    return;
  }
  /* 결제 추가 — 가맹점 이름을 치는 동안 구분을 알아서 골라 둡니다 (직접 고르면 그대로 둡니다) */
  if (el.id === 'iTitle' && UI.itemModal && UI.itemModal.exp && UI.itemModal.kindAuto) {
    const g = guessKind(el.value);
    if (g !== UI.itemModal.kind) {
      UI.itemModal.kind = g;
      $$('#iKind .sg').forEach(b => { if (b.dataset.v != null) b.classList.toggle('on', b.dataset.v === g); });
    }
    return;
  }
  if (el.dataset && el.dataset.pack != null) {
    /* 준비물 칸 — 콤마로 구분해 적은 대로 그 항목의 준비물을 바꿉니다(0.5초 모아서 저장) */
    const it = findItem(currentTrip(), el.dataset.pack);
    if (it) { it.pack = splitPack(el.value); clearTimeout(el._t); el._t = setTimeout(() => touch('packEdit'), 500); }
  }
});
/* ---------------- 표 칸 너비 — 머리글 경계를 끌어서 조절 ---------------- */
let gripDrag = null;
function gripEnd(save) {
  if (!gripDrag) return;
  const d = gripDrag; gripDrag = null;
  document.body.classList.remove('colresizing');
  if (!save) return;
  const obj = {};
  d.cells.forEach(c => {
    const k = c.dataset && c.dataset.key;
    if (k) obj[k] = Math.round(c.getBoundingClientRect().width);
  });
  colwSet(d.variant, obj);
}
document.addEventListener('pointerdown', e => {
  const g = e.target.closest ? e.target.closest('.colgrip') : null;
  if (!g || !pcTable() || !editMode()) return;
  const th = g.closest('th');
  if (!th) return;
  const cells = Array.from(th.parentNode.cells);
  const i = cells.indexOf(th), j = i + 1;
  if (i < 0 || j >= cells.length) return;
  /* 지금 보이는 폭을 고정폭으로 바꿔 두고, 양옆 두 칸끼리 폭을 주고받습니다 */
  const w = cells.map(c => c.getBoundingClientRect().width);
  cells.forEach((c, k) => { c.style.width = Math.round(w[k]) + 'px'; });
  gripDrag = { variant: g.dataset.grip, cells: cells, i: i, j: j, x0: e.clientX, wL: w[i], wR: w[j] };
  document.body.classList.add('colresizing');
  e.preventDefault();
});
document.addEventListener('pointermove', e => {
  if (!gripDrag) return;
  const d = gripDrag, total = d.wL + d.wR, min = 44;
  const wl = Math.min(Math.max(d.wL + (e.clientX - d.x0), min), total - min);
  d.cells[d.i].style.width = Math.round(wl) + 'px';
  d.cells[d.j].style.width = Math.round(total - wl) + 'px';
  e.preventDefault();
});
document.addEventListener('pointerup', () => gripEnd(true));
document.addEventListener('pointercancel', () => gripEnd(true));

/* ---------------- 일정 행을 끌어서 순서 바꾸기 (마우스·터치) ----------------
   편집 모드(🔓)에서만 동작합니다. 손잡이(⠿)를 끌면 떨어뜨릴 자리에 줄이 그어지고,
   놓는 순간 순서가 저장·동기화됩니다(5초 실행 취소). 다른 날·오전/오후로도 옮길 수 있습니다. */
let RDRAG = null, RDRAG_DONE = 0;
function rdropClear() {
  Array.prototype.forEach.call(document.querySelectorAll('.drop-before,.drop-after'), el => el.classList.remove('drop-before', 'drop-after'));
}
/* 순서 옮기기 — 같은 날·오전/오후 안은 물론, 다른 날/오전·오후로도 옮깁니다.
   옮기기 전 상태를 돌려주므로 5초 안에 「실행 취소」로 되돌릴 수 있습니다. */
function reorderItems(t, id, targetId, after) {
  const it = findItem(t, id), tg = findItem(t, targetId);
  if (!it || !tg || it === tg) return null;
  const before = t.items.map(x => ({ id: x.id, date: x.date, slot: x.slot }));
  const from = it.date + '|' + it.slot;
  t.items = t.items.filter(x => x !== it);
  it.date = tg.date; it.slot = tg.slot;
  let idx = t.items.indexOf(tg);
  if (after) idx += 1;
  t.items.splice(idx, 0, it);
  it.updated = Date.now(); t.updated = Date.now();
  touch('reorderItems');
  return { before: before, moved: (it.date + '|' + it.slot) !== from };
}
document.addEventListener('pointerdown', e => {
  const h = e.target.closest ? e.target.closest('[data-drag]') : null;
  if (!h || !editMode() || UI.tab !== 'schedule') return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const row = h.closest('[data-id]');
  if (!row) return;
  RDRAG = { id: h.dataset.drag, row: row, x0: e.clientX, y0: e.clientY, moved: false, target: null, after: false };
  try { h.setPointerCapture(e.pointerId); } catch (er) { }
  e.preventDefault();
});
document.addEventListener('pointermove', e => {
  if (!RDRAG) return;
  const d = RDRAG;
  if (!d.moved) {
    if (Math.abs(e.clientY - d.y0) < 5 && Math.abs(e.clientX - d.x0) < 5) return;
    d.moved = true;
    document.body.classList.add('rowdragging');
    d.row.classList.add('dragging');
  }
  e.preventDefault();
  rdropClear();
  d.target = null;
  const under = document.elementFromPoint(e.clientX, e.clientY);
  const tr = under && under.closest ? under.closest('[data-id]') : null;
  if (tr && tr !== d.row && tr.dataset.id) {
    const r = tr.getBoundingClientRect();
    d.after = e.clientY > r.top + r.height / 2;
    tr.classList.add(d.after ? 'drop-after' : 'drop-before');
    d.target = tr.dataset.id;
  }
  /* 화면 위·아래 끝에 닿으면 조금씩 스크롤합니다 */
  if (e.clientY < 78) window.scrollBy(0, -14);
  else if (e.clientY > window.innerHeight - 78) window.scrollBy(0, 14);
});
document.addEventListener('pointerup', () => {
  if (!RDRAG) return;
  const d = RDRAG; RDRAG = null;
  document.body.classList.remove('rowdragging');
  rdropClear();
  if (d.row) d.row.classList.remove('dragging');
  if (!d.moved) return;                       /* 손잡이를 그냥 눌렀을 뿐이면 아무 것도 하지 않습니다 */
  RDRAG_DONE = Date.now();
  if (!d.target) return;
  const t = currentTrip(); if (!t) return;
  const res = reorderItems(t, d.id, d.target, d.after);
  if (!res) return;
  rerenderTrip();
  const it = findItem(t, d.id);
  toast(res.moved && it ? '「' + it.title + '」을 ' + dLabel(it.date) + ' ' + it.slot + '로 옮겼습니다' : '순서를 바꿨습니다', {
    ms: 5000, action: {
      label: '실행 취소', fn: () => {
        const map = {}; t.items.forEach(x => map[x.id] = x);
        t.items = res.before.map(b => { const x = map[b.id]; if (x) { x.date = b.date; x.slot = b.slot; } return x; }).filter(Boolean);
        t.updated = Date.now(); touch('reorderUndo'); rerenderTrip(); toast('되살렸습니다');
      }
    }
  });
});
document.addEventListener('pointercancel', () => {
  if (!RDRAG) return;
  const d = RDRAG; RDRAG = null;
  document.body.classList.remove('rowdragging');
  rdropClear();
  if (d.row) d.row.classList.remove('dragging');
});
/* 끌어서 놓은 직후의 클릭이 편집 창을 열지 않게, 손잡이 클릭도 통과시키지 않습니다 */
document.addEventListener('click', e => {
  const g = e.target.closest ? e.target.closest('[data-drag]') : null;
  if (!g && Date.now() - RDRAG_DONE > 320) return;
  e.preventDefault(); e.stopPropagation();
}, true);
document.addEventListener('dblclick', e => {
  const g = e.target.closest ? e.target.closest('.colgrip') : null;
  if (!g || !editMode()) return;
  e.preventDefault();
  colwSet(g.dataset.grip, null);
  gripEnd(false);
  if (UI.view === 'trip') renderTripView();
  toast('칸 너비를 처음 폭으로 되돌렸습니다');
});

document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.id === 'packNew') { e.preventDefault(); act(shareMode() ? 'share:packadd' : 'pack:add', e.target); }
  if (e.key === 'Enter' && e.target.id === 'newKind') { e.preventDefault(); act('add:kind-save', e.target); }
  if (e.key === 'Enter' && e.target.id === 'newPark') { e.preventDefault(); act('add:park-save', e.target); }
  if (e.key === 'Enter' && e.target.id === 'pkNew') { e.preventDefault(); act('opt:park-add', e.target); }
  if (e.key === 'Enter' && e.target.dataset && e.target.dataset.pack != null) { e.preventDefault(); e.target.blur(); }
  if (e.key === 'Enter' && e.target.id && /^pkOpt\d+$/.test(e.target.id)) {
    e.preventDefault();
    const i = e.target.id.replace('pkOpt', '');
    const btn = document.querySelector('[data-act="opt:park-save"][data-i="' + i + '"]');
    if (btn) act('opt:park-save', btn);
  }
  if (e.key === 'Escape') closeModal();
});

/* ---------------- 🔗 가족 공유 모드 (링크로 열었을 때) ---------------- */
function initShare() {
  let q = null;
  try { q = new URLSearchParams(location.search); } catch (e) { q = null; }
  const sid = (q && (q.get('share') || '')).trim();
  if (!sid) return false;
  SHARE.fromLink = true;
  document.title = '여행 · 가족 공유';
  if (!SHARE_ID_RE.test(sid)) { SHARE.error = '링크 주소가 올바르지 않습니다. 공유 링크를 다시 받아 주세요.'; return true; }
  SHARE.id = sid;
  const w = (q.get('w') || '').trim().replace(/\/+$/, '');
  SHARE.worker = w;
  if (!/^https?:\/\//i.test(w)) SHARE.error = '공유 링크에 사진 서버 주소가 없습니다. 여행을 만든 분께 새 링크를 받아 주세요.';
  return true;
}
function shareShell(inner) {
  $('#topbar').innerHTML = '<div class="appbar"><div class="brand">🔗 <b>가족 공유</b></div></div>';
  const yb = $('#yearbar'); yb.innerHTML = ''; yb.style.display = 'none';
  const tb = $('#tabbar'); if (tb) tb.innerHTML = '';
  $('#view').innerHTML = inner;
}
function shareSkeleton() {
  shareShell('<div class="empty" style="margin-top:44px"><span class="big">🔗</span><p>공유된 여행을 불러오는 중…</p></div>');
}
function shareError(msg) {
  shareShell('<div class="empty" style="margin-top:44px"><span class="big">🔗</span><p>' + esc(msg) + '</p>' +
    '<button class="btn primary" data-act="share:retry">다시 시도</button></div>');
}
/* 공유받은 스냅샷 → 화면용 여행 (예산·집행은 있어도 버립니다) */
function shareTripFrom(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const o = Object.assign({}, raw);
  o.items = (Array.isArray(raw.items) ? raw.items : []).map(i => ({
    id: i.id, date: i.date, slot: i.slot, kind: i.kind, title: i.title,
    memo: i.memo || '', moveTime: i.moveTime || '', moveBy: moveByOf(i), park: i.park || '', parkFee: i.parkFee == null ? '' : String(i.parkFee), pack: Array.isArray(i.pack) ? i.pack : [],
  }));
  delete o.budget; delete o.spend; delete o.share; delete o.r2;
  const trip = normTrip(o);
  /* 손님 화면에는 예산·집행 칸 자체가 없게 — 값이 비어 있어도 키를 남기지 않습니다 */
  if (trip) (trip.items || []).forEach(i => { delete i.budget; delete i.spend; });
  return trip;
}
async function shareLoad(silent) {
  if (!SHARE.worker) { shareError(SHARE.error || '공유 링크가 올바르지 않습니다.'); return; }
  if (!silent) shareSkeleton();
  try {
    const r = await fetch(SHARE.worker + '/share/' + encodeURIComponent(SHARE.id), { cache: 'no-store' });
    let j = null; try { j = await r.json(); } catch (e) { j = null; }
    if (r.status === 404) { shareError('공유가 끝났거나 없는 링크입니다. 여행을 만든 분께 새 링크를 받아 주세요.'); return; }
    if (!r.ok || !j || j.ok !== true || !j.trip) throw new Error((j && j.error) || ('HTTP ' + r.status));
    const trip = shareTripFrom(j.trip);
    if (!trip) throw new Error('공유된 여행 형식이 올바르지 않습니다');
    SHARE.updatedAt = Number(j.updatedAt) || 0;
    ST.trips = [trip];
    ST.years = []; ST.updatedAt = 0;
    SHARE.packingUpdatedAt = Number(j.packingUpdatedAt) || 0;
    UI.view = 'trip'; UI.tripId = trip.id;
    if (TABS.filter(([k]) => k !== 'settle').map(([k]) => k).indexOf(UI.tab) < 0) UI.tab = 'schedule';
    renderAll();
    if (window.TravelGallery) window.TravelGallery.refresh();
    if (silent) toast('최신 내용으로 새로 고쳤습니다');
  } catch (e) {
    if (silent) toast('새로 고치지 못했습니다: ' + e.message, { ms: 3600 });
    else shareError('공유된 여행을 불러오지 못했습니다: ' + e.message + ' — 잠시 뒤 다시 시도해 주세요.');
  }
}

/* ---------------- 👨‍👩‍👧‍👦 가족 전체 공유 모드 (가족 링크로 열었을 때) ---------------- */
function parseFamilyLink() {
  let q = null;
  try { q = new URLSearchParams(location.search); } catch (e) { q = null; }
  const k = (q && (q.get('family') || '')).trim();
  if (!k) return null;
  return { key: k, w: (q.get('w') || '').trim().replace(/\/+$/, '') };
}
/* 홈 화면 아이콘으로 열어도 가족 모드가 유지되도록 — 기기에 가족 모드를 기억해 둡니다 */
function savedFamily() {
  try {
    const o = JSON.parse(localStorage.getItem(LS_FAMILY) || 'null');
    if (o && FAMILY_KEY_RE.test(String(o.key || ''))) return { key: String(o.key), w: String(o.w || '').replace(/\/+$/, '') };
  } catch (e) { }
  return null;
}
function setupFamilyPwa() {
  try { const l = document.querySelector('link[rel="manifest"]'); if (l) l.href = './manifest.family.webmanifest'; } catch (e) { }
}
function enterFamily(key, w) {
  FAM.key = String(key || '');
  FAM.worker = String(w || '').replace(/\/+$/, '');
  document.title = '여행 · 가족';
  if (!FAMILY_KEY_RE.test(FAM.key)) { FAM.error = '가족 링크 주소가 올바르지 않습니다. 링크를 다시 받아 주세요.'; familyError(FAM.error); return; }
  if (!/^https?:\/\//i.test(FAM.worker)) { FAM.error = '가족 링크에 사진 서버 주소가 없습니다. 여행을 만든 분께 새 링크를 받아 주세요.'; familyError(FAM.error); return; }
  try { localStorage.setItem(LS_FAMILY, JSON.stringify({ key: FAM.key, w: FAM.worker, at: Date.now() })); } catch (e) { }
  setupFamilyPwa();
  familyLoad(false);
}
function familyShell(inner) {
  $('#topbar').innerHTML = '<div class="appbar fam"><div class="brand">👨‍👩‍👧‍👦 <b>가족 여행</b></div><div class="spacer"></div>' + installBtnHtml() + '</div>';
  paintInstallBtn();
  const yb = $('#yearbar'); yb.innerHTML = ''; yb.style.display = 'none';
  const tb = $('#tabbar'); if (tb) tb.innerHTML = '';
  $('#view').innerHTML = inner;
}
function familySkeleton() {
  familyShell('<div class="empty" style="margin-top:44px"><span class="big">👨‍👩‍👧‍👦</span><p>가족 여행을 불러오는 중…</p></div>');
}
function familyError(msg) {
  familyShell('<div class="empty" style="margin-top:44px"><span class="big">👨‍👩‍👧‍👦</span><p>' + esc(msg) + '</p>' +
    '<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap"><button class="btn primary" data-act="fam:retry">다시 시도</button></div></div>');
}
async function familyLoad(silent, quiet) {
  if (!FAM.key) return;
  if (!silent) familySkeleton();
  try {
    const r = await fetch(familyBase() + '/family/' + encodeURIComponent(FAM.key), { cache: 'no-store' });
    let j = null; try { j = await r.json(); } catch (e) { j = null; }
    if (r.status === 404) { familyError('가족 공유가 끝났거나 없는 링크입니다. 여행을 만든 분께 새 링크를 받아 주세요.'); return; }
    if (!r.ok || !j || j.ok !== true) throw new Error((j && j.error) || ('HTTP ' + r.status));
    const trips = (Array.isArray(j.trips) ? j.trips : []).map(shareTripFrom).filter(Boolean);
    ST.trips = trips; ST.years = []; ST.updatedAt = 0; ST.shares = {}; ST.r2 = null; ST.family = null;
    FAM.updatedAt = Number(j.updatedAt) || 0;
    FAM.packingUpdatedAt = Number(j.packingUpdatedAt) || 0;
    FAM.fetchedAt = Date.now();
    FAM.loading = false;
    if (!currentTrip()) { UI.view = 'home'; UI.tripId = null; }
    const keep = UI.tab;
    if (TABS.filter(([k]) => k !== 'settle').map(([k]) => k).indexOf(keep) < 0) UI.tab = 'schedule';
    renderAll();
    if (window.TravelGallery) window.TravelGallery.refresh();
    if (silent && !quiet) toast('최신 내용으로 새로 고쳤습니다');
  } catch (e) {
    if (silent && !quiet) toast('새로 고치지 못했습니다: ' + e.message, { ms: 3600 });
    else familyError('가족 여행을 불러오지 못했습니다: ' + e.message + ' — 잔시 뒤 다시 시도해 주세요.');
  }
}
/* 여행을 열 때 오래된 자료면 조용히 한 번 더 받아 옵니다 */
function famRefreshIfStale() {
  if (!familyMode()) return;
  if (Date.now() - (FAM.fetchedAt || 0) < 15000) return;
  familyLoad(true).catch(() => { });
}

/* ---------------- boot ---------------- */
function onResize() {
  const wasMobile = UI.mobile;
  UI.mobile = window.innerWidth < 820;
  if (wasMobile !== UI.mobile && UI.view === 'trip') renderTripView();
}
function boot() {
  UI.mobile = window.innerWidth < 820;
  window.addEventListener('resize', onResize);
  /* 새로고침 없이도 다른 기기·가족 화면의 최신 내용이 들어오게 —
     화면으로 돌아올 때 + 1분마다 조용히 확인합니다(편집 창·입력 중에는 건너뜀) */
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('focus', () => { if (!document.hidden) autoSyncTick(); });
  setInterval(autoSyncTick, 60000);
  initInstall();
  /* 📱 폰 뒤로가기 — #layer(뷰어·시트·모달)가 바뀔 때마다 history 항목 수를 맞춥니다 */
  try {
    const L = $('#layer');
    if (L && window.MutationObserver) new MutationObserver(() => histSyncSoon()).observe(L, { childList: true, subtree: true });
  } catch (e) { }
  histSyncSoon();
  const famLink = parseFamilyLink();
  bioLoad();
  loadLocal();
  if (initShare()) {
    if (SHARE.error) shareError(SHARE.error); else shareLoad(false);
    return;
  }
  /* ① 가족 링크로 열었을 때  ② 홈 화면 아이콘으로 열어 가족 모드가 기억되어 있을 때(관리자 토큰 없는 기기) */
  if (famLink) { enterFamily(famLink.key, famLink.w); return; }
  if (!SYNC.token) {
    const sf = savedFamily();
    if (sf) { enterFamily(sf.key, sf.w); return; }
  }
  if (!UI.year) UI.year = new Date().getFullYear();
  renderAll();
  if (SYNC.url && SYNC.token && SYNC.auto) syncPull(true);
  else paintSyncDot();
  if (window.TravelGallery) window.TravelGallery.init();
  /* 앱을 열 때 가족이 그사이 고친 준비물을 한 번 가져옵니다 */
  if (ST.family && ST.family.key && familyBase()) {
    setTimeout(() => {
      familyPull().then(r => {
        if (r && r.changed) { renderAll(); toast('가족이 고친 준비물을 가져왔습니다', { ms: 3800 }); }
      }).catch(() => { });
    }, 800);
  }
}
document.addEventListener('DOMContentLoaded', boot);
if (document.readyState !== 'loading') boot();

/* 디버그용 (검증 스크립트에서 상태 확인) */
window.__travel = { ST: ST, UI: UI, LOCK: LOCK, lockOpen: lockOpen, tabLocked: tabLocked, SYNC: SYNC, LEDGER: LEDGER, ledgerBase: ledgerBase, ledgerLoad: ledgerLoad, ledgerAdd: ledgerAdd, GAL: GAL, SHARE: SHARE, FAM: FAM, INSTALL: INSTALL, shareMode: shareMode, familyMode: familyMode, shareSnapshot: shareSnapshot, shareLinkOf: shareLinkOf, familySnapshot: familySnapshot, familyLinkOf: familyLinkOf, moneyVal: moneyVal, renderAll: renderAll, rerender: rerenderTrip, refTable: refTable, groupsOf: groupsOf, packNames: packNames, familyLoad: familyLoad,
  /* 📱 뒤로가기 — 테스트·검증용 */ HIST: HIST, histSync: histSync, histSyncSoon: histSyncSoon, histDepth: function () { return HIST.n; }, wantBack: wantBackEntry, histBack: histBack };
