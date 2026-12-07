"""상단 통합 자물쇠 · 정산 돈 아이콘 검증 — 여행 앱 탭 줄.

확인하는 것
  1. 탭 줄이 `📅 일정 · 🅿️ 주차 · 🎒 준비물 · 📷 갤러리 · 💰 정산` + `🔒` 한 줄로,
     390px 폰에서도 줄바꿈·잘림·가로 넘침 없이 보임
  2. 스크롤을 많이 내려도 탭 줄이 화면 맨 위(top 0)에 딱 붙고, 그 위로 본문이 비쳐 보이지 않음
  3. 각 탭 본문에 따로 있던 개별 자물쇠가 사라지고, 상단 자물쇠 하나로
     일정·주차·준비물·정산의 편집 모드가 함께 켜지고 꺼짐
  4. 💰 정산의 지문/비밀번호 보안 잠금은 그대로 — 열어도 편집 잠금이 꺼져 있으면 보기만 되고,
     상단 자물쇠를 풀면 결제 추가·구분 변경·금액 입력이 살아남
  5. 가족 공유(?family=) 화면에는 편집 자물쇠가 없고 정산 탭도 없음
  6. 콘솔 오류 0건

    python3 tests/lock-tabs-test.py        # 모바일 390 · PC 1280
"""
import json
import os
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8877
BASE = "http://127.0.0.1:%d/" % PORT
SHOTS = os.path.join(ROOT, "tests", "shots")
TRAVEL_URL = "https://api.github.com/repos/NOHHYUNWOOK/travel-data/contents/data"

ITEMS = []
for i in range(1, 25):
    ITEMS.append({
        "id": "it%d" % i, "date": "2026-12-13" if i <= 12 else "2026-12-14",
        "slot": "오전" if i % 2 else "오후", "kind": "일정",
        "title": "항목 %d — 스크롤 확인용 일정" % i, "memo": "메모",
        "moveBy": "car", "moveTime": "30분", "park": "매장앞", "parkFee": "3000" if i <= 3 else "",
        "pack": ["옷", "속옷"], "budget": "10000" if i <= 2 else "", "spend": "8000" if i <= 2 else "",
    })
TRIP = {"id": "t1", "title": "[테스트] 상단 통합 자물쇠", "start": "2026-12-13", "end": "2026-12-16",
        "packExtra": [], "packCheck": {}, "created": 1, "updated": 1, "items": ITEMS}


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
    headers = {"Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*"}
    if "family" in url:
        body = {"ok": True, "trips": [TRIP], "updatedAt": 1, "packingUpdatedAt": 1}
        route.fulfill(status=200, headers=headers, body=json.dumps(body, ensure_ascii=False))
        return
    if "travel-data" in url:
        if method == "PUT":
            route.fulfill(status=200, headers=headers, body=json.dumps(
                {"content": {"sha": "pushed"}, "commit": {"sha": "c1", "message": "t"}}))
            return
        if url.rstrip("/").endswith("/data"):
            route.fulfill(status=200, headers=headers, body=json.dumps(
                [{"name": "trips.json", "sha": "s1", "type": "file", "url": TRAVEL_URL + "/trips.json"}]))
            return
        seed = {"v": 1, "app": "travel", "updatedAt": 0, "years": [2026],
                "kinds": ["이동", "식사", "일정", "숙박"], "parks": ["도보", "매장앞"], "trips": [TRIP]}
        route.fulfill(status=200, headers=headers, body=json.dumps(seed, ensure_ascii=False))
        return
    route.continue_()


def seed_page(page, unlock=True):
    seed = {"v": 1, "app": "travel", "updatedAt": int(time.time() * 1000), "years": [2026],
            "kinds": ["이동", "식사", "일정", "숙박"], "parks": ["도보", "매장앞"], "trips": [TRIP]}
    cfg = {"url": TRAVEL_URL, "token": "mock_token", "auto": True,
           "lastSync": int(time.time() * 1000), "lastMsg": "연결됨"}
    unlock_js = "sessionStorage.setItem('travel.unlock','1');" if unlock else ""
    page.add_init_script(
        "try{localStorage.setItem('travel.state.v1', %s);"
        "localStorage.setItem('travel.sync.v1', %s);%s}catch(e){}"
        % (json.dumps(json.dumps(seed, ensure_ascii=False)), json.dumps(json.dumps(cfg)), unlock_js))


def bar_info(page):
    return page.evaluate("""() => {
      const bar = document.querySelector('#tabbar');
      const nav = document.querySelector('.tabs');
      if (!bar || !nav) return null;
      const b = bar.getBoundingClientRect();
      const tabs = Array.from(nav.querySelectorAll('.tab')).map(t => {
        const r = t.getBoundingClientRect();
        return {label: t.textContent.trim(), left: Math.round(r.left), right: Math.round(r.right),
                top: Math.round(r.top), w: Math.round(r.width), sw: t.scrollWidth, cw: t.clientWidth};
      });
      const lock = nav.querySelector('.lockbtn');
      const lr = lock ? lock.getBoundingClientRect() : null;
      return {
        barTop: Math.round(b.top), barBottom: Math.round(b.bottom), barW: Math.round(b.width),
        tabs: tabs,
        lock: lock ? {text: lock.textContent.trim(), left: Math.round(lr.left), right: Math.round(lr.right),
                      top: Math.round(lr.top), w: Math.round(lr.width), h: Math.round(lr.height)} : null,
        vw: window.innerWidth, docW: document.documentElement.scrollWidth, scrollY: Math.round(window.scrollY),
        topEl: (() => { const e = document.elementFromPoint(Math.round(window.innerWidth / 2), 2);
                        return e ? (e.closest('#tabbar') ? 'tabbar' : (e.className || e.tagName)) : null; })(),
      };
    }""")


def edit_state(page):
    return page.evaluate("""() => ({
      lockText: (document.querySelector('.tabs .lockbtn') || {}).textContent,
      lockOn: !!document.querySelector('.tabs .lockbtn.on'),
      addBtn: !!document.querySelector('[data-act="item:new"]'),
      toolLocks: document.querySelectorAll('.toolbar [data-act="tab:lock"]').length,
      bodyLocks: document.querySelectorAll('.tabbody [data-act="tab:lock"]').length,
    })""")


def run_mobile(pw, out):
    browser = pw.chromium.launch()
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                              user_agent=("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
                                          "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 "
                                          "Mobile/15E148 Safari/604.1"))
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.route("**/api.github.com/**", route_handler)
    seed_page(page)
    page.goto(BASE, wait_until="networkidle")
    page.wait_for_selector('[data-act="trip:open"]')
    page.click('[data-act="trip:open"]')
    page.wait_for_selector(".tabs .lockbtn")
    os.makedirs(SHOTS, exist_ok=True)

    # ① 탭 줄 — 5개 탭 + 자물쇠 한 줄
    top = bar_info(page)
    out["모바일 탭 줄"] = top
    out["모바일 기본 상태"] = edit_state(page)
    page.screenshot(path=os.path.join(SHOTS, "lock-01-mobile-top.png"))

    # 잠금 풀기 → 모든 탭 편집 (모바일)
    page.click(".tabs .lockbtn")
    page.wait_for_selector('[data-act="item:new"]')
    out["모바일 잠금 푼 뒤"] = edit_state(page)
    page.screenshot(path=os.path.join(SHOTS, "lock-02-mobile-unlocked.png"))

    # ② 스크롤 600 — 탭 줄이 화면 맨 위(top 0)에 붙고 그 위로 본문이 안 비침
    page.evaluate("window.scrollTo(0, 600)")
    page.wait_for_timeout(350)
    out["모바일 스크롤 뒤"] = bar_info(page)
    page.screenshot(path=os.path.join(SHOTS, "lock-03-mobile-scrolled.png"))
    # 스크롤한 채로 자물쇠 클릭 → 바로 잠금
    page.click(".tabs .lockbtn")
    page.wait_for_timeout(250)
    out["모바일 스크롤 상태 잠금 클릭"] = edit_state(page)
    page.screenshot(path=os.path.join(SHOTS, "lock-04-mobile-scrolled-locked.png"))
    page.click(".tabs .lockbtn")   # 다시 편집 모드
    page.wait_for_timeout(200)
    # ②-1 스크롤한 자리에서 바로 편집 — 항목을 누르면 편집 창이 열림
    page.click(".mrow.sch")
    page.wait_for_selector("#iTitle", timeout=4000)
    out["스크롤 상태에서 항목 편집"] = page.evaluate("() => ({modal: !!document.querySelector('#iTitle'), scrollY: Math.round(window.scrollY)})")
    page.click('[data-act="modal:close"]')
    page.wait_for_timeout(200)

    # ③ 탭마다 편집 모드 함께 전환 — 일정·주차·준비물
    per_tab = {}
    for tab in ("schedule", "park", "packing"):
        page.click('[data-tab="%s"]' % tab)
        page.wait_for_timeout(150)
        per_tab[tab] = page.evaluate("""() => ({
          lockOn: !!document.querySelector('.tabs .lockbtn.on'),
          innerLocks: document.querySelectorAll('.toolbar [data-act="tab:lock"], .tabbody [data-act="tab:lock"]').length,
          scheduleAdd: !!document.querySelector('[data-act="item:new"]'),
          packAdd: !!document.querySelector('#packNew'),
        })""")
    out["모바일 탭별 편집"] = per_tab
    page.screenshot(path=os.path.join(SHOTS, "lock-05-mobile-packing.png"))

    # ④ 정산 — 지문 잠금은 그대로, 편집 자물쇠는 따로
    page.click('[data-act="tab:lock"]')      # 편집 잠금
    page.wait_for_timeout(150)
    page.click('[data-tab="settle"]')
    page.wait_for_timeout(400)
    settle_locked_edit = page.evaluate("""() => ({
      lockOn: !!document.querySelector('.tabs .lockbtn.on'),
      expNew: !!document.querySelector('[data-act="exp:new"]'),
      ledger: !!document.querySelector('[data-act="ledger:open"]'),
      relock: !!document.querySelector('[data-act="settle:lock"]'),
      kindSels: document.querySelectorAll('[data-kindsel]').length,
      moneyInputs: document.querySelectorAll('[data-money]').length,
      amounts: document.querySelectorAll('.mrow .money, .mrow .sub').length,
      amountText: (document.querySelector('.toolbar.settletop .lbl') || {}).textContent || '',
    })""")
    out["정산 · 편집 잠금 상태"] = settle_locked_edit
    page.screenshot(path=os.path.join(SHOTS, "lock-06-mobile-settle-locked.png"))

    page.click(".tabs .lockbtn")
    page.wait_for_timeout(300)
    settle_edit = page.evaluate("""() => ({
      lockOn: !!document.querySelector('.tabs .lockbtn.on'),
      expNew: !!document.querySelector('[data-act="exp:new"]'),
      ledger: !!document.querySelector('[data-act="ledger:open"]'),
      kindSels: document.querySelectorAll('[data-kindsel]').length,
    })""")
    out["정산 · 편집 잠금 푼 상태"] = settle_edit
    page.screenshot(path=os.path.join(SHOTS, "lock-07-mobile-settle-edit.png"))

    out["모바일 콘솔 오류"] = errors
    browser.close()


def run_pc(pw, out):
    browser = pw.chromium.launch()
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.route("**/api.github.com/**", route_handler)
    seed_page(page)
    page.goto(BASE, wait_until="networkidle")
    page.wait_for_selector('[data-act="trip:open"]')
    page.click('[data-act="trip:open"]')
    page.wait_for_selector(".tabs .lockbtn")
    os.makedirs(SHOTS, exist_ok=True)

    out["PC 탭 줄"] = bar_info(page)
    page.screenshot(path=os.path.join(SHOTS, "lock-08-pc-top.png"))

    page.click(".tabs .lockbtn")
    page.wait_for_selector('[data-act="item:new"]')
    out["PC 잠금 푼 뒤"] = edit_state(page)
    page.evaluate("window.scrollTo(0, 700)")
    page.wait_for_timeout(350)
    out["PC 스크롤 뒤"] = bar_info(page)
    page.screenshot(path=os.path.join(SHOTS, "lock-09-pc-scrolled.png"))

    # 정산 탭 — 편집 잠금이면 보기만, 풀면 💳/＋ 버튼과 입력칸이 살아남
    page.click('.tabs .lockbtn')          # 편집 잠금으로 돌려놓기
    page.click('[data-tab="settle"]')
    page.wait_for_timeout(300)
    page.evaluate("window.scrollTo(0, 0)")
    page.wait_for_timeout(200)
    out["PC 정산 잠금"] = page.evaluate("""() => ({
      expNew: !!document.querySelector('[data-act="exp:new"]'),
      relock: !!document.querySelector('[data-act="settle:lock"]'),
      kindSels: document.querySelectorAll('[data-kindsel]').length,
      moneyInputs: document.querySelectorAll('[data-money]').length,
      moneyTexts: document.querySelectorAll('.grid .c-money .money').length,
      moneyColW: Math.round((document.querySelector('.grid th.c-money') || {getBoundingClientRect: () => ({width: 0})}).getBoundingClientRect().width),
    })""")
    page.screenshot(path=os.path.join(SHOTS, "lock-12-pc-settle-locked.png"))
    page.click('.tabs .lockbtn')
    page.wait_for_timeout(300)
    out["PC 정산"] = page.evaluate("""() => ({
      expNew: !!document.querySelector('[data-act="exp:new"]'),
      kindSels: document.querySelectorAll('[data-kindsel]').length,
      moneyInputs: document.querySelectorAll('[data-money]').length,
      moneyColW: Math.round((document.querySelector('.grid th.c-money') || {getBoundingClientRect: () => ({width: 0})}).getBoundingClientRect().width),
    })""")
    page.screenshot(path=os.path.join(SHOTS, "lock-10-pc-settle.png"))

    out["PC 콘솔 오류"] = errors
    browser.close()


def run_family(pw, out):
    browser = pw.chromium.launch()
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                              user_agent=("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
                                          "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 "
                                          "Mobile/15E148 Safari/604.1"))
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.route("**/api.github.com/**", route_handler)
    page.route("**/family/**", route_handler)
    page.goto(BASE + "?family=" + "A" * 22 + "&w=" + "https://example.workers.dev", wait_until="networkidle")
    page.wait_for_selector('[data-act="fam:trip"]', timeout=5000)
    page.click('[data-act="fam:trip"]')
    page.wait_for_selector('.tabs')
    page.wait_for_timeout(200)
    out["가족 화면"] = page.evaluate("""() => ({
      lock: document.querySelectorAll('.tabs .lockbtn').length,
      tabs: Array.from(document.querySelectorAll('.tab')).map(t => t.textContent.trim()),
      tabbar: !!document.querySelector('#tabbar'),
      tabbarTop: Math.round(document.querySelector('#tabbar').getBoundingClientRect().top),
    })""")
    page.evaluate("window.scrollTo(0, 700)")
    page.wait_for_timeout(300)
    out["가족 스크롤"] = page.evaluate("""() => ({scrollY: Math.round(window.scrollY),
      top: Math.round(document.querySelector('#tabbar').getBoundingClientRect().top),
      topEl: (() => { const e = document.elementFromPoint(195, 2);
                      return e ? (e.closest('#tabbar') ? 'tabbar' : (e.className || e.tagName)) : null; })()})""")
    page.evaluate("window.scrollTo(0, 0)")
    page.wait_for_timeout(200)
    page.screenshot(path=os.path.join(SHOTS, "lock-11-family.png"))
    out["가족 콘솔 오류"] = errors
    browser.close()


def main():
    proc = serve()
    out = {}
    try:
        with sync_playwright() as pw:
            run_mobile(pw, out)
            run_pc(pw, out)
            run_family(pw, out)
    finally:
        proc.terminate()
    print(json.dumps(out, ensure_ascii=False, indent=2))

    def one_line(b):
        if not b or not b.get("tabs"):
            return False
        tops = {t["top"] for t in b["tabs"]}
        return len(tops) == 1 and all(t["right"] <= b["vw"] for t in b["tabs"] + [b["lock"]])

    def bar_full(b):
        if not b:
            return False
        return b["barTop"] <= 1 and b["barW"] >= b["vw"] - 1 and b["topEl"] == "tabbar"

    labels = [t["label"] for t in out["모바일 탭 줄"]["tabs"]]
    checks = {
        "탭 5개 + 정산 돈 아이콘": labels == ["📅 일정", "🅿️ 주차", "🎒 준비물", "📷 갤러리", "💰 정산"],
        "모바일 한 줄 (줄바꿈·잘림 없음)": one_line(out["모바일 탭 줄"]),
        "모바일 가로 넘침 없음": out["모바일 탭 줄"]["docW"] <= out["모바일 탭 줄"]["vw"] + 1,
        "모바일 자물쇠 보임": out["모바일 탭 줄"]["lock"]["text"] == "🔒",
        "모바일 기본 편집 잠금 + 개별 자물쇠 없음": out["모바일 기본 상태"] ==
            {"lockText": "🔒", "lockOn": False, "addBtn": False, "toolLocks": 0, "bodyLocks": 0},
        "모바일 잠금 풀면 모든 탭 편집": out["모바일 잠금 푼 뒤"]["lockOn"] and out["모바일 잠금 푼 뒤"]["addBtn"],
        "스크롤 시 탭 줄 top 0 + 위로 안 비침": bar_full(out["모바일 스크롤 뒤"]) and out["모바일 스크롤 뒤"]["scrollY"] > 300,
        "스크롤 상태에서 자물쇠 클릭 → 잠금": (not out["모바일 스크롤 상태 잠금 클릭"]["lockOn"]) and
            (not out["모바일 스크롤 상태 잠금 클릭"]["addBtn"]),
        "탭마다 개별 자물쇠 없음": all(v["innerLocks"] == 0 and v["lockOn"] for v in out["모바일 탭별 편집"].values()),
        "스크롤 상태에서 바로 편집": out["스크롤 상태에서 항목 편집"]["modal"],
        "정산 · 편집 잠금 상태는 보기만": (not out["정산 · 편집 잠금 상태"]["expNew"]) and
            (not out["정산 · 편집 잠금 상태"]["ledger"]) and out["정산 · 편집 잠금 상태"]["kindSels"] == 0 and
            out["정산 · 편집 잠금 상태"]["moneyInputs"] == 0 and out["정산 · 편집 잠금 상태"]["relock"] and
            "예산" in out["정산 · 편집 잠금 상태"]["amountText"],
        "정산 · 편집 잠금 풀면 추가·수정 가능":
            (out["정산 · 편집 잠금 푼 상태"]["expNew"] and out["정산 · 편집 잠금 푼 상태"]["ledger"] and
             out["정산 · 편집 잠금 푼 상태"]["kindSels"] > 0),
        "PC 한 줄": one_line(out["PC 탭 줄"]),
        "PC 스크롤 시 top 0": bar_full(out["PC 스크롤 뒤"]),
        "PC 정산 편집": out["PC 정산"]["expNew"] and out["PC 정산"]["kindSels"] > 0,
        "PC 정산 잠금은 보기만(칸 너비 유지)": (not out["PC 정산 잠금"]["expNew"]) and
            out["PC 정산 잠금"]["kindSels"] == 0 and out["PC 정산 잠금"]["moneyInputs"] == 0 and
            out["PC 정산 잠금"]["moneyTexts"] > 0 and
            abs(out["PC 정산 잠금"]["moneyColW"] - out["PC 정산"]["moneyColW"]) <= 40,
        "가족 화면 자물쇠 없음 + 정산 숨김": out["가족 화면"]["lock"] == 0 and
            out["가족 화면"]["tabs"] == ["📅 일정", "🅿️ 주차", "🎒 준비물", "📷 갤러리"] and
            out["가족 스크롤"]["top"] <= 1 and out["가족 스크롤"]["topEl"] == "tabbar",
        "콘솔 오류 0": not out["모바일 콘솔 오류"] and not out["PC 콘솔 오류"] and not out["가족 콘솔 오류"],
    }
    print("\n--- checks ---")
    for k, v in checks.items():
        print(("PASS  " if v else "FAIL  ") + k)
    print("RESULT:", "PASS" if all(checks.values()) else "FAIL")
    return 0 if all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
