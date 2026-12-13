"""정산 탭을 누르면 잠금 화면과 '동시에' 지문 창이 뜨는지 검증 — 여행 앱.

무엇을 확인하나
  1. 정산 탭 클릭 → 같은 클릭 제스처(같은 태스크) 안에서 navigator.credentials.get() 호출
     - 클릭 시각과 get() 호출 시각 차이 5ms 이내, 그 순간 navigator.userActivation.isActive === true
     - get() 가 불릴 때 잠금 화면(bioWrap · #bioNote '지문을 확인하는 중…')이 이미 그려져 있음
  2. 가상 인증기(CDP WebAuthn)로 실제 get() 이 성공 → 버튼을 더 누르지 않아도 정산이 바로 열림
  3. '🔒 잠그기' 를 누른 직후에는 지문 창을 다시 띄우지 않음(예전 160ms 자동 호출 제거 확인)
  4. '👆 지문으로 열기' 버튼 경로도 그대로 동작
  5. 콘솔 오류 0건

    python3 tests/settle-bio-immediate-test.py
"""
import base64
import json
import os
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8881
BASE = "http://localhost:%d/" % PORT
PROBE = "http://127.0.0.1:%d/" % PORT
SHOTS = os.path.join(ROOT, "tests", "shots")
UA_ANDROID = ("Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 "
              "(KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36")

TRIPS = [{"id": "t1", "title": "[테스트] 정선·영월 가족 스키여행", "start": "2026-12-13", "end": "2026-12-15",
          "packExtra": [], "packCheck": {}, "created": 1, "updated": 1,
          "items": [{"id": "i%d" % i, "date": "2026-12-13", "slot": "오전", "kind": "식사",
                     "title": "항목 %d" % i, "budget": str(10000 * i), "spend": str(8000 * i)}
                    for i in range(1, 4)]}]
STATE = {"v": 1, "app": "travel", "updatedAt": int(time.time() * 1000),
         "years": [2026], "kinds": ["이동", "식사", "일정"], "parks": ["도보", "매장앞"], "trips": TRIPS}

SPY = """
window.__bioSpy = [];
window.__clickT = 0;
document.addEventListener('click', function () { window.__clickT = performance.now(); }, true);
const _get = CredentialsContainer.prototype.get;
CredentialsContainer.prototype.get = function (opts) {
  var n = document.querySelector('#bioNote');
  window.__bioSpy.push({
    t: performance.now(),
    clickT: window.__clickT,
    delta: window.__clickT ? (performance.now() - window.__clickT) : null,
    act: !!(navigator.userActivation && navigator.userActivation.isActive),
    note: n ? n.textContent : null,
    lockDrawn: !!document.querySelector('#bioWrap') && !document.querySelector('#bioWrap').hidden,
    settled: (document.querySelector('#view') || {}).innerText
              ? document.querySelector('#view').innerText.indexOf('예산') >= 0 : false
  });
  return _get.apply(this, arguments);
};
"""


def serve():
    proc = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT)], cwd=ROOT,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            urllib.request.urlopen(PROBE, timeout=0.5).read()
            return proc
        except Exception:
            time.sleep(0.1)
    raise RuntimeError("local server did not start")


def main():
    proc = serve()
    os.makedirs(SHOTS, exist_ok=True)
    out = {}
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                      user_agent=UA_ANDROID, is_mobile=True, has_touch=True)
            ctx.add_init_script("try { localStorage.setItem('travel.state.v1', %s); } catch (e) {}"
                                % json.dumps(json.dumps(STATE, ensure_ascii=False)))
            ctx.add_init_script(SPY)
            page = ctx.new_page()
            errors = []
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
            page.route("**/api.github.com/**", lambda r: r.fulfill(status=404, body="{}"))
            page.route("**/*.workers.dev/**", lambda r: r.fulfill(status=404, body="{}"))

            # 가상 인증기(안드로이드 지문 자리) — hasUV + 자동 확인
            cdp = ctx.new_cdp_session(page)
            cdp.send("WebAuthn.enable")
            va = cdp.send("WebAuthn.addVirtualAuthenticator", {
                "options": {"protocol": "ctap2", "ctap2Version": "ctap2_1", "transport": "internal",
                            "hasResidentKey": True, "hasUserVerification": True,
                            "isUserVerified": True, "automaticPresenceSimulation": True}})
            out["authenticator"] = bool(va.get("authenticatorId"))

            page.goto(BASE, wait_until="networkidle")
            page.wait_for_selector('[data-act="trip:open"][data-id="t1"]', timeout=8000)
            page.click('[data-act="trip:open"][data-id="t1"]')
            page.wait_for_selector(".tabs", timeout=5000)

            # ① 등록 — 정산 탭 → '이 기기에 지문 등록' (등록 버튼 경로 = create)
            page.click('[data-tab="settle"]')
            page.wait_for_selector("#bioReg", state="visible", timeout=5000)
            page.click("#bioReg")
            page.wait_for_function("() => document.querySelector('#view') && "
                                   "document.querySelector('#view').innerText.indexOf('예산') >= 0",
                                   timeout=8000)
            out["registered"] = page.evaluate("() => !!JSON.parse(localStorage.getItem('travel.bio.v1')||'null')"
                                              " && !!JSON.parse(localStorage.getItem('travel.bio.v1')).credId")
            out["platform_uv"] = page.evaluate(
                "() => PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()")

            # ② 잠그기 → 직후 500ms 동안 지문 창이 다시 뜨지 않아야 함
            page.click('[data-act="settle:lock"]')
            page.wait_for_selector("#bioBtn", state="visible", timeout=5000)
            page.wait_for_timeout(500)
            out["afterLockCalls"] = page.evaluate("() => window.__bioSpy.length")
            out["lockScreenShown"] = page.evaluate("() => !!document.querySelector('#pin')")

            # ③ 핵심 — 정산 탭 클릭 한 번으로 지문 창 즉시
            page.click('[data-tab="schedule"]')
            page.wait_for_timeout(200)
            page.click('[data-tab="settle"]')
            page.wait_for_timeout(1200)
            out["spy"] = page.evaluate("() => window.__bioSpy")
            unlocked = page.evaluate("() => document.querySelector('#view').innerText.indexOf('예산') >= 0")
            out["unlockedAfterSingleTap"] = bool(unlocked)

            last = out["spy"][-1] if out["spy"] else {}
            out["immediate"] = bool(last.get("delta") is not None and last["delta"] < 5)
            out["gestureActive"] = bool(last.get("act"))
            out["lockDrawnAtCall"] = bool(last.get("lockDrawn"))
            out["noteAtCall"] = last.get("note")

            # ④ 잠그고 버튼 경로로 열기
            if unlocked:
                page.click('[data-act="settle:lock"]')
                page.wait_for_selector("#bioBtn", state="visible", timeout=5000)
                page.click("#bioBtn")
                page.wait_for_timeout(800)
                out["buttonPathUnlocked"] = page.evaluate(
                    "() => document.querySelector('#view').innerText.indexOf('예산') >= 0")
                out["buttonPathDelta"] = page.evaluate("() => { const s = window.__bioSpy; "
                                                       "return s.length ? s[s.length-1].delta : null; }")

            page.screenshot(path=os.path.join(SHOTS, "settle-bio-immediate.png"))
            out["errors"] = errors
            browser.close()
    finally:
        proc.terminate()

    ok = (out.get("registered") and out.get("unlockedAfterSingleTap") and out.get("immediate")
          and out.get("gestureActive") and out.get("lockDrawnAtCall")
          and out.get("afterLockCalls") == 0 and out.get("buttonPathUnlocked") and not out["errors"])
    out["ok"] = bool(ok)
    print(json.dumps(out, ensure_ascii=False, indent=2))
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
