"""여행 앱 갤러리 — 잠금해제 즉시 사진 고르기 · 꾹 눌러 끌어 연속 선택 · 장소 병합 검증.

확인하는 것
  1. 잠금 상태(또는 가족·공유 링크)에서는 체크 동그라미(.selbox)도 장소 패널 체크(.ghead .gjck)도 없고,
     사진을 누르면 크게 보기(뷰어)가 열림
  2. 관리자 잠금해제(🔓)하면 「☑ 선택」 버튼 없이 사진마다 체크가 바로 보이고(10장), ✕ 삭제 버튼도 그대로(10개)
     · 체크를 누르면 그 사진이 선택되고(뷰어 안 열림), 1장이라도 고르면 화면 아래 #galSelBar 가 뜨고
       0장이 되면 사라짐
     · 사진 자체를 누르면 예전처럼 뷰어가 열리고, 고른 것은 그대로 남음
  3. 꾹 눌러 끌기 — 사진을 길게 누른 채 다른 사진 위로 끌면 그 사이가 범위로 한 번에 선택됨
     (뷰어는 열리지 않음). 길게 누르기 전에 손가락이 움직이면(스크롤) 아무것도 고르지 않음
  4. 장소 분류 체크박스 — 상단 고정바(장소 칩)가 아니라 아래쪽 장소 패널 제목 줄에 체크가 생기고
     (잠금해제에서만), 체크를 눌러도 패널이 접히지 않으며, 2곳 이상 고르면 병합 버튼이 뜸.
     390px·PC(1280px) 제목 줄에서 체크·▾·이름·장수·✏️·🗑 이 한 줄에 겹침 없이 보임.
     병합 버튼 → 합칠 이름을 고르거나 입력하는 창 → 확인하면 POST /meta 로 그 장소 사진이 모두 옮겨지고
     패널·칩 카운트가 즉시 갱신됨(「위치 미분류」는 keys 로, 이름 있는 장소는 oldPlace 로)
  5. 콘솔 오류 0건

    python3 tests/gallery-pick-merge-test.py        # 모바일 390×844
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
PORT = 8883
BASE = "http://127.0.0.1:%d/" % PORT
W = "https://r2mock.workers.dev"
SHOTS = os.path.join(WORKSPACE, "browser")
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC")

TRIP = {"id": "t1", "title": "[테스트] 갤러리 고르기·병합", "start": "2026-12-13", "end": "2026-12-14",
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
      "uploader": "아빠" if i <= 3 else "엄마"} for i in range(1, 7)] +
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
    if "/push/" in url:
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
    if "/object" in url and method == "DELETE":
        q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
        key = (q.get("key") or [""])[0]
        for i, it in enumerate(list(ITEMS)):
            if it["key"] == key:
                ITEMS.pop(i)
                break
        META["places"].pop(key, None)
        route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True}))
        return
    if "/comment" in url and method == "POST":
        route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True, "comment": {}, "comments": []}))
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


def open_gallery(page, link="", family=False):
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


def pick_state(page):
    return page.evaluate("""() => {
      const bar = document.getElementById('galSelBar');
      const pbar = document.getElementById('galPlaceBar');
      const phs = Array.from(document.querySelectorAll('#view .ph'));
      const vis = e => getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0;
      return {
        ph: phs.length,
        selbox: phs.filter(p => { const s = p.querySelector('.selbox'); return s && vis(s); }).length,
        selmode: document.querySelectorAll('.ph.selmode').length,
        del: document.querySelectorAll('.grid3 .ph .del').length,
        picked: phs.filter(p => p.classList.contains('sel')).map(p => p.dataset.id),
        bar: bar ? bar.querySelector('.sel-n').textContent.trim() : null,
        startBtn: document.querySelectorAll('[data-act="gal:selstart"]').length,
        viewer: !!document.querySelector('#layer .viewer'),
        galsel: document.body.classList.contains('galsel'),
        placeBar: !!pbar,
        placeBarText: pbar ? pbar.innerText.replace(/\\s+/g, ' ').trim() : '',
        mergeBtn: document.querySelectorAll('[data-act="gal:merge"]').length,
        /* 병합할 장소 체크는 아래쪽 장소 패널 제목 줄(.ghead)에 있고, 상단 고정바에는 없습니다 */
        cks: Array.from(document.querySelectorAll('#view .galpanel .ghead .gjck')).map(b => ({
          place: b.dataset.place, on: b.classList.contains('on') })),
        cksBar: document.querySelectorAll('#galJumpBar .gjck').length,
        heads: Array.from(document.querySelectorAll('#view .galpanel')).map(s => ({
          place: s.dataset.place, open: !s.classList.contains('isclosed'),
          aria: (s.querySelector('.gmain') || s.querySelector('.ghead')).getAttribute('aria-expanded') })),
        depth: window.__travel.histDepth(),
      };
    }""")


def place_meta():
    return {k: (v or {}).get("place") for k, v in META["places"].items()}


def panels(page):
    return page.evaluate("""() => Array.from(document.querySelectorAll('.galpanel')).map(s => ({
      place: s.dataset.place, count: s.querySelectorAll('.ph').length }))""")


def chips(page):
    return page.evaluate("""() => Array.from(document.querySelectorAll('#galJumpBar .gjchip')).map(b => b.textContent.trim())""")


def toast_text(page):
    return page.evaluate("() => { const t = document.querySelector('#toasts .toast'); return t ? t.textContent : ''; }")


def head_layout(page):
    """장소 패널 제목 줄 — 체크 · 접기/이름/장수 · ✏️ · 🗑 가 한 줄에 겹침 없이 다 보이는지"""
    return page.evaluate("""() => Array.from(document.querySelectorAll('#view .galpanel')).map(s => {
      const head = s.querySelector('.ghead');
      const hr = head.getBoundingClientRect();
      const items = ['.gjck', '.gmain', '.gedit', '.gdel'].map(sel => {
        const e = head.querySelector(sel);
        if (!e) return null;
        const r = e.getBoundingClientRect();
        const vis = getComputedStyle(e).display !== 'none' && r.width > 0;
        return { sel: sel, vis: vis, x: r.x, right: r.right, y: r.y, bottom: r.bottom };
      }).filter(Boolean);
      let overlap = false;
      for (let i = 1; i < items.length; i++) if (items[i].x < items[i-1].right - 1) overlap = true;
      /* 한 줄인지 — 요소마다 높이가 달라도 가운데가 같은 높이면 같은 줄입니다 */
      const cys = items.map(i => (i.y + i.bottom) / 2);
      const rows = cys.length ? Math.max.apply(null, cys) - Math.min.apply(null, cys) : 0;
      return { place: s.dataset.place, h: Math.round(hr.height), rows: Math.round(rows),
               overlap: overlap, outRight: items.some(i => i.right > window.innerWidth + 1),
               vis: items.map(i => i.sel + (i.vis ? ':보임' : ':숨김')) };
    })""")


def center(page, sel):
    b = page.locator(sel).bounding_box()
    return (b["x"] + b["width"] / 2, b["y"] + b["height"] / 2)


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

    # ── ① 잠금 상태 — 체크 없음 · 사진을 누르면 뷰어 ─────────────────────────
    out["잠금 상태"] = pick_state(page)
    page.click('.ph[data-id="t1/photo1.svg"]')
    page.wait_for_selector("#layer .viewer", timeout=4000)
    page.wait_for_timeout(250)
    out["잠금 — 뷰어"] = pick_state(page)
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)

    # ── ② 잠금 해제 — ☑ 선택 없이 바로 체크 · 삭제 버튼 유지 ─────────────────
    page.click('[data-act="tab:lock"]')
    page.wait_for_timeout(420)
    page.wait_for_timeout(3400)                # 편집 모드 토스트가 사라진 뒤
    out["잠금 해제"] = pick_state(page)
    page.screenshot(path=os.path.join(SHOTS, "travel-pick-now-390.png"))

    # ── ③ 체크를 누르면 선택 · 사진을 누르면 뷰어 ───────────────────────────
    page.click('.ph[data-id="t1/photo7.svg"] .selbox')
    page.wait_for_timeout(220)
    out["체크 1장"] = pick_state(page)
    page.click('.ph[data-id="t1/photo8.svg"] .selbox')
    page.wait_for_timeout(220)
    out["체크 2장"] = pick_state(page)
    out["선택 줄 위치"] = page.evaluate("""() => {
      const bar = document.getElementById('galSelBar');
      if (!bar) return null;
      const r = bar.getBoundingClientRect();
      const kids = Array.from(bar.querySelectorAll('button')).map(k => k.getBoundingClientRect());
      let overlap = false;
      for (let i = 1; i < kids.length; i++) if (kids[i].x < kids[i-1].right - 1) overlap = true;
      return { vw: window.innerWidth, h: Math.round(r.height), bottom: Math.round(r.bottom),
               overlap: overlap, rows: new Set(kids.map(k => Math.round(k.y))).size,
               outRight: kids.some(k => k.right > window.innerWidth + 1) };
    }""")
    page.screenshot(path=os.path.join(SHOTS, "travel-pick-selbar-390.png"))

    page.click('.ph[data-id="t1/photo7.svg"]')  # 사진 자체 = 크게 보기
    page.wait_for_selector("#layer .viewer", timeout=4000)
    page.wait_for_timeout(250)
    out["사진 누르면 뷰어(선택 유지)"] = pick_state(page)
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    page.click('#galSelBar [data-act="gal:selend"]')
    page.wait_for_timeout(350)
    out["선택 해제"] = pick_state(page)

    # ── ④ 꾹 눌러 끌어 연속 선택(마우스) ──────────────────────────────────
    x1, y1 = center(page, '.ph[data-id="t1/photo2.svg"]')
    x2, y2 = center(page, '.ph[data-id="t1/photo5.svg"]')
    page.mouse.move(x1, y1)
    page.mouse.down()
    page.wait_for_timeout(300)
    page.mouse.move(x1, y1 + 2, steps=2)
    page.mouse.move(x2, y2, steps=12)
    page.wait_for_timeout(160)
    out["끌어 선택 중"] = pick_state(page)
    page.mouse.up()
    page.wait_for_timeout(400)
    out["끌어 선택 끝"] = pick_state(page)
    page.screenshot(path=os.path.join(SHOTS, "travel-pick-drag-390.png"))

    # 끌어서 고른 뒤 풀기 — 시작 사진이 골라져 있으면 범위를 도로 풉니다
    page.mouse.move(x2, y2)
    page.mouse.down()
    page.wait_for_timeout(300)
    page.mouse.move(x1, y1, steps=12)
    page.wait_for_timeout(140)
    page.mouse.up()
    page.wait_for_timeout(350)
    out["끌어 선택 풀기"] = pick_state(page)

    # ── ⑤ 길게 누르기 전에 움직이면(스크롤) 아무것도 고르지 않음 ───────────────
    page.mouse.move(x1, y1)
    page.mouse.down()
    page.mouse.move(x1, y1 + 34, steps=4)      # 누르자마자 움직임 → 스크롤로 판단
    page.wait_for_timeout(320)
    page.mouse.up()
    page.wait_for_timeout(300)
    out["스크롤로 취소"] = pick_state(page)
    if out["스크롤로 취소"]["viewer"]:          # 짧게 움직였다 멈춘 손이는 탭으로 처리되어 뷰어가 열림
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)
        out["스크롤로 취소"] = pick_state(page)
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(250)

    # ── ⑤-2 터치(안드로이드 폰) 꾸 누루기 — 화면이 스크롤되지 않고 범위 선택 ─────────
    pdf = page.context.new_cdp_session(page)
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(200)
    ta = center(page, '.ph[data-id="t1/photo3.svg"]')
    tb = center(page, '.ph[data-id="t1/photo6.svg"]')

    def touch(kind, x=None, y=None):
        pts = [] if kind == "touchEnd" else [{"x": x, "y": y, "id": 1}]
        pdf.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": pts})

    touch("touchStart", ta[0], ta[1])
    page.wait_for_timeout(430)
    for k in range(1, 9):
        touch("touchMove", ta[0] + (tb[0] - ta[0]) * k / 8, ta[1] + (tb[1] - ta[1]) * k / 8)
        page.wait_for_timeout(35)
    page.wait_for_timeout(120)
    out["터치 끌기 중"] = pick_state(page)
    out["터치 끌기 스크롤"] = page.evaluate("() => Math.round(window.scrollY)")
    touch("touchEnd")
    page.wait_for_timeout(450)
    out["터치 끌기 끝"] = pick_state(page)
    if out["터치 끌기 끝"]["picked"]:
        page.click('#galSelBar [data-act="gal:selend"]')
        page.wait_for_timeout(250)

    # ── ⑥ 장소 분류 체크 — 아래쪽 장소 패널 제목 줄에 있고, 1곳이면 병합 버튼 없음·2곳이면 생김 ─
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(250)
    out["장소 체크 후보"] = pick_state(page)["cks"]
    out["체크 전 헤더"] = pick_state(page)["heads"]
    out["헤더 정렬 390"] = head_layout(page)
    page.click('#view .galpanel[data-place="하이원 리조트"] .ghead .gjck')
    page.wait_for_timeout(250)
    out["장소 1곳 체크"] = pick_state(page)
    out["체크 뒤 헤더"] = pick_state(page)["heads"]
    out["헤더 정렬 390 체크뒤"] = head_layout(page)
    page.screenshot(path=os.path.join(SHOTS, "travel-placeck-head-390.png"))
    page.click('#view .galpanel[data-place="위치 미분류"] .ghead .gjck')
    page.wait_for_timeout(250)
    out["장소 2곳 체크"] = pick_state(page)
    page.screenshot(path=os.path.join(SHOTS, "travel-merge-bar-390.png"))

    page.click('[data-act="gal:merge"]')
    page.wait_for_selector('#layer .psheet.merge', timeout=4000)
    page.wait_for_timeout(300)
    out["병합 창"] = page.evaluate("""() => {
      const s = document.querySelector('#layer .psheet.merge');
      return { head: s.querySelector('.cshead').innerText.replace(/\\s+/g, ' ').trim(),
               note: s.querySelector('.pnote').innerText.replace(/\\s+/g, ' ').trim(),
               chips: Array.from(s.querySelectorAll('[data-act="gal:mpick"]')).map(b => b.dataset.place),
               input: s.querySelector('.cplace').value,
               cancel: !!s.querySelector('[data-act="gal:mclose"]') };
    }""")
    page.screenshot(path=os.path.join(SHOTS, "travel-merge-modal-390.png"))

    # 「위치 미분류」 사진은 keys 로, 「하이원 리조트」는 이름이 같아 그대로 — 새 이름으로 합치기
    page.fill('#layer .psheet.merge .cplace', '하이원 리조트')
    page.click('#layer .psheet.merge [data-act="gal:msave"]')
    page.wait_for_timeout(1100)
    out["병합① 호출"] = [dict(x) for x in META_CALLS]
    out["병합① 뒤"] = {"meta": place_meta(), "panels": panels(page), "chips": chips(page),
                     "toast": toast_text(page), "state": pick_state(page)}
    page.screenshot(path=os.path.join(SHOTS, "travel-merge-done-390.png"))

    # ── ⑦ 「기타 일정」(1~4장짜리 장소 묶음)까지 한 이름으로 병합 ──────────────
    page.click('#view .galpanel[data-place="하이원 리조트"] .ghead .gjck')
    page.wait_for_timeout(200)
    page.click('#view .galpanel[data-place="기타 일정"] .ghead .gjck')
    page.wait_for_timeout(250)
    out["기타 일정 체크"] = pick_state(page)
    page.click('[data-act="gal:merge"]')
    page.wait_for_selector('#layer .psheet.merge', timeout=4000)
    page.wait_for_timeout(250)
    out["기타 일정 병합 창"] = page.evaluate("""() => {
      const s = document.querySelector('#layer .psheet.merge');
      return { note: s.querySelector('.pnote').innerText.replace(/\\s+/g, ' ').trim(),
               chips: Array.from(s.querySelectorAll('[data-act="gal:mpick"]')).map(b => b.dataset.place),
               input: s.querySelector('.cplace').value };
    }""")
    del META_CALLS[:]
    page.fill('#layer .psheet.merge .cplace', '정선 여행')
    page.click('#layer .psheet.merge [data-act="gal:msave"]')
    page.wait_for_timeout(1400)
    out["병합② 호출"] = [dict(x) for x in META_CALLS]
    out["병합② 뒤"] = {"meta": place_meta(), "panels": panels(page), "chips": chips(page),
                     "toast": toast_text(page), "state": pick_state(page)}
    page.screenshot(path=os.path.join(SHOTS, "travel-merge-all-390.png"))

    # ── ⑦-2 고른 사진을 ✕ 로 지우면 선택에서도 빠지고 장수가 맞음 ─────────
    page.click('.ph[data-id="t1/photo9.svg"] .selbox')
    page.wait_for_timeout(220)
    out["지우기 전"] = pick_state(page)
    page.click('.ph[data-id="t1/photo9.svg"] .del')
    page.wait_for_timeout(1200)
    out["지운 뒤"] = pick_state(page)

    # ── ⑧ 잠금을 다시 걸면 체크·병합 줄이 사라짐 ───────────────────────────
    page.click('#view .galpanel[data-place="정선 아리랑시장"] .ghead .gjck')
    page.wait_for_timeout(200)
    page.click('[data-act="tab:lock"]')
    page.wait_for_timeout(500)
    out["다시 잠금"] = pick_state(page)
    out["모바일 콘솔 오류"] = list(errors)
    ctx.close()

    # ── ⑨ 가족 공유 화면 — 체크 없음 · 사진은 뷰어 ───────────────────────────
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
    out["가족 화면"] = page2.evaluate("""() => ({
      selbox: document.querySelectorAll('.ph .selbox').length,
      gjckBar: document.querySelectorAll('#galJumpBar .gjck').length,
      gjckPanel: document.querySelectorAll('#view .galpanel .gjck').length,
      selbar: !!document.getElementById('galSelBar'),
      placebar: !!document.getElementById('galPlaceBar'),
      del: document.querySelectorAll('.grid3 .ph .del').length })""")
    page2.click('.ph[data-id="t1/photo1.svg"]')
    page2.wait_for_selector("#layer .viewer", timeout=4000)
    page2.wait_for_timeout(250)
    out["가족 — 뷰어"] = page2.evaluate("() => !!document.querySelector('#layer .viewer')")
    out["가족 콘솔 오류"] = list(errors2)
    ctx2.close()

    # ── ⑩ PC(1280) — 제목 줄이 한 줄에 겹침 없이, 체크도 같은 자리에 ───────────
    reset_items()
    ctx3 = browser.new_context(viewport={"width": 1280, "height": 900})
    page3 = ctx3.new_page()
    errors3 = []
    page3.on("console", lambda m: errors3.append(m.text) if m.type == "error" else None)
    page3.on("pageerror", lambda e: errors3.append("pageerror: " + str(e)))
    page3.route("**/r2mock.workers.dev/**", route_handler)
    seed_page(page3)
    open_gallery(page3)
    page3.click('#galJumpBar .gjall')
    page3.wait_for_timeout(400)
    page3.click('[data-act="tab:lock"]')
    page3.wait_for_timeout(3400)
    out["PC 헤더 정렬"] = head_layout(page3)
    out["PC 점검"] = pick_state(page3)
    page3.screenshot(path=os.path.join(SHOTS, "travel-placeck-head-1280.png"))
    page3.click('#view .galpanel[data-place="하이원 리조트"] .ghead .gjck')
    page3.wait_for_timeout(200)
    page3.click('#view .galpanel[data-place="기타 일정"] .ghead .gjck')
    page3.wait_for_timeout(250)
    out["PC 2곳 체크"] = pick_state(page3)
    page3.screenshot(path=os.path.join(SHOTS, "travel-placeck-merge-1280.png"))
    out["PC 콘솔 오류"] = list(errors3)
    ctx3.close()
    browser.close()


def main():
    proc = serve()
    out = {}
    try:
        with sync_playwright() as pw:
            run(pw, out)
    finally:
        proc.terminate()
    print(json.dumps(out, ensure_ascii=False, indent=2))

    lock = out["잠금 상태"]
    unlock = out["잠금 해제"]
    c1, c2 = out["체크 1장"], out["체크 2장"]
    drag_mid, drag_end = out["끌어 선택 중"], out["끌어 선택 끝"]
    drag_off = out["끌어 선택 풀기"]
    scroll = out["스크롤로 취소"]
    p1, p2 = out["장소 1곳 체크"], out["장소 2곳 체크"]
    modal = out["병합 창"]
    m1calls, m1 = out["병합① 호출"], out["병합① 뒤"]
    m2modal = out["기타 일정 병합 창"]
    m2calls, m2 = out["병합② 호출"], out["병합② 뒤"]
    relock = out["다시 잠금"]
    fam = out["가족 화면"]
    selbar_pos = out["선택 줄 위치"]
    lay390 = out["헤더 정렬 390"]
    lay390b = out["헤더 정렬 390 체크뒤"]
    lay_pc = out["PC 헤더 정렬"]
    pc_pick = out["PC 2곳 체크"]

    def heads_ok(lay):
        return bool(lay) and all(r["rows"] <= 2 and not r["overlap"] and not r["outRight"]
                                 and r["h"] <= 60 and any(v.startswith(".gjck:보임") for v in r["vis"])
                                 for r in lay)

    def heads_open(lay):
        return {r["place"]: r["open"] for r in lay}

    p2_panels = {p["place"]: p["count"] for p in m2["panels"]}
    checks = {
        "잠금 — 체크·삭제·선택줄·병합줄 없음": lock["selbox"] == 0 and lock["del"] == 0
            and lock["bar"] is None and lock["placeBar"] is False and lock["startBtn"] == 0,
        "잠금 — 사진을 누르면 뷰어": out["잠금 — 뷰어"]["viewer"] is True,
        "잠금 해제 — ☑ 선택 버튼 없이 체크 10장이 바로 보임": unlock["startBtn"] == 0
            and unlock["selbox"] == 10 and unlock["selmode"] == 10,
        "잠금 해제 — ✕ 삭제 버튼도 그대로 10개": unlock["del"] == 10,
        "체크를 누르면 선택(뷰어 안 열림) 1장 → 2장": c1["viewer"] is False and c1["bar"] == "1장 선택"
            and c1["picked"] == ["t1/photo7.svg"] and c2["bar"] == "2장 선택"
            and c2["picked"] == ["t1/photo7.svg", "t1/photo8.svg"],
        "선택 줄 — 390px 한 줄·겹침 없음·화면 안": selbar_pos and not selbar_pos["overlap"]
            and not selbar_pos["outRight"] and selbar_pos["h"] <= 80 and selbar_pos["bottom"] >= 800,
        "사진 자체를 누르면 뷰어(고른 것 유지)": out["사진 누르면 뷰어(선택 유지)"]["viewer"] is True
            and len(out["사진 누르면 뷰어(선택 유지)"]["picked"]) == 2,
        "✕ 선택 해제 — 줄이 사라지고 체크는 그대로": out["선택 해제"]["bar"] is None
            and out["선택 해제"]["picked"] == [] and out["선택 해제"]["selbox"] == 10,
        "꾹 눌러 끌기 — 지나간 사진이 범위로 선택(4장)": drag_end["picked"] == [
            "t1/photo2.svg", "t1/photo3.svg", "t1/photo4.svg", "t1/photo5.svg"]
            and drag_end["bar"] == "4장 선택" and drag_end["viewer"] is False,
        "끌기 — 손을 떼도 선택 유지·뷰어 안 열림": drag_end["viewer"] is False and drag_mid["picked"] == drag_end["picked"],
        "이미 고른 사진부터 끌면 범위를 도로 풂": drag_off["picked"] == [] and drag_off["bar"] is None,
        "길게 누르기 전에 움직이면(스크롤) 선택 안 함": scroll["picked"] == [] and scroll["viewer"] is False,
        "터치로 꾸 누루어 끌기 — 범위 선택·화면 안 스크롤": out["터치 끌기 끝"]["picked"] == [
            "t1/photo3.svg", "t1/photo4.svg", "t1/photo5.svg", "t1/photo6.svg"]
            and out["터치 끌기 스크롤"] == 0 and out["터치 끌기 끝"]["viewer"] is False,
        "장소 패널마다 체크(전체 제외 4곳)·상단 고정바엔 없음": [c["place"] for c in unlock["cks"]] == [
            "하이원 리조트", "기타 일정", "정선 아리랑시장", "위치 미분류"]
            and unlock["cksBar"] == 0 and lock["cksBar"] == 0,
        "390 제목 줄 — 체크·▾이름·장수·✏️·🗑 한 줄·겹침 없음": heads_ok(lay390) and heads_ok(lay390b),
        "390 제목 줄 — 체크를 눌러도 패널이 접히지 않음": heads_open(out["체크 전 헤더"]) == heads_open(out["체크 뒤 헤더"])
            and all(v for v in heads_open(out["체크 뒤 헤더"]).values()),
        "390 제목 줄 — 고른 패널 체크가 켜짐·나머지는 꺼짐": [c["place"] for c in p1["cks"] if c["on"]] == ["하이원 리조트"],
        "PC(1280) 제목 줄 — 한 줄·겹침 없음·체크 보임": heads_ok(lay_pc),
        "PC(1280) — 2곳 체크하면 병합 버튼": pc_pick["cksBar"] == 0 and pc_pick["mergeBtn"] == 1
            and "📍 2곳" in pc_pick["placeBarText"],
        "장소 1곳 — 줄은 뜨지만 병합 버튼 없음": p1["placeBar"] is True and p1["mergeBtn"] == 0
            and p1["placeBarText"].startswith("📍 1곳"),
        "장소 2곳 — 병합 버튼 생김": p2["mergeBtn"] == 1 and "📍 2곳" in p2["placeBarText"],
        "병합 창 — 고른 장소·장수·이름 입력·기본 이름": "7장" in modal["note"]
            and modal["chips"] == ["하이원 리조트", "위치 미분류"]
            and modal["input"] == "하이원 리조트" and modal["cancel"],
        "병합① — 「위치 미분류」 사진을 keys 로 옮김": any(
            c.get("place") == "하이원 리조트" and "t1/clip3.mp4" in (c.get("keys") or []) for c in m1calls),
        "병합① — 클립이 하이원 리조트로 · 패널 7장": m1["meta"].get("t1/clip3.mp4") == "하이원 리조트"
            and {p["place"]: p["count"] for p in m1["panels"]}.get("하이원 리조트") == 7
            and "위치 미분류" not in {p["place"] for p in m1["panels"]},
        "병합① — 토스트·병합 줄 정리": "합쳤습니다" in m1["toast"] and m1["state"]["placeBar"] is False,
        "기타 일정 체크 — 안의 작은 장소까지 합처 10장": "10장" in out["기타 일정 체크"]["placeBarText"]
            and out["기타 일정 체크"]["mergeBtn"] == 1,
        "기타 일정 병합 창 — 기타 일정 칩·기본 이름은 실제 장소": "기타 일정" in m2modal["chips"]
            and m2modal["input"] == "하이원 리조트" and "10장" in m2modal["note"],
        "병합② — 이름 있는 장소는 oldPlace 로 한 번씩": sorted([c.get("oldPlace") for c in m2calls if c.get("oldPlace")])
            == sorted(["하이원 리조트", "제천휴게소", "M650 박물관"]),
        "병합② — 10장 모두 「정선 여행」·패널 10장": all(v == "정선 여행" for v in m2["meta"].values())
            and len(m2["meta"]) == 10 and p2_panels.get("정선 여행") == 10,
        "병합② — 빈 패널(정선 아리랑시장)은 그대로": p2_panels.get("정선 아리랑시장", None) == 0,
        "병합② — 토스트·칩 갱신": "정선 여행" in m2["toast"] and any("정선 여행" in c and "(10)" in c for c in m2["chips"]),
        "고른 사진을 지우면 선택에서도 빠짐(사진 9장)": out["지우기 전"]["bar"] == "1장 선택"
            and out["지운 뒤"]["bar"] is None and out["지운 뒤"]["picked"] == []
            and out["지운 뒤"]["ph"] == 9,
        "다시 잠금 — 체크·병합 줄 사라짐": relock["selbox"] == 0 and relock["placeBar"] is False
            and relock["cks"] == [],
        "가족 화면 — 체크 없음·삭제 없음·줄 없음": fam["selbox"] == 0 and fam["gjckBar"] == 0
            and fam["gjckPanel"] == 0 and fam["selbar"] is False and fam["placebar"] is False and fam["del"] == 0,
        "가족 화면 — 사진은 뷰어로": out["가족 — 뷰어"] is True,
        "콘솔 오류 0": not out["모바일 콘솔 오류"] and not out["가족 콘솔 오류"] and not out["PC 콘솔 오류"],
    }
    print("\n--- checks ---")
    for k, v in checks.items():
        print(("PASS  " if v else "FAIL  ") + k)
    print("RESULT:", "PASS" if all(checks.values()) else "FAIL")
    return 0 if all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
