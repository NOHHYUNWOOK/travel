"""이동수단 '고르지 않음' 검증 — 일정 편집 창의 이동방법 아이콘.

확인하는 것
  1. 새 일정을 만들면 아무 이동수단도 고르지 않은 상태가 기본 (아이콘 on 0개, 「없음」 숨김)
  2. 아이콘을 누르면 선택, 같은 아이콘을 다시 누르면 해제, 「없음」으로도 해제
  3. 이동수단을 고르지 않은 항목은 비고 줄에 아이콘·이동시간이 나오지 않음 (이동시간만 적어도)
  4. 이동수단 + 이동시간을 넣으면 비고 줄에 `🚗 20분` 처럼 나옴
  5. 예전 자료 호환 — moveBy 칸이 없고 이동시간만 있던 항목은 그대로 `🚗 45분`,
     moveBy 'car'/'walk' 항목도 그대로
  6. 콘솔 오류 0건

    python3 tests/moveby-none-test.py     # 모바일 390 · PC 1280
"""
import json
import os
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8874
BASE = "http://127.0.0.1:%d/" % PORT
SHOTS = os.path.join(ROOT, "tests", "shots")
TRAVEL_URL = "https://api.github.com/repos/NOHHYUNWOOK/travel-data/contents/data"

TRIP = {
    "id": "t1", "title": "[테스트] 이동수단", "start": "2026-12-13", "end": "2026-12-15",
    "packExtra": [], "packCheck": {}, "created": 1, "updated": 1,
    "items": [
        # 이동수단 + 시간 (그대로 유지되어야 함)
        {"id": "it1", "date": "2026-12-13", "slot": "오전", "kind": "이동", "title": "집출발",
         "memo": "", "moveBy": "car", "moveTime": "1시간 30분", "park": "", "budget": "", "spend": ""},
        {"id": "it2", "date": "2026-12-13", "slot": "오후", "kind": "식사", "title": "치악휴게소",
         "memo": "국수", "moveBy": "walk", "moveTime": "10분", "park": "", "budget": "", "spend": ""},
        # 예전 자료 — moveBy 칸이 없고 이동시간만 있음 → 🚗 로 유지
        {"id": "it3", "date": "2026-12-14", "slot": "오전", "kind": "일정", "title": "예전 항목",
         "memo": "", "moveTime": "45분", "park": "", "budget": "", "spend": ""},
        # 고르지 않음('') + 시간만 적힘 → 비고 줄에 시간이 나오면 안 됨
        {"id": "it4", "date": "2026-12-14", "slot": "오후", "kind": "일정", "title": "시간만 있는 항목",
         "memo": "메모만", "moveBy": "", "moveTime": "30분", "park": "", "budget": "", "spend": ""},
        {"id": "it5", "date": "2026-12-15", "slot": "오전", "kind": "일정", "title": "이동없는 일정",
         "memo": "", "moveBy": "", "park": "", "budget": "", "spend": ""},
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
            route.fulfill(status=200, headers=headers, body=json.dumps(
                {"content": {"sha": "pushed"}, "commit": {"sha": "c1", "message": "t"}}))
            return
        if url.rstrip("/").endswith("/data"):
            route.fulfill(status=200, headers=headers, body=json.dumps(
                [{"name": "trips.json", "sha": "s1", "type": "file", "url": TRAVEL_URL + "/trips.json"}]))
            return
        seed = {"v": 1, "app": "travel", "updatedAt": 0, "years": [2026],
                "kinds": ["이동", "식사", "일정", "숙박"], "parks": [], "trips": [TRIP]}
        route.fulfill(status=200, headers=headers, body=json.dumps(seed, ensure_ascii=False))
        return
    route.continue_()


def seed_page(page):
    seed = {"v": 1, "app": "travel", "updatedAt": int(time.time() * 1000), "years": [2026],
            "kinds": ["이동", "식사", "일정", "숙박"], "parks": [], "trips": [TRIP]}
    cfg = {"url": TRAVEL_URL, "token": "mock_token", "auto": True,
           "lastSync": int(time.time() * 1000), "lastMsg": "연결됨"}
    page.add_init_script(
        "try{localStorage.setItem('travel.state.v1', %s);"
        "localStorage.setItem('travel.sync.v1', %s);"
        "sessionStorage.setItem('travel.unlock','1');}catch(e){}"
        % (json.dumps(json.dumps(seed, ensure_ascii=False)), json.dumps(json.dumps(cfg))))


def open_schedule(page):
    page.goto(BASE, wait_until="networkidle")
    page.wait_for_selector('[data-act="trip:open"]')
    page.click('[data-act="trip:open"]')
    # 일정 탭은 기본이 잠금 — 자물쇠를 풀어야 ＋ 일정 추가가 보입니다
    page.wait_for_selector('[data-act="tab:lock"]')
    page.click('[data-act="tab:lock"]')
    page.wait_for_selector('[data-act="item:new"]')


def sub_of(page, item_id):
    """모바일 행의 비고 줄 텍스트 (없으면 '')"""
    return page.evaluate(
        "id => { const r = document.querySelector('.mrow.sch[data-id=\"' + id + '\"]');"
        " if (!r) return '<없는 행>'; const s = r.querySelector('.sub'); return s ? s.textContent : ''; }",
        item_id)


def row_by_title(page, title):
    return page.evaluate(
        "t => { const rows = Array.from(document.querySelectorAll('.mrow.sch'));"
        " const r = rows.find(x => (x.querySelector('.mt')||{}).textContent && x.querySelector('.mt').textContent.indexOf(t) >= 0);"
        " return r ? r.getAttribute('data-id') : null; }", title)


def stored_item(page, title):
    """저장된 항목 값 — localStorage 저장은 조금 늦게(디바운스)라 화면 상태(ST)를 봅니다"""
    page.wait_for_timeout(1300)
    return page.evaluate(
        "t => { for (const tr of ST.trips) for (const it of tr.items)"
        " if (it.title === t) return {moveBy: it.moveBy, moveTime: it.moveTime}; return null; }", title)


def move_seg_state(page):
    return page.evaluate(
        "() => { const on = Array.from(document.querySelectorAll('#iMoveBy .sg.on')).map(b => b.dataset.v || 'none');"
        " const none = document.querySelector('#iMoveBy .mvnone');"
        " return {on, noneHidden: none ? none.hidden : null}; }")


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
    open_schedule(page)
    page.wait_for_selector('.mrow.sch')
    os.makedirs(SHOTS, exist_ok=True)

    # --- 기존 자료 표기 (호환성)
    out["기존 it1 (car+1시간30분)"] = sub_of(page, "it1")
    out["기존 it2 (walk+10분+메모)"] = sub_of(page, "it2")
    out["예전 it3 (칸 없음+45분)"] = sub_of(page, "it3")
    out["it4 (''+30분)"] = sub_of(page, "it4")
    out["it5 (''+시간 없음)"] = sub_of(page, "it5")
    page.screenshot(path=os.path.join(SHOTS, "mv-none-01-list-before.png"), full_page=True)

    # --- 새 일정 — 기본값: 아무것도 고르지 않음
    page.click('[data-act="item:new"][data-date="2026-12-13"][data-slot="오전"]')
    page.wait_for_selector('#iMoveBy')
    out["새 일정 기본 이동방법"] = move_seg_state(page)
    page.screenshot(path=os.path.join(SHOTS, "mv-none-02-modal-default.png"))
    page.fill('#iTitle', '새 일정(이동없음)')
    page.click('[data-act="item:save"]')
    page.wait_for_selector('.mrow.sch')
    new_id = row_by_title(page, '새 일정(이동없음)')
    out["새 일정 저장값"] = stored_item(page, '새 일정(이동없음)')
    out["새 일정 비고 줄"] = sub_of(page, new_id)

    # --- 편집 창: 아이콘 선택 → 해제(같은 아이콘 다시) → 「없음」
    page.click('.mrow.sch[data-id="%s"]' % new_id)
    page.wait_for_selector('#iMoveBy')
    page.click('#iMoveBy .sg[data-v="car"]')
    out["🚗 누른 뒤"] = move_seg_state(page)
    page.screenshot(path=os.path.join(SHOTS, "mv-none-03-modal-picked.png"))
    page.click('#iMoveBy .sg[data-v="car"]')
    out["🚗 다시 눌러 해제"] = move_seg_state(page)
    page.click('#iMoveBy .sg[data-v="train"]')
    out["🚆 누른 뒤"] = move_seg_state(page)
    page.click('#iMoveBy .mvnone')
    out["「없음」 누른 뒤"] = move_seg_state(page)

    # --- 이동수단 + 시간 → 비고 줄 표기
    page.click('#iMoveBy .sg[data-v="car"]')
    page.fill('#iMove', '20분')
    page.screenshot(path=os.path.join(SHOTS, "mv-none-04-modal-car20.png"))
    page.click('[data-act="item:save"]')
    page.wait_for_selector('.mrow.sch')
    out["🚗+20분 저장값"] = stored_item(page, '새 일정(이동없음)')
    out["🚗+20분 비고 줄"] = sub_of(page, new_id)
    page.screenshot(path=os.path.join(SHOTS, "mv-none-05-list-after.png"), full_page=True)

    # --- 다시 열어 「없음」으로 지우기 → 비고 줄에서 사라지고 저장도 ''
    page.click('.mrow.sch[data-id="%s"]' % new_id)
    page.wait_for_selector('#iMoveBy')
    page.click('#iMoveBy .mvnone')
    page.click('[data-act="item:save"]')
    page.wait_for_selector('.mrow.sch')
    out["「없음」 저장값"] = stored_item(page, '새 일정(이동없음)')
    out["「없음」 뒤 비고 줄"] = sub_of(page, new_id)
    page.screenshot(path=os.path.join(SHOTS, "mv-none-06-list-cleared.png"), full_page=True)

    # --- 시간만 있고 이동수단 없는 항목의 이동시간 칸(모바일은 비고 줄이 유일)
    out["it4 시간만 — 비고 줄"] = sub_of(page, "it4")

    out["콘솔 오류"] = errors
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
    open_schedule(page)
    page.wait_for_selector('[data-id="it1"]')
    os.makedirs(SHOTS, exist_ok=True)
    out["PC 이동시간 칸 it1"] = page.evaluate(
        "() => { const r = document.querySelector('[data-id=\"it1\"]'); const c = r && r.querySelector('.c-move'); return c ? c.textContent : null; }")
    cell = page.evaluate(
        "() => { const r = document.querySelector('[data-id=\"it3\"]');"
        " if (!r) return null; const c = r.querySelector('.c-move'); return c ? c.innerHTML : null; }")
    out["PC it3(예전) 이동시간 칸 HTML"] = cell
    cell4 = page.evaluate(
        "() => { const r = document.querySelector('[data-id=\"it4\"]');"
        " if (!r) return null; const c = r.querySelector('.c-move'); return c ? c.innerHTML : null; }")
    out["PC it4(고르지 않음) 이동시간 칸 HTML"] = cell4
    page.screenshot(path=os.path.join(SHOTS, "mv-none-07-pc-table.png"), full_page=True)
    out["PC 콘솔 오류"] = errors
    browser.close()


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
    ok = (
        out["기존 it1 (car+1시간30분)"] == "🚗 1시간 30분"
        and out["기존 it2 (walk+10분+메모)"] == "🚶 10분 · 국수"
        and out["예전 it3 (칸 없음+45분)"] == "🚗 45분"
        and "30분" not in out["it4 (''+30분)"]
        and out["it5 (''+시간 없음)"] == ""
        and out["새 일정 기본 이동방법"] == {"on": [], "noneHidden": True}
        and out["새 일정 저장값"] == {"moveBy": "", "moveTime": ""}
        and out["새 일정 비고 줄"] == ""
        and out["🚗 누른 뒤"] == {"on": ["car"], "noneHidden": False}
        and out["🚗 다시 눌러 해제"] == {"on": [], "noneHidden": True}
        and out["🚆 누른 뒤"] == {"on": ["train"], "noneHidden": False}
        and out["「없음」 누른 뒤"] == {"on": [], "noneHidden": True}
        and out["🚗+20분 저장값"] == {"moveBy": "car", "moveTime": "20분"}
        and out["🚗+20분 비고 줄"] == "🚗 20분"
        and out["「없음」 저장값"] == {"moveBy": "", "moveTime": "20분"}
        and out["「없음」 뒤 비고 줄"] == ""
        and not out["콘솔 오류"]
        and not out["PC 콘솔 오류"]
        and "🚗 45분" in (out["PC it3(예전) 이동시간 칸 HTML"] or "")
        and "🚗" not in (out["PC it4(고르지 않음) 이동시간 칸 HTML"] or "")
    )
    print("RESULT:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
