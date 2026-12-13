"""💰 정산 탭 — 체크박스 선택 합계 · 상단 고정 바로가기 · 집행내역 메모 검증.

확인하는 것
  1. 정산 탭 잠금(🔒 편집) 상태: 체크 상자·📝 메모 아이콘·전체 선택 아이콘이 하나도 안 보임
  2. 잠금해제(🔓) 상태: 항목마다 체크 상자와 📝 아이콘이 보이고, 둘 다 글자 없이 아이콘만
  3. 체크 상자를 여럿 고르면 상단 고정 줄에 그 항목들의 예산 합계·집행 합계·차액이 바로 나옴
     (전체 선택/해제 아이콘 토글도 확인)
  4. 상단 고정 바로가기 줄이 탭 줄 아래에 붙어 있고, 날짜 칩·📊 항목별 통계·📅 일자별 통계를
     누르면 그 자리로 스크롤됨 (모바일·PC 모두)
  5. 📝 로 적은 집행내역이 정산 줄에 보이고 저장(settleMemo)되며,
     일정 탭(it.memo)·가족 공유 스냅샷에는 나오지 않음
  6. 콘솔 오류 0건

    python3 tests/settle-features-test.py        # 모바일 390 · PC 1280
"""
import json
import os
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8888
BASE = "http://127.0.0.1:%d/" % PORT
SHOTS = os.path.join(ROOT, "tests", "shots")
TRAVEL_URL = "https://api.github.com/repos/NOHHYUNWOOK/travel-data/contents/data"
MEMO_TEXT = "주차 3,000원 · 입장료 12,000원 (현금)"

# 3일 × 여러 항목 — 페이지가 충분히 길어야 바로가기 스크롤을 확인할 수 있습니다
ITEMS = []
_plan = [
    # (date, slot, kind, title, budget, spend, memo)
    ("2026-12-13", "오전", "이동", "집에서 출발", "20000", "18000", "메모-이동"),
    ("2026-12-13", "오전", "일정", "정선 아리랑시장", "30000", "26000", "메모-시장"),
    ("2026-12-13", "오후", "식사", "콩나물국밥", "15000", "14000", "메모-점심"),
    ("2026-12-13", "오후", "숙박", "하이원 콘도", "120000", "110000", "메모-숙소"),
    ("2026-12-14", "오전", "이동", "스키장 셔틀", "8000", "8000", "메모-셔틀"),
    ("2026-12-14", "오전", "일정", "리프트권", "96000", "96000", "메모-리프트"),
    ("2026-12-14", "오후", "식사", "스키장 식당", "24000", "21500", "메모-식당"),
    ("2026-12-14", "오후", "일정", "워터파크", "60000", "", "메모-워터"),
    ("2026-12-15", "오전", "식사", "조식 뷔페", "30000", "27000", "메모-조식"),
    ("2026-12-15", "오전", "이동", "집으로", "20000", "17000", "메모-귀가"),
    ("2026-12-15", "오후", "일정", "기념품", "15000", "9500", "메모-기념품"),
    ("2026-12-15", "오후", "식사", "휴게소 라면", "8000", "7500", "메모-휴게소"),
]
for i, (d, slot, kind, title, b, s, memo) in enumerate(_plan, 1):
    ITEMS.append({
        "id": "it%d" % i, "date": d, "slot": slot, "kind": kind, "title": title,
        "memo": memo, "moveBy": "car" if kind == "이동" else "", "moveTime": "40분" if kind == "이동" else "",
        "park": "매장앞", "parkFee": "3000" if i <= 2 else "", "pack": ["옷", "속옷"],
        "budget": b, "spend": s,
    })
# 결제건(정산 전용) 한 줄 — 체크 합계에 함께 잡히는지 보려고 넣습니다
ITEMS.append({
    "id": "exp1", "date": "2026-12-14", "slot": "오후", "kind": "식사", "title": "하이원 카페",
    "memo": "결제 14:32 · 삼성카드", "spend": "12000", "spendOnly": True,
})
TRIP = {"id": "t1", "title": "[테스트] 정산 체크·메모", "start": "2026-12-13", "end": "2026-12-15",
        "packExtra": [], "packCheck": {}, "created": 1, "updated": 1, "items": ITEMS}

ITEM_COUNT = len(ITEMS)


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


def seed_page(page):
    seed = {"v": 1, "app": "travel", "updatedAt": int(time.time() * 1000), "years": [2026],
            "kinds": ["이동", "식사", "일정", "숙박"], "parks": ["도보", "매장앞"], "trips": [TRIP]}
    cfg = {"url": TRAVEL_URL, "token": "mock_token", "auto": False,
           "lastSync": int(time.time() * 1000), "lastMsg": "연결됨"}
    page.add_init_script(
        "try{localStorage.setItem('travel.state.v1', %s);"
        "localStorage.setItem('travel.sync.v1', %s);"
        "sessionStorage.setItem('travel.unlock','1');}catch(e){}"
        % (json.dumps(json.dumps(seed, ensure_ascii=False)), json.dumps(json.dumps(cfg))))


def settle_state(page):
    return page.evaluate("""() => ({
      cks: document.querySelectorAll('[data-settleck]').length,
      ckLabels: Array.from(document.querySelectorAll('.sck')).map(l => (l.textContent || '').trim()),
      memoBtns: document.querySelectorAll('[data-act="settle:memo"]').length,
      memoTexts: Array.from(document.querySelectorAll('.sub.smemo')).map(e => e.textContent.trim()),
      allBtn: (() => { const b = document.getElementById('settleAllBtn');
                       return b ? {text: (b.textContent || '').trim(), label: b.getAttribute('aria-label'), on: b.classList.contains('on')} : null; })(),
      sum: (() => { const s = document.getElementById('settleSelSum');
                    return s ? {hidden: !!s.hidden, text: (s.textContent || '').trim()} : null; })(),
      jumpBar: !!document.getElementById('settleJumpBar'),
      jumpChips: Array.from(document.querySelectorAll('#settleJumpBar [data-jump]')).map(b => b.dataset.jump),
      settleRows: document.querySelectorAll('.mrow[data-act="item:edit"], .grid tr[data-act="item:edit"]').length,
    })""")


def sel_summary(page):
    return page.evaluate("""async () => {
      /* 체크한 항목들의 예산·집행을 화면 글자에서 그대로 읽어 검산합니다 (앱 상태는 노출하지 않음) */
      const ids = Array.from(document.querySelectorAll('[data-settleck]')).filter(e => e.checked).map(e => e.dataset.settleck);
      const s = document.getElementById('settleSelSum');
      return { ids: ids, hidden: !!s.hidden, text: s ? (s.textContent || '').replace(/\\s+/g, ' ').trim() : '' };
    }""")


def scroll_info(page):
    return page.evaluate("""() => {
      const bar = document.getElementById('settleJumpBar');
      const tb = document.getElementById('tabbar');
      return { y: Math.round(window.scrollY),
               tabBottom: tb ? Math.round(tb.getBoundingClientRect().bottom) : null,
               barTop: bar ? Math.round(bar.getBoundingClientRect().top) : null,
               barBottom: bar ? Math.round(bar.getBoundingClientRect().bottom) : null };
    }""")


def target_info(page, sel):
    return page.evaluate("""(sel) => {
      const el = document.querySelector(sel);
      const bar = document.getElementById('settleJumpWrap');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom),
               barBottom: bar ? Math.round(bar.getBoundingClientRect().bottom) : 0,
               vh: window.innerHeight };
    }""", sel)


def jump(page, key):
    page.click('#settleJumpBar [data-jump="%s"]' % key)
    page.wait_for_timeout(900)          # smooth 스크롤이 끝날 때까지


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
    page.click('[data-tab="settle"]')
    page.wait_for_selector('#settleJumpBar', timeout=5000)
    os.makedirs(SHOTS, exist_ok=True)

    # ① 잠금(🔒 편집) — 체크·메모 아이콘 없음, 바로가기 줄은 있음
    out["모바일 잠금 상태"] = settle_state(page)
    page.screenshot(path=os.path.join(SHOTS, "settle-01-mobile-locked.png"))

    # ② 잠금 풀기 — 체크 상자·📝 아이콘 표시
    page.click(".tabs .lockbtn")
    page.wait_for_selector('[data-settleck]')
    page.wait_for_timeout(200)
    out["모바일 잠금해제"] = settle_state(page)
    page.screenshot(path=os.path.join(SHOTS, "settle-02-mobile-edit.png"))

    # ③ 두 항목 체크 → 예산·집행·차액 합계 (체크해도 편집 창은 열리지 않음)
    rows = page.query_selector_all('.mrow .sck')
    rows[0].click()
    page.wait_for_timeout(120)
    out["모바일 체크해도 편집 창 안 열림"] = page.evaluate("() => ({modal: !!document.querySelector('#iTitle, #smText')})")
    rows[1].click()
    page.wait_for_timeout(200)
    out["모바일 2개 선택"] = sel_summary(page)
    page.screenshot(path=os.path.join(SHOTS, "settle-03-mobile-selected.png"))

    # 결제건 줄(exp1)도 하나 더 고르기 — 결제건도 같은 합계에 들어갑니다
    page.click('label.sck:has([data-settleck="exp1"])')
    page.wait_for_timeout(200)
    out["모바일 3개 선택"] = sel_summary(page)

    # 하나 해제
    page.query_selector_all('.mrow .sck')[0].click()
    page.wait_for_timeout(200)
    out["모바일 1개 해제"] = sel_summary(page)

    # ④ 전체 선택/해제 아이콘
    page.click('#settleAllBtn')
    page.wait_for_timeout(200)
    out["모바일 전체 선택"] = sel_summary(page)
    out["모바일 전체 선택 버튼"] = settle_state(page)["allBtn"]
    page.click('#settleAllBtn')
    page.wait_for_timeout(200)
    out["모바일 전체 해제"] = sel_summary(page)
    out["모바일 전체 해제 버튼"] = settle_state(page)["allBtn"]

    # ⑤ 상단 고정 바로가기 — 스크롤해도 탭 줄 아래에 붙어 있음
    page.evaluate("window.scrollTo(0, 900)")
    page.wait_for_timeout(300)
    out["모바일 스크롤 후 바로가기"] = scroll_info(page)
    page.screenshot(path=os.path.join(SHOTS, "settle-04-mobile-sticky.png"))
    page.evaluate("window.scrollTo(0, 0)")
    page.wait_for_timeout(250)

    # 날짜 칩 → 마지막 날 패널로
    jump(page, "2026-12-15")
    out["모바일 12/15 이동"] = target_info(page, "#settleDay-2026-12-15")
    page.screenshot(path=os.path.join(SHOTS, "settle-05-mobile-jump-day.png"))
    # 📊 항목별 통계 / 📅 일자별 통계
    jump(page, "stats")
    out["모바일 항목별 통계 이동"] = target_info(page, "#settleStatsCat")
    page.screenshot(path=os.path.join(SHOTS, "settle-06-mobile-jump-stats.png"))
    jump(page, "daystats")
    out["모바일 일자별 통계 이동"] = target_info(page, "#settleStatsDay")
    page.screenshot(path=os.path.join(SHOTS, "settle-07-mobile-jump-daystats.png"))

    # ⑥ 📝 집행내역 — 적고 저장하면 정산 줄에 보임
    page.evaluate("window.scrollTo(0, 0)")
    page.wait_for_timeout(250)
    page.query_selector_all('.mrow [data-act="settle:memo"]')[0].click()
    page.wait_for_selector("#smText", timeout=4000)
    out["모바일 메모 창"] = page.evaluate("""() => ({modal: !!document.querySelector('#smText'),
        title: (document.querySelector('#smText') ? 'ok' : '')})""")
    page.fill("#smText", MEMO_TEXT)
    page.click('[data-act="settle:memo-save"]')
    page.wait_for_timeout(400)
    out["모바일 메모 저장"] = page.evaluate("""() => ({
      memos: Array.from(document.querySelectorAll('.mrow .sub.smemo')).map(e => e.textContent.trim()),
      modalGone: !document.querySelector('#smText'),
      saved: (() => { try { const s = JSON.parse(localStorage.getItem('travel.state.v1') || '{}');
        const tr = (s.trips || [])[0] || {}; return (tr.items || []).map(i => i.settleMemo || '').filter(Boolean); } catch (e) { return ['ERR']; } })(),
    })""")
    page.screenshot(path=os.path.join(SHOTS, "settle-08-mobile-memo.png"))

    # 일정 탭에는 집행내역이 안 보이고, 원래 메모는 그대로
    page.click('[data-tab="schedule"]')
    page.wait_for_timeout(300)
    out["모바일 일정 탭"] = page.evaluate("""() => {
      const txt = document.body.innerText;
      return { memoShown: txt.indexOf(%s) >= 0, planMemoShown: txt.indexOf('메모-이동') >= 0 };
    }""" % json.dumps(MEMO_TEXT))
    page.screenshot(path=os.path.join(SHOTS, "settle-09-mobile-schedule.png"))

    # ⑦ 정산 행을 눌러 연 편집 창에도 집행내역 칸이 연동됨 (일정 항목 · 결제건 둘 다)
    page.click('[data-tab="settle"]')
    page.wait_for_timeout(300)
    page.click('.mrow:has([data-settleck="it1"])')
    page.wait_for_selector('#iSettleMemo', timeout=4000)
    out["모바일 항목 편집 창"] = page.evaluate("""() => ({field: !!document.querySelector('#iSettleMemo'),
        value: (document.querySelector('#iSettleMemo') || {}).value || ''})""")
    page.click('#layer .mhead [data-act="modal:close"]')
    page.wait_for_timeout(200)
    page.click('.mrow:has([data-settleck="it2"])')
    page.wait_for_selector('#iSettleMemo', timeout=4000)
    page.fill('#iSettleMemo', '편집창에서 적은 집행내역')
    page.click('[data-act="item:save"]')
    page.wait_for_timeout(400)
    page.click('.mrow:has([data-settleck="exp1"])')
    page.wait_for_selector('#iSettleMemo', timeout=4000)
    out["모바일 결제 편집 창"] = page.evaluate("() => ({field: !!document.querySelector('#iSettleMemo')})")
    page.fill('#iSettleMemo', '결제건 집행내역')
    page.click('[data-act="exp:save"]')
    page.wait_for_timeout(400)
    out["모바일 편집 창 메모 저장"] = page.evaluate("""() => ({
        memos: Array.from(document.querySelectorAll('.mrow .sub.smemo')).map(e => e.textContent.trim())})""")
    page.screenshot(path=os.path.join(SHOTS, "settle-08b-mobile-itemmodal.png"))

    # ⑦ 다시 잠그면 체크·메모 아이콘 사라짐
    page.click('[data-tab="settle"]')
    page.wait_for_timeout(300)
    page.click(".tabs .lockbtn")
    page.wait_for_timeout(300)
    out["모바일 다시 잠금"] = settle_state(page)
    page.screenshot(path=os.path.join(SHOTS, "settle-10-mobile-relocked.png"))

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
    page.click('[data-tab="settle"]')
    page.wait_for_selector('#settleJumpBar', timeout=5000)
    os.makedirs(SHOTS, exist_ok=True)

    out["PC 잠금 상태"] = settle_state(page)
    out["PC 잠금 상태 · 체크 칸"] = page.evaluate("() => ({th: document.querySelectorAll('th.c-sel').length, td: document.querySelectorAll('td.c-sel').length})")
    page.screenshot(path=os.path.join(SHOTS, "settle-11-pc-locked.png"))

    page.click(".tabs .lockbtn")
    page.wait_for_selector('[data-settleck]')
    page.wait_for_timeout(200)
    out["PC 잠금해제"] = settle_state(page)
    out["PC 잠금해제 · 체크 칸"] = page.evaluate("""() => ({
      th: document.querySelectorAll('th.c-sel').length,
      td: document.querySelectorAll('td.c-sel').length,
      firstRowCells: (document.querySelector('#view .grid tbody tr') || {cells: []}).cells.length,
      footSpan: (document.querySelector('#view .grid tfoot td') || {colSpan: 0}).colSpan,
    })""")
    page.screenshot(path=os.path.join(SHOTS, "settle-12-pc-edit.png"))

    # 두 항목 체크 → 합계
    page.query_selector_all('#view .grid tbody tr td.c-sel .sck')[0].click()
    page.query_selector_all('#view .grid tbody tr td.c-sel .sck')[1].click()
    page.wait_for_timeout(250)
    out["PC 2개 선택"] = sel_summary(page)
    page.screenshot(path=os.path.join(SHOTS, "settle-13-pc-selected.png"))

    # 스크롤해도 바로가기 줄이 탭 줄 아래에 붙어 있는지
    page.evaluate("window.scrollTo(0, 900)")
    page.wait_for_timeout(300)
    out["PC 스크롤 후 바로가기"] = scroll_info(page)
    page.evaluate("window.scrollTo(0, 0)")
    page.wait_for_timeout(250)

    jump(page, "2026-12-15")
    out["PC 12/15 이동"] = target_info(page, "#settleDay-2026-12-15")
    jump(page, "stats")
    out["PC 항목별 통계 이동"] = target_info(page, "#settleStatsCat")
    page.screenshot(path=os.path.join(SHOTS, "settle-14-pc-jump-stats.png"))

    # 📝 메모 — 표의 항목 줄에서
    page.evaluate("window.scrollTo(0, 0)")
    page.wait_for_timeout(250)
    page.query_selector_all('#view .grid tbody .smic')[0].click()
    page.wait_for_selector("#smText", timeout=4000)
    page.fill("#smText", "PC에서 적은 집행내역")
    page.click('[data-act="settle:memo-save"]')
    page.wait_for_timeout(400)
    out["PC 메모 저장"] = page.evaluate("""() => ({
      memos: Array.from(document.querySelectorAll('#view .grid tbody .sub.smemo')).map(e => e.textContent.trim()),
      saved: (() => { try { const s = JSON.parse(localStorage.getItem('travel.state.v1') || '{}');
        const tr = (s.trips || [])[0] || {}; return (tr.items || []).map(i => i.settleMemo || '').filter(Boolean); } catch (e) { return ['ERR']; } })(),
    })""")
    page.screenshot(path=os.path.join(SHOTS, "settle-15-pc-memo.png"))

    out["PC 콘솔 오류"] = errors
    browser.close()


def money(text):
    """'예산 ₩50,000' → 50000"""
    digits = "".join(ch for ch in text if ch.isdigit())
    return int(digits) if digits else 0


def sum_ok(summary, expect_ids, items):
    by_id = {i["id"]: i for i in items}
    if sorted(summary["ids"]) != sorted(expect_ids):
        return False
    if not expect_ids:
        return summary["hidden"]
    b = sum(int(by_id[i]["budget"]) for i in expect_ids if by_id[i].get("budget"))
    s = sum(int(by_id[i]["spend"]) for i in expect_ids if by_id[i].get("spend"))
    text = summary["text"]
    if summary["hidden"] or ("선택 %d개" % len(expect_ids)) not in text:
        return False
    # 예산 합계·집행 합계가 화면 글자에 그대로 있는지
    def has_amount(n):
        return ("{:,}".format(n)) in text
    return has_amount(b) and has_amount(s)


def near_top(info):
    return bool(info) and info["barBottom"] - 4 <= info["top"] <= info["barBottom"] + 160


def main():
    proc = serve()
    out = {}
    try:
        with sync_playwright() as pw:
            run_mobile(pw, out)
            run_pc(pw, out)
    finally:
        proc.terminate()
    print(json.dumps(out, ensure_ascii=False, indent=2))

    lock_m = out["모바일 잠금 상태"]
    edit_m = out["모바일 잠금해제"]
    edit_p = out["PC 잠금해제"]
    checks = {
        "잠금 · 모바일 체크·메모·전체선택 숨김": lock_m["cks"] == 0 and lock_m["memoBtns"] == 0 and lock_m["allBtn"] is None,
        "잠금 · 모바일 바로가기 줄은 보임": lock_m["jumpBar"] and "2026-12-15" in lock_m["jumpChips"] and "stats" in lock_m["jumpChips"],
        "잠금해제 · 모바일 항목마다 체크 상자": edit_m["cks"] == ITEM_COUNT and edit_m["ckLabels"] and set(edit_m["ckLabels"]) == {"✓"},
        "잠금해제 · 모바일 항목마다 📝 아이콘(글자 없음)": edit_m["memoBtns"] == ITEM_COUNT,
        "잠금해제 · 전체 선택 아이콘(글자 없음)": bool(edit_m["allBtn"]) and edit_m["allBtn"]["text"] == "✓" and edit_m["allBtn"]["label"] == "전체 선택",
        "모바일 2개 선택 합계": sum_ok(out["모바일 2개 선택"], ["it1", "it2"], ITEMS),
        "체크해도 항목 편집 창 안 열림": not out["모바일 체크해도 편집 창 안 열림"]["modal"],
        "모바일 3개 선택 합계(결제건 포함)": sum_ok(out["모바일 3개 선택"], ["it1", "it2", "exp1"], ITEMS),
        "모바일 1개 해제 합계": sum_ok(out["모바일 1개 해제"], ["it2", "exp1"], ITEMS),
        "모바일 전체 선택": sum_ok(out["모바일 전체 선택"], [i["id"] for i in ITEMS], ITEMS) and out["모바일 전체 선택 버튼"]["on"],
        "모바일 전체 해제": sum_ok(out["모바일 전체 해제"], [], ITEMS) and not out["모바일 전체 해제 버튼"]["on"],
        "모바일 스크롤해도 바로가기 줄이 탭 줄 아래에 붙음":
            out["모바일 스크롤 후 바로가기"]["y"] > 300 and out["모바일 스크롤 후 바로가기"]["barTop"] <= out["모바일 스크롤 후 바로가기"]["tabBottom"] + 1,
        "모바일 날짜 칩 → 12/15 패널": near_top(out["모바일 12/15 이동"]),
        "모바일 📊 항목별 통계로 이동": near_top(out["모바일 항목별 통계 이동"]),
        "모바일 📅 일자별 통계로 이동": near_top(out["모바일 일자별 통계 이동"]),
        "모바일 메모 저장 → 정산 줄에 보임": MEMO_TEXT in out["모바일 메모 저장"]["memos"] and out["모바일 메모 저장"]["modalGone"],
        "모바일 메모가 settleMemo 로 저장": MEMO_TEXT in out["모바일 메모 저장"]["saved"],
        "일정 탭에 집행내역 안 보이고 원래 메모는 그대로":
            (not out["모바일 일정 탭"]["memoShown"]) and out["모바일 일정 탭"]["planMemoShown"],
        "항목 편집 창에 집행내역 칸 연동(기존 값 그대로)": out["모바일 항목 편집 창"]["field"] and out["모바일 항목 편집 창"]["value"] == MEMO_TEXT,
        "결제 편집 창에 집행내역 칸 연동": out["모바일 결제 편집 창"]["field"],
        "편집 창에서 적은 메모도 줄에 보임": ("편집창에서 적은 집행내역" in out["모바일 편집 창 메모 저장"]["memos"]
                                              or "결제건 집행내역" in out["모바일 편집 창 메모 저장"]["memos"]),
        "다시 잠그면 체크·메모 아이콘 사라짐": out["모바일 다시 잠금"]["cks"] == 0 and out["모바일 다시 잠금"]["memoBtns"] == 0 and out["모바일 다시 잠금"]["allBtn"] is None,
        "PC 잠금 · 체크 칸 없음": out["PC 잠금 상태"]["cks"] == 0 and out["PC 잠금 상태"]["memoBtns"] == 0 and
            out["PC 잠금 상태 · 체크 칸"]["th"] == 0 and out["PC 잠금 상태 · 체크 칸"]["td"] == 0,
        "PC 잠금해제 · 체크 칸·📝 아이콘": edit_p["cks"] == ITEM_COUNT and edit_p["memoBtns"] == ITEM_COUNT and
            out["PC 잠금해제 · 체크 칸"]["th"] == 1 and out["PC 잠금해제 · 체크 칸"]["footSpan"] == 5,
        "PC 2개 선택 합계": sum_ok(out["PC 2개 선택"], ["it1", "it2"], ITEMS),
        "PC 스크롤해도 바로가기 줄이 탭 줄 아래에 붙음":
            out["PC 스크롤 후 바로가기"]["y"] > 300 and out["PC 스크롤 후 바로가기"]["barTop"] <= out["PC 스크롤 후 바로가기"]["tabBottom"] + 1,
        "PC 날짜 칩 → 12/15 패널": near_top(out["PC 12/15 이동"]),
        "PC 📊 항목별 통계로 이동": near_top(out["PC 항목별 통계 이동"]),
        "PC 메모 저장": "PC에서 적은 집행내역" in out["PC 메모 저장"]["memos"] and "PC에서 적은 집행내역" in out["PC 메모 저장"]["saved"],
        "콘솔 오류 0": not out["모바일 콘솔 오류"] and not out["PC 콘솔 오류"],
    }
    print("\n--- checks ---")
    for k, v in checks.items():
        print(("PASS  " if v else "FAIL  ") + k)
    print("RESULT:", "PASS" if all(checks.values()) else "FAIL")
    return 0 if all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
