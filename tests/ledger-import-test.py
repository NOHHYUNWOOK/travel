"""💳 정산 탭 '가계부 가져오기' 라이브 검증 (가짜 GitHub API 응답).

여행 기간 결제를 card-budget-data 형식(월 파일 + --patch 묶음 + 통장 파일)으로 흉내 내고,
불러오기 · 중복(이미 반영됨) 제외 · 선택 반영 · 통계 갱신 · 콘솔 오류 0건을 확인합니다.
실제 개인 자료가 아니라 모두 지어낸 값입니다.

    python3 tests/ledger-import-test.py           # PC 1280 · 모바일 390
"""
import json
import os
import subprocess
import sys
import time
import urllib.parse
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8873
BASE = "http://127.0.0.1:%d/" % PORT
SHOTS = os.path.join(ROOT, "tests", "shots")
TRAVEL_URL = "https://api.github.com/repos/NOHHYUNWOOK/travel-data/contents/data"
LEDGER_LIST = "https://api.github.com/repos/NOHHYUNWOOK/card-budget-data/contents/data"


def month_file(rows, deleted=None):
    return {"v": 1, "kind": "month", "month": "2026-12", "updatedAt": "2026-12-04T00:00:00Z",
            "categories": {}, "dueDates": {}, "deleted": deleted or [], "rows": rows}


def card(rid, date, merchant, amount, card_name="삼성카드", time=None, memo="", month="2026-12"):
    row = {"id": rid, "month": month, "card": card_name, "date": date, "merchant": merchant,
           "amount": amount, "category": "", "memo": memo, "payType": "일시불", "excluded": False,
           "highlight": ""}
    if time:
        row["time"] = time
    return row


DEC = month_file([
    card("rA", "2026-12-13", "하이원리조트 카페", 11600, time="14:32"),
    card("rB", "2026-12-13", "지워진 가맹점", 9900),
    card("rC", "2026-12-15", "영월 주유소", 45000, card_name="KB국민카드"),
    card("rD", "2026-12-14", "서울역 이마트", 30000),
    card("rE", "2026-12-14", "취소-하이원리조트 카페", -11600),
    card("rF", "2026-12-16", "정선 아리랑 국밥", 12000),
    card("rG", "2026-12-12", "하이원 콘도 예약금", 318244),
    card("rH", "2026-12-14", "정선 아리랑시장 국밥", 12000),
], deleted=["2026-12|삼성카드|2026-12-13|지워진 가맹점|9900"])

PATCH0 = {"v": 1, "kind": "patch", "month": "2026-12", "updatedAt": "2026-12-04T00:10:00Z",
          "rows": [card("rI", "2026-12-14", "평창 휴게소", 8000, card_name="KB국민카드", time="09:10")],
          "deleted": [], "chunk": 0, "of": 2}
PATCH1 = {"v": 1, "kind": "patch", "month": "2026-12", "updatedAt": "2026-12-04T00:10:00Z",
          "rows": [card("rJ", "2026-12-15", "우리하이원스키샵 렌탈", 204000, time="10:05")],
          "chunk": 1, "of": 2}

NOV = {"v": 1, "kind": "month", "month": "2026-11", "updatedAt": "2026-12-01T00:00:00Z",
       "deleted": [], "rows": [card("rN1", "2026-11-30", "하이원 콘도 예약 (아고다)", 318244, month="2026-11")]}

BANK = {"v": 1, "kind": "bank", "month": "2026-12", "updatedAt": "2026-12-04T00:00:00Z",
        "accounts": ["우리은행"], "moveNames": {"우리은행": {"take": "토스받기", "fill": "토스보내기"}},
        "rows": [
            {"id": "b1", "account": "우리은행", "date": "2026-12-13", "item": "기타현금사용",
             "name": "정선 아리랑시장", "amount": -50000, "memo": ""},
            {"id": "b2", "account": "우리은행", "date": "2026-12-14", "item": "모으기보내기",
             "name": "모으기보내기", "amount": -300000, "memo": ""},
            {"id": "b3", "account": "우리은행", "date": "2026-12-15", "item": "카드요금",
             "name": "삼성카드 결제", "amount": -1000000, "memo": ""},
            {"id": "b4", "account": "우리은행", "date": "", "item": "이월금", "name": "이월금",
             "amount": 72525, "carry": True},
        ], "deleted": []}

FILES = {
    "2026-12.json": DEC,
    "2026-12--patch.json": PATCH0,
    "2026-12--patch-1.json": PATCH1,
    "2026-11.json": NOV,
    "bank-2026-12.json": BANK,
}

TRIP = {
    "id": "t1", "title": "[정선.영월] 가족 스키여행", "start": "2026-12-13", "end": "2026-12-15",
    "packExtra": [], "packCheck": {}, "created": 1, "updated": 1,
    "items": [
        {"id": "it1", "date": "2026-12-13", "slot": "오전", "kind": "이동", "title": "집출발", "memo": "", "moveBy": "car", "park": "미사11단지", "budget": "", "spend": ""},
        {"id": "it2", "date": "2026-12-13", "slot": "오후", "kind": "식사", "title": "치악휴게소 도착", "memo": "휴게소 식사", "moveBy": "car", "park": "", "budget": "40000", "spend": ""},
        {"id": "it3", "date": "2026-12-13", "slot": "오후", "kind": "일정", "title": "스키장비 렌탈", "memo": "우리하이원스키샵", "moveBy": "car", "park": "매장앞", "budget": "204000", "spend": ""},
        {"id": "it4", "date": "2026-12-13", "slot": "오후", "kind": "숙박", "title": "하이원 힐콘도 숙소 체크인", "memo": "", "moveBy": "car", "park": "하이원 힐콘도 주차장", "budget": "320000", "spend": ""},
        {"id": "it5", "date": "2026-12-14", "slot": "오전", "kind": "식사", "title": "정선 아리랑시장 국밥", "memo": "", "moveBy": "walk", "park": "도보", "budget": "", "spend": "12000", "spendOnly": True, "sourceRowId": "rH"},
        {"id": "it6", "date": "2026-12-15", "slot": "오후", "kind": "이동", "title": "집으로", "memo": "", "moveBy": "car", "park": "", "budget": "", "spend": ""},
    ],
}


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
    if "travel-data" in url:
        if method == "PUT":
            body = json.loads(route.request.post_data or "{}")
            route.fulfill(status=200, headers=headers, body=json.dumps(
                {"content": {"sha": "pushed"}, "commit": {"sha": "c1", "message": body.get("message", "")}}))
            return
        if url.rstrip("/").endswith("/data"):
            route.fulfill(status=200, headers=headers, body=json.dumps(
                [{"name": "trips.json", "sha": "s1", "type": "file",
                  "url": TRAVEL_URL + "/trips.json"}]))
            return
        seed = {"v": 1, "app": "travel", "updatedAt": 0, "years": [2026],
                "kinds": ["이동", "식사", "일정", "숙박"], "parks": ["도보", "매장앞"], "trips": [TRIP]}
        route.fulfill(status=200, headers=headers, body=json.dumps(seed))
        return
    # card-budget-data
    if "card-budget-data" in url:
        if url.rstrip("/").endswith("/data"):
            listing = [{"name": n, "sha": "sha-" + n, "type": "file",
                        "url": LEDGER_LIST + "/" + n} for n in FILES]
            route.fulfill(status=200, headers=headers, body=json.dumps(listing))
            return
        name = urllib.parse.unquote(url.rsplit("/", 1)[-1].split("?")[0])
        if name in FILES:
            route.fulfill(status=200, headers=headers, body=json.dumps(FILES[name], ensure_ascii=False))
            return
        route.fulfill(status=404, headers=headers, body='{"message":"Not Found"}')
        return
    route.continue_()


def seed_page(page):
    seed = {"v": 1, "app": "travel", "updatedAt": int(time.time() * 1000), "years": [2026],
            "kinds": ["이동", "식사", "일정", "숙박"], "parks": ["도보", "매장앞"], "trips": [TRIP]}
    cfg = {"url": TRAVEL_URL, "token": "mock_token", "auto": True,
           "lastSync": int(time.time() * 1000), "lastMsg": "연결됨"}
    page.add_init_script(
        "try{localStorage.setItem('travel.state.v1', %s);"
        "localStorage.setItem('travel.sync.v1', %s);"
        "sessionStorage.setItem('travel.unlock','1');}catch(e){}"
        % (json.dumps(json.dumps(seed, ensure_ascii=False)), json.dumps(json.dumps(cfg))))


def open_settle(page):
    page.goto(BASE, wait_until="networkidle")
    page.wait_for_selector('[data-act="trip:open"]')
    page.click('[data-act="trip:open"]')
    page.click('[data-tab="settle"]')
    page.wait_for_selector('[data-act="settle:lock"]')
    # 상단 통합 자물쇠 — 정산도 편집 모드로 (보안 잠금은 세션에서 이미 풀린 상태)
    page.click('.tabs .lockbtn')
    page.wait_for_selector('[data-act="ledger:open"]')


def run(pw, label, width, height, mobile):
    browser = pw.chromium.launch()
    ctx = browser.new_context(viewport={"width": width, "height": height},
                              user_agent=("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
                                          "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 "
                                          "Mobile/15E148 Safari/604.1") if mobile else None)
    page = ctx.new_page()
    errors, warns, pushes = [], [], {"n": 0}
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else warns.append(m.text))
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("request", lambda r: pushes.__setitem__("n", pushes["n"] + 1)
            if r.method == "PUT" and "travel-data" in r.url else None)
    page.route("**/api.github.com/**", route_handler)
    seed_page(page)
    open_settle(page)

    res = {"label": label}

    # 1) 가져오기 창 — 불러오기
    page.click('[data-act="ledger:open"]')
    page.wait_for_selector("#lgList .lgrow")
    res["rows"] = page.locator("#lgList .lgrow").count()
    res["used"] = page.locator("#lgList .lgrow.used").count()
    res["used_badge"] = page.locator("#lgList .lgused").count()
    res["checked"] = page.locator('#lgList input[type=checkbox]:checked').count()
    res["button"] = page.inner_text("#lgAdd")
    res["stat"] = page.inner_text("#lgStat")
    res["titles"] = page.locator("#lgList .lgtop b").all_inner_texts()
    os.makedirs(SHOTS, exist_ok=True)
    page.screenshot(path=os.path.join(SHOTS, "ledger-%s-1-list.png" % label), full_page=False)

    # 2) 기간 넓히기 — 여행 전 예약 결제(11/30)까지
    page.fill("#lgFrom", "2026-11-30")
    page.wait_for_function("document.querySelectorAll('#lgList .lgrow').length >= 9")
    res["rows_wide"] = page.locator("#lgList .lgrow").count()
    res["titles_wide"] = page.locator("#lgList .lgtop b").all_inner_texts()
    page.fill("#lgFrom", "2026-12-13")
    page.wait_for_function("document.querySelectorAll('#lgList .lgrow').length === %d" % res["rows"])

    # 3) 구분 바꾸기 + 체크 해제/선택
    page.select_option('[data-ledgerkind="rD"]', "식사")
    page.check('[data-ledgerpick="rD"]')
    page.uncheck('[data-ledgerpick="rC"]')
    res["button_after"] = page.inner_text("#lgAdd")

    # 4) 선택 반영
    page.click("#lgAdd")
    page.wait_for_selector("#lgAdd", state="detached")
    page.wait_for_timeout(2200)          # schedulePush(1.4s) 뒤 PUT 까지
    res["push_puts"] = pushes["n"]
    res["toast"] = " / ".join(page.locator(".toast span").all_inner_texts())
    stats = page.evaluate("""() => {
      const t = window.__travel.ST.trips[0];
      const exp = t.items.filter(i => i.spendOnly);
      return {exp: exp.length, rows: exp.map(i => [i.date, i.kind, i.title, i.spend, i.sourceRowId, i.slot, i.memo]),
              toolbar: (document.querySelector('.toolbar.settletop .lbl')||{}).textContent,
              statcmp: (document.querySelector('.statcmp, .statsum')||{}).textContent};
    }""")
    res["exp"] = stats["exp"]
    res["exp_rows"] = stats["rows"]
    res["toolbar"] = stats["toolbar"]
    page.screenshot(path=os.path.join(SHOTS, "ledger-%s-2-added.png" % label), full_page=False)

    # 5) 다시 열면 중복은 '이미 반영됨'으로 잠김
    page.click('[data-act="ledger:open"]')
    page.wait_for_selector("#lgList .lgrow")
    res["rows2"] = page.locator("#lgList .lgrow").count()
    res["used2"] = page.locator("#lgList .lgused").count()
    res["checked2"] = page.locator('#lgList input[type=checkbox]:checked').count()
    res["button2"] = page.inner_text("#lgAdd")
    res["button2_disabled"] = page.locator("#lgAdd").is_disabled()
    res["used_disabled"] = page.locator('#lgList .lgrow.used input[type=checkbox]:disabled').count()
    page.screenshot(path=os.path.join(SHOTS, "ledger-%s-3-reopen.png" % label), full_page=False)

    res["errors"] = errors
    browser.close()
    return res


def main():
    proc = serve()
    results = []
    try:
        with sync_playwright() as pw:
            results.append(run(pw, "pc", 1280, 900, False))
            results.append(run(pw, "mobile", 390, 844, True))
    finally:
        proc.terminate()
    ok = True
    for r in results:
        print("\n=== %s ===" % r["label"])
        for k, v in r.items():
            if k in ("label",):
                continue
            print("  %s: %s" % (k, v))
        checks = {
            "rows==7": r["rows"] == 7,
            "used==1": r["used"] == 1 and r["used_badge"] == 1,
            "checked==5": r["checked"] == 5,
            "button 5건": "5건" in r["button"],
            "넓히면 9건 (11/30 예약 포함)": r["rows_wide"] == 9,
            "구분·체크 후 5건": "5건" in r["button_after"],
            "PUT 1회 이상": r["push_puts"] >= 1,
            "결제건 6줄": r["exp"] == 6,
            "중복 잠김(6건 잠금·체크 불가)": r["used2"] == 6 and r["used_disabled"] == 6,
            "콘솔 오류 0": len(r["errors"]) == 0,
        }
        for name, good in checks.items():
            print("  [%s] %s" % ("OK" if good else "FAIL", name))
            ok = ok and good
    print("\n결과:", "전부 통과" if ok else "실패 있음")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
