"""여행 앱 갤러리 — ☑ 다중선택 일괄 장소 변경 · 📱 폰 뒤로가기(popstate) · 썸네일/등록자 바 정리 검증.

확인하는 것
  1. 썸네일 카드에 등록자 배지(.ubdg)가 없고, 크게 보는 뷰어 상단(.vwho)에만 등록자가 남음
  2. 📷 등록자 바(#galWhoBar)가 스크롤해도 탭 줄 바로 아래에 상단 고정(sticky) — 탭 줄 → 등록자 바 →
     📍 장소 바로가기 줄 세 줄이 겹치지 않고 차례로 붙음(top 오프셋 = 실제 높이 합)
  3. ☑ 선택 — 관리자 잠금해제(🔓)에서만 생기고, 잠금·가족(?family=)·공유(?share=)에서는 없음.
     선택 모드에서 썸네일에 체크 동그라미(.selbox)가 뜨고, 사진을 누르면 뷰어 대신 선택이 토글되며,
     하단 고정 줄(#galSelBar)에 고른 장수·전체 선택/해제·📍 장소 변경·✕ 취소가 나옴
  4. 📍 장소 변경 — 고른 사진 전부를 POST /meta { keys:[...], place } 한 번으로 바꾸고,
     패널·장소 바로가기 카운트(5장 미만 「기타 일정」 규칙 포함)가 즉시 갱신됨.
     새 장소 이름 직접 입력 · 「위치 미분류로」도 함께 동작
  5. 📱 폰 뒤로가기 — 뷰어·댓글 시트·모달·다중선택은 뒤로가기 한 번에 닫히고,
     다른 탭에서는 직전 탭(없으면 📅 일정)으로 이동. ✕ 로 직접 닫아도 history 가 꼬이지 않아
     다음 뒤로가기가 두 번 먹지 않고 한 단계만 되돌림
  6. 콘솔 오류 0건

    python3 tests/gallery-select-back-test.py        # 모바일 390×844
"""
import base64
import json
import os
import re
import subprocess
import sys
import time
import urllib.parse
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORKSPACE = os.path.dirname(os.path.dirname(ROOT))
PORT = 8881
BASE = "http://127.0.0.1:%d/" % PORT
W = "https://r2mock.workers.dev"
SHOTS = os.path.join(WORKSPACE, "browser")
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC")

TRIP = {"id": "t1", "title": "[테스트] 갤러리 선택·뒤로가기", "start": "2026-12-13", "end": "2026-12-14",
        "packExtra": [], "packCheck": {}, "created": 1, "updated": 1,
        "items": [
            {"id": "it1", "date": "2026-12-13", "slot": "오전", "kind": "일정", "title": "하이원 리조트",
             "memo": "", "moveBy": "", "moveTime": "", "park": "", "parkFee": "", "pack": [], "budget": "", "spend": ""},
            {"id": "it2", "date": "2026-12-13", "slot": "오후", "kind": "이동", "title": "제천휴게소",
             "memo": "", "moveBy": "", "moveTime": "", "park": "", "parkFee": "", "pack": [], "budget": "", "spend": ""},
        ]}

BASE_ITEMS = (
    [{"key": "t1/photo%d.svg" % i, "name": "photo%d.svg" % i, "size": 1200, "type": "image/svg+xml",
      "uploaded": i, "place": "하이원 리조트", "lat": 37.2204, "lng": 128.8166,
      "uploader": "아빠" if i <= 3 else ("엄마" if i == 4 else "")} for i in range(1, 7)] +
    [{"key": "t1/photo7.svg", "name": "photo7.svg", "size": 1200, "type": "image/svg+xml", "uploaded": 7,
      "place": "제천휴게소", "lat": 37.15, "lng": 128.2, "uploader": "선우"},
     {"key": "t1/photo8.svg", "name": "photo8.svg", "size": 1200, "type": "image/svg+xml", "uploaded": 8,
      "place": "M650 박물관", "lat": 37.21, "lng": 128.8, "uploader": ""},
     {"key": "t1/photo9.svg", "name": "photo9.svg", "size": 1200, "type": "image/svg+xml", "uploaded": 9,
      "place": "M650 박물관", "lat": 37.21, "lng": 128.8, "uploader": "은우"},
     {"key": "t1/clip3.mp4", "name": "clip3.mp4", "size": 52000, "type": "video/mp4", "uploaded": 10,
      "place": "", "lat": None, "lng": None, "uploader": ""}]
)
COLORS = ["#2563eb", "#dc2626", "#059669"]
ITEMS = [dict(x) for x in BASE_ITEMS]

META = {"places": {}, "comments": {}, "customPlaces": ["정선 아리랑시장"]}
META_CALLS = []


def reset_items():
    del ITEMS[:]
    ITEMS.extend(dict(x) for x in BASE_ITEMS)
    META["places"].clear()
    META["comments"].clear()
    META["customPlaces"][:] = ["정선 아리랑시장"]
    del META_CALLS[:]


def eff_place(it):
    ov = META["places"].get(it["key"])
    return (ov.get("place") or "") if ov is not None else str(it.get("place") or "")


def merged_items():
    out = []
    for it in ITEMS:
        x = dict(it)
        ov = META["places"].get(it["key"])
        if ov is not None:
            x["place"] = ov.get("place") or ""
        x["comments"] = [dict(c) for c in META["comments"].get(it["key"], [])]
        out.append(x)
    return out


def svg(n):
    return ('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800">'
            '<rect width="100%%" height="100%%" fill="%s"/>'
            '<text x="300" y="440" font-size="260" fill="#ffffff" text-anchor="middle" '
            'font-family="sans-serif">%d</text></svg>' % (COLORS[(n - 1) % 3], n))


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


def route_handler(route):
    url = route.request.url
    method = route.request.method
    headers = {"Access-Control-Allow-Origin": "*", "Content-Type": "application/json; charset=utf-8"}
    q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    if "/push/" in url:
        if url.endswith("/push/vapid-key"):
            route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True, "key": "B" + "A" * 86}))
        else:
            route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True}))
        return
    if "/meta" in url and method == "POST":
        try:
            body = json.loads(route.request.post_data or "{}")
        except Exception:
            body = {}
        META_CALLS.append(body)
        keys = []
        if "addPlace" in body:
            name = str(body["addPlace"])
            if name not in META["customPlaces"]:
                META["customPlaces"].append(name)
        elif "removePlace" in body or "oldPlace" in body:
            name = str(body.get("removePlace") or body.get("oldPlace"))
            keys = [k for k in body.get("keys", []) if isinstance(k, str)]
            if not keys:
                keys = [it["key"] for it in ITEMS if eff_place(it) == name]
            if "removePlace" in body:
                for k in keys:
                    META["places"][k] = {"place": ""}
                META["customPlaces"] = [n for n in META["customPlaces"] if n != name]
            else:
                new = str(body.get("newPlace") or body.get("place") or "")
                for k in keys:
                    META["places"][k] = {"place": new}
                META["customPlaces"] = [new if n == name else n for n in META["customPlaces"]]
        else:
            keys = [k for k in (body.get("keys") or ([body["key"]] if body.get("key") else []))]
            place = str(body.get("place") if body.get("place") is not None else "")
            for k in keys:
                META["places"][k] = {"place": place}
        route.fulfill(status=200, headers=headers, body=json.dumps(
            {"ok": True, "keys": keys, "customPlaces": META["customPlaces"]}, ensure_ascii=False))
        return
    if "/comment" in url and method == "POST":
        try:
            body = json.loads(route.request.post_data or "{}")
        except Exception:
            body = {}
        key = str(body.get("key") or "")
        lst = META["comments"].setdefault(key, [])
        rec = {"id": "c%d" % (len(lst) + 1), "author": str(body.get("author") or "가족"),
               "text": str(body.get("text") or ""), "createdAt": int(time.time() * 1000)}
        lst.append(rec)
        route.fulfill(status=200, headers=headers, body=json.dumps(
            {"ok": True, "comment": rec, "comments": lst}, ensure_ascii=False))
        return
    if url.rstrip("/").endswith("/list") or "/list?" in url:
        route.fulfill(status=200, headers=headers, body=json.dumps(
            {"ok": True, "items": merged_items(), "customPlaces": META["customPlaces"]}, ensure_ascii=False))
        return
    if "/file/" in url:
        name = url.split("/file/")[-1].split("?")[0]
        if name.endswith(".mp4"):
            route.fulfill(status=200, headers={"Access-Control-Allow-Origin": "*", "Content-Type": "video/mp4"},
                          body=b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 512)
        else:
            digits = [c for c in name if c.isdigit()]
            route.fulfill(status=200, headers={"Access-Control-Allow-Origin": "*", "Content-Type": "image/svg+xml"},
                          body=svg(int(digits[0]) if digits else 1))
        return
    if re.search(r"/share/[^/]+$", url):
        route.fulfill(status=200, headers=headers, body=json.dumps(
            {"ok": True, "trip": TRIP, "updatedAt": 1, "packingUpdatedAt": 1}))
        return
    if re.search(r"/family/[^/]+$", url):
        route.fulfill(status=200, headers=headers, body=json.dumps(
            {"ok": True, "trips": [TRIP], "updatedAt": 1, "packingUpdatedAt": 1}))
        return
    route.fulfill(status=404, headers=headers, body="{}")


def seed_page(page, with_state=True):
    now = int(time.time() * 1000)
    seed = {"v": 1, "app": "travel", "updatedAt": now, "years": [2026],
            "kinds": ["이동", "식사", "일정", "숙박"], "parks": ["도보", "매장앞"], "trips": [TRIP]} \
        if with_state else {"v": 1, "app": "travel", "updatedAt": 0, "years": [2026], "kinds": [], "parks": [], "trips": []}
    gal = {"url": W, "token": "mock_token", "updatedAt": now}
    sync = {"url": "", "token": "", "auto": False, "lastSync": 0, "lastMsg": ""}
    page.add_init_script(
        "try{localStorage.setItem('travel.state.v1', %s);"
        "localStorage.setItem('travel.gal.v1', %s);"
        "localStorage.setItem('travel.sync.v1', %s);"
        "sessionStorage.setItem('travel.unlock','1');}catch(e){}"
        % (json.dumps(json.dumps(seed, ensure_ascii=False)),
           json.dumps(json.dumps(gal, ensure_ascii=False)),
           json.dumps(json.dumps(sync, ensure_ascii=False))))


def new_ctx(browser):
    return browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True,
                               user_agent=("Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 "
                                           "(KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"))


def open_gallery(page, link="", family=False, share=False):
    page.goto(link or BASE, wait_until="networkidle")
    if family:
        page.wait_for_selector('[data-act="fam:trip"]', timeout=8000)
        page.click('[data-act="fam:trip"]')
    else:
        page.wait_for_selector('[data-act="trip:open"]', timeout=8000)
        page.click('[data-act="trip:open"]')
    page.wait_for_selector('[data-act="tab:set"][data-tab="gallery"]', timeout=8000)
    page.click('[data-act="tab:set"][data-tab="gallery"]')
    page.wait_for_selector(".galpanel", timeout=8000)
    page.wait_for_timeout(450)


def depth(page):
    return page.evaluate("() => window.__travel.histDepth()")


def sticky_state(page):
    return page.evaluate("""() => {
      const tb = document.getElementById('tabbar');
      const wb = document.getElementById('galWhoBar');
      const jb = document.getElementById('galJumpBar');
      const r = e => { const b = e.getBoundingClientRect();
        return { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height),
                 position: getComputedStyle(e).position, z: getComputedStyle(e).zIndex,
                 bg: getComputedStyle(e).backgroundColor }; };
      return { scrollY: Math.round(window.scrollY), vh: window.innerHeight,
               tab: tb ? r(tb) : null, who: wb ? r(wb) : null, jump: jb ? r(jb) : null,
               whobarH: getComputedStyle(document.documentElement).getPropertyValue('--whobar-h').trim(),
               tabbarH: getComputedStyle(document.documentElement).getPropertyValue('--tabbar-h').trim() };
    }""")


def sel_state(page):
    return page.evaluate("""() => {
      const bar = document.getElementById('galSelBar');
      const phs = Array.from(document.querySelectorAll('#view .ph'));
      return {
        bar: !!bar,
        count: bar ? bar.querySelector('.sel-n').textContent.trim() : '',
        allLabel: bar ? bar.querySelector('[data-act="gal:selall"]').textContent.trim() : '',
        goDisabled: bar ? bar.querySelector('[data-act="gal:selplace"]').disabled : null,
        selmode: document.querySelectorAll('.ph.selmode').length,
        selboxShown: phs.filter(p => { const s = p.querySelector('.selbox');
          return s && getComputedStyle(s).display !== 'none'; }).length,
        picked: phs.filter(p => p.classList.contains('sel')).map(p => p.dataset.id),
        delBtns: document.querySelectorAll('.grid3 .ph .del').length,
        ubdg: document.querySelectorAll('.ph .ubdg').length,
        toolbar: Array.from(document.querySelectorAll('.toolbar .btn')).map(b => b.textContent.trim()),
        status: (document.getElementById('galStatus') || {}).textContent,
        viewer: !!document.querySelector('#layer .viewer'),
        galsel: document.body.classList.contains('galsel'),
        startBtn: !!document.querySelector('[data-act="gal:selstart"]'),
      };
    }""")


def panels(page):
    return page.evaluate("""() => Array.from(document.querySelectorAll('.galpanel')).map(s => ({
      place: s.dataset.place, count: s.querySelectorAll('.ph').length }))""")


def chips(page):
    return page.evaluate("""() => Array.from(document.querySelectorAll('#galJumpBar .gjchip')).map(b => b.textContent.trim())""")


def viewer_state(page):
    return page.evaluate("""() => {
      const v = document.querySelector('#layer .viewer');
      const w = document.querySelector('#layer .vtop .vwho');
      return { open: !!v, who: w ? w.textContent.trim() : null,
               cmt: !!document.querySelector('#layer .viewer .csheet'),
               count: v ? v.querySelector('.vcount').textContent.trim() : '' };
    }""")


def toast_text(page):
    return page.evaluate("() => { const t = document.querySelector('#toasts .toast'); return t ? t.textContent : ''; }")


def run(pw, out):
    browser = pw.chromium.launch()
    os.makedirs(SHOTS, exist_ok=True)
    reset_items()

    ctx = new_ctx(browser)
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("dialog", lambda d: d.accept())
    page.route("**/r2mock.workers.dev/**", route_handler)
    seed_page(page)
    open_gallery(page)
    page.click('#galJumpBar .gjall')            # 모든 장소 패널 펼침
    page.wait_for_timeout(400)

    # ── ① 썸네일 등록자 배지 없음 · 뷰어에는 그대로 ───────────────────────
    out["썸네일 배지 없음"] = page.evaluate("""() => ({
      ubdg: document.querySelectorAll('.ph .ubdg').length,
      thumbs: document.querySelectorAll('.grid3 .ph').length,
    })""")
    page.click('.ph[data-id="t1/photo1.svg"]')
    page.wait_for_selector("#layer .viewer", timeout=4000)
    page.wait_for_timeout(350)
    out["뷰어 등록자"] = viewer_state(page)
    page.screenshot(path=os.path.join(SHOTS, "travel-select-viewer-390.png"))
    page.keyboard.press("Escape")
    page.wait_for_timeout(350)

    # ── ② 등록자 바 sticky — 탭 줄 → 등록자 바 → 장소 바로가기 세 줄 ─────────
    out["스크롤 전 세 줄"] = sticky_state(page)
    page.evaluate("() => window.scrollTo(0, 420)")
    page.wait_for_timeout(420)
    out["스크롤 후 세 줄"] = sticky_state(page)
    page.screenshot(path=os.path.join(SHOTS, "travel-sticky-three-rows-390.png"))
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(300)

    # ── ③ 잠금 상태에서는 ☑ 선택 없음 ────────────────────────────────────
    out["잠금 상태 선택 버튼"] = sel_state(page)

    # 잠금 해제 → ☑ 선택
    page.click('[data-act="tab:lock"]')
    page.wait_for_timeout(400)
    out["잠금 해제 선택 버튼"] = sel_state(page)
    page.click('[data-act="gal:selstart"]')
    page.wait_for_timeout(450)
    out["선택 시작"] = sel_state(page)
    page.wait_for_timeout(200)
    out["선택 시작 뒤로가기 깊이"] = depth(page)
    page.screenshot(path=os.path.join(SHOTS, "travel-select-mode-390.png"))

    # ── ④ 사진 누르면 뷰어 대신 선택 토글 · 전체 선택/해제 ─────────────────
    page.click('.ph[data-id="t1/photo7.svg"]')
    page.wait_for_timeout(200)
    out["1장 선택"] = sel_state(page)
    page.click('.ph[data-id="t1/photo8.svg"]')
    page.wait_for_timeout(200)
    out["2장 선택"] = sel_state(page)
    page.click('.ph[data-id="t1/photo7.svg"]')     # 다시 누르면 해제
    page.wait_for_timeout(200)
    out["한 장 해제"] = sel_state(page)
    # 선택 줄 레이아웃 — 390px 에서 버튼이 겹치거나 화면 밖으로 나가지 않아야 함
    page.wait_for_timeout(3400)                    # 편집 모드 토스트가 사라진 뒤
    out["선택 줄 레이아웃"] = page.evaluate("""() => {
      const bar = document.getElementById('galSelBar');
      if (!bar) return {ok: false};
      const r = bar.getBoundingClientRect();
      const kids = Array.from(bar.children).map(k => { const b = k.getBoundingClientRect();
        return {t: (k.textContent || '').trim(), x: Math.round(b.x), right: Math.round(b.right),
                y: Math.round(b.y), h: Math.round(b.height), w: Math.round(b.width)}; });
      let overlap = false;
      for (let i = 1; i < kids.length; i++) if (kids[i].x < kids[i - 1].right - 1) overlap = true;
      return {ok: true, vw: window.innerWidth, barH: Math.round(r.height), bottom: Math.round(r.bottom),
              rows: new Set(kids.map(k => k.y)).size, overlap: overlap,
              overflowLeft: kids.some(k => k.x < -1), overflowRight: kids.some(k => k.right > window.innerWidth + 1),
              texts: kids.map(k => k.t)};
    }""")
    page.screenshot(path=os.path.join(SHOTS, "travel-select-bar-390.png"))
    page.click('[data-act="gal:selall"]')
    page.wait_for_timeout(250)
    out["전체 선택"] = sel_state(page)
    page.click('[data-act="gal:selall"]')
    page.wait_for_timeout(250)
    out["전체 해제"] = sel_state(page)

    # ── ⑤ 2장 골라 📍 장소 변경 → POST /meta {keys, place} 1회 ───────────────
    page.click('.ph[data-id="t1/photo7.svg"]')
    page.click('.ph[data-id="t1/photo8.svg"]')
    page.wait_for_timeout(250)
    page.click('[data-act="gal:selplace"]')
    page.wait_for_selector('#layer .psheet', timeout=4000)
    page.wait_for_timeout(300)
    out["장소 변경 시트"] = page.evaluate("""() => {
      const s = document.querySelector('#layer .psheet');
      return { head: s.querySelector('.cshead').innerText.replace(/\\s+/g, ' ').trim(),
               note: s.querySelector('.pnote').innerText.trim(),
               chips: Array.from(s.querySelectorAll('[data-act="gal:bset"]')).map(b => b.dataset.place),
               input: s.querySelector('.cplace') ? s.querySelector('.cplace').value : null,
               clear: !!s.querySelector('[data-act="gal:bsclear"]') };
    }""")
    page.screenshot(path=os.path.join(SHOTS, "travel-select-place-sheet-390.png"))
    page.click('#layer .psheet [data-act="gal:bset"][data-place="하이원 리조트"]')
    page.wait_for_timeout(900)
    out["일괄 변경 호출"] = [dict(x) for x in META_CALLS]
    out["일괄 변경 뒤"] = {"meta": {k: v.get("place") for k, v in META["places"].items()},
                        "panels": panels(page), "chips": chips(page),
                        "sel": sel_state(page), "toast": toast_text(page)}
    page.screenshot(path=os.path.join(SHOTS, "travel-select-bulk-done-390.png"))

    # ── ⑥ 새 장소 이름 직접 입력 · 「위치 미분류로」 ─────────────────────────
    #   장소를 바꾸면 선택은 끝나므로, 다음 선택은 ☑ 선택으로 다시 들어갑니다
    page.click('[data-act="gal:selstart"]')
    page.wait_for_timeout(350)
    page.click('.ph[data-id="t1/clip3.mp4"]')
    page.wait_for_timeout(200)
    page.click('[data-act="gal:selplace"]')
    page.wait_for_selector('#layer .psheet', timeout=4000)
    page.fill('#layer .psheet .cplace', '신설 주차장')
    page.click('#layer .psheet [data-act="gal:bssave"]')
    page.wait_for_timeout(900)
    out["새 장소 입력"] = {"meta": META["places"].get("t1/clip3.mp4", {}).get("place"),
                        "panels": panels(page), "chips": chips(page),
                        "groups": page.evaluate("() => window.TravelGallery.groups()")}
    page.click('[data-act="gal:selstart"]')
    page.wait_for_timeout(350)
    page.click('.ph[data-id="t1/photo9.svg"]')
    page.wait_for_timeout(200)
    page.click('[data-act="gal:selplace"]')
    page.wait_for_selector('#layer .psheet', timeout=4000)
    page.click('#layer .psheet [data-act="gal:bsclear"]')
    page.wait_for_timeout(900)
    out["위치 미분류로"] = {"meta": META["places"].get("t1/photo9.svg", {}).get("place"),
                        "panels": panels(page)}

    # ── ⑦ ✕ 취소 — 선택 모드만 닫히고 사진·삭제 버튼이 돌아옴 ───────────────
    page.click('[data-act="gal:selstart"]')
    page.wait_for_timeout(350)
    page.click('.ph[data-id="t1/photo2.svg"]')
    page.wait_for_timeout(200)
    page.click('#galSelBar [data-act="gal:selend"]')
    page.wait_for_timeout(450)
    out["선택 취소"] = sel_state(page)
    out["선택 취소 뒤로가기 깊이"] = depth(page)

    # ── ⑧ 뒤로가기 — 뷰어 → 시트 → 뷰어 → 갤러리 ──────────────────────────
    page.click('.ph[data-id="t1/photo1.svg"]')
    page.wait_for_selector("#layer .viewer", timeout=4000)
    page.wait_for_timeout(300)
    out["뷰어 열림 깊이"] = depth(page)
    page.go_back()
    page.wait_for_timeout(500)
    out["뒤로 — 뷰어 닫힘"] = {"viewer": viewer_state(page), "depth": depth(page),
                          "tab": page.evaluate("() => window.__travel.UI.tab")}

    page.click('.ph[data-id="t1/photo1.svg"]')
    page.wait_for_selector("#layer .viewer", timeout=4000)
    page.wait_for_timeout(250)
    page.click('#layer .vnav [data-act="gal:comments"]')
    page.wait_for_timeout(350)
    out["시트 열림 깊이"] = depth(page)
    page.screenshot(path=os.path.join(SHOTS, "travel-back-sheet-390.png"))
    page.go_back()
    page.wait_for_timeout(500)
    out["뒤로 — 시트 닫힘"] = {"viewer": viewer_state(page), "depth": depth(page)}
    page.go_back()
    page.wait_for_timeout(500)
    out["뒤로 — 뷰어 닫힘2"] = {"viewer": viewer_state(page), "depth": depth(page),
                           "tab": page.evaluate("() => window.__travel.UI.tab")}

    # ── ⑨ 모달(⚙️ R2 설정) — 뒤로가기로 닫힘 ───────────────────────────────
    page.click('[data-act="settings:open"]')
    page.wait_for_selector('#layer .modal', timeout=4000)
    page.wait_for_timeout(300)
    out["모달 열림 깊이"] = depth(page)
    page.go_back()
    page.wait_for_timeout(500)
    out["뒤로 — 모달 닫힘"] = {"modal": page.evaluate("() => !!document.querySelector('#layer .modal')"),
                         "depth": depth(page),
                         "tab": page.evaluate("() => window.__travel.UI.tab")}

    # ── ⑩ 다중선택도 뒤로가기로 닫힘 ─────────────────────────────────────
    page.click('[data-act="gal:selstart"]')
    page.wait_for_timeout(400)
    page.click('.ph[data-id="t1/photo3.svg"]')
    page.wait_for_timeout(200)
    d_sel = depth(page)
    page.go_back()
    page.wait_for_timeout(500)
    out["뒤로 — 선택 닫힘"] = {"before": d_sel, "sel": sel_state(page), "depth": depth(page),
                          "tab": page.evaluate("() => window.__travel.UI.tab")}

    # ── ⑪ 탭 이동 — 뒤로가기로 직전 탭 → 📅 일정 ───────────────────────────
    page.click('[data-act="tab:set"][data-tab="park"]')
    page.wait_for_timeout(400)
    out["주차 탭 깊이"] = {"depth": depth(page), "tab": page.evaluate("() => window.__travel.UI.tab")}
    page.go_back()
    page.wait_for_timeout(500)
    out["뒤로 — 직전 탭"] = {"depth": depth(page), "tab": page.evaluate("() => window.__travel.UI.tab")}
    page.go_back()
    page.wait_for_timeout(500)
    out["뒤로 — 일정 탭"] = {"depth": depth(page), "tab": page.evaluate("() => window.__travel.UI.tab"),
                        "scheduleBtn": page.evaluate(
                            "() => (document.querySelector('.tab.on') || {}).textContent")}
    page.screenshot(path=os.path.join(SHOTS, "travel-back-schedule-390.png"))

    # ── ⑫ ✕ 로 직접 닫아도 history 가 꼬이지 않음 ─────────────────────────
    page.click('[data-act="tab:set"][data-tab="gallery"]')
    page.wait_for_selector(".galpanel", timeout=8000)
    page.wait_for_timeout(500)
    page.click('#galJumpBar .gjall')
    page.wait_for_timeout(300)
    d0 = depth(page)
    page.click('.ph[data-id="t1/photo4.svg"]')
    page.wait_for_selector("#layer .viewer", timeout=4000)
    page.wait_for_timeout(300)
    d1 = depth(page)
    page.click('#layer .vtop [data-act="gal:close"]')     # ✕ 로 직접 닫기
    page.wait_for_timeout(500)
    d2 = depth(page)
    page.go_back()                                        # 뒤로가기 한 번 — 탭만 되돌아야 함
    page.wait_for_timeout(600)
    out["✕ 닫기 뒤 history"] = {"d0": d0, "d1": d1, "d2": d2, "after": depth(page),
                            "tab": page.evaluate("() => window.__travel.UI.tab"),
                            "url": page.url,
                            "viewer": viewer_state(page)}
    out["모바일 콘솔 오류"] = list(errors)
    ctx.close()

    # ── ⑬ 가족 공유 화면 — ☑ 선택 없음 · 뷰어는 뒤로가기로 닫힘 ──────────────
    reset_items()
    ctx2 = new_ctx(browser)
    page2 = ctx2.new_page()
    errors2 = []
    page2.on("console", lambda m: errors2.append(m.text) if m.type == "error" else None)
    page2.on("pageerror", lambda e: errors2.append("pageerror: " + str(e)))
    page2.route("**/r2mock.workers.dev/**", route_handler)
    seed_page(page2, with_state=False)
    open_gallery(page2, family=True, link=BASE + "?family=" + "A" * 22 + "&w=" + W)
    page2.click('#galJumpBar .gjall')
    page2.wait_for_timeout(350)
    out["가족 선택 버튼"] = page2.evaluate("""() => ({
      start: document.querySelectorAll('[data-act="gal:selstart"]').length,
      bar: !!document.getElementById('galSelBar'),
      ubdg: document.querySelectorAll('.ph .ubdg').length,
      del: document.querySelectorAll('.grid3 .ph .del').length,
    })""")
    page2.click('.ph[data-id="t1/photo1.svg"]')
    page2.wait_for_selector("#layer .viewer", timeout=4000)
    page2.wait_for_timeout(300)
    fam1 = page2.evaluate("() => window.__travel.histDepth()")
    page2.go_back()
    page2.wait_for_timeout(500)
    out["가족 뒤로가기"] = {"depth": fam1, "viewer": viewer_state(page2),
                       "after": page2.evaluate("() => window.__travel.histDepth()")}
    out["가족 콘솔 오류"] = list(errors2)
    ctx2.close()
    browser.close()


def sticky_check(s):
    """탭 줄 → 등록자 바 → 장소 바로가기 줄이 겹치지 않고 차례로 붙었는지."""
    t, w, j = s["tab"], s["who"], s["jump"]
    if not (t and w and j):
        return False
    return (s["scrollY"] > 0
            and t["position"] == "sticky" and w["position"] == "sticky" and j["position"] == "sticky"
            and abs(w["top"] - t["bottom"]) <= 2
            and abs(j["top"] - w["bottom"]) <= 2
            and int(t["z"]) > int(w["z"]) and int(j["z"]) > int(w["z"])
            and w["h"] > 20 and j["h"] > 20
            and w["top"] >= 0 and j["bottom"] <= s["vh"])


def main():
    proc = serve()
    out = {}
    try:
        with sync_playwright() as pw:
            run(pw, out)
    finally:
        proc.terminate()
    print(json.dumps(out, ensure_ascii=False, indent=2))

    st0, st1 = out["스크롤 전 세 줄"], out["스크롤 후 세 줄"]
    sel0, sel1 = out["잠금 상태 선택 버튼"], out["잠금 해제 선택 버튼"]
    s1, s2, s3 = out["1장 선택"], out["2장 선택"], out["한 장 해제"]
    sall, snone = out["전체 선택"], out["전체 해제"]
    sheet = out["장소 변경 시트"]
    bulk = out["일괄 변경 뒤"]
    calls = out["일괄 변경 호출"]
    newp = out["새 장소 입력"]
    clear = out["위치 미분류로"]
    cancel = out["선택 취소"]
    v1, b1, b2 = out["뒤로 — 뷰어 닫힘"], out["뒤로 — 시트 닫힘"], out["뒤로 — 뷰어 닫힘2"]
    md, mb = out["모달 열림 깊이"], out["뒤로 — 모달 닫힘"]
    sb = out["뒤로 — 선택 닫힘"]
    t1, t2, t3 = out["주차 탭 깊이"], out["뒤로 — 직전 탭"], out["뒤로 — 일정 탭"]
    x = out["✕ 닫기 뒤 history"]
    fam = out["가족 선택 버튼"]
    fb = out["가족 뒤로가기"]
    panels_now = {p["place"]: p["count"] for p in newp["panels"]}

    checks = {
        "썸네일 등록자 배지 없음(10장) · 뷰어에만 등록자": out["썸네일 배지 없음"]["ubdg"] == 0
            and out["썸네일 배지 없음"]["thumbs"] == 10 and out["뷰어 등록자"]["who"] == "아빠",
        "등록자 바 — 스크롤 전에도 탭 줄 아래": st0["who"]["top"] >= st0["tab"]["bottom"] - 1,
        "등록자 바 sticky — 탭 줄 바로 아래에 고정": abs(st1["who"]["top"] - st1["tab"]["bottom"]) <= 2
            and st1["who"]["position"] == "sticky",
        "장소 바로가기 줄 — 등록자 바 바로 아래에 고정": abs(st1["jump"]["top"] - st1["who"]["bottom"]) <= 2
            and st1["jump"]["position"] == "sticky",
        "세 줄 겹침 없음 · 화면 안": st1["who"]["top"] >= st1["tab"]["bottom"] - 1
            and st1["jump"]["bottom"] <= st1["vh"] and st1["jump"]["h"] > 20,
        "--whobar-h 가 실제 높이": st1["whobarH"].replace("px", "").strip() == str(st1["who"]["h"]),
        "잠금 상태 — ☑ 선택 없음": sel0["startBtn"] is False and sel0["bar"] is False,
        "잠금 해제 — ☑ 선택 버튼 생김": sel1["startBtn"] is True,
        "선택 모드 — 체크 동그라미·✕ 삭제 감춤·＋ 사진 감춤": s1["bar"] and s1["selmode"] == 10
            and s1["selboxShown"] == 10 and s1["delBtns"] == 0
            and "＋ 사진·영상" not in s1["toolbar"] and s1["galsel"],
        "사진을 누르면 뷰어 대신 선택(1장 → 2장)": s1["viewer"] is False and s1["count"] == "1장 선택"
            and s2["count"] == "2장 선택" and s2["picked"] == ["t1/photo7.svg", "t1/photo8.svg"],
        "같은 사진을 다시 누르면 선택 해제": s3["count"] == "1장 선택" and s3["picked"] == ["t1/photo8.svg"],
        "선택 줄 — 390px 한 줄·안 겹침·화면 안": out["선택 줄 레이아웃"]["ok"]
            and not out["선택 줄 레이아웃"]["overlap"]
            and not out["선택 줄 레이아웃"]["overflowLeft"] and not out["선택 줄 레이아웃"]["overflowRight"]
            and out["선택 줄 레이아웃"]["barH"] <= 80
            and "📍 장소 변경" in out["선택 줄 레이아웃"]["texts"],
        "전체 선택 → 10장 · 버튼이 전체 해제로": sall["count"] == "10장 선택" and sall["allLabel"] == "전체 해제"
            and len(sall["picked"]) == 10,
        "전체 해제 → 0장 · 📍 장소 변경 잠김": snone["count"] == "0장 선택" and snone["goDisabled"] is True
            and snone["picked"] == [],
        "장소 변경 시트 — 고른 장수·장소 칩·직접 입력": "📍 장소 변경" in sheet["head"]
            and "2장" in sheet["note"] and "하이원 리조트" in sheet["chips"]
            and sheet["clear"] is True,
        "POST /meta — keys 2개 + place 1회": len(calls) >= 1
            and calls[0].get("place") == "하이원 리조트"
            and sorted(calls[0].get("keys") or []) == ["t1/photo7.svg", "t1/photo8.svg"],
        "일괄 변경 뒤 — 두 사진 장소가 하이원 리조트": bulk["meta"].get("t1/photo7.svg") == "하이원 리조트"
            and bulk["meta"].get("t1/photo8.svg") == "하이원 리조트",
        "5장 미만 「기타 일정」 규칙도 즉시 반영(하이원 8 · 기타 일정 1)":
            {p["place"]: p["count"] for p in bulk["panels"]}.get("하이원 리조트") == 8
            and {p["place"]: p["count"] for p in bulk["panels"]}.get("기타 일정") == 1,
        "장소 바로가기 카운트도 즉시 갱신": any("하이원 리조트" in c and "(8)" in c for c in bulk["chips"]),
        "일괄 변경 뒤 선택 모드 종료 · 토스트": bulk["sel"]["bar"] is False and bulk["sel"]["galsel"] is False
            and "2장의 장소를" in bulk["toast"],
        "새 장소 이름 직접 입력 — 1장이라 「기타 일정」 안으로": newp["meta"] == "신설 주차장"
            and any("신설 주차장" in (g.get("places") or []) for g in newp["groups"])
            and any("기타 일정" in c and "(총 2)" in c for c in newp["chips"]),
        "「위치 미분류로」 — 장소 비우기": clear["meta"] == ""
            and {p["place"]: p["count"] for p in clear["panels"]}.get("위치 미분류", 0) >= 1,
        "✕ 취소 — 선택 모드만 닫힘 · 삭제 버튼 복귀": cancel["bar"] is False and cancel["selmode"] == 0
            and cancel["delBtns"] == 10 and cancel["startBtn"] is True,
        "뷰어 열면 뒤로가기 항목 2(갤러리 탭 + 뷰어)": out["뷰어 열림 깊이"] == 2,
        "뒤로가기 → 뷰어만 닫히고 갤러리 탭 유지": v1["viewer"]["open"] is False and v1["depth"] == 1
            and v1["tab"] == "gallery",
        "시트가 열리면 깊이 3": out["시트 열림 깊이"] == 3,
        "뒤로가기 → 시트만 닫히고 뷰어 유지": b1["viewer"]["open"] is True and b1["viewer"]["cmt"] is False
            and b1["depth"] == 2,
        "뒤로가기 → 뷰어 닫힘(갤러리 탭)": b2["viewer"]["open"] is False and b2["depth"] == 1
            and b2["tab"] == "gallery",
        "⚙️ 설정 모달 — 깊이 2 · 뒤로가기로 닫힘": md == 2 and mb["modal"] is False and mb["depth"] == 1
            and mb["tab"] == "gallery",
        "☑ 선택 — 뒤로가기로 선택 모드만 닫힘": sb["before"] == 2 and sb["sel"]["bar"] is False
            and sb["depth"] == 1 and sb["tab"] == "gallery",
        "다른 탭(주차) — 뒤로가기 항목 1": t1["depth"] == 1 and t1["tab"] == "park",
        "뒤로가기 → 직전 탭(갤러리)": t2["tab"] == "gallery" and t2["depth"] == 1,
        "뒤로가기 → 📅 일정 (더 쌓을 항목 없음)": t3["tab"] == "schedule" and t3["depth"] == 0
            and "일정" in (t3["scheduleBtn"] or ""),
        "✕ 로 닫으면 history 도 함께 정리(깊이 1 로 복귀)": x["d1"] == 2 and x["d2"] == 1,
        "✕ 뒤 뒤로가기 한 번은 탭 한 단계만(두 번 먹지 않음)": x["d2"] == 1 and x["after"] == 0
            and x["tab"] == "schedule" and x["viewer"]["open"] is False
            and x["url"].startswith("http://127.0.0.1:8881/"),
        "가족 화면 — ☑ 선택 없음 · 썸네일 배지 없음 · 삭제 없음": fam["start"] == 0 and fam["bar"] is False
            and fam["ubdg"] == 0 and fam["del"] == 0,
        "가족 화면 — 뷰어는 뒤로가기로 닫힘": fb["depth"] >= 1 and fb["viewer"]["open"] is False,
        "콘솔 오류 0": not out["모바일 콘솔 오류"] and not out["가족 콘솔 오류"],
    }
    checks["등록자 바 sticky — 세 줄 모두(스크롤 후)"] = sticky_check(st1)
    print("\n--- checks ---")
    for k, v in checks.items():
        print(("PASS  " if v else "FAIL  ") + k)
    print("RESULT:", "PASS" if all(checks.values()) else "FAIL")
    return 0 if all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
