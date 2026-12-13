"""여행 앱 갤러리 — 바로 다중 선택 · 좌우 슬라이드 뷰어 · 뷰어 안 사진 추가 검증.

확인하는 것
  1. `＋ 사진 추가` 버튼이 `#galFile`(accept=image/*, multiple)을 바로 열고, 🎬 보조 버튼은 `#galVideo`(video/*)를 염
  2. 사진 3장을 한 번에 올리면 `#galStatus`에 `올리는 중… n / 3`이 보이고, 끝나면 목록·토스트가 갱신됨
  3. 뷰어가 좌우 스와이프(마우스 드래그·터치)·가장자리 ‹ › · 키보드 ← → · Esc 로 연속 전환/닫기
  4. 뷰어 안 `＋` 버튼으로 사진을 추가하면, 뷰어를 닫지 않은 채 장 수가 늘어남
  5. 동영상에서도 화살표로 다음 사진으로 넘어감
  6. 가족 공유(?family=)·공유(?share+) 화면에서도 같은 버튼·스와이프·뷰어 추가가 동작하고 삭제만 숨김
  7. 콘솔 오류 0건

    python3 tests/gallery-viewer-test.py        # 모바일 390×844
"""
import base64
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORKSPACE = os.path.dirname(os.path.dirname(ROOT))
PORT = 8879
BASE = "http://127.0.0.1:%d/" % PORT
W = "https://r2mock.workers.dev"
SHOTS = os.path.join(WORKSPACE, "browser")
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC")

TRIP = {"id": "t1", "title": "[테스트] 갤러리 슬라이드", "start": "2026-12-13", "end": "2026-12-14",
        "packExtra": [], "packCheck": {}, "created": 1, "updated": 1,
        "items": [{"id": "it1", "date": "2026-12-13", "slot": "오전", "kind": "일정", "title": "갤러리 확인",
                   "memo": "", "moveBy": "", "moveTime": "", "park": "", "parkFee": "", "pack": [], "budget": "", "spend": ""}]}

BASE_ITEMS = [{"key": "t1/photo1.svg", "name": "photo1.svg", "size": 1200, "type": "image/svg+xml", "uploaded": 1},
              {"key": "t1/photo2.svg", "name": "photo2.svg", "size": 2400, "type": "image/svg+xml", "uploaded": 2},
              {"key": "t1/clip3.mp4", "name": "clip3.mp4", "size": 52000, "type": "video/mp4", "uploaded": 3}]
COLORS = ["#2563eb", "#dc2626", "#059669"]
ITEMS = [dict(x) for x in BASE_ITEMS]


def reset_items():
    del ITEMS[:]
    ITEMS.extend(dict(x) for x in BASE_ITEMS)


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
    headers = {"Access-Control-Allow-Origin": "*", "Content-Type": "application/json; charset=utf-8"}
    if "/upload" in url:
        time.sleep(0.4)                      # 진행 표시(`올리는 중… n / 3`)를 눈으로 잡기 위해 조금 늦춤
        name = urllib.parse.parse_qs(urllib.parse.urlparse(url).query).get("name", ["up.png"])[0]
        ITEMS.append({"key": "t1/" + name, "name": name, "size": 900, "type": "image/png",
                      "uploaded": int(time.time() * 1000)})
        route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True, "key": "t1/" + name}))
        return
    if "/object" in url and route.request.method == "DELETE":
        key = urllib.parse.parse_qs(urllib.parse.urlparse(url).query).get("key", [""])[0]
        ITEMS[:] = [x for x in ITEMS if x["key"] != key]
        route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True}))
        return
    if url.rstrip("/").endswith("/list") or "/list?" in url:
        route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True, "items": ITEMS}))
        return
    if "/file/" in url:
        name = url.split("/file/")[-1].split("?")[0]
        if name.endswith(".mp4"):
            route.fulfill(status=200, headers={"Access-Control-Allow-Origin": "*", "Content-Type": "video/mp4"},
                          body=b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 512)
        elif name.endswith(".png"):
            route.fulfill(status=200, headers={"Access-Control-Allow-Origin": "*", "Content-Type": "image/png"},
                          body=PNG)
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


def viewer_state(page):
    return page.evaluate("""() => {
      const v = document.querySelector('#layer .viewer');
      if (!v) return {open: false};
      const st = v.querySelector('.vstage');
      const media = st && st.firstElementChild;
      const nav = v.querySelector('.vnav');
      const r = nav.getBoundingClientRect();
      const add = v.querySelector('.vadd');
      return {
        open: true, count: (v.querySelector('.vcount') || {}).textContent.trim(),
        size: (v.querySelector('.vsize') || {}).textContent,
        tag: media ? media.tagName : null,
        vwrap: !!v.querySelector('.vvideo'),
        vidControls: v.querySelector('.vvideo video') ? v.querySelector('.vvideo video').hasAttribute('controls') : null,
        playBtn: !!v.querySelector('.vplay'),
        prevDisabled: v.querySelector('.vsw.prev').disabled,
        nextDisabled: v.querySelector('.vsw.next').disabled,
        vswW: Math.round(v.querySelector('.vsw.prev').getBoundingClientRect().width),
        vnavPadBottom: getComputedStyle(nav).paddingBottom,
        addBtn: add ? add.textContent.trim() : null,
        addAct: add ? add.dataset.act : null,
        vstat: (v.querySelector('.vstat') || {}).textContent,
        delDisplay: (v.querySelector('.vdel') || {}).style.display,
        bodyOverflow: document.body.style.overflow,
        touchAction: getComputedStyle(v.querySelector('.vbody')).touchAction,
        grid: document.querySelectorAll('.grid3 .ph').length,
      };
    }""")


def toast_text(page):
    return page.evaluate("() => { const t = document.querySelector('#toasts .toast'); return t ? t.textContent : ''; }")


def swipe_touch(ctx, page, x1, x2, y=420, steps=8):
    cdp = ctx.new_cdp_session(page)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x1, "y": y, "id": 1}]})
    for i in range(1, steps + 1):
        x = x1 + (x2 - x1) * i / steps
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x, "y": y, "id": 1}]})
        page.wait_for_timeout(12)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_timeout(330)


def swipe_mouse(page, x1, x2, y=420, steps=8):
    page.mouse.move(x1, y)
    page.mouse.down()
    for i in range(1, steps + 1):
        page.mouse.move(x1 + (x2 - x1) * i / steps, y)
        page.wait_for_timeout(12)
    page.mouse.up()
    page.wait_for_timeout(330)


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
    page.wait_for_selector(".grid3 .ph", timeout=8000)
    page.wait_for_timeout(300)


def new_ctx(browser):
    return browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True,
                               user_agent=("Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 "
                                           "(KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"))


def tmp_images(n):
    tmp = tempfile.mkdtemp()
    out = []
    for i in range(1, n + 1):
        p = os.path.join(tmp, "pick%d.png" % i)
        with open(p, "wb") as f:
            f.write(PNG)
        out.append(p)
    return out


def upload_and_wait(page, files, expect_last=""):
    """#galFile 에 files 를 넣고 진행 문구를 모으며 끝날 때까지 기다립니다."""
    seen = []
    page.set_input_files("#galFile", files)
    for _ in range(80):
        s = page.evaluate("() => (document.getElementById('galStatus')||{}).textContent || ''")
        if s and (not seen or seen[-1] != s):
            seen.append(s)
        if expect_last and expect_last in toast_text(page):
            break
        page.wait_for_timeout(100)
    page.wait_for_timeout(500)
    return seen


def run(pw, out):
    browser = pw.chromium.launch()
    os.makedirs(SHOTS, exist_ok=True)
    reset_items()

    # ── 일반 모드 ─────────────────────────────────────────────
    ctx = new_ctx(browser)
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("dialog", lambda d: d.accept())
    page.route("**/r2mock.workers.dev/**", route_handler)
    seed_page(page)
    open_gallery(page)

    out["입력·버튼"] = page.evaluate("""() => {
      const f = document.getElementById('galFile'), g = document.getElementById('galVideo');
      return {
        fileAccept: f && f.getAttribute('accept'), fileMultiple: !!(f && f.multiple),
        videoAccept: g && g.getAttribute('accept'), videoMultiple: !!(g && g.multiple),
        toolbar: Array.from(document.querySelectorAll('.toolbar .btn')).map(b => b.textContent.trim()),
        grid: document.querySelectorAll('.grid3 .ph').length,
      };
    }""")
    page.screenshot(path=os.path.join(SHOTS, "gallery-01-grid.png"))

    # ① 버튼 → 어떤 input 이 열리는지
    page.evaluate("""() => { window.__picked = []; window.__oc = HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click = function(){ window.__picked.push(this.id); }; }""")
    page.click('.toolbar [data-act="gal:pick"]')
    page.click('.toolbar [data-act="gal:pickvid"]')
    out["버튼이 연 input"] = page.evaluate("() => window.__picked")
    page.evaluate("() => { HTMLInputElement.prototype.click = window.__oc; }")

    # ② 사진 3장 한 번에 올리기 — 진행 표시 + 완료 (모의 서버가 올린 만큼 목록에 더해 줌)
    seen = upload_and_wait(page, tmp_images(3), expect_last="3개 올렸습니다")
    out["업로드"] = {"statusSeen": seen, "toast": toast_text(page),
                     "status": page.evaluate("() => (document.getElementById('galStatus')||{}).textContent"),
                     "items": len(ITEMS), "grid": page.evaluate("() => document.querySelectorAll('.grid3 .ph').length")}
    page.wait_for_timeout(600)
    n1 = len(ITEMS)
    page.screenshot(path=os.path.join(SHOTS, "gallery-02-grid-after-upload.png"))

    # ③ 뷰어 열기
    page.click(".grid3 .ph")
    page.wait_for_selector("#layer .viewer", timeout=4000)
    page.wait_for_timeout(450)
    out["열림"] = viewer_state(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-03-viewer-1.png"))

    swipe_mouse(page, 320, 120)
    out["마우스 드래그 왼쪽"] = viewer_state(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-04-viewer-2.png"))

    # ④ 가장자리 › 버튼 (3번째는 동영상)
    page.click("#layer .vsw.next")
    page.wait_for_timeout(450)
    out["› 버튼"] = viewer_state(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-05-viewer-3-video.png"))

    page.keyboard.press("ArrowLeft")
    page.wait_for_timeout(380)
    out["← 키"] = viewer_state(page)
    page.keyboard.press("ArrowRight")
    page.wait_for_timeout(380)
    out["→ 키"] = viewer_state(page)
    page.keyboard.press("ArrowLeft")
    page.keyboard.press("ArrowLeft")
    page.wait_for_timeout(450)
    out["첫 장"] = viewer_state(page)

    # ⑤ 터치 스와이프
    swipe_touch(ctx, page, 330, 90)
    out["터치 왼쪽 1"] = viewer_state(page)
    swipe_touch(ctx, page, 330, 90)
    out["터치 왼쪽 2"] = viewer_state(page)
    swipe_touch(ctx, page, 90, 330)
    out["터치 오른쪽"] = viewer_state(page)

    swipe_mouse(page, 250, 225)
    out["짧은 드래그"] = viewer_state(page)

    # ⑥ 뷰어 안 ＋ 로 사진 추가 — 닫지 않은 채 장 수가 늘어야 함
    page.evaluate("() => { window.__picked = []; window.__oc2 = HTMLInputElement.prototype.click;"
                  "HTMLInputElement.prototype.click = function(){ window.__picked.push(this.id); }; }")
    page.click("#layer .vadd")
    out["뷰어 ＋ 가 연 input"] = page.evaluate("() => window.__picked")
    page.evaluate("() => { HTMLInputElement.prototype.click = window.__oc2; }")
    seen2 = upload_and_wait(page, tmp_images(1), expect_last="1개 올렸습니다")
    page.wait_for_timeout(500)
    out["뷰어에서 추가"] = {"seen": seen2, "state": viewer_state(page), "items": len(ITEMS)}
    page.screenshot(path=os.path.join(SHOTS, "gallery-06-viewer-after-add.png"))

    # ⑦ Esc 닫기
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    out["닫힘"] = page.evaluate("""() => ({layer: document.getElementById('layer').innerHTML.length,
      overflow: document.body.style.overflow, hasModal: document.body.classList.contains('has-modal')})""")
    page.screenshot(path=os.path.join(SHOTS, "gallery-07-grid-after-viewer-add.png"))

    # ⑧ 동영상 장에서 ‹ 로 이전
    page.click(".grid3 .ph >> nth=2")
    page.wait_for_selector("#layer .viewer", timeout=4000)
    page.wait_for_timeout(400)
    out["동영상 열림"] = viewer_state(page)
    page.click("#layer .vsw.prev")
    page.wait_for_timeout(450)
    out["동영상에서 ‹"] = viewer_state(page)
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)

    # ⑨ 뷰어에서 삭제 — 확인을 누르면 보던 자리에서 장 수가 줄고, 목록도 같이 줄어야 함
    page.click(".grid3 .ph")
    page.wait_for_selector("#layer .viewer", timeout=4000)
    page.wait_for_timeout(400)
    before = viewer_state(page)["count"]
    page.click("#layer .vdel")
    page.wait_for_timeout(1400)
    out["삭제"] = {"before": before, "state": viewer_state(page),
                   "grid": page.evaluate("() => document.querySelectorAll('.grid3 .ph').length")}
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)

    out["모바일 콘솔 오류"] = list(errors)
    ctx.close()

    # ── 가족 공유 ?family= ───────────────────────────────────
    reset_items()
    ctx2 = new_ctx(browser)
    page2 = ctx2.new_page()
    errors2 = []
    page2.on("console", lambda m: errors2.append(m.text) if m.type == "error" else None)
    page2.on("pageerror", lambda e: errors2.append("pageerror: " + str(e)))
    page2.route("**/r2mock.workers.dev/**", route_handler)
    seed_page(page2, with_state=False)
    open_gallery(page2, family=True, link=BASE + "?family=" + "A" * 22 + "&w=" + W)
    out["가족 화면"] = page2.evaluate("""() => {
      const f = document.getElementById('galFile'), g = document.getElementById('galVideo');
      return {fileAccept: f && f.getAttribute('accept'), fileMultiple: !!(f && f.multiple),
              videoMultiple: !!(g && g.multiple),
              toolbar: Array.from(document.querySelectorAll('.toolbar .btn')).map(b => b.textContent.trim()),
              delBtns: document.querySelectorAll('.grid3 .ph .del').length};
    }""")
    page2.click(".grid3 .ph")
    page2.wait_for_selector("#layer .viewer", timeout=4000)
    page2.wait_for_timeout(450)
    out["가족 뷰어"] = viewer_state(page2)
    page2.screenshot(path=os.path.join(SHOTS, "gallery-08-family-viewer.png"))
    page2.click("#layer .vsw.next")
    page2.wait_for_timeout(400)
    out["가족 뷰어 다음"] = viewer_state(page2)
    swipe_touch(ctx2, page2, 320, 80)
    out["가족 뷰어 스와이프"] = viewer_state(page2)
    page2.evaluate("() => { window.__picked = []; window.__oc3 = HTMLInputElement.prototype.click;"
                   "HTMLInputElement.prototype.click = function(){ window.__picked.push(this.id); }; }")
    page2.click("#layer .vadd")
    out["가족 뷰어 ＋"] = page2.evaluate("() => window.__picked")
    page2.evaluate("() => { HTMLInputElement.prototype.click = window.__oc3; }")
    seen3 = upload_and_wait(page2, tmp_images(2), expect_last="2개 올렸습니다")
    page2.wait_for_timeout(500)
    out["가족 뷰어 추가"] = {"seen": seen3, "state": viewer_state(page2), "items": len(ITEMS)}
    page2.screenshot(path=os.path.join(SHOTS, "gallery-09-family-viewer-after-add.png"))
    out["가족 콘솔 오류"] = list(errors2)
    ctx2.close()

    # ── 공유 ?share= (같은 guest 경로) ───────────────────────
    reset_items()
    ctx3 = new_ctx(browser)
    page3 = ctx3.new_page()
    errors3 = []
    page3.on("console", lambda m: errors3.append(m.text) if m.type == "error" else None)
    page3.on("pageerror", lambda e: errors3.append("pageerror: " + str(e)))
    page3.route("**/r2mock.workers.dev/**", route_handler)
    seed_page(page3, with_state=False)
    page3.goto(BASE + "?share=" + "B" * 22 + "&w=" + W, wait_until="networkidle")
    page3.wait_for_selector('[data-act="tab:set"][data-tab="gallery"]', timeout=8000)
    page3.click('[data-act="tab:set"][data-tab="gallery"]')
    page3.wait_for_selector(".grid3 .ph", timeout=8000)
    page3.wait_for_timeout(300)
    page3.click(".grid3 .ph")
    page3.wait_for_selector("#layer .viewer", timeout=4000)
    page3.wait_for_timeout(400)
    out["공유 뷰어"] = viewer_state(page3)
    page3.click("#layer .vsw.next")
    page3.wait_for_timeout(400)
    out["공유 뷰어 다음"] = viewer_state(page3)
    out["공유 콘솔 오류"] = list(errors3)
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

    inp = out["입력·버튼"]
    n1 = out["업로드"]["items"]            # 처음 3장 + 올린 3장
    ups = out["업로드"]
    add = out["뷰어에서 추가"]
    fam = out["가족 화면"]
    fam_after = out["가족 뷰어 추가"]
    checks = {
        "galFile = accept image/* + multiple": inp["fileAccept"] == "image/*" and inp["fileMultiple"],
        "galVideo = accept video/* + multiple": inp["videoAccept"] == "video/*" and inp["videoMultiple"],
        "툴바에 ＋ 사진 추가 + 🎬": "＋ 사진 추가" in inp["toolbar"] and "🎬" in inp["toolbar"],
        "＋ 사진 추가 → galFile, 🎬 → galVideo": out["버튼이 연 input"] == ["galFile", "galVideo"],
        "올리는 중… 1 / 3 표시": any("올리는 중" in s and "1 / 3" in s for s in ups["statusSeen"]),
        "올린 뒤 토스트 + 목록 6장": "3개 올렸습니다" in ups["toast"] and ups["grid"] == 6,
        "뷰어 1 / N": out["열림"]["count"] == "1 / %d" % n1 and out["열림"]["prevDisabled"] and not out["열림"]["nextDisabled"],
        "vbody touch-action pan-y": out["열림"]["touchAction"] == "pan-y",
        "하단 안전영역 padding": out["열림"]["vnavPadBottom"].startswith("14px"),
        "가장자리 화살표 44px": out["열림"]["vswW"] >= 44,
        "마우스 드래그 → 2 / N": out["마우스 드래그 왼쪽"]["count"] == "2 / %d" % n1,
        "› 버튼 → 3 / N + 동영상": out["› 버튼"]["count"] == "3 / %d" % n1 and out["› 버튼"]["vwrap"],
        "동영상은 직접 그린 재생 버튼(기본 컨트롤 없음)": out["› 버튼"]["playBtn"] and out["› 버튼"]["vidControls"] is False,
        "← 키 → 2 / N": out["← 키"]["count"] == "2 / %d" % n1,
        "→ 키 → 3 / N": out["→ 키"]["count"] == "3 / %d" % n1,
        "연속 ← ← → 1 / N": out["첫 장"]["count"] == "1 / %d" % n1 and out["첫 장"]["prevDisabled"],
        "터치 스와이프 왼쪽 → 2 / N": out["터치 왼쪽 1"]["count"] == "2 / %d" % n1,
        "터치 스와이프 왼쪽 → 3 / N": out["터치 왼쪽 2"]["count"] == "3 / %d" % n1,
        "터치 스와이프 오른쪽 → 2 / N": out["터치 오른쪽"]["count"] == "2 / %d" % n1,
        "45px 미만은 그대로": out["짧은 드래그"]["count"] == "2 / %d" % n1,
        "뷰어 ＋ 버튼 = gal:pick": out["열림"]["addBtn"] == "＋" and out["열림"]["addAct"] == "gal:pick",
        "뷰어 ＋ → galFile": out["뷰어 ＋ 가 연 input"] == ["galFile"],
        "뷰어 안에서 추가 → 장 수 증가": add["state"]["count"] == "2 / %d" % (n1 + 1) and add["state"]["open"],
        "뷰어 안 추가 진행 문구 보임": any("올리는 중" in s for s in add["seen"]),
        "Esc 닫기 + 스크롤 복구": out["닫힘"]["layer"] == 0 and out["닫힘"]["overflow"] == "" and not out["닫힘"]["hasModal"],
        "동영상에서 ‹ 로 이전": out["동영상 열림"]["vwrap"] and out["동영상에서 ‹"]["count"] == "2 / %d" % (n1 + 1),
        "뷰어에서 삭제 → 장 수·목록 감소": out["삭제"]["before"] == "1 / %d" % (n1 + 1)
            and out["삭제"]["state"]["count"] == "1 / %d" % n1 and out["삭제"]["grid"] == n1,
        "가족 화면 같은 버튼": fam["fileAccept"] == "image/*" and fam["fileMultiple"] and "＋ 사진 추가" in fam["toolbar"] and fam["videoMultiple"],
        "가족 삭제 버튼 숨김": fam["delBtns"] == 0 and out["가족 뷰어"]["delDisplay"] == "none",
        "가족 뷰어 ‹ › · 스와이프": out["가족 뷰어"]["count"] == "1 / 3" and out["가족 뷰어 다음"]["count"] == "2 / 3"
            and out["가족 뷰어 스와이프"]["count"] == "3 / 3",
        "가족 뷰어 ＋ → 추가": out["가족 뷰어 ＋"] == ["galFile"] and fam_after["state"]["count"] == "3 / 5",
        "공유(share) 뷰어 동작": out["공유 뷰어"]["count"] == "1 / 3" and out["공유 뷰어 다음"]["count"] == "2 / 3"
            and out["공유 뷰어"]["addAct"] == "gal:pick",
        "콘솔 오류 0": not out["모바일 콘솔 오류"] and not out["가족 콘솔 오류"] and not out["공유 콘솔 오류"],
    }
    print("\n--- checks ---")
    for k, v in checks.items():
        print(("PASS  " if v else "FAIL  ") + k)
    print("RESULT:", "PASS" if all(checks.values()) else "FAIL")
    return 0 if all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
