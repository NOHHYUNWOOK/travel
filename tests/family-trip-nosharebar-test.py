"""가족 화면 여행 상세에서 안내 배너(가족 공유 모드 · 일정 보기 … 갱신) 제거 검증 — 여행 앱.

확인하는 것
  1. 가족 공유(`?family=`) 여행 상세 화면에서 초록 안내 배너(`.sharebar`)가
     일정·주차·준비물·갤러리 네 탭 **모두** 0개
  2. `가족 공유 모드` · `수정·삭제·정산은 없습니다` · `… 갱신` 문구도 화면 어디에도 없음
  3. 배너 자리가 비지 않고 탭 줄 바로 아래로 본문(`항목 n개` · `🔒 보기 전용` · 목록)이 올라옴
     (탭 줄 아래 간격 24px 이내)
  4. 편집 자물쇠·정산 탭은 여전히 없음, 콘솔 오류 0건, 390px 가로 넘침 없음
  5. 단일 공유 링크(`?share=`)로 열면 배너가 그대로 1개 — 기존 동작 유지

    python3 tests/family-trip-nosharebar-test.py        # 모바일 390
"""
import json
import os
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8879
BASE = "http://127.0.0.1:%d/" % PORT
SHOTS = os.path.join(ROOT, "tests", "shots")
FAMILY_URL = BASE + "?family=" + "A" * 22 + "&w=" + "https://example.workers.dev"
SHARE_URL = BASE + "?share=" + "B" * 22 + "&w=" + "https://example.workers.dev"
UA_IPHONE = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
             "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")

ITEM_KEYS = ("id", "date", "slot", "kind", "title", "memo", "moveTime", "moveBy",
             "park", "parkFee", "pack")

TRIPS = [
    {"id": "t1", "title": "[테스트] 정선·영월 가족 스키여행", "start": "2026-12-13", "end": "2026-12-15",
     "packExtra": ["양압기"], "packCheck": {}, "created": 1, "updated": 1,
     "items": [{"id": "i%d" % i, "date": "2026-12-13", "slot": "오전", "kind": "일정",
                "title": "항목 %d" % i, "memo": "메모 %d" % i, "moveBy": "car", "moveTime": "30분",
                "park": "매장앞" if i <= 2 else "", "parkFee": "3000" if i <= 2 else "",
                "pack": ["옷"]} for i in range(1, 6)]},
    {"id": "t2", "title": "[테스트] 지난 여름 바다", "start": "2026-07-20", "end": "2026-07-23",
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


def json_route(payload):
    def handler(route):
        headers = {"Content-Type": "application/json; charset=utf-8",
                   "Access-Control-Allow-Origin": "*"}
        route.fulfill(status=200, headers=headers,
                      body=json.dumps(payload, ensure_ascii=False))
    return handler


def family_payload():
    return {"ok": True, "trips": TRIPS, "updatedAt": int(time.time() * 1000), "packingUpdatedAt": 1}


def share_payload():
    trip = dict(TRIPS[0])
    trip["items"] = [{k: i[k] for k in ITEM_KEYS if k in i} for i in trip["items"]]
    return {"ok": True, "trip": trip, "updatedAt": int(time.time() * 1000), "packingUpdatedAt": 1}


def open_url(pw, url, viewport, ua=None):
    browser = pw.chromium.launch()
    kw = {"viewport": viewport}
    if ua:
        kw.update({"device_scale_factor": 2, "user_agent": ua, "is_mobile": True, "has_touch": True})
    ctx = browser.new_context(**kw)
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.route("**/example.workers.dev/**",
               lambda r: json_route(share_payload() if "/share/" in r.request.url
                                    else family_payload())(r))
    page.route("**/api.github.com/**", lambda r: r.fulfill(status=404, body="{}"))
    page.goto(url, wait_until="networkidle")
    return browser, page, errors


TAB_INFO = """(label) => {
  const q = s => document.querySelector(s);
  const r = e => e ? e.getBoundingClientRect() : null;
  const txt = document.body.innerText;
  const view = q('#view');
  const first = view ? view.firstElementChild : null;
  const tb = q('#tabbar');
  const lines = txt.split('\\n').map(s => s.trim()).filter(Boolean);
  return {
    label,
    sharebar: document.querySelectorAll('.sharebar').length,
    sharebarGreen: document.querySelectorAll('.sharebar, .sharebar .sub').length,
    famBannerText: txt.includes('가족 공유 모드'),
    famBannerSub: txt.includes('수정·삭제·정산은 없습니다'),
    refreshedTail: /갱신/.test(txt),
    bannerWord: txt.includes('일정 보기 · 준비물 체크'),
    tabbarBottom: Math.round((r(tb) || {bottom: -1}).bottom),
    viewTop: Math.round((r(view) || {top: -1}).top),
    firstTop: Math.round((r(first) || {top: -1}).top),
    gap: (first && tb) ? Math.round(r(first).top - r(tb).bottom) : -1,
    firstTag: first ? first.tagName + '.' + (first.className || '') : '',
    toolbar: (q('#view .toolbar .lbl') || {}).innerText || '',
    viewOnlyTag: document.querySelectorAll('#view .tagro').length,
    lock: document.querySelectorAll('.tabs .lockbtn, #tabbar .lockbtn').length,
    settle: !!document.querySelector('[data-tab="settle"]'),
    bodyLen: (view ? view.innerText.trim().length : 0),
    hOverflow: document.documentElement.scrollWidth - window.innerWidth,
    top3: lines.slice(0, 4).join(' / '),
  };
}"""


def main():
    proc = serve()
    out = {}
    os.makedirs(SHOTS, exist_ok=True)
    try:
        with sync_playwright() as pw:
            # ① 가족 공유 — 여행 상세 네 탭
            browser, page, errors = open_url(pw, FAMILY_URL, {"width": 390, "height": 844}, UA_IPHONE)
            page.wait_for_selector('[data-act="fam:trip"]', timeout=8000)
            page.wait_for_timeout(300)
            # 일정 5개가 든 여행(t1)을 골라 — 본문이 실제로 채워진 상태에서 확인
            page.click('[data-act="fam:trip"][data-id="t1"]')
            page.wait_for_selector(".tabs", timeout=5000)
            page.wait_for_timeout(300)
            tabs = {}
            for key, label in [("schedule", "일정"), ("park", "주차"),
                               ("packing", "준비물"), ("gallery", "갤러리")]:
                page.click('[data-tab="%s"]' % key)
                page.wait_for_timeout(350)
                tabs[label] = page.evaluate(TAB_INFO, label)
                page.screenshot(path=os.path.join(SHOTS, "familytrip-nobar-%s-390.png" % key))
            out["가족 여행 상세 탭"] = tabs
            out["가족 콘솔 오류"] = errors
            browser.close()

            # ② 단일 공유 링크 — 배너는 그대로 1개 (기존 동작 유지)
            browser, page, errors = open_url(pw, SHARE_URL, {"width": 390, "height": 844}, UA_IPHONE)
            page.wait_for_selector(".tabs", timeout=8000)
            page.wait_for_timeout(400)
            out["단일 공유"] = page.evaluate("""() => ({
              sharebar: document.querySelectorAll('.sharebar').length,
              text: (document.querySelector('.sharebar') || {}).innerText || '',
              toolbar: (document.querySelector('#view .toolbar .lbl') || {}).innerText || '',
            })""")
            page.screenshot(path=os.path.join(SHOTS, "familytrip-sharesingle-390.png"))
            out["단일 공유 콘솔 오류"] = errors
            browser.close()
    finally:
        proc.terminate()

    print(json.dumps(out, ensure_ascii=False, indent=2))

    t = out["가족 여행 상세 탭"]
    checks = []
    for label in ["일정", "주차", "준비물", "갤러리"]:
        d = t[label]
        checks += [
            ("%s 탭 배너(.sharebar) 0개" % label, d["sharebar"] == 0),
            ("%s 탭 배너 문구 없음" % label,
             not d["famBannerText"] and not d["famBannerSub"] and not d["bannerWord"]),
            ("%s 탭 「갱신」 없음" % label, not d["refreshedTail"]),
            ("%s 탭 본문 바로 올라옴(간격 ≤ 24px)" % label, 0 <= d["gap"] <= 24),
            ("%s 탭 본문 있음" % label, d["bodyLen"] > 0),
            ("%s 탭 가로 넘침 없음" % label, d["hOverflow"] <= 0),
            ("%s 탭 자물쇠·정산 없음" % label, d["lock"] == 0 and not d["settle"]),
        ]
    checks += [
        ("가족 콘솔 오류 0건", len(out["가족 콘솔 오류"]) == 0),
        ("단일 공유 배너 1개 유지", out["단일 공유"]["sharebar"] == 1
         and "가족 공유 모드" in out["단일 공유"]["text"]),
        ("단일 공유 콘솔 오류 0건", len(out["단일 공유 콘솔 오류"]) == 0),
    ]
    bad = [n for n, ok in checks if not ok]
    print("\n검증:", "모두 통과" if not bad else "실패 — " + ", ".join(bad))
    sys.exit(0 if not bad else 1)


if __name__ == "__main__":
    main()
