"""가족 화면 첫 화면에서 「우리 가족 여행」 설명 패널 제거 검증 — 여행 앱.

확인하는 것
  1. 가족 공유 첫 화면(`?family=`)에 `.famhead` 설명 패널이 없고,
     `우리 가족 여행`·`지난 여행부터 앞으로 추가되는 여행까지 자동으로 보여요` 문구도 없음
  2. 위 헤더에 📲 앱 설치 · 🔄 새로고침 버튼은 그대로 있어 기능이 줄지 않음
  3. 연도 칩(`#yearbar`) 바로 아래로 `2026년 · n개 여행` 머리와 여행 카드 목록이 올라옴
     (패널이 있던 자리만큼 빈 공간이 남지 않음 — yearbar 아래 간격 24px 이내)
  4. 390px 폰에서 가로 넘침·잘림 없음, 콘솔 오류 0건
  5. 가족 여행 카드를 누르면 여행 화면(탭 5개, 편집 자물쇠 없음)이 그대로 열림
  6. PC 1280에서도 패널 없이 목록이 바로 보임

    python3 tests/family-home-nopanel-test.py        # 모바일 390 · PC 1280
"""
import json
import os
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8878
BASE = "http://127.0.0.1:%d/" % PORT
SHOTS = os.path.join(ROOT, "tests", "shots")
FAMILY_URL = BASE + "?family=" + "A" * 22 + "&w=" + "https://example.workers.dev"
UA_IPHONE = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
             "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")

TRIPS = [
    {"id": "t1", "title": "[테스트] 정선·영월 가족 스키여행", "start": "2026-12-13", "end": "2026-12-15",
     "packExtra": ["양압기"], "packCheck": {}, "created": 1, "updated": 1,
     "items": [{"id": "i%d" % i, "date": "2026-12-13", "slot": "오전", "kind": "일정",
                "title": "항목 %d" % i, "memo": "", "pack": ["옷"], "budget": "", "spend": ""}
               for i in range(1, 6)]},
    {"id": "t2", "title": "[테스트] 지난 여름 바다", "start": "2026-07-20", "end": "2026-07-23",
     "packExtra": [], "packCheck": {}, "created": 1, "updated": 1, "items": []},
    {"id": "t3", "title": "[테스트] 2025 겨울 온천", "start": "2025-12-27", "end": "2025-12-29",
     "packExtra": [], "packCheck": {}, "created": 1, "updated": 1, "items": []},
]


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


def family_handler(route):
    headers = {"Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*"}
    route.fulfill(status=200, headers=headers,
                  body=json.dumps({"ok": True, "trips": TRIPS, "updatedAt": int(time.time() * 1000),
                                   "packingUpdatedAt": 1}, ensure_ascii=False))


def open_family(pw, viewport, ua=None):
    browser = pw.chromium.launch()
    kw = {"viewport": viewport}
    if ua:
        kw.update({"device_scale_factor": 2, "user_agent": ua, "is_mobile": True, "has_touch": True})
    ctx = browser.new_context(**kw)
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.route("**/family/**", family_handler)
    page.route("**/example.workers.dev/**", family_handler)
    page.route("**/api.github.com/**", lambda r: r.fulfill(status=404, body="{}"))
    page.goto(FAMILY_URL, wait_until="networkidle")
    page.wait_for_selector('[data-act="fam:trip"]', timeout=8000)
    page.wait_for_timeout(300)
    return browser, page, errors


def home_info(page):
    return page.evaluate("""() => {
      const txt = document.body.innerText;
      const yb = document.querySelector('#yearbar');
      const yh = document.querySelector('.year-head');
      const tb = document.querySelector('#topbar .appbar');
      const card = document.querySelector('.trip-card');
      const r = e => e ? e.getBoundingClientRect() : null;
      return {
        famhead: document.querySelectorAll('.famhead').length,
        famPanelText: txt.includes('우리 가족 여행'),
        famPanelSub: txt.includes('지난 여행부터 앞으로 추가되는 여행까지'),
        famPanelHint: txt.includes('정산은 보이지 않습니다'),
        headerReload: !!document.querySelector('#topbar [data-act="fam:reload"]'),
        headerInstall: !!document.querySelector('#topbar [data-act="fam:install"], #topbar #installBtn'),
        headerBrand: tb ? tb.innerText.replace(/\\s+/g, ' ').trim() : '',
        yearbarVisible: !!yb && yb.offsetParent !== null && !!yb.innerText.trim(),
        yearbarText: yb ? yb.innerText.replace(/\\s+/g, ' ').trim() : '',
        yearChips: yb ? Array.from(yb.querySelectorAll('button')).map(b => b.innerText.trim()) : [],
        yearHeadText: yh ? yh.innerText.replace(/\\s+/g, ' ').trim() : '',
        yearHeadTop: Math.round((r(yh) || {top: -1}).top),
        yearbarBottom: Math.round((r(yb) || {bottom: -1}).bottom),
        gap: yh && yb ? Math.round(r(yh).top - r(yb).bottom) : -1,
        firstCardTop: Math.round((r(card) || {top: -1}).top),
        cardCount: document.querySelectorAll('.trip-card').length,
        viewTop: Math.round((r(document.querySelector('#view')) || {top: -1}).top),
        hOverflow: document.documentElement.scrollWidth - window.innerWidth,
        clip: Array.from(document.querySelectorAll('.trip-card, .year-head, #yearbar'))
                .some(e => e.getBoundingClientRect().right > window.innerWidth + 1),
        lastLine: txt.split('\\n').filter(s => s.trim()).slice(-3).join(' / '),
      };
    }""")


def main():
    proc = serve()
    out = {}
    os.makedirs(SHOTS, exist_ok=True)
    try:
        with sync_playwright() as pw:
            # ① 모바일 390
            browser, page, errors = open_family(pw, {"width": 390, "height": 844}, UA_IPHONE)
            out["모바일 첫 화면"] = home_info(page)
            page.screenshot(path=os.path.join(SHOTS, "familyhome-01-mobile-top.png"))
            page.screenshot(path=os.path.join(SHOTS, "familyhome-02-mobile-top-full.png"), full_page=True)

            # 연도 칩 이동 — 2025년으로 바꿔도 패널 없는 화면 유지
            chips = page.query_selector_all("#yearbar button")
            if len(chips) > 1:
                page.click("#yearbar button:last-of-type")
                page.wait_for_timeout(350)
                out["모바일 2025년"] = {
                    "yearHeadText": page.evaluate("() => (document.querySelector('.year-head')||{}).innerText"),
                    "famhead": page.evaluate("() => document.querySelectorAll('.famhead').length"),
                    "cardCount": page.evaluate("() => document.querySelectorAll('.trip-card').length"),
                }
                page.screenshot(path=os.path.join(SHOTS, "familyhome-03-mobile-2025.png"))
                page.click("#yearbar button:first-of-type")
                page.wait_for_timeout(300)

            # 가족 여행 카드 → 여행 화면 그대로 열림
            page.click('[data-act="fam:trip"]')
            page.wait_for_selector(".tabs", timeout=5000)
            page.wait_for_timeout(250)
            out["가족 여행 화면"] = page.evaluate("""() => ({
              tabs: Array.from(document.querySelectorAll('.tab')).map(t => t.textContent.trim()),
              lock: document.querySelectorAll('.tabs .lockbtn').length,
              settle: !!document.querySelector('[data-tab="settle"]'),
              famhead: document.querySelectorAll('.famhead').length,
            })""")
            page.screenshot(path=os.path.join(SHOTS, "familyhome-04-mobile-trip.png"))
            page.click('[data-act="fam:home"]')
            page.wait_for_selector('[data-act="fam:trip"]', timeout=5000)
            page.wait_for_timeout(250)
            out["홈 복귀"] = page.evaluate("""() => ({famhead: document.querySelectorAll('.famhead').length,
              yearHead: (document.querySelector('.year-head')||{}).innerText})""")
            out["모바일 콘솔 오류"] = errors
            browser.close()

            # ② PC 1280
            browser, page, errors = open_family(pw, {"width": 1280, "height": 900})
            out["PC 첫 화면"] = home_info(page)
            page.screenshot(path=os.path.join(SHOTS, "familyhome-05-pc-top.png"))
            out["PC 콘솔 오류"] = errors
            browser.close()
    finally:
        proc.terminate()

    print(json.dumps(out, ensure_ascii=False, indent=2))

    m = out["모바일 첫 화면"]
    checks = [
        ("패널(.famhead) 없음", m["famhead"] == 0),
        ("「우리 가족 여행」 문구 없음", not m["famPanelText"]),
        ("설명 줄 없음", not m["famPanelSub"]),
        ("헤더에 🔄 새로고침 있음", m["headerReload"]),
        ("헤더에 📲 설치 있음", m["headerInstall"]),
        ("연도 칩 보임", m["yearbarVisible"] and len(m["yearChips"]) >= 1),
        ("연도 머리 바로 아래 붙음(간격 ≤ 24px)", 0 <= m["gap"] <= 24),
        ("여행 카드 보임", m["cardCount"] >= 1),
        ("가로 넘침 없음", m["hOverflow"] <= 0),
        ("잘림 없음", not m["clip"]),
        ("콘솔 오류 0건", len(out["모바일 콘솔 오류"]) == 0),
        ("가족 여행 화면 탭 4개(정산 숨김)·자물쇠 없음",
         len(out["가족 여행 화면"]["tabs"]) == 4 and out["가족 여행 화면"]["lock"] == 0
         and not out["가족 여행 화면"]["settle"]),
        ("PC 패널 없음", out["PC 첫 화면"]["famhead"] == 0 and not out["PC 첫 화면"]["famPanelText"]),
        ("PC 콘솔 오류 0건", len(out["PC 콘솔 오류"]) == 0),
    ]
    bad = [n for n, ok in checks if not ok]
    print("\n검증:", "모두 통과" if not bad else "실패 — " + ", ".join(bad))
    sys.exit(0 if not bad else 1)


if __name__ == "__main__":
    main()
