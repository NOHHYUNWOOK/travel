"""여행 앱 갤러리 — 🎞️ GIF 업로드 검사 (움직이는 그림 그대로).

확인하는 것
 1. 올린 GIF 가 **압축(캔버스)을 타지 않음** — R2 로 간 본문이 원본 파일과 **바이트 단위로 같고**,
    `Content-Type: image/gif`, 파일 이름은 `.gif` 그대로(jpg/webp 로 바뀌지 않음), 2프레임도 그대로
 2. 목록·썸네일은 `<img>` 로 그리고, 뷰어도 `<img>`(동영상 아님) — 장 수·크기 표시 정상
 3. 📤 공유 파일이 `image/gif` · `.gif` 이름으로 넘어감
 4. GIF 도 **촬영시각 ±2시간**이 가까운 사진의 장소로 묶임(좌표 없이 place 만) — 파일 수정 시각 사용
 5. `type` 이 비어 오는 GIF(`application/octet-stream`)도 `.gif` 확장자로 `image/gif` 보정
 6. 8MB 를 넘는 큰 GIF 는 R2 멀티파트로 올라가도 `image/gif` · `.gif` 유지
 7. R2 없이 **이 기기에만**(IndexedDB) 저장할 때도 원본 그대로 — 화면 썸네일이 실제로 움직임
    (blob: URL 은 캔버스에 그려 픽셀을 비교할 수 있어, 여러 시점의 그림이 다른 것으로 확인)
 8. 콘솔 오류 0

    python3 tests/gallery-gif-test.py
"""
import base64
import hashlib
import json
import os
import struct
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORKSPACE = os.path.dirname(os.path.dirname(ROOT))
PORT = 8894
BASE = "http://127.0.0.1:%d/" % PORT
W = "https://r2mock.workers.dev"
SHOTS = os.path.join(WORKSPACE, "browser")

TRIP = {"id": "t1", "title": "[테스트] 갤러리 GIF", "start": "2026-12-13", "end": "2026-12-14",
        "packExtra": [], "packCheck": {}, "created": 1, "updated": 1,
        "items": [{"id": "it1", "date": "2026-12-13", "slot": "오전", "kind": "일정", "title": "하이원 리조트",
                   "memo": "", "pack": [], "budget": "", "spend": ""}]}


# ────────────────────────── 🎞️ 진짜 움직이는 GIF 만들기 ──────────────────────────
def _lzw_raw(pixels, bits=9):
    """압축 없는 GIF LZW — 픽셀마다 clear(256)+리터럴, 마지막에 EOI(257).
    코드 길이가 9비트로 고정이라 표가 커지지 않아 어떤 디코더든 확실히 읽습니다."""
    codes = []
    for v in pixels:
        codes += [256, v]
    codes.append(257)
    acc, n, out = 0, 0, bytearray()
    for c in codes:
        acc |= c << n
        n += bits
        while n >= 8:
            out.append(acc & 0xFF)
            acc >>= 8
            n -= 8
    if n:
        out.append(acc & 0xFF)
    return bytes(out)


def _sub_blocks(data):
    out = bytearray()
    for i in range(0, len(data), 255):
        part = data[i:i + 255]
        out.append(len(part))
        out += part
    out.append(0)
    return bytes(out)


def gif_bytes(frames=2, delay=25, size=8, pad=0):
    """빨강·초록 2프레임 GIF89a — 캔버스로 다시 그리면 첫 프레임만 남습니다.
    pad 를 주면 트레일러 뒤에 덧붙여 파일을 크게 만듭니다(큰 GIF 멀티파트 확인용)."""
    pal = bytearray(768)
    pal[3:6] = bytes([255, 0, 0])                                    # 1 = 빨강
    pal[6:9] = bytes([0, 255, 0])                                    # 2 = 초록
    out = bytearray(b"GIF89a")
    out += struct.pack("<HHBBB", size, size, 0xF7, 0, 0)             # 전역 색표 256색
    out += bytes(pal)
    out += b"\x21\xFF\x0BNETSCAPE2.0\x03\x01\x00\x00\x00"            # 무한 반복
    for i in range(max(1, frames)):
        idx = 1 + (i % 2)                                            # 1=빨강, 2=초록
        out += b"\x21\xF9\x04" + bytes([0x04]) + struct.pack("<H", delay) + bytes([0]) + b"\x00"
        out += b"\x2C" + struct.pack("<HHHH", 0, 0, size, size) + b"\x00"
        out += b"\x08" + _sub_blocks(_lzw_raw([idx] * (size * size)))
    out += b"\x3B"
    if pad:
        out += b"\x00" * pad
    return bytes(out)


def gif_frames(data):
    """GIF 안의 이미지 개수(프레임 수) — 0x2C 이미지 서술자를 세되 LZW 블록은 건너뜁니다."""
    if not data.startswith(b"GIF8"):
        return 0
    i, n, frames = 13, len(data), 0
    packed = data[10]
    if packed & 0x80:
        i += 3 * (2 ** ((packed & 0x07) + 1))
    while i < n:
        b = data[i]
        if b == 0x3B:
            break
        if b == 0x21:                                               # 확장 블록
            i += 2
            while i < n and data[i]:
                i += data[i] + 1
            i += 1
        elif b == 0x2C:                                             # 이미지 서술자
            frames += 1
            flags = data[i + 9]
            i += 10
            if flags & 0x80:
                i += 3 * (2 ** ((flags & 0x07) + 1))
            i += 1                                                  # LZW 최소 코드 크기
            while i < n and data[i]:
                i += data[i] + 1
            i += 1
        else:
            break
    return frames


GIF = gif_bytes()
BIG_GIF = gif_bytes(pad=9 * 1024 * 1024 - len(GIF))
ANIM_MS = 25 * 10                                                   # 프레임 지연(ms)

# 목록에 미리 있는 사진 — 장소·촬영시각(±2시간 장소 매칭 기준)
BASE_ITEMS = [
    {"key": "t1/old1.gif", "name": "old1.gif", "size": len(GIF), "type": "image/gif", "uploaded": 1,
     "place": "하이원 리조트", "lat": 37.2204, "lng": 128.8166},
    {"key": "t1/old2.gif", "name": "old2.gif", "size": len(GIF), "type": "image/gif", "uploaded": 2,
     "place": "제천휴게소", "takenAt": "2026-12-13T15:00:00"},
]
ITEMS = [dict(x) for x in BASE_ITEMS]
CUSTOM_PLACES = []
UPLOADS = []          # {url,name,type,body}
MP_INITS, MP_PARTS, MP_DONES = [], [], []
FILES = {"old1.gif": GIF, "old2.gif": GIF}


def tmp_gif(name="wave.gif", data=None, mtime=None):
    p = os.path.join(tempfile.mkdtemp(), name)
    with open(p, "wb") as f:
        f.write(GIF if data is None else data)
    if mtime:
        os.utime(p, (mtime, mtime))
    return p


def reset():
    del ITEMS[:]
    ITEMS.extend(dict(x) for x in BASE_ITEMS)
    del UPLOADS[:]
    del MP_INITS[:]
    del MP_PARTS[:]
    del MP_DONES[:]
    FILES.clear()
    FILES.update({"old1.gif": GIF, "old2.gif": GIF})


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
    cors = {"Access-Control-Allow-Origin": "*"}
    headers = dict(cors, **{"Content-Type": "application/json; charset=utf-8"})
    q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    if "/push/notify" in url:
        route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True, "sent": 0, "gone": 0}))
        return
    if "/upload/init" in url:
        name = q.get("name", [""])[0]
        typ = q.get("type", [""])[0]
        key = "trips/t1/" + name
        MP_INITS.append({"name": name, "type": typ, "place": q.get("place", [""])[0], "key": key})
        route.fulfill(status=200, headers=headers, body=json.dumps(
            {"ok": True, "key": key, "uploadId": "up1", "chunk": 8 * 1024 * 1024, "type": typ}))
        return
    if "/upload/part" in url:
        MP_PARTS.append({"part": int(q.get("part", ["0"])[0]),
                         "size": len(route.request.post_data_buffer or b""),
                         "type": route.request.headers.get("content-type") or ""})
        route.fulfill(status=200, headers=headers, body=json.dumps(
            {"ok": True, "partNumber": len(MP_PARTS), "etag": "e%d" % len(MP_PARTS)}))
        return
    if "/upload/complete" in url:
        body = json.loads(route.request.post_data or "{}")
        key = body.get("key", "")
        init = next((x for x in MP_INITS if x["key"] == key), {})
        total = sum(p["size"] for p in MP_PARTS)
        MP_DONES.append({"key": key, "parts": len(body.get("parts") or []), "size": total,
                         "type": init.get("type") or ""})
        ITEMS.append({"key": key, "name": key.split("/")[-1], "size": total, "type": init.get("type") or "",
                      "uploaded": int(time.time() * 1000), "place": init.get("place") or "",
                      "lat": None, "lng": None, "takenAt": ""})
        route.fulfill(status=200, headers=headers, body=json.dumps(
            {"ok": True, "key": key, "size": total, "type": init.get("type") or ""}))
        return
    if "/upload" in url:
        name = q.get("name", [""])[0]
        typ = route.request.headers.get("content-type") or ""
        body = route.request.post_data_buffer or b""
        UPLOADS.append({"url": url, "name": name, "type": typ, "body": bytes(body),
                        "place": q.get("place", [""])[0], "lat": q.get("lat", [None])[0],
                        "lng": q.get("lng", [None])[0], "takenAt": q.get("takenAt", [""])[0]})
        FILES[name] = bytes(body)
        ITEMS.append({"key": "t1/" + name, "name": name, "size": len(body), "type": typ,
                      "uploaded": int(time.time() * 1000), "place": q.get("place", [""])[0],
                      "lat": float(q["lat"][0]) if q.get("lat", [None])[0] else None,
                      "lng": float(q["lng"][0]) if q.get("lng", [None])[0] else None,
                      "takenAt": q.get("takenAt", [""])[0]})
        route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True, "key": "t1/" + name}))
        return
    if "/object" in url and method == "DELETE":
        key = q.get("key", [""])[0]
        ITEMS[:] = [x for x in ITEMS if x["key"] != key]
        route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True}))
        return
    if url.rstrip("/").endswith("/list") or "/list?" in url:
        route.fulfill(status=200, headers=headers, body=json.dumps(
            {"ok": True, "items": ITEMS, "customPlaces": CUSTOM_PLACES}, ensure_ascii=False))
        return
    if "/file/" in url:
        name = urllib.parse.unquote(url.split("/file/")[-1].split("?")[0].split("/")[-1])
        data = FILES.get(name, GIF)
        route.fulfill(status=200, headers=dict(cors, **{"Content-Type": "image/gif"}), body=data)
        return
    route.fulfill(status=404, headers=headers, body="{}")


SHARE_MOCK = """
  window.__shareCalls = [];
  try {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: function (d) {
      return !!((d && d.files) || []).length; } });
    Object.defineProperty(navigator, 'share', { configurable: true, value: function (d) {
      var files = (d && d.files) || [];
      window.__shareCalls.push({ files: Array.prototype.map.call(files, function (f) {
        return { name: f.name, type: f.type, size: f.size, isFile: f instanceof File }; }) });
      return new Promise(function (r) { setTimeout(r, 150); }); } });
  } catch (e) { window.__mockErr = String(e); }
"""


def new_ctx(browser):
    return browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True,
                               user_agent=("Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 "
                                           "(KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"))


def seed(page, gal_url=True):
    now = int(time.time() * 1000)
    state = {"v": 1, "app": "travel", "updatedAt": now, "years": [2026],
             "kinds": ["이동", "식사", "일정", "숙박"], "parks": ["도보", "매장앞"], "trips": [TRIP]}
    gal = {"url": W if gal_url else "", "token": "mock_token" if gal_url else "", "updatedAt": now}
    sync = {"url": "", "token": "", "auto": False, "lastSync": 0, "lastMsg": ""}
    page.add_init_script(
        "try{localStorage.setItem('travel.state.v1', %s);"
        "localStorage.setItem('travel.gal.v1', %s);"
        "localStorage.setItem('travel.sync.v1', %s);"
        "localStorage.setItem('travel.gal.author', '아빠');"
        "sessionStorage.setItem('travel.unlock','1');}catch(e){}"
        % (json.dumps(json.dumps(state, ensure_ascii=False)),
           json.dumps(json.dumps(gal, ensure_ascii=False)),
           json.dumps(json.dumps(sync, ensure_ascii=False))))


def toast_text(page):
    return page.evaluate("() => { const t = document.querySelector('#toasts .toast'); return t ? t.textContent : ''; }")


def open_gallery(page, wait_panel=True):
    page.goto(BASE, wait_until="networkidle")
    page.wait_for_selector('[data-act="trip:open"]', timeout=8000)
    page.click('[data-act="trip:open"]')
    page.wait_for_selector('[data-act="tab:set"][data-tab="gallery"]', timeout=8000)
    page.click('[data-act="tab:set"][data-tab="gallery"]')
    page.wait_for_selector("#galFile", state="attached", timeout=8000)
    if wait_panel:
        page.wait_for_selector(".galpanel", timeout=8000)
    page.wait_for_timeout(400)


def upload(page, paths, expect):
    page.evaluate("() => { const t = document.getElementById('toasts'); if (t) t.innerHTML = ''; }")
    before = len(UPLOADS)
    page.set_input_files("#galFile", paths)
    for _ in range(200):
        if expect in toast_text(page):
            break
        page.wait_for_timeout(100)
    page.wait_for_timeout(500)
    return len(UPLOADS) - before, toast_text(page)


def grid_of(page):
    return page.evaluate("""async () => {
      const phs = Array.from(document.querySelectorAll('.grid3 .ph'));
      await Promise.all(phs.map(ph => {
        const img = ph.querySelector('img');
        if (!img || (img.complete && img.naturalWidth)) return null;
        return new Promise(r => { img.onload = r; img.onerror = r; setTimeout(r, 4000); });
      }));
      return phs.map(ph => {
        const img = ph.querySelector('img');
        return { id: ph.dataset.id, tag: img ? 'IMG' : (ph.querySelector('.upl') ? 'VIDEO' : '?'),
                 src: img ? img.src : '', w: img ? img.naturalWidth : 0, h: img ? img.naturalHeight : 0 };
      });
    }""")


def expand_all(page):
    """장소 패널은 접힌 채로 시작하므로, 썸네일을 보려면 전체 펼침을 누릅니다."""
    if page.query_selector('#galJumpBar .gjall'):
        page.click('#galJumpBar .gjall')
        page.wait_for_timeout(600)


def viewer_of(page):
    return page.evaluate("""() => { const v = document.querySelector('#layer .viewer');
      if (!v) return {open: false};
      const st = v.querySelector('.vstage'); const m = st && st.firstElementChild;
      return { open: true, tag: m ? m.tagName : '', src: m ? (m.getAttribute('src') || '') : '',
               count: (v.querySelector('.vcount') || {}).textContent,
               size: (v.querySelector('.vsize') || {}).textContent,
               vwrap: !!v.querySelector('.vvideo') }; }""")


def main():
    proc = serve()
    out = {}
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            os.makedirs(SHOTS, exist_ok=True)
            reset()

            # ── R2 모드 ────────────────────────────────────────────────
            ctx = new_ctx(browser)
            page = ctx.new_page()
            errors = []
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
            page.on("dialog", lambda d: d.accept())
            page.route("**/r2mock.workers.dev/**", route_handler)
            page.add_init_script(script=SHARE_MOCK)
            seed(page, gal_url=True)
            open_gallery(page)

            out["원본 GIF"] = {"size": len(GIF), "frames": gif_frames(GIF), "magic": GIF[:6].decode("ascii"),
                              "big": len(BIG_GIF)}

            # ① GIF 업로드 — 원본 그대로 올라가야 함
            g1 = tmp_gif("wave.gif")
            n1, t1 = upload(page, [g1], "1개 올렸습니다")
            up = UPLOADS[-1] if UPLOADS else {}
            out["GIF 업로드"] = {"done": n1, "toast": t1, "name": up.get("name"), "type": up.get("type"),
                                "size": len(up.get("body") or b""),
                                "sameBytes": (up.get("body") or b"") == GIF,
                                "frames": gif_frames(up.get("body") or b""),
                                "url": up.get("url", "")}
            expand_all(page)
            out["목록·썸네일"] = grid_of(page)
            page.screenshot(path=os.path.join(SHOTS, "gallery-gif-grid.png"))
            # ② 뷰어 — 동영상 아닌 <img>
            gid = next((x["id"] for x in grid_of(page) if x["id"].endswith("wave.gif")), "")
            page.evaluate("""(id) => { const ph = Array.from(document.querySelectorAll('.grid3 .ph'))
              .find(x => x.dataset.id === id); if (ph) ph.click(); }""", gid)
            page.wait_for_selector("#layer .viewer", timeout=4000)
            page.wait_for_timeout(400)
            out["뷰어"] = viewer_of(page)
            page.screenshot(path=os.path.join(SHOTS, "gallery-gif-viewer.png"))

            # ③ 공유 — image/gif · .gif 이름
            page.evaluate("() => { window.__shareCalls = []; }")
            page.click('#layer .vnav [data-act="gal:share"]')
            page.wait_for_timeout(900)
            out["공유"] = page.evaluate("() => window.__shareCalls")
            page.keyboard.press("Escape")
            page.wait_for_timeout(300)

            # ④ GIF 도 촬영시각 ±2시간 → 가까운 사진의 장소 (좌표 없이 place 만)
            ts = time.mktime(time.strptime("2026-12-13 15:30", "%Y-%m-%d %H:%M"))
            g2 = tmp_gif("time-lapse.gif", mtime=ts)
            n2, t2 = upload(page, [g2], "1개 올렸습니다")
            out["GIF 시각 장소"] = {"done": n2, "toast": t2, "url": UPLOADS[-1]["url"] if UPLOADS else "",
                                  "place": UPLOADS[-1]["place"] if UPLOADS else "",
                                  "lat": UPLOADS[-1]["lat"] if UPLOADS else None}

            # ⑤ type 이 비어 오는 GIF — 확장자로 image/gif 보정
            n3, t3 = upload(page, [{"name": "no-type.gif", "mimeType": "application/octet-stream", "buffer": GIF}],
                            "1개 올렸습니다")
            out["type 빈 GIF"] = {"done": n3, "toast": t3, "name": UPLOADS[-1]["name"] if UPLOADS else "",
                                 "type": UPLOADS[-1]["type"] if UPLOADS else ""}

            # ⑥ 8MB 넘는 큰 GIF — 멀티파트로 가도 image/gif · .gif
            n4, t4 = upload(page, [tmp_gif("big-wave.gif", data=BIG_GIF)], "1개 올렸습니다")
            out["큰 GIF 멀티파트"] = {"done": n4, "toast": t4, "init": list(MP_INITS), "parts": len(MP_PARTS),
                                    "doneMp": list(MP_DONES), "last": ITEMS[-1]["name"] if ITEMS else ""}
            page.screenshot(path=os.path.join(SHOTS, "gallery-gif-mixed.png"))
            out["콘솔 오류(R2)"] = list(errors)
            ctx.close()

            # ── 이 기기에만(IndexedDB) — 화면에서 실제로 움직이는지 ──────────
            reset()
            ctx2 = new_ctx(browser)
            page2 = ctx2.new_page()
            errors2 = []
            page2.on("console", lambda m: errors2.append(m.text) if m.type == "error" else None)
            page2.on("pageerror", lambda e: errors2.append("pageerror: " + str(e)))
            seed(page2, gal_url=False)
            open_gallery(page2, wait_panel=False)
            g3 = tmp_gif("local-wave.gif")
            n5, t5 = upload(page2, [g3], "1개 올렸습니다")
            page2.wait_for_timeout(500)
            expand_all(page2)
            out["로컬 업로드"] = {"done": n5, "toast": t5, "grid": grid_of(page2)}
            out["로컬 IndexedDB"] = page2.evaluate("""() => new Promise(res => {
              const rq = indexedDB.open('travel-gallery', 1);
              rq.onerror = () => res({err: String(rq.error)});
              rq.onsuccess = () => {
                const db = rq.result;
                const q = db.transaction('photos', 'readonly').objectStore('photos').getAll();
                q.onsuccess = async () => {
                  const row = (q.result || [])[0];
                  if (!row) { res({none: true}); return; }
                  const buf = new Uint8Array(await row.blob.arrayBuffer());
                  const head = String.fromCharCode.apply(null, buf.slice(0, 6));
                  res({ name: row.name, type: row.type, size: row.blob.size, head: head,
                        sameBytes: buf.length === %d && head === 'GIF89a' });
                };
              };
            })""" % len(GIF))
            # 화면에 그려진 썸네일이 실제로 움직이는지 — 같은 자리를 조금씩 시간을 두고 캡처해
            # 그림이 바뀌는지 봅니다(캔버스 drawImage 는 GIF 의 첫 프레임만 그려서 못 씁니다).
            shots = set()
            try:
                thumb_el = page2.locator(".grid3 .ph img").first
                for _ in range(10):
                    shots.add(hashlib.md5(thumb_el.screenshot()).hexdigest())
                    page2.wait_for_timeout(130)
                out["로컬 썸네일 움직임"] = {"ok": True, "distinct": len(shots)}
            except Exception as e:
                out["로컬 썸네일 움직임"] = {"ok": False, "why": str(e)[:120], "distinct": 0}
            page2.screenshot(path=os.path.join(SHOTS, "gallery-gif-local.png"))
            out["콘솔 오류(로컬)"] = list(errors2)
            ctx2.close()
            browser.close()
    finally:
        proc.terminate()

    print(json.dumps(out, ensure_ascii=False, indent=2))

    gif = out["원본 GIF"]
    up = out["GIF 업로드"]
    thumb = [x for x in out["목록·썸네일"] if x["id"].endswith("wave.gif")]
    loc = out["로컬 IndexedDB"]
    anim = out["로컬 썸네일 움직임"]
    share = out["공유"] or [{}]
    share_files = (share[0] or {}).get("files") or [{}]
    big = out["큰 GIF 멀티파트"]
    checks = {
        "테스트 GIF 가 2프레임 GIF89a": gif["magic"] == "GIF89a" and gif["frames"] == 2,
        "GIF 업로드 성공 · 토스트": up["done"] == 1 and "1개 올렸습니다" in up["toast"],
        "올린 본문이 원본과 바이트 단위로 같음(압축 안 함)": up["sameBytes"] and up["size"] == gif["size"],
        "Content-Type image/gif": up["type"] == "image/gif",
        "파일 이름 .gif 유지(jpg/webp 아님)": up["name"].endswith(".gif") and up["name"] == "wave.gif",
        "올린 GIF 도 2프레임 그대로": up["frames"] == 2,
        "썸네일 <img> 로 표시 · 실제 크기": bool(thumb) and thumb[0]["tag"] == "IMG" and thumb[0]["w"] > 0,
        "뷰어도 <img>(동영상 아님)": out["뷰어"]["open"] and out["뷰어"]["tag"] == "IMG"
            and out["뷰어"]["src"].find(".gif") >= 0 and not out["뷰어"]["vwrap"],
        "공유 파일 = image/gif · .gif": bool(share_files) and share_files[0].get("type") == "image/gif"
            and str(share_files[0].get("name") or "").endswith(".gif") and share_files[0].get("isFile"),
        "GIF 도 ±2시간 장소 매칭(좌표 없이 place 만)": out["GIF 시각 장소"]["place"] == "제천휴게소"
            and out["GIF 시각 장소"]["lat"] is None,
        "type 이 비어 와도 image/gif · .gif": out["type 빈 GIF"]["type"] == "image/gif"
            and out["type 빈 GIF"]["name"] == "no-type.gif",
        "큰 GIF 는 멀티파트 · image/gif 유지": len(big["init"]) == 1 and big["init"][0]["type"] == "image/gif"
            and big["init"][0]["name"] == "big-wave.gif" and big["parts"] >= 2
            and big["doneMp"] and big["doneMp"][0]["type"] == "image/gif",
        "이 기기 저장도 image/gif 원본 그대로": loc.get("type") == "image/gif"
            and loc.get("name") == "local-wave.gif" and loc.get("sameBytes"),
        "화면 썸네일이 실제로 움직임(캡처 그림이 2가지 이상)": anim.get("ok") and anim.get("distinct", 0) >= 2,
        "콘솔 오류 0": not out["콘솔 오류(R2)"] and not out["콘솔 오류(로컬)"],
    }
    print("\n--- checks ---")
    for k, v in checks.items():
        print(("PASS  " if v else "FAIL  ") + k)
    print("RESULT:", "PASS" if all(checks.values()) else "FAIL")
    return 0 if all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
