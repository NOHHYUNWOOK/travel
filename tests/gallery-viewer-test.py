"""여행 앱 갤러리 — 바로 다중 선택 · 장소별 패널 · 댓글 · 좌우 슬라이드 뷰어 · 공유 버튼 검증.

확인하는 것
  1. `＋ 사진·영상` 버튼 하나가 `#galFile`(accept=image/*,video/*, multiple)을 바로 열고,
     🎬 보조 버튼과 `#galVideo` 입력은 없음(사진·영상 한 버튼으로 통합)
  2. 사진 3장을 한 번에 올리면 `#galStatus`에 `올리는 중… n / 3`이 보이고, 끝나면 목록·토스트가 갱신됨
  3. 뷰어가 좌우 스와이프(마우스 드래그·터치)·가장자리 ‹ › · 키보드 ← → · Esc 로 연속 전환/닫기
  4. 뷰어 안 `＋` 버튼으로 사진을 추가하면, 뷰어를 닫지 않은 채 장 수가 늘어남
  5. 동영상에서도 화살표로 다음 사진으로 넘어감
  6. 가족 공유(?family=)·공유(?share+) 화면에서도 같은 버튼·스와이프·뷰어 추가가 동작하고 삭제만 숨김
  7. 뷰어 하단 `📤 공유` — 누르면 `navigator.share({ files: [File] })` 로 실제 이미지/영상 파일이 넘어가고
     (링크가 아님), 준비 중에는 `준비 중…` 이 보이며, 공유 창을 닫은 AbortError 는 조용히 무시,
     파일 공유를 못 하는 브라우저에서는 안내 토스트. 390·360px 에서 `.vnav` 다섯 버튼이 한 줄에 안 겹침
  8. 📍 장소별 사진 패널 — **5장 이상** 장소는 독립 패널(📍 하이원 리조트 · 6장), **1~4장** 장소들은
     「📍 기타 일정」 패널 **하나로 묶임**(제천휴게소 1 + M650 박물관 2 = 총 3장), 「위치 미분류」는 따로 맨 뒤,
     `＋ 장소`로 만든 0장 패널(customPlaces)은 그대로 독립 패널로 남음. 「기타 일정」 패널 헤더에는 ✏️·🗑 가
     없고(사진별 📍·×·댓글·공유는 그대로), 바로가기 버튼은 `📍 기타 일정 (총 N)`, 장소 지정 칩에는
     기타 일정 안의 실제 장소명이 개별로 나오고 「기타 일정」·「위치 미분류」는 빠짐.
     어떤 장소가 5장을 넘기면 다음 렌더부터 독립 패널로 자동으로 빠져나옴
  9. 관리자만: 사진 장소 지정(뷰어 📍) · 패널 제목 수정(✏️) · 패널 추가(＋ 장소) · 패널 삭제(🗑, 사진은 위치 미분류로)
     — 가족·공유 화면에는 이 버튼이 하나도 없고 서버 /meta 도 관리자 토큰 없이는 막힘
 10. 사진 원본 EXIF GPS·촬영시각 파싱(단위 검증) 과 올릴 때 lat/lng/place/takenAt 전송·400m 안 장소 재사용
 11. 💬 댓글 — 썸네지 💬 N 뱃지, 뷰어 💬 댓글 (N) → 슬라이드업 시트, 아빠/엄마/선우/은우 칩,
     이름 기억(localStorage), 등록 즉시 목록·카운트 갱신, 가족(?family=)·공유(?share=)에서도 작성
 12. 콘솔 오류 0건
 13. 📍 장소 버튼 줄·패널 접기 — 툴바 아래 `전체` + `📍 이름 (N)` 버튼이 한 줄(가로 스크롤)로 보이고,
     스크롤해도 탭 줄 바로 아래에 상단 고정(position: sticky). 갤러리에 들어올 때(다른 탭에서 돌아오기 포함)
     모든 장소 패널이 접힌 상태로 시작. 장소 버튼을 누르면 그 장소 패널만 펼쳐지고 나머지는 접히며,
     같은 버튼을 한 번 더 누르면 모든 패널이 접힘. `전체`는 누를 때마다 전체 펼침 ↔ 전체 접힘.
     패널 제목 줄(📍 장소명 · N장)을 누르면 ▾/▸ 로 그 패널만 접기/펼치기(✏️·🗑 는 접기 안 됨).
     가족(?family=)·공유(?share=)에서도 같음. 장소 패널이 없으면 버튼 줄을 숨김
 14. 📍 장소 지정 시트의 선택 칩은 **지금 갤러리 장소 패널에 등록된 장소만** — 사진이 있는 패널 +
     `＋ 장소`로 만든 빈 패널(중복 없음, `위치 미분류` 제외). 일정·정산 항목 제목(예: 「아침 식사」·「숙박 체크인」)은
     패널에 없는 한 칩으로 나오지 않고, 아래 `장소 이름 직접 입력` + `저장` 은 그대로 있음
 15. 📷 GPS 가 빠진 사진(안드로이드 포토피커)도 **촬영시각(EXIF) ±2시간 안 사진의 장소**로 함께 묶임 —
     좌표 없이 place·takenAt 만 보냄 · 같은 배치에서 먼저 올린 사진의 장소도 참조(목록을 다시 읽기 전) ·
     EXIF 가 없으면 파일 수정 시각 · ±2시간 밖이면 장소 없이 촬영시각만 · 0,0 도 시각으로 매칭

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
        "items": [
            {"id": "it1", "date": "2026-12-13", "slot": "오전", "kind": "일정", "title": "하이원 리조트",
             "memo": "", "moveBy": "", "moveTime": "", "park": "", "parkFee": "", "pack": [], "budget": "", "spend": ""},
            {"id": "it2", "date": "2026-12-13", "slot": "오후", "kind": "이동", "title": "제천휴게소",
             "memo": "", "moveBy": "", "moveTime": "", "park": "", "parkFee": "", "pack": [], "budget": "", "spend": ""},
            # 일정·정산 항목 제목인데 갤러리 장소 패널에는 없는 이름 — 장소 지정 칩에 나오면 안 됩니다
            {"id": "it3", "date": "2026-12-14", "slot": "오전", "kind": "일정", "title": "아침 식사",
             "memo": "", "moveBy": "", "moveTime": "", "park": "", "parkFee": "", "pack": [], "budget": "", "spend": ""},
            {"id": "it4", "date": "2026-12-14", "slot": "오후", "kind": "숙박", "title": "숙박 체크인",
             "memo": "", "moveBy": "", "moveTime": "", "park": "", "parkFee": "", "pack": [], "budget": "", "spend": ""},
        ]}

BASE_ITEMS = [
    # 📍 하이원 리조트 — 6장(5장 이상)이라 독립 패널. 이름 수정·삭제 시험도 이 패널로 합니다
    {"key": "t1/photo1.svg", "name": "photo1.svg", "size": 1200, "type": "image/svg+xml", "uploaded": 1,
     "place": "하이원 리조트", "lat": 37.2204, "lng": 128.8166},
    {"key": "t1/photo2.svg", "name": "photo2.svg", "size": 1200, "type": "image/svg+xml", "uploaded": 2,
     "place": "하이원 리조트", "lat": 37.2204, "lng": 128.8166},
    {"key": "t1/photo3.svg", "name": "photo3.svg", "size": 1200, "type": "image/svg+xml", "uploaded": 3,
     "place": "하이원 리조트", "lat": 37.2204, "lng": 128.8166},
    {"key": "t1/photo4.svg", "name": "photo4.svg", "size": 1200, "type": "image/svg+xml", "uploaded": 4,
     "place": "하이원 리조트", "lat": 37.2204, "lng": 128.8166},
    {"key": "t1/photo5.svg", "name": "photo5.svg", "size": 1200, "type": "image/svg+xml", "uploaded": 5,
     "place": "하이원 리조트", "lat": 37.2204, "lng": 128.8166},
    {"key": "t1/photo6.svg", "name": "photo6.svg", "size": 1200, "type": "image/svg+xml", "uploaded": 6,
     "place": "하이원 리조트", "lat": 37.2204, "lng": 128.8166},
    # 1~4장 장소 — 「📍 기타 일정」 하나로 묶입니다
    {"key": "t1/photo7.svg", "name": "photo7.svg", "size": 1200, "type": "image/svg+xml", "uploaded": 7,
     "place": "제천휴게소", "lat": 37.1500, "lng": 128.2000, "takenAt": "2026-12-13T15:00:00"},
    {"key": "t1/photo8.svg", "name": "photo8.svg", "size": 1200, "type": "image/svg+xml", "uploaded": 8,
     "place": "M650 박물관", "lat": 37.2100, "lng": 128.8000},
    {"key": "t1/photo9.svg", "name": "photo9.svg", "size": 1200, "type": "image/svg+xml", "uploaded": 9,
     "place": "M650 박물관", "lat": 37.2100, "lng": 128.8000},
    # 📍 위치 미분류 — 영상 1장(장소 없음)은 기타 일정과 섞지 않고 따로
    {"key": "t1/clip3.mp4", "name": "clip3.mp4", "size": 52000, "type": "video/mp4", "uploaded": 10,
     "place": "", "lat": None, "lng": None}]
COLORS = ["#2563eb", "#dc2626", "#059669"]
ITEMS = [dict(x) for x in BASE_ITEMS]

# 사진별 장소 오버라이드·댓글·빈 장소 패널 — 서버 meta/<trip>.json 흉내
META = {"places": {}, "comments": {}, "customPlaces": ["정선 아리랑시장"]}
UPLOAD_URLS = []
UPLOAD_TYPES = []
GEO_CALLS = []
COMMENT_CALLS = []
# 🎬 멀티파트(큰 동영상) 기록
MP_INITS = []
MP_PARTS = []
MP_DONES = []
MP_CHUNKS = {}
# 🔔 새 사진 알림(Web Push) — 모의 구독·발송 기록
PUSH_SUBS = []
PUSH_NOTIFY = []


JPG_1PX = base64.b64decode(
    "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==")


def reset_items():
    del ITEMS[:]
    ITEMS.extend(dict(x) for x in BASE_ITEMS)
    META["places"].clear()
    META["comments"].clear()
    META["customPlaces"][:] = ["정선 아리랑시장"]
    del UPLOAD_URLS[:]
    del UPLOAD_TYPES[:]
    del GEO_CALLS[:]
    del COMMENT_CALLS[:]
    del MP_INITS[:]
    del MP_PARTS[:]
    del MP_DONES[:]
    MP_CHUNKS.clear()
    del PUSH_SUBS[:]
    del PUSH_NOTIFY[:]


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


def exif_jpeg(lat=37.2204, lng=128.8166, when="2026:12:13 15:04:05"):
    """GPS·촬영시각이 든 최소 JPEG(APP1 EXIF) — 파서 단위 검증과 업로드 쿼리 확인용."""
    import struct

    def rat(v):
        num = int(round(v * 1000))
        return struct.pack(">II", num, 1000)

    def dms(v):
        d = int(v)
        m = int((v - d) * 60)
        s = (v - d - m / 60) * 3600
        return struct.pack(">II", d * 1000, 1000) + struct.pack(">II", m * 1000, 1000) + struct.pack(">II", int(round(s * 1000)), 1000)

    tiff = bytearray()
    tiff += b"MM" + struct.pack(">H", 42) + struct.pack(">I", 8)
    ifd0_off = 8
    exif_off = 38
    gps_off = 76
    dt_off = 56
    lat_off = 130
    lng_off = 154
    tiff += struct.pack(">H", 2)
    tiff += struct.pack(">HHI", 0x8769, 4, 1) + struct.pack(">I", exif_off)
    tiff += struct.pack(">HHI", 0x8825, 4, 1) + struct.pack(">I", gps_off)
    tiff += struct.pack(">I", 0)
    assert len(tiff) == exif_off
    tiff += struct.pack(">H", 1)
    tiff += struct.pack(">HHI", 0x9003, 2, 20) + struct.pack(">I", dt_off)
    tiff += struct.pack(">I", 0)
    tiff += when.encode("ascii") + b"\x00"
    assert len(tiff) == gps_off
    tiff += struct.pack(">H", 4)
    tiff += struct.pack(">HHI", 1, 2, 2) + b"N\x00\x00\x00"
    tiff += struct.pack(">HHI", 2, 5, 3) + struct.pack(">I", lat_off)
    tiff += struct.pack(">HHI", 3, 2, 2) + b"E\x00\x00\x00"
    tiff += struct.pack(">HHI", 4, 5, 3) + struct.pack(">I", lng_off)
    tiff += struct.pack(">I", 0)
    assert len(tiff) == lat_off
    tiff += dms(lat)
    assert len(tiff) == lng_off
    tiff += dms(lng)
    app = b"Exif\x00\x00" + bytes(tiff)
    return b"\xff\xd8\xff\xe1" + struct.pack(">H", len(app) + 2) + app + JPG_1PX[2:]


def exif_time_jpeg(when="2026:12:13 15:30:00"):
    """GPS 없이 촬영시각(DateTimeOriginal)만 있는 JPEG — 안드로이드 포토피커처럼 위치가 빠진 사진."""
    import struct
    tiff = bytearray()
    tiff += b"MM" + struct.pack(">H", 42) + struct.pack(">I", 8)
    exif_off, dt_off = 26, 44
    tiff += struct.pack(">H", 1) + struct.pack(">HHI", 0x8769, 4, 1) + struct.pack(">I", exif_off)
    tiff += struct.pack(">I", 0)
    assert len(tiff) == exif_off
    tiff += struct.pack(">H", 1) + struct.pack(">HHI", 0x9003, 2, 20) + struct.pack(">I", dt_off)
    tiff += struct.pack(">I", 0)
    assert len(tiff) == dt_off
    tiff += when.encode("ascii") + b"\x00"
    app = b"Exif\x00\x00" + bytes(tiff)
    return b"\xff\xd8\xff\xe1" + struct.pack(">H", len(app) + 2) + app + JPG_1PX[2:]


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
    q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    # 🔔 Web Push — 공개키·구독·발송 (모의)
    if "/push/" in url:
        body = {}
        try:
            body = json.loads(route.request.post_data or "{}")
        except Exception:
            body = {}
        if url.endswith("/push/vapid-key"):
            route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True, "key": "B" + "A" * 86}))
            return
        if "/push/subscribe" in url:
            PUSH_SUBS.append({"url": url, "body": body})
            route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True, "id": "s1"}))
            return
        if "/push/notify" in url:
            PUSH_NOTIFY.append({"url": url, "body": body})
            route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True, "sent": 1, "gone": 0}))
            return
        route.fulfill(status=404, headers=headers, body=json.dumps({"ok": False, "error": "not found"}))
        return
    if "/upload/init" in url:
        name = q.get("name", ["up.mp4"])[0]
        typ = q.get("type", ["application/octet-stream"])[0]
        key = "trips/t1/" + name
        MP_CHUNKS[key] = {}
        MP_INITS.append({"url": url, "name": name, "type": typ, "place": q.get("place", [""])[0],
                         "lat": q.get("lat", [None])[0], "takenAt": q.get("takenAt", [""])[0], "key": key})
        route.fulfill(status=200, headers=headers, body=json.dumps(
            {"ok": True, "key": key, "uploadId": "up1", "chunk": 8 * 1024 * 1024, "type": typ}))
        return
    if "/upload/part" in url:
        key = q.get("key", [""])[0]
        part = int(q.get("part", ["0"])[0])
        data = route.request.post_data_buffer or b""
        MP_CHUNKS.setdefault(key, {})[part] = len(data)
        MP_PARTS.append({"key": key, "part": part, "size": len(data), "method": route.request.method,
                         "type": (route.request.headers.get("content-type") or "")})
        route.fulfill(status=200, headers=headers, body=json.dumps(
            {"ok": True, "partNumber": part, "etag": "e%d" % part}))
        return
    if "/upload/complete" in url:
        try:
            body = json.loads(route.request.post_data or "{}")
        except Exception:
            body = {}
        key = body.get("key", "")
        total = sum(MP_CHUNKS.get(key, {}).values())
        init = next((x for x in MP_INITS if x["key"] == key), {})
        typ = init.get("type") or "video/mp4"
        MP_DONES.append({"key": key, "parts": len(body.get("parts") or []), "size": total, "type": typ})
        ITEMS.append({"key": key, "name": key.split("/")[-1], "size": total, "type": typ,
                      "uploaded": int(time.time() * 1000), "place": init.get("place") or "",
                      "lat": None, "lng": None, "takenAt": init.get("takenAt") or ""})
        route.fulfill(status=200, headers=headers, body=json.dumps(
            {"ok": True, "key": key, "size": total, "type": typ}))
        return
    if "/upload" in url:
        time.sleep(0.4)                      # 진행 표시(`올리는 중… n / 3`)를 눈으로 잡기 위해 조금 늦춤
        name = q.get("name", ["up.png"])[0]
        place = q.get("place", [""])[0]
        lat = q.get("lat", [None])[0]
        lng = q.get("lng", [None])[0]
        UPLOAD_URLS.append(url)
        UPLOAD_TYPES.append({"name": name, "type": (route.request.headers.get("content-type") or "")})
        ITEMS.append({"key": "t1/" + name, "name": name, "size": 900, "type": (route.request.headers.get("content-type") or "image/png"),
                      "uploaded": int(time.time() * 1000), "place": place,
                      "lat": float(lat) if lat else None, "lng": float(lng) if lng else None,
                      "takenAt": q.get("takenAt", [""])[0]})     # 실제 Worker 처럼 촬영시각도 목록에 남깁니다
        route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True, "key": "t1/" + name}))
        return
    if "/object" in url and method == "DELETE":
        key = q.get("key", [""])[0]
        ITEMS[:] = [x for x in ITEMS if x["key"] != key]
        route.fulfill(status=200, headers=headers, body=json.dumps({"ok": True}))
        return
    # 📍 /meta — 장소 지정·이름 변경·패널 추가/삭제 (관리자만)
    if "/meta" in url and method == "POST":
        try:
            body = json.loads(route.request.post_data or "{}")
        except Exception:
            body = {}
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
            place = str(body.get("place") or "")
            for k in keys:
                META["places"][k] = {"place": place}
        route.fulfill(status=200, headers=headers, body=json.dumps(
            {"ok": True, "keys": keys, "customPlaces": META["customPlaces"]}))
        return
    # 💬 /comment — 앱·가족·공유 모두 작성 가능 (삭제는 관리자)
    if "/comment" in url and method == "POST":
        try:
            body = json.loads(route.request.post_data or "{}")
        except Exception:
            body = {}
        COMMENT_CALLS.append(url)
        key = str(body.get("key") or "")
        lst = META["comments"].setdefault(key, [])
        rec = {"id": "c%d" % (len(lst) + 1) + str(int(time.time() * 1000))[-4:],
               "author": str(body.get("author") or "가족"), "text": str(body.get("text") or ""),
               "createdAt": int(time.time() * 1000)}
        lst.append(rec)
        route.fulfill(status=200, headers=headers, body=json.dumps(
            {"ok": True, "comment": rec, "comments": lst}, ensure_ascii=False))
        return
    if "/comment" in url and method == "DELETE":
        key = q.get("key", [""])[0]
        cid = q.get("id", [""])[0]
        lst = [c for c in META["comments"].get(key, []) if c["id"] != cid]
        if lst:
            META["comments"][key] = lst
        else:
            META["comments"].pop(key, None)
        route.fulfill(status=200, headers=headers, body=json.dumps(
            {"ok": True, "comments": lst}, ensure_ascii=False))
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


def geo_handler(route):
    """Nominatim 역지오코딩 흉내 — 네트워크 없이 장소 이름을 돌려줍니다."""
    GEO_CALLS.append(route.request.url)
    body = {"name": "", "display_name": "대한민국 강원특별자치도 정선군",
            "address": {"tourism": "정선 아리랑시장", "city": "정선군"}}
    route.fulfill(status=200, headers={"Access-Control-Allow-Origin": "*", "Content-Type": "application/json"},
                  body=json.dumps(body, ensure_ascii=False))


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
        placeDisplay: (v.querySelector('.vplace') || {}).style.display,
        cmt: (v.querySelector('.vcmt') || {}).textContent ? v.querySelector('.vcmt').textContent.trim() : '',
        cmtHas: v.querySelector('.vcmt') ? v.querySelector('.vcmt').classList.contains('has') : false,
        prevText: (v.querySelector('.cprev') || {}).innerText || '',
        prevShown: v.querySelector('.cprev') ? getComputedStyle(v.querySelector('.cprev')).display !== 'none' : false,
        sheet: !!v.querySelector('.csheet'),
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
    page.wait_for_selector(".galpanel", timeout=8000)
    page.wait_for_timeout(300)


SHARE_MOCK = """
  window.__shareCalls = [];
  window.__canShareCalls = [];
  window.__shareFail = false;
  window.__noFileSupport = false;
  try {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: function (data) {
      var files = (data && data.files) || [];
      var ok = !window.__noFileSupport && files.length > 0;
      window.__canShareCalls.push({ ok: ok, files: Array.prototype.map.call(files, function (f) {
        return { name: f.name, type: f.type, size: f.size, isFile: f instanceof File }; }) });
      return ok;
    }});
    Object.defineProperty(navigator, 'share', { configurable: true, value: function (data) {
      var files = (data && data.files) || [];
      window.__shareCalls.push({ files: Array.prototype.map.call(files, function (f) {
        return { name: f.name, type: f.type, size: f.size, isFile: f instanceof File }; }),
        url: (data && data.url) || '', title: (data && data.title) || '' });
      if (window.__shareFail) return Promise.reject(new DOMException('Share canceled', 'AbortError'));
      return new Promise(function (r) { setTimeout(r, 250); });
    }});
    window.__shareMockReady = !!(navigator.canShare && navigator.share);
  } catch (e) { window.__mockErr = String(e); }
  /* 공유 준비(fetch) 시간을 일부로 늦춰 `준비 중…` 상태를 화면에서도 잡을 수 있게 (한 번만) */
  window.__delayShareFetch = 0;
  var _fetch = window.fetch.bind(window);
  window.fetch = function () {
    var self = this, args = arguments, d = window.__delayShareFetch;
    window.__delayShareFetch = 0;
    var p = _fetch.apply(self, args);
    if (!d) return p;
    return new Promise(function (res, rej) { setTimeout(function () { p.then(res, rej); }, d); });
  };
"""


def install_share_mock(page):
    page.add_init_script(script=SHARE_MOCK)

def vnav_layout(page):
    return page.evaluate("""() => {
      const nav = document.querySelector('#layer .viewer .vnav');
      if (!nav) return {ok: false};
      const kids = Array.from(nav.children);
      const r = nav.getBoundingClientRect();
      const boxes = kids.map(k => { const b = k.getBoundingClientRect();
        return { t: (k.textContent || '').trim(), act: k.dataset.act || '', tag: k.tagName,
                 x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height),
                 right: Math.round(b.right), bottom: Math.round(b.bottom) }; });
      let overlap = false;
      for (let i = 1; i < boxes.length; i++) if (boxes[i].x < boxes[i - 1].right - 1) overlap = true;
      const share = nav.querySelector('[data-act="gal:share"]');
      return { ok: true, vw: window.innerWidth, navX: Math.round(r.x), navW: Math.round(r.width),
               navH: Math.round(r.height), rows: new Set(boxes.map(b => b.y)).size,
               overflowLeft: boxes.some(b => b.x < -1), overflowRight: boxes.some(b => b.right > window.innerWidth + 1),
               overlap: overlap, texts: boxes.map(b => b.t), acts: boxes.map(b => b.act),
               shareFont: share ? getComputedStyle(share).fontSize : '' };
    }""")


def lock_ui(page):
    """🔒 자물쇠 상태에서 갤러리 편집 버튼(이름 수정 ✏️·장소 삭제 🗑·사진 ×·＋ 장소)이 어떻게 그려지는지."""
    return page.evaluate("""() => {
      const btn = document.querySelector('[data-act="tab:lock"]');
      const gedit = document.querySelector('.ghead .gedit'), gdel = document.querySelector('.ghead .gdel');
      return {
        lockBtn: btn ? btn.textContent.trim() : null,
        lockAria: btn ? (btn.getAttribute('aria-label') || '') : '',
        lockOn: btn ? btn.classList.contains('on') : null,
        panels: document.querySelectorAll('.galpanel').length,
        panelEdit: document.querySelectorAll('[data-act="gal:rename"]').length,
        panelDel: document.querySelectorAll('[data-act="gal:rmplace"]').length,
        geditText: gedit ? gedit.textContent.trim() : '',
        geditAria: gedit ? (gedit.getAttribute('aria-label') || '') : '',
        geditTitle: gedit ? (gedit.getAttribute('title') || '') : '',
        gdelText: gdel ? gdel.textContent.trim() : '',
        gdelAria: gdel ? (gdel.getAttribute('aria-label') || '') : '',
        photoTotal: document.querySelectorAll('.grid3 .ph').length,
        photoDel: document.querySelectorAll('.grid3 .ph .del').length,
        addPlace: document.querySelectorAll('[data-act="gal:addplace"]').length,
        addPhoto: document.querySelectorAll('.toolbar [data-act="gal:pick"]').length,
        videoBtn: document.querySelectorAll('.toolbar [data-act="gal:pickvid"]').length,
        settingsBtn: document.querySelectorAll('.toolbar [data-act="settings:open"]').length,
        toolbar: Array.from(document.querySelectorAll('.toolbar .btn')).map(b => b.textContent.trim()),
        renameSheet: !!document.querySelector('#layer .psheet'),
      };
    }""")


def gal_groups(page):
    """화면이 실제로 그리는 패널 묶음 — window.TravelGallery.groups() (place·count·misc·places·ids)."""
    return page.evaluate("() => window.TravelGallery.groups()")


def panels(page):
    return page.evaluate("""() => Array.from(document.querySelectorAll('.galpanel')).map(s => ({
      place: s.dataset.place,
      head: (s.querySelector('.ghead .gp') ? s.querySelector('.ghead .gp').textContent : '') + ' ' +
            (s.querySelector('.ghead .gn') ? s.querySelector('.ghead .gn').textContent : ''),
      count: s.querySelectorAll('.ph').length,
      empty: s.classList.contains('isempty'),
      title: s.querySelector('.ghead .gp') ? (s.querySelector('.ghead .gp').getAttribute('title') || '') : '',
      edit: !!s.querySelector('[data-act="gal:rename"]'),
      del: !!s.querySelector('[data-act="gal:rmplace"]'),
      photoMove: s.querySelectorAll('.grid3 .ph').length,
      delBtns: s.querySelectorAll('.grid3 .ph .del').length,
      badges: Array.from(s.querySelectorAll('.cbdg')).map(b => b.textContent.trim()),
    }))""")


def placebar_state(page):
    """📍 장소 버튼 줄과 패널 접기 상태 — 접힌 패널의 사진은 화면에서 보이지 않아야 합니다."""
    return page.evaluate("""() => {
      const bar = document.getElementById('galJumpBar'), tb = document.getElementById('tabbar');
      const wb = document.getElementById('galWhoBar');
      const br = bar ? bar.getBoundingClientRect() : null, tr = tb ? tb.getBoundingClientRect() : null;
      const wr = wb ? wb.getBoundingClientRect() : null;
      const panels = Array.from(document.querySelectorAll('#view .galpanel')).map(s => {
        const body = s.querySelector('.gbody'), head = s.querySelector('.ghead');
        const vis = body ? Array.from(body.querySelectorAll('.ph')).filter(ph => ph.getClientRects().length > 0).length : 0;
        return {place: s.dataset.place, closed: s.classList.contains('isclosed'),
                bodyHidden: body ? body.hidden : null,
                caret: (head && head.querySelector('.gc')) ? head.querySelector('.gc').textContent : '',
                aria: (head ? (head.querySelector('.gmain') || head).getAttribute('aria-expanded') : ''),
                thumbs: s.querySelectorAll('.ph').length, visibleThumbs: vis,
                blockedByPlaceButton: false};
      });
      return {
        shown: !!bar, scrollY: Math.round(window.scrollY), vh: window.innerHeight,
        tab: tr ? {top: Math.round(tr.top), bottom: Math.round(tr.bottom), h: Math.round(tr.height)} : null,
        /* 📷 등록자 바도 상단 고정 — 장소 버튼 줄은 그 아래에 붙습니다(있을 때만) */
        who: wr ? {top: Math.round(wr.top), bottom: Math.round(wr.bottom), h: Math.round(wr.height),
                   position: getComputedStyle(wb).position, zIndex: getComputedStyle(wb).zIndex} : null,
        bar: br ? {top: Math.round(br.top), bottom: Math.round(br.bottom), h: Math.round(br.height),
                   position: getComputedStyle(bar).position, zIndex: getComputedStyle(bar).zIndex,
                   bg: getComputedStyle(bar).backgroundColor,
                   overflowX: getComputedStyle(bar).overflowX, whiteSpace: getComputedStyle(bar).whiteSpace,
                   scrollW: bar.scrollWidth, clientW: bar.clientWidth, scrollLeft: Math.round(bar.scrollLeft)} : null,
        chips: bar ? Array.from(bar.querySelectorAll('.gjchip')).map(b => b.textContent.trim()) : [],
        on: bar ? Array.from(bar.querySelectorAll('.gjchip.on')).map(b => b.textContent.trim()) : [],
        acts: bar ? Array.from(bar.querySelectorAll('.gjchip')).map(b => b.dataset.act) : [],
        panels: panels,
        openPanels: panels.filter(p => !p.closed).map(p => p.place),
        visibleThumbs: panels.reduce((n, p) => n + p.visibleThumbs, 0),
        docH: document.documentElement.scrollHeight,
      };
    }""")


def comment_state(page):
    return page.evaluate("""() => {
      const s = document.querySelector('#layer .viewer .csheet');
      const btn = document.querySelector('#layer .vnav .vcmt');
      return {
        open: !!s, count: s ? s.querySelectorAll('.citem').length : 0,
        head: s && s.querySelector('.cshead') ? s.querySelector('.cshead').innerText.replace(/\\s+/g, ' ').trim() : '',
        chips: s ? Array.from(s.querySelectorAll('[data-act="gal:cwho"]')).map(b => b.textContent.trim()) : [],
        items: s ? Array.from(s.querySelectorAll('.citem')).map(c => c.innerText.replace(/\\s+/g, ' ').trim()) : [],
        author: s && s.querySelector('.csauthor') ? s.querySelector('.csauthor').value : '',
        cbtn: btn ? btn.textContent.trim() : '',
        prev: (document.querySelector('#layer .viewer .cprev') || {}).innerText || '',
        hasPlace: !!(s && s.querySelector('.cplace')),
      };
    }""")


def layer_input(page, sel, text):
    page.fill(sel, text)
    page.wait_for_timeout(80)


def watch_share_btn(page):
    """공유 버튼 글자가 바뀌는 순간을 모아 둡니다 (준비 중… 확인용)."""
    page.evaluate("""() => {
      window.__shareLabels = [];
      const btn = document.querySelector('#layer .vnav [data-act="gal:share"]');
      if (!btn) return;
      window.__shareLabels.push({ text: btn.textContent.trim(), disabled: btn.disabled });
      new MutationObserver(() => window.__shareLabels.push({ text: btn.textContent.trim(), disabled: btn.disabled }))
        .observe(btn, { childList: true, characterData: true, subtree: true, attributes: true });
    }""")


def share_state(page):
    return page.evaluate("""() => {
      const btn = document.querySelector('#layer .vnav [data-act="gal:share"]');
      return { calls: window.__shareCalls || [], canShare: window.__canShareCalls || [],
               labels: window.__shareLabels || [], btn: btn ? { text: btn.textContent.trim(), disabled: btn.disabled,
               busy: btn.classList.contains('busy') } : null, toast: (document.querySelector('#toasts .toast') || {}).textContent || '' };
    }""")


def click_share(page, wait_ms=700):
    watch_share_btn(page)
    page.click('#layer .vnav [data-act="gal:share"]')
    page.wait_for_timeout(wait_ms)
    return share_state(page)


def new_ctx(browser):
    return browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True,
                               user_agent=("Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 "
                                           "(KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"))


def mp4_bytes(iso6709=None, size=0):
    """©xyz(ISO 6709 위치) 가 든 작은 MP4 더미 — 영상 GPS 파서·업로드 경로 검증용."""
    body = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 8
    if iso6709:
        body += b"\x00\x00\x00\x24" + b"\xa9xyz" + iso6709.encode("ascii") + b"/\x00"
    if size > len(body):
        body += b"\x00" * (size - len(body))
    return body


def tmp_video(name="clip.mp4", iso6709=None, size=0, mtime=None):
    p = os.path.join(tempfile.mkdtemp(), name)
    with open(p, "wb") as f:
        f.write(mp4_bytes(iso6709, size))
    if mtime:
        os.utime(p, (mtime, mtime))
    return p


def video_panels(page):
    """장소 패널마다 사진·영상이 같이 들어 있는지 — data-id 의 확장자로 영상을 셉니다."""
    return page.evaluate("""() => Array.from(document.querySelectorAll('.galpanel')).map(s => ({
      place: s.dataset.place, count: s.querySelectorAll('.ph').length,
      videos: Array.from(s.querySelectorAll('.ph')).filter(ph => /\\.(mp4|mov|m4v|webm|3gp|mkv)$/i.test(ph.dataset.id || '')).length,
      badges: s.querySelectorAll('.vb').length,
    }))""")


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
    page.route("**/nominatim.openstreetmap.org/**", geo_handler)
    install_share_mock(page)
    seed_page(page)
    open_gallery(page)

    out["입력·버튼"] = page.evaluate("""() => {
      const f = document.getElementById('galFile'), g = document.getElementById('galVideo');
      return {
        fileAccept: f && f.getAttribute('accept'), fileMultiple: !!(f && f.multiple),
        videoInput: !!g,
        viewerAccept: null,
        toolbar: Array.from(document.querySelectorAll('.toolbar .btn')).map(b => b.textContent.trim()),
        grid: document.querySelectorAll('.grid3 .ph').length,
        addPlace: !!document.querySelector('.toolbar [data-act="gal:addplace"]'),
      };
    }""")
    out["장소 패널 초기"] = panels(page)
    out["장소 패널 초기 묶음"] = gal_groups(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-01-grid.png"))

    # ⑭ 📍 장소 버튼 줄 · 패널 접기/펼치기 — 기본 모두 접힘 · 바로가기 토글 · 상단 고정(sticky)
    out["장소 버튼"] = placebar_state(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-place-default-closed.png"))

    # 🔒 잠금 상태 — 장소 이름 수정(✏️)·장소 삭제(🗑)·사진별 삭제(×)·＋ 장소 가 하나도 그려지지 않아야 함
    out["잠금 상태"] = lock_ui(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-lock-locked.png"))
    # 잠금 상태의 뷰어 — 사진 삭제(🗑)·장소 지정(📍)은 숨고, ＋ 추가·댓글·공유는 그대로
    page.click('#galJumpBar .gjall')
    page.wait_for_timeout(350)
    page.click(".grid3 .ph")
    page.wait_for_selector("#layer .viewer", timeout=4000)
    page.wait_for_timeout(420)
    out["잠금 뷰어"] = viewer_state(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-lock-viewer.png"))
    page.keyboard.press("Escape")
    page.wait_for_timeout(320)
    # 이어지는 장소 버튼 검사가 기본(모두 접힘) 상태에서 시작하도록 다시 접어 둡니다
    page.click('#galJumpBar .gjall')
    page.wait_for_timeout(320)
    # 🔓 탭 줄 오른쪽 자물쇠를 누르면 그 자리에서 편집 아이콘이 나타나야 함
    page.click('[data-act="tab:lock"]')
    page.wait_for_timeout(500)
    out["잠금 해제"] = lock_ui(page)
    out["잠금 해제 패널"] = panels(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-lock-unlocked.png"))
    # 장소 버튼 → 그 장소만 펼치고 나머지는 접힘 (1~4장이 묶인 「기타 일정」 패널도 같은 버튼)
    page.click('#galJumpBar .gjchip[data-place="기타 일정"]')
    page.wait_for_timeout(350)
    out["장소 선택"] = placebar_state(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-place-solo.png"))
    # 같은 장소 버튼을 한 번 더 → 모두 접힘
    page.click('#galJumpBar .gjchip[data-place="기타 일정"]')
    page.wait_for_timeout(350)
    out["장소 선택 해제"] = placebar_state(page)
    # 다른 장소 버튼을 누르면 그 장소만(앞서 펼친 것은 접힘)
    page.click('#galJumpBar .gjchip[data-place="위치 미분류"]')
    page.wait_for_timeout(300)
    page.click('#galJumpBar .gjchip[data-place="하이원 리조트"]')
    page.wait_for_timeout(300)
    out["다른 장소로 이동"] = placebar_state(page)
    # 「전체」 → 모두 펼침, 한 번 더 → 모두 접힘
    page.click('#galJumpBar .gjall')
    page.wait_for_timeout(300)
    out["전체 버튼"] = placebar_state(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-place-all-open.png"))
    page.click('#galJumpBar .gjall')
    page.wait_for_timeout(300)
    out["전체 버튼 다시"] = placebar_state(page)
    # 모두 접힌 상태에서 제목 줄 → 그 패널만 펼침 · 다시 누르면 모두 접힘
    page.click('.galpanel[data-place="하이원 리조트"] .ghead .gp')
    page.wait_for_timeout(300)
    out["제목 줄 펼치기"] = placebar_state(page)
    page.click('.galpanel[data-place="하이원 리조트"] .ghead .gp')
    page.wait_for_timeout(300)
    out["제목 줄 접기"] = placebar_state(page)
    # 전체 펼친 뒤 하나만 접기 — 나머지는 그대로
    page.click('#galJumpBar .gjall')
    page.wait_for_timeout(250)
    page.click('.galpanel[data-place="하이원 리조트"] .ghead .gp')
    page.wait_for_timeout(300)
    out["패널 접기"] = placebar_state(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-place-collapsed.png"))
    # ✏️ 관리자 버튼은 접기/펼치기를 같이 누르지 않아야 함 — 「기타 일정」에는 ✏️·🗑 가 없으므로 하이원 리조트로
    page.click('.galpanel[data-place="하이원 리조트"] [data-act="gal:rename"]')
    page.wait_for_selector('#layer .psheet', timeout=3000)
    out["관리 버튼과 접기"] = {"sheet": page.evaluate("() => !!document.querySelector('#layer .psheet')"),
                            "state": placebar_state(page)}
    page.click('#layer .psheet [data-act="gal:rclose"]')
    page.wait_for_timeout(250)
    # 다시 눌러 펼치기
    page.click('.galpanel[data-place="하이원 리조트"] .ghead .gp')
    page.wait_for_timeout(300)
    out["패널 다시 펼치기"] = placebar_state(page)
    # ↓ 스크롤해도 장소 버튼 줄은 탭 줄 바로 아래에 상단 고정
    page.evaluate("() => window.scrollTo(0, document.documentElement.scrollHeight)")
    page.wait_for_timeout(500)
    out["스크롤 뒤 버튼 줄"] = placebar_state(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-place-sticky.png"))
    # 붙은 채로 옆으로 밀어 보고(가로 스크롤) 장소 버튼도 눌러 봅니다
    page.evaluate("() => { const b = document.getElementById('galJumpBar'); b.scrollLeft = b.scrollWidth; }")
    page.wait_for_timeout(350)
    out["가로 스크롤"] = placebar_state(page)
    page.click('#galJumpBar .gjchip[data-place="위치 미분류"]')
    page.wait_for_timeout(400)
    out["붙은 채 장소 선택"] = placebar_state(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-place-sticky-selected.png"))
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(350)
    # 다른 탭을 갔다가 다시 들어오면 모두 접힌 기본 상태
    page.click('[data-act="tab:set"][data-tab="schedule"]')
    page.wait_for_timeout(300)
    page.click('[data-act="tab:set"][data-tab="gallery"]')
    page.wait_for_timeout(600)
    out["다시 들어온 갤러리"] = placebar_state(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-place-reentry-closed.png"))
    # 이후 단계들이 사진을 누를 수 있게 모두 펼침
    page.click('#galJumpBar .gjall')
    page.wait_for_timeout(300)
    out["작업 전 전체 펼침"] = placebar_state(page)

    # ① 버튼 → 어떤 input 이 열리는지 (내 이름이 없으면 먼저 누구인지 고르는 시트)
    page.evaluate("""() => { window.__picked = []; window.__oc = HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click = function(){ window.__picked.push(this.id); }; }""")
    page.click('.toolbar [data-act="gal:pick"]')
    page.wait_for_timeout(250)
    out["이름 없이 버튼"] = page.evaluate("""() => ({
      picked: window.__picked, sheet: !!document.querySelector('#layer .whopick'),
      chips: Array.from(document.querySelectorAll('#layer .whopick .whochip')).map(b => b.dataset.who),
      title: (document.querySelector('#layer .whopick .cshead') || {}).textContent || '',
    })""")
    page.screenshot(path=os.path.join(SHOTS, "gallery-who-pick-first.png"))
    page.click('#layer .whopick [data-act="gal:whopickset"][data-who="아빠"]')
    page.wait_for_timeout(250)
    out["이름 고른 뒤"] = page.evaluate("""() => ({
      picked: window.__picked, sheet: !!document.querySelector('#layer .whopick'),
      saved: localStorage.getItem('travel.gal.author'),
      whome: (document.querySelector('#galWhoBar .whome') || {}).title || '',
    })""")
    out["버튼이 연 input"] = page.evaluate("() => window.__picked")
    page.evaluate("() => { HTMLInputElement.prototype.click = window.__oc; }")

    # ② 사진 3장 한 번에 올리기 — 진행 표시 + 완료 (모의 서버가 올린 만큼 목록에 더해 줌)
    seen = upload_and_wait(page, tmp_images(3), expect_last="3개 올렸습니다")
    out["업로드"] = {"statusSeen": seen, "toast": toast_text(page),
                     "status": page.evaluate("() => (document.getElementById('galStatus')||{}).textContent"),
                     "items": len(ITEMS), "grid": page.evaluate("() => document.querySelectorAll('.grid3 .ph').length")}
    page.wait_for_timeout(600)
    n1 = len(ITEMS)
    out["업로드 uploader"] = [u for u in UPLOAD_URLS if "uploader=" in u]
    out["알림 호출"] = list(PUSH_NOTIFY)
    page.screenshot(path=os.path.join(SHOTS, "gallery-02-grid-after-upload.png"))

    # ③ 뷰어 열기
    page.click(".grid3 .ph")
    page.wait_for_selector("#layer .viewer", timeout=4000)
    page.wait_for_timeout(450)
    out["열림"] = viewer_state(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-03-viewer-1.png"))

    # ③-0 💬 댓글 — 시트 열기 → 아빠 칩 → 등록 → 목록·카운트·미리보기 갱신
    page.click('#layer .vnav [data-act="gal:comments"]')
    page.wait_for_timeout(280)
    out["댓글 시트 열기"] = comment_state(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-comments-empty.png"))
    page.click('#layer .csheet [data-act="gal:cwho"][data-who="아빠"]')
    out["이름 칩"] = comment_state(page)["author"]
    page.fill('#layer .csheet .cstext', '여기 뷰 좋다!')
    page.click('#layer .csheet [data-act="gal:csend"]')
    page.wait_for_timeout(700)
    out["댓글 등록"] = comment_state(page)
    out["댓글 저장된 이름"] = page.evaluate("() => localStorage.getItem('travel.gal.author')")
    out["댓글 뷰어 상태"] = viewer_state(page)
    page.screenshot(path=os.path.join(SHOTS, "gallery-comments-posted.png"))
    page.click('#layer .csheet [data-act="gal:cclose"]')
    page.wait_for_timeout(220)
    page.keyboard.press("Escape")
    page.wait_for_timeout(350)
    out["댓글 뱃지(목록)"] = page.evaluate("""() => {
      const ph = document.querySelector('.ph[data-id="t1/photo1.svg"]');
      return { badge: ph && ph.querySelector('.cbdg') ? ph.querySelector('.cbdg').textContent.trim() : '',
               panels: Array.from(document.querySelectorAll('.galpanel')).map(s => s.dataset.place) };
    }""")
    page.click(".grid3 .ph")
    page.wait_for_selector("#layer .viewer", timeout=4000)
    page.wait_for_timeout(350)

    # ③-1 하단 `📤 공유` — 390px 한 줄 배치
    out["하단 레이아웃 390"] = vnav_layout(page)

    # ③-2 공유 — 실제 사진 File 이 files 배열로 넘어가고, 준비 중 표시가 보이며, 끝나면 버튼이 되돌아옴
    watch_share_btn(page)
    page.evaluate("() => { window.__delayShareFetch = 700; document.getElementById('toasts').innerHTML = ''; }")
    page.click('#layer .vnav [data-act="gal:share"]')
    page.wait_for_timeout(180)
    out["공유 중 스크린샷 글자"] = page.evaluate("() => (document.querySelector('#layer .vnav [data-act=\"gal:share\"]') || {}).textContent")
    page.screenshot(path=os.path.join(SHOTS, "gallery-share-viewer.png"))
    for _ in range(40):
        if page.evaluate("() => (window.__shareCalls || []).length > 0"):
            break
        page.wait_for_timeout(100)
    page.wait_for_timeout(600)
    out["공유"] = share_state(page)

    # ③-3 공유 창을 닫은 경우(AbortError) — 조용히 무시
    page.evaluate("() => { window.__shareFail = true; document.getElementById('toasts').innerHTML = ''; }")
    out["공유 취소"] = click_share(page, wait_ms=800)

    # ③-4 파일 공유를 못 하는 브라우저 — 안내 토스트 + share() 호출 없음
    page.evaluate("() => { window.__shareFail = false; window.__noFileSupport = true;"
                  "document.getElementById('toasts').innerHTML = ''; }")
    out["파일공유 미지원"] = click_share(page, wait_ms=700)
    page.evaluate("() => { window.__noFileSupport = false; document.getElementById('toasts').innerHTML = ''; }")

    # ③-5 360px 폭에서도 한 줄
    page.set_viewport_size({"width": 360, "height": 800})
    page.wait_for_timeout(150)
    out["하단 레이아웃 360"] = vnav_layout(page)
    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_timeout(150)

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

    # ⑦-1 동영상 공유 — 실제 동영상 File (동영상은 「위치 미분류」 패널의 첫 장)
    page.click('.grid3 .ph[data-id="t1/clip3.mp4"]')
    page.wait_for_selector("#layer .viewer", timeout=4000)
    page.wait_for_timeout(400)
    out["동영상 열림"] = viewer_state(page)
    out["동영상 공유"] = click_share(page, wait_ms=900)
    page.screenshot(path=os.path.join(SHOTS, "gallery-share-video.png"))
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

    # ── 📍 장소 패널 관리 (관리자) ────────────────
    out["삭제 뒤 패널"] = panels(page)

    # ⑩ 패널 제목 수정 — ✏️ 이름 수정 (5장 이상 독립 패널인 하이원 리조트를 바꿉니다)
    page.click('.galpanel[data-place="하이원 리조트"] [data-act="gal:rename"]')
    page.wait_for_selector('#layer .psheet', timeout=3000)
    out["이름 수정 시트"] = page.evaluate("""() => ({ open: !!document.querySelector('#layer .psheet'),
      text: (document.querySelector('#layer .psheet') || {}).innerText || '' })""")
    page.screenshot(path=os.path.join(SHOTS, "gallery-place-rename.png"))
    page.fill('#layer .psheet .cplace', '하이원 리조트(스키장)')
    page.click('#layer .psheet [data-act="gal:rsave"]')
    page.wait_for_timeout(800)
    out["이름 수정 뒤"] = {"panels": panels(page), "meta": {k: dict(v) for k, v in META["places"].items()}}
    page.screenshot(path=os.path.join(SHOTS, "gallery-place-renamed.png"))

    # ⑪ 패널 추가 — 사진이 없어도 ＋ 장소
    page.click('.toolbar [data-act="gal:addplace"]')
    page.wait_for_selector('#layer .psheet', timeout=3000)
    page.fill('#layer .psheet .cplace', '평창 휴게소')
    page.click('#layer .psheet [data-act="gal:addsave"]')
    page.wait_for_timeout(800)
    out["패널 추가 뒤"] = {"panels": panels(page), "groups": gal_groups(page),
                       "custom": list(META["customPlaces"]),
                       "open": placebar_state(page)["openPanels"]}
    page.screenshot(path=os.path.join(SHOTS, "gallery-place-added.png"))
    # 다시 전체 펼침 (이어지는 장소 이동 단계들이 사진을 누를 수 있게)
    page.click('#galJumpBar .gjall')
    page.wait_for_timeout(300)

    # ⑫ 사진 장소 이동 — 위치 미분류 사진을 뷰어 📍 로 「평창 휴게소」에(1장뿐이라 기타 일정으로 다시 합쳐짐)
    first_unclass = page.evaluate("""() => { const s = document.querySelector('.galpanel[data-place="위치 미분류"]');
      const ph = s && s.querySelector('.ph'); return { id: ph ? ph.dataset.id : '', total: s ? s.querySelectorAll('.ph').length : 0 }; }""")
    page.click('.galpanel[data-place="위치 미분류"] .ph')
    page.wait_for_selector("#layer .viewer", timeout=4000)
    page.wait_for_timeout(320)
    page.click('#layer .vplace')
    page.wait_for_timeout(300)
    out["장소 시트"] = page.evaluate("""() => { const s = document.querySelector('#layer .viewer .csheet');
      return { open: !!s, chips: s ? Array.from(s.querySelectorAll('[data-act="gal:pset"]')).map(b => b.dataset.place) : [],
               labels: s ? Array.from(s.querySelectorAll('[data-act="gal:pset"]')).map(b => b.textContent.trim()) : [],
               dupes: s ? (() => { const c = Array.from(s.querySelectorAll('[data-act="gal:pset"]')).map(b => b.dataset.place); return c.length - new Set(c).size; })() : -1,
               items: window.__travel.ST.trips[0].items.map(i => i.title),
               saveBtn: !!(s && s.querySelector('[data-act="gal:psave"]')),
               clearBtn: !!(s && s.querySelector('[data-act="gal:pclear"]')),
               panels: Array.from(document.querySelectorAll('.galpanel')).map(x => x.dataset.place),
               input: s && s.querySelector('.cplace') ? s.querySelector('.cplace').value : '',
               head: s ? s.querySelector('.cshead').innerText.replace(/\\s+/g, ' ').trim() : '' }; }""")
    page.screenshot(path=os.path.join(SHOTS, "gallery-place-picker.png"))
    page.click('#layer .csheet [data-act="gal:pset"][data-place="평창 휴게소"]')
    page.wait_for_timeout(800)
    out["장소 이동 뒤"] = {"panels": panels(page), "groups": gal_groups(page),
                       "meta": {k: dict(v) for k, v in META["places"].items()},
                       "state": viewer_state(page), "first": first_unclass}
    page.screenshot(path=os.path.join(SHOTS, "gallery-place-moved.png"))
    page.keyboard.press("Escape")
    page.wait_for_timeout(250)

    # ⑬ 패널 삭제 — 사진은 지우지 않고 위치 미분류로 (5장 이상이던 하이원 리조트 패널을 지움)
    unclass_before = page.evaluate("""() => { const s = document.querySelector('.galpanel[data-place="위치 미분류"]');
      return s ? s.querySelectorAll('.ph').length : 0; }""")
    grid_before = page.evaluate("() => document.querySelectorAll('.grid3 .ph').length")
    page.click('.galpanel[data-place="하이원 리조트(스키장)"] [data-act="gal:rmplace"]')
    page.wait_for_timeout(900)
    out["패널 삭제 뒤"] = {"panels": panels(page), "unclass_before": unclass_before, "grid_before": grid_before,
                       "grid": page.evaluate("() => document.querySelectorAll('.grid3 .ph').length")}
    page.screenshot(path=os.path.join(SHOTS, "gallery-place-removed.png"))

    # ⑭ EXIF GPS·촬영시각 파싱 (단위 검증)
    b64 = base64.b64encode(exif_jpeg()).decode()
    out["EXIF 파싱"] = page.evaluate("""(b64) => {
      const bin = atob(b64); const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      return window.TravelGallery.exif(u.buffer);
    }""", b64)

    # ⑮ EXIF 가 든 사진 업로드 — 400m 안 장소 재사용 + lat/lng/place/takenAt 전송
    tmpj = os.path.join(tempfile.mkdtemp(), "hiwon-gps.jpg")
    with open(tmpj, "wb") as f:
        f.write(exif_jpeg(37.1500, 128.2000))
    geo_before = len(GEO_CALLS)
    page.set_input_files("#galFile", [tmpj])
    for _ in range(90):
        if "1개 올렸습니다" in toast_text(page):
            break
        page.wait_for_timeout(120)
    page.wait_for_timeout(700)
    out["EXIF 업로드"] = {"url": UPLOAD_URLS[-1] if UPLOAD_URLS else "", "geoNew": len(GEO_CALLS) - geo_before,
                        "panels": panels(page)}
    page.screenshot(path=os.path.join(SHOTS, "gallery-exif-upload.png"))

    # ⑯ EXIF 가 먼 곳 → Nominatim 역지오코딩으로 장소 이름
    tmpj2 = os.path.join(tempfile.mkdtemp(), "far-gps.jpg")
    with open(tmpj2, "wb") as f:
        f.write(exif_jpeg(37.5000, 127.0000))
    geo_before2 = len(GEO_CALLS)
    page.set_input_files("#galFile", [tmpj2])
    for _ in range(90):
        if "1개 올렸습니다" in toast_text(page):
            break
        page.wait_for_timeout(120)
    page.wait_for_timeout(900)
    out["역지오코딩 업로드"] = {"url": UPLOAD_URLS[-1] if UPLOAD_URLS else "", "geoNew": len(GEO_CALLS) - geo_before2,
                            "geoCall": GEO_CALLS[-1] if GEO_CALLS else "", "panels": panels(page),
                            "groups": gal_groups(page)}

    # ⑯-1 위도·경도가 0,0 인 사진 — 위치 없음으로 보고 0,0 을 저장하지 않음(촬영시각만 남김)
    #        (촬영시각은 ±2시간 안에 장소가 없는 12:00 — ⑱ 과 분리해 0,0 저장 여부만 봅니다)
    geo_before3 = len(GEO_CALLS)
    tmpz = os.path.join(tempfile.mkdtemp(), "zero-gps.jpg")
    with open(tmpz, "wb") as f:
        f.write(exif_jpeg(0.0, 0.0, when="2026:12:13 12:00:00"))
    page.evaluate("() => { document.getElementById('toasts').innerHTML = ''; }")
    page.set_input_files("#galFile", [tmpz])
    for _ in range(90):
        if "1개 올렸습니다" in toast_text(page):
            break
        page.wait_for_timeout(120)
    page.wait_for_timeout(600)
    zq = urllib.parse.parse_qs(urllib.parse.urlparse(UPLOAD_URLS[-1] if UPLOAD_URLS else "").query)
    out["0,0 GPS"] = {"url": UPLOAD_URLS[-1] if UPLOAD_URLS else "", "lat": zq.get("lat"), "lng": zq.get("lng"),
                    "place": zq.get("place"), "takenAt": zq.get("takenAt"),
                    "geoNew": len(GEO_CALLS) - geo_before3}

    # ⑰ 「기타 일정」 안에서 5장을 넘기면 그 장소만 독립 패널로 자동 분리
    #    M650 박물관 2장 + GPS 사진 3장(같은 좌표 → 400m 안 장소 재사용) = 5장
    split_before = gal_groups(page)
    for i in range(1, 4):
        tmpm = os.path.join(tempfile.mkdtemp(), "m650-gps%d.jpg" % i)
        with open(tmpm, "wb") as f:
            f.write(exif_jpeg(37.2100, 128.8000))
        page.evaluate("() => { document.getElementById('toasts').innerHTML = ''; }")
        page.set_input_files("#galFile", [tmpm])
        for _ in range(90):
            if "1개 올렸습니다" in toast_text(page):
                break
            page.wait_for_timeout(120)
        page.wait_for_timeout(450)
    out["5장 넘김 분리"] = {"before": split_before, "after": gal_groups(page),
                          "panels": panels(page), "bar": placebar_state(page)}
    page.screenshot(path=os.path.join(SHOTS, "gallery-misc-split.png"))

    # ── 🎬 동영상 — 한 버튼으로 올리기 · GPS/시각으로 사진과 같은 장소 패널에 ──
    vids_before = video_panels(page)
    # ① GPS(©xyz) 가 든 영상 — 400m 안 사진의 장소(제천휴게소(점심))로 묶여 사진과 한 패널
    page.evaluate("() => { document.getElementById('toasts').innerHTML = ''; }")
    pv = tmp_video("gps-clip.mp4", iso6709="+37.1500+128.2000")
    page.set_input_files("#galFile", [pv])
    for _ in range(90):
        if "1개 올렸습니다" in toast_text(page):
            break
        page.wait_for_timeout(120)
    page.wait_for_timeout(700)
    out["영상 GPS"] = {"panels": video_panels(page), "types": list(UPLOAD_TYPES), "before": vids_before,
                    "toast": toast_text(page), "url": UPLOAD_URLS[-1] if UPLOAD_URLS else ""}
    page.screenshot(path=os.path.join(SHOTS, "gallery-video-gps.png"))

    # ② GPS 없는 영상 — 촬영 시각(±2시간)이 가까운 사진의 장소로 묶기
    page.evaluate("() => { document.getElementById('toasts').innerHTML = ''; }")
    ts = time.mktime(time.strptime("2026-12-13 15:30", "%Y-%m-%d %H:%M"))
    pt = tmp_video("time-clip.mp4", mtime=ts)
    page.set_input_files("#galFile", [pt])
    for _ in range(90):
        if "1개 올렸습니다" in toast_text(page):
            break
        page.wait_for_timeout(120)
    page.wait_for_timeout(700)
    out["영상 시각 매칭"] = {"panels": video_panels(page), "url": UPLOAD_URLS[-1] if UPLOAD_URLS else "",
                         "types": list(UPLOAD_TYPES[-1:]), "toast": toast_text(page)}
    page.screenshot(path=os.path.join(SHOTS, "gallery-video-time.png"))

    # ③ 큰 동영상(9MB) — R2 멀티파트(init → part×2 → complete)
    page.evaluate("() => { document.getElementById('toasts').innerHTML = ''; }")
    big = tmp_video("big-clip.mp4", size=9 * 1024 * 1024)
    page.set_input_files("#galFile", [big])
    for _ in range(160):
        if "1개 올렸습니다" in toast_text(page):
            break
        page.wait_for_timeout(150)
    page.wait_for_timeout(900)
    out["영상 멀티파트"] = {"init": list(MP_INITS), "parts": list(MP_PARTS), "done": list(MP_DONES),
                       "panels": video_panels(page), "toast": toast_text(page)}
    page.screenshot(path=os.path.join(SHOTS, "gallery-video-large.png"))

    # ④ type 이 비어 오는 아이폰 MOV — 확장자로 video/quicktime 보정
    page.evaluate("() => { document.getElementById('toasts').innerHTML = ''; }")
    page.set_input_files("#galFile", [{"name": "iphone-clip.mov", "mimeType": "application/octet-stream",
                                       "buffer": mp4_bytes()}])
    for _ in range(90):
        if "1개 올렸습니다" in toast_text(page):
            break
        page.wait_for_timeout(120)
    page.wait_for_timeout(600)
    out["MOV 타입 보정"] = {"types": list(UPLOAD_TYPES), "panels": video_panels(page), "toast": toast_text(page)}

    # ⑱ GPS 가 빠진 사진(안드로이드 포토피커) — 촬영시각 기준 ±2시간 안 사진의 장소로 함께 묶기
    def upload_expect(paths, expect):
        """토스트를 먼저 지우고 올려서, 앞 단계 토스트를 완료로 착각하지 않게 합니다."""
        page.evaluate("() => { document.getElementById('toasts').innerHTML = ''; }")
        q_from = len(UPLOAD_URLS)
        page.set_input_files("#galFile", paths)
        for _ in range(140):
            if expect in toast_text(page):
                break
            page.wait_for_timeout(100)
        page.wait_for_timeout(400)
        return len(UPLOAD_URLS) - q_from

    # ① 목록에 이미 있는 사진(제천휴게소 15:00·15:04)과 26분 차 — 좌표 없이 place·takenAt 만 보냄
    q0 = len(UPLOAD_URLS)
    tmp1 = os.path.join(tempfile.mkdtemp(), "gpsless-1530.jpg")
    with open(tmp1, "wb") as f:
        f.write(exif_time_jpeg("2026:12:13 15:30:00"))
    n1 = upload_expect([tmp1], "1개 올렸습니다")
    out["GPS 없는 사진 · 촬영시각 매칭"] = {"urls": UPLOAD_URLS[q0:], "done": n1, "panels": panels(page)}
    page.screenshot(path=os.path.join(SHOTS, "gallery-gpsless-time.png"))

    # ② 같은 배치(한 번에 2장) — 먼저 올린 GPS 사진의 장소를 목록을 다시 읽기 전에도 참조
    q1 = len(UPLOAD_URLS)
    d0 = tempfile.mkdtemp()
    anchor = os.path.join(d0, "anchor-2000.jpg")
    with open(anchor, "wb") as f:
        f.write(exif_jpeg(37.2100, 128.8000, when="2026:12:13 20:00:00"))
    gpsless2 = os.path.join(d0, "gpsless-2030.jpg")
    with open(gpsless2, "wb") as f:
        f.write(exif_time_jpeg("2026:12:13 20:30:00"))
    n2 = upload_expect([anchor, gpsless2], "2개 올렸습니다")
    out["같은 배치 매칭"] = {"urls": UPLOAD_URLS[q1:], "done": n2, "panels": panels(page)}

    # ③ EXIF 가 아예 없는 사진 — 파일 수정 시각으로 ±2시간 안 장소
    q2 = len(UPLOAD_URLS)
    noex = os.path.join(tempfile.mkdtemp(), "noexif-1540.jpg")
    with open(noex, "wb") as f:
        f.write(JPG_1PX)
    mt = time.mktime(time.strptime("2026-12-13 15:40:00", "%Y-%m-%d %H:%M:%S"))
    os.utime(noex, (mt, mt))
    n3 = upload_expect([noex], "1개 올렸습니다")
    out["EXIF 없는 사진 · 수정시각 매칭"] = {"urls": UPLOAD_URLS[q2:], "done": n3, "panels": panels(page)}

    # ④ ±2시간 밖 — 장소는 안 붙고 촬영시각만 남아야 함(예전 그대로)
    q3 = len(UPLOAD_URLS)
    far1 = os.path.join(tempfile.mkdtemp(), "gpsless-1200.jpg")
    with open(far1, "wb") as f:
        f.write(exif_time_jpeg("2026:12:13 12:00:00"))
    n4 = upload_expect([far1], "1개 올렸습니다")
    out["2시간 밖 촬영시각만"] = {"urls": UPLOAD_URLS[q3:], "done": n4, "panels": panels(page)}

    # ⑤ 올릴 수 없는 파일 — 실패 사유가 토스트에 보여야 함(예전에는 조용히 실패)
    page.evaluate("() => { document.getElementById('toasts').innerHTML = ''; }")
    txtp = os.path.join(tempfile.mkdtemp(), "memo.txt")
    with open(txtp, "w") as f:
        f.write("not a photo")
    page.set_input_files("#galFile", [txtp])
    page.wait_for_timeout(1400)
    out["지원 안 하는 파일"] = {"toast": toast_text(page)}

    # 🔒 다시 잠그면 편집 아이콘이 그 자리에서 사라져야 함
    page.click('[data-act="tab:lock"]')
    page.wait_for_timeout(500)
    out["다시 잠금"] = lock_ui(page)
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
    page2.route("**/nominatim.openstreetmap.org/**", geo_handler)
    install_share_mock(page2)
    seed_page(page2, with_state=False)
    open_gallery(page2, family=True, link=BASE + "?family=" + "A" * 22 + "&w=" + W)
    out["가족 화면"] = page2.evaluate("""() => {
      const f = document.getElementById('galFile');
      return {fileAccept: f && f.getAttribute('accept'), fileMultiple: !!(f && f.multiple),
              videoInput: !!document.getElementById('galVideo'),
              toolbar: Array.from(document.querySelectorAll('.toolbar .btn')).map(b => b.textContent.trim()),
              delBtns: document.querySelectorAll('.grid3 .ph .del').length,
              addPlace: document.querySelectorAll('[data-act="gal:addplace"]').length,
              panelEdit: document.querySelectorAll('[data-act="gal:rename"]').length,
              panelDel: document.querySelectorAll('[data-act="gal:rmplace"]').length};
    }""")
    out["가족 장소 패널"] = panels(page2)
    # 가족 화면도 기본 모두 접힘 · 같은 토글 · 상단 고정
    out["가족 장소 버튼"] = placebar_state(page2)
    page2.click('#galJumpBar .gjchip[data-place="기타 일정"]')
    page2.wait_for_timeout(350)
    out["가족 장소 선택"] = placebar_state(page2)
    page2.screenshot(path=os.path.join(SHOTS, "gallery-family-place-solo.png"))
    page2.click('#galJumpBar .gjchip[data-place="기타 일정"]')
    page2.wait_for_timeout(350)
    out["가족 장소 선택 해제"] = placebar_state(page2)
    page2.click('#galJumpBar .gjall')
    page2.wait_for_timeout(300)
    out["가족 전체 펼침"] = placebar_state(page2)
    page2.click('.galpanel[data-place="하이원 리조트"] .ghead .gp')
    page2.wait_for_timeout(300)
    out["가족 패널 접기"] = placebar_state(page2)
    page2.click('.galpanel[data-place="하이원 리조트"] .ghead .gp')
    page2.wait_for_timeout(300)
    page2.screenshot(path=os.path.join(SHOTS, "gallery-family-panels.png"))
    page2.click(".grid3 .ph")
    page2.wait_for_selector("#layer .viewer", timeout=4000)
    page2.wait_for_timeout(450)
    out["가족 뷰어"] = viewer_state(page2)
    out["가족 하단 레이아웃"] = vnav_layout(page2)
    # 가족도 댓글은 달 수 있어야 함 (장소 지정·이름 수정 버튼은 없어야 함)
    page2.click('#layer .vnav [data-act="gal:comments"]')
    page2.wait_for_timeout(300)
    out["가족 댓글 시트"] = comment_state(page2)
    page2.click('#layer .csheet [data-act="gal:cwho"][data-who="선우"]')
    page2.fill('#layer .csheet .cstext', '선우도 왔어요')
    page2.click('#layer .csheet [data-act="gal:csend"]')
    page2.wait_for_timeout(800)
    out["가족 댓글 등록"] = comment_state(page2)
    out["가족 댓글 주소"] = COMMENT_CALLS[-1] if COMMENT_CALLS else ""
    page2.screenshot(path=os.path.join(SHOTS, "gallery-family-comments.png"))
    page2.click('#layer .csheet [data-act="gal:cclose"]')
    page2.wait_for_timeout(200)
    out["가족 공유"] = click_share(page2, wait_ms=900)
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
    page3.route("**/nominatim.openstreetmap.org/**", geo_handler)
    install_share_mock(page3)
    seed_page(page3, with_state=False)
    page3.goto(BASE + "?share=" + "B" * 22 + "&w=" + W, wait_until="networkidle")
    page3.wait_for_selector('[data-act="tab:set"][data-tab="gallery"]', timeout=8000)
    page3.click('[data-act="tab:set"][data-tab="gallery"]')
    page3.wait_for_selector(".galpanel", timeout=8000)
    page3.wait_for_timeout(300)
    out["공유 장소 버튼"] = placebar_state(page3)
    page3.click('#galJumpBar .gjchip[data-place="기타 일정"]')
    page3.wait_for_timeout(350)
    out["공유 장소 선택"] = placebar_state(page3)
    page3.click('#galJumpBar .gjchip[data-place="기타 일정"]')
    page3.wait_for_timeout(350)
    out["공유 장소 선택 해제"] = placebar_state(page3)
    page3.click('#galJumpBar .gjall')
    page3.wait_for_timeout(300)
    out["공유 전체 펼침"] = placebar_state(page3)
    page3.evaluate("() => window.scrollTo(0, document.documentElement.scrollHeight)")
    page3.wait_for_timeout(500)
    out["공유 스크롤 뒤 버튼 줄"] = placebar_state(page3)
    page3.evaluate("() => window.scrollTo(0, 0)")
    page3.wait_for_timeout(300)
    page3.click(".grid3 .ph")
    page3.wait_for_selector("#layer .viewer", timeout=4000)
    page3.wait_for_timeout(400)
    out["공유 뷰어"] = viewer_state(page3)
    out["공유 링크 공유 버튼"] = click_share(page3, wait_ms=800)
    page3.click('#layer .vnav [data-act="gal:comments"]')
    page3.wait_for_timeout(300)
    page3.fill('#layer .csheet .csauthor', '은우')
    page3.fill('#layer .csheet .cstext', '공유 링크에서도 댓글')
    page3.click('#layer .csheet [data-act="gal:csend"]')
    page3.wait_for_timeout(800)
    out["공유 댓글"] = comment_state(page3)
    out["공유 댓글 주소"] = COMMENT_CALLS[-1] if COMMENT_CALLS else ""
    page3.click('#layer .csheet [data-act="gal:cclose"]')
    page3.wait_for_timeout(200)
    page3.click("#layer .vsw.next")
    page3.wait_for_timeout(400)
    out["공유 뷰어 다음"] = viewer_state(page3)
    out["공유 콘솔 오류"] = list(errors3)
    ctx3.close()

    # ── 사진이 한 장도 없을 때도 ＋ 장소 로 빈 패널이 보이는지 ──
    reset_items()
    del ITEMS[:]
    META["customPlaces"][:] = []
    ctx4 = new_ctx(browser)
    page4 = ctx4.new_page()
    errors4 = []
    page4.on("console", lambda m: errors4.append(m.text) if m.type == "error" else None)
    page4.on("pageerror", lambda e: errors4.append("pageerror: " + str(e)))
    page4.route("**/r2mock.workers.dev/**", route_handler)
    page4.route("**/nominatim.openstreetmap.org/**", geo_handler)
    seed_page(page4)
    page4.goto(BASE, wait_until="networkidle")
    page4.wait_for_selector('[data-act="trip:open"]', timeout=8000)
    page4.click('[data-act="trip:open"]')
    page4.wait_for_selector('[data-act="tab:set"][data-tab="gallery"]', timeout=8000)
    page4.click('[data-act="tab:set"][data-tab="gallery"]')
    page4.wait_for_timeout(900)
    page4.click('[data-act="tab:lock"]')      # ＋ 장소 는 잠금을 풀어야 보입니다
    page4.wait_for_timeout(500)
    out["사진 0장"] = {"empty": page4.evaluate("() => !!document.querySelector('.empty')"),
                    "addPlace": page4.evaluate("() => !!document.querySelector('[data-act=\"gal:addplace\"]')"),
                    "jumpBar": page4.evaluate("() => !!document.getElementById('galJumpBar')")}
    page4.click('[data-act="gal:addplace"]')
    page4.wait_for_selector('#layer .psheet', timeout=4000)
    page4.fill('#layer .psheet .cplace', '빈 장소 패널')
    page4.click('#layer .psheet [data-act="gal:addsave"]')
    page4.wait_for_timeout(800)
    out["사진 0장 빈 패널"] = {"panels": panels(page4),
                          "custom": list(META["customPlaces"]),
                          "jump": placebar_state(page4)}
    page4.screenshot(path=os.path.join(SHOTS, "gallery-empty-with-panel.png"))
    out["사진 0장 콘솔 오류"] = list(errors4)
    ctx4.close()
    browser.close()


def share_checks(out):
    """공유 버튼 — 실제 File 이 files 로 넘어갔는지 · 준비 중 표시 · AbortError 무시 · 미지원 안내 · 한 줄 배치."""
    sh = out["공유"]
    first = (sh["calls"] or [{}])[-1]
    f0 = (first.get("files") or [{}])[0]
    cancel = out["공유 취소"]
    nosup = out["파일공유 미지원"]
    vid = out["동영상 공유"]
    vf0 = ((vid["calls"] or [{}])[-1].get("files") or [{}])[0]
    fam = out["가족 공유"]
    ff0 = ((fam["calls"] or [{}])[-1].get("files") or [{}])[0]
    shr = out["공유 링크 공유 버튼"]
    sf0 = ((shr["calls"] or [{}])[-1].get("files") or [{}])[0]
    L39, L36, LF = out["하단 레이아웃 390"], out["하단 레이아웃 360"], out["가족 하단 레이아웃"]
    one_row = lambda L: (L["ok"] and L["rows"] == 1 and not L["overlap"] and not L["overflowLeft"]
                         and not L["overflowRight"] and L["navH"] <= 50)

    def good_file(f, name, typ):
        return (f.get("isFile") is True and f.get("name") == name
                and f.get("type") == typ and (f.get("size") or 0) > 0)

    return {
        "뷰어 하단 버튼 5개 순서(이전·댓글·공유·원본·다음)": L39["texts"][:1] == ["← 이전"]
            and L39["texts"][1].startswith("💬 댓글 (") and L39["texts"][2:] == ["📤 공유", "원본", "다음 →"]
            and L39["acts"] == ["gal:prev", "gal:comments", "gal:share", "", "gal:next"],
        "390px 한 줄 · 안 겸침 · 화면 밖으로 안 넘침": one_row(L39),
        "360px 한 줄 · 안 겸침": one_row(L36),
        "가족 화면 하단도 한 줄": one_row(LF),
        "공유 버튼 → navigator.share 1회 · 실제 이미지 File": len(sh["calls"]) == 1 and good_file(f0, "photo1.svg", "image/svg+xml"),
        "공유는 링크가 아니라 files 로만": first.get("url") == "" and len(first.get("files") or []) == 1,
        "canShare({files}) 를 먼저 확인": len(sh["canShare"]) >= 1 and sh["canShare"][-1]["ok"] is True
            and (sh["canShare"][-1]["files"] or [{}])[0].get("name") == "photo1.svg",
        "준비 중… 표시 후 버튼 원래대로": any(x["text"] == "준비 중…" and x["disabled"] for x in sh["labels"])
            and sh["btn"]["text"] == "📤 공유" and sh["btn"]["disabled"] is False and sh["btn"]["busy"] is False,
        "공유 중 스크린샷에 준비 중…": "준비" in (out["공유 중 스크린샷 글자"] or ""),
        "공유 창 닫음(AbortError)은 조용히": cancel["btn"]["text"] == "📤 공유" and not cancel["btn"]["disabled"]
            and "공유하지 못했습니다" not in (cancel["toast"] or ""),
        "파일공유 미지원 → 안내 토스트 · share() 호출 없이": nosup["toast"].find("파일 공유를 지원하지 않아") >= 0
            and len(nosup["calls"]) == len(cancel["calls"]) and nosup["btn"]["text"] == "📤 공유",
        "동영상 공유 → 실제 동영상 File": good_file(vf0, "clip3.mp4", "video/mp4"),
        "가족 화면 공유 → 이미지 File": good_file(ff0, "photo1.svg", "image/svg+xml"),
        "공유 링크(?share=) 공유 → 이미지 File": good_file(sf0, "photo1.svg", "image/svg+xml"),
    }


def comment_checks(out):
    open0 = out["댓글 시트 열기"]
    posted = out["댓글 등록"]
    vs = out["댓글 뷰어 상태"]
    badge = out["댓글 뱃지(목록)"]
    fam = out["가족 댓글 시트"]
    fam_after = out["가족 댓글 등록"]
    shr = out["공유 댓글"]
    return {
        "💬 버튼 → 댓글 시트 열림(목록 0건·칩 4개)": open0["open"] and open0["count"] == 0
            and open0["chips"] == ["아빠", "엄마", "선우", "은우"] and "댓글" in open0["head"],
        "칩 누르면 작성자 입력": out["이름 칩"] == "아빠",
        "댓글 등록 → 목록 1건·카운트·미리보기·이름 기억": posted["count"] == 1 and posted["cbtn"] == "💬 댓글 (1)"
            and "여기 뷰 좋다!" in " ".join(posted["items"]) and "아빠" in posted["prev"]
            and out["댓글 저장된 이름"] == "아빠" and vs["cmtHas"] and vs["prevShown"],
        "등록 즉시 뷰어 카운트·미리보기 갱신": vs["cmt"].startswith("💬 댓글 (1)") and "여기 뷰 좋다!" in vs["prevText"],
        "썸네일 💬 1 뱃지(목록)": badge["badge"] == "💬 1",
        "가족 화면 댓글 시트 — 장소 입력 없음·댓글 작성": fam["open"] and not fam["hasPlace"]
            and fam_after["count"] == 1 and fam_after["cbtn"] == "💬 댓글 (1)"
            and "선우도 왔어요" in " ".join(fam_after["items"]),
        "가족 댓글은 /family/.../comment 로": "/family/" in out["가족 댓글 주소"] and "/comment" in out["가족 댓글 주소"],
        "공유 링크에서도 댓글 작성(/share/) ": shr["count"] == 1 and shr["cbtn"] == "💬 댓글 (1)"
            and "공유 링크에서도 댓글" in " ".join(shr["items"])
            and "/share/" in out["공유 댓글 주소"] and "/comment" in out["공유 댓글 주소"],
    }


def timeplace_checks(out):
    """GPS 가 빠진 사진 — 촬영시각 ±2시간 안 사진의 장소로(목록·같은 배치·파일 수정시각·범위 밖)."""
    def q_of(rec, i=-1):
        urls = rec["urls"] or []
        return urllib.parse.parse_qs(urllib.parse.urlparse(urls[i] if urls else "").query)
    a = out["GPS 없는 사진 · 촬영시각 매칭"]
    aq = q_of(a)
    b = out["같은 배치 매칭"]
    b1, b2 = q_of(b, 0), q_of(b, 1)
    c = out["EXIF 없는 사진 · 수정시각 매칭"]
    cq = q_of(c)
    d = out["2시간 밖 촬영시각만"]
    dq = q_of(d)
    return {
        "GPS 없는 사진 — 촬영시각(15:30) ±2시간 안 사진의 장소 · 좌표는 안 보냄": a["done"] == 1
            and aq.get("place") == ["제천휴게소"] and "lat" not in aq and "lng" not in aq
            and aq.get("takenAt") == ["2026-12-13T15:30:00"],
        "같은 배치 2장 — 뒤 사진(20:30)도 먼저 올린 사진(20:00)의 장소를 참조": b["done"] == 2
            and b1.get("place") == ["M650 박물관"] and b1.get("lat") == ["37.21"]
            and b2.get("place") == ["M650 박물관"] and "lat" not in b2
            and b2.get("takenAt") == ["2026-12-13T20:30:00"],
        "EXIF 없는 사진 — 파일 수정 시각(15:40) 으로 ±2시간 안 장소": c["done"] == 1
            and cq.get("place") == ["제천휴게소"] and "takenAt" not in cq and "lat" not in cq,
        "±2시간 밖(12:00) — 장소 없이 촬영시각만": d["done"] == 1
            and "place" not in dq and dq.get("takenAt") == ["2026-12-13T12:00:00"] and "lat" not in dq,
    }


def place_checks(out):
    init = out["장소 패널 초기"]
    by2 = {p["place"]: p for p in out["잠금 해제 패널"]}
    names = [p["place"] for p in init]
    by = {p["place"]: p for p in init}
    ren = out["이름 수정 뒤"]
    ren_names = [p["place"] for p in ren["panels"]]
    add = out["패널 추가 뒤"]
    add_by = {p["place"]: p for p in add["panels"]}
    picker = out["장소 시트"]
    mv = out["장소 이동 뒤"]
    mv_by = {p["place"]: p for p in mv["panels"]}
    rm = out["패널 삭제 뒤"]
    rm_names = [p["place"] for p in rm["panels"]]
    rm_by = {p["place"]: p for p in rm["panels"]}
    ex = out["EXIF 파싱"] or {}
    up = out["EXIF 업로드"]
    upq = urllib.parse.parse_qs(urllib.parse.urlparse(up["url"]).query)
    up_by = {p["place"]: p for p in up["panels"]}
    geo = out["역지오코딩 업로드"]
    geoq = urllib.parse.parse_qs(urllib.parse.urlparse(geo["url"]).query)
    geo_by = {p["place"]: p for p in geo["panels"]}
    fam = out["가족 화면"]
    famp = {p["place"]: p for p in out["가족 장소 패널"]}
    grp0 = {g["place"]: g for g in out["장소 패널 초기 묶음"]}
    grp_mv = {g["place"]: g for g in mv["groups"]}
    grp_geo = {g["place"]: g for g in geo["groups"]}
    split = out["5장 넘김 분리"]
    sb = {g["place"]: g for g in split["before"]}
    sa = {g["place"]: g for g in split["after"]}
    return {
        "5장 이상은 독립 패널 · 1~4장은 「기타 일정」 하나로 · 위치 미분류는 따로":
            names == ["하이원 리조트", "기타 일정", "정선 아리랑시장", "위치 미분류"]
            and [p["count"] for p in init] == [6, 3, 0, 1] and by["정선 아리랑시장"]["empty"],
        "기타 일정 — 1~4장 장소들의 사진이 원래 장소 순서대로 모임": grp0["기타 일정"]["misc"] is True
            and grp0["기타 일정"]["places"] == ["제천휴게소", "M650 박물관"]
            and grp0["기타 일정"]["ids"] == ["t1/photo7.svg", "t1/photo8.svg", "t1/photo9.svg"]
            and grp0["기타 일정"]["count"] == 3 and grp0["하이원 리조트"]["misc"] is False,
        "패널에 장소·장수 표시(📍 … · N장) · 기타 일정은 안에 든 장소를 title 로":
            all(p["head"].startswith("📍 ") for p in init)
            and by["하이원 리조트"]["head"] == "📍 하이원 리조트 6장"
            and by["기타 일정"]["head"] == "📍 기타 일정 3장"
            and by["기타 일정"]["title"] == "기타 일정 — 제천휴게소 · M650 박물관",
        "관리자만(잠금 해제 때) ✏️·🗑 · 툴바 ＋ 장소 — 기타 일정엔 없음": out["잠금 해제"]["addPlace"] == 1
            and all(by2[n]["edit"] and by2[n]["del"] for n in ["하이원 리조트", "정선 아리랑시장"])
            and not by2["기타 일정"]["edit"] and not by2["기타 일정"]["del"]
            and not by2["위치 미분류"]["edit"] and not by2["위치 미분류"]["del"],
        "기타 일정 패널 — 사진별 × 삭제 버튼은 그대로(3장)": by2["기타 일정"]["delBtns"] == 3,
        "✏️ 패널 이름 수정 → 그 패널 사진 place 전부 갱신": "장소 이름 수정" in out["이름 수정 시트"]["text"]
            and "하이원 리조트(스키장)" in ren_names and "하이원 리조트" not in ren_names
            and ren["meta"]["t1/photo2.svg"]["place"] == "하이원 리조트(스키장)"
            and ren["meta"]["t1/photo6.svg"]["place"] == "하이원 리조트(스키장)"
            and ren["meta"].get("t1/photo7.svg") is None,
        "＋ 장소 → 사진 없는 빈 패널이 그대로 독립 패널": "평창 휴게소" in add_by and add_by["평창 휴게소"]["count"] == 0
            and add_by["평창 휴게소"]["empty"] and add_by["평창 휴게소"]["edit"]
            and "평창 휴게소" in add["custom"],
        "뷰어 📍 장소 지정 → 1~4장이면 개별 패널 없이 기타 일정으로": "평창 휴게소" in picker["chips"] and picker["open"]
            and "평창 휴게소" not in mv_by
            and "평창 휴게소" in grp_mv["기타 일정"]["places"] and grp_mv["기타 일정"]["count"] == 4
            and mv_by["위치 미분류"]["count"] == mv["first"]["total"] - 1
            and mv["meta"][mv["first"]["id"]]["place"] == "평창 휴게소",
        "📍 장소 지정 칩 = 실제 등록 장소(기타 일정 안 러도 개별로, 가상 묶음은 제외)": picker["open"]
            and picker["chips"] == ["하이원 리조트(스키장)", "제천휴게소", "M650 박물관",
                                    "정선 아리랑시장", "평창 휴게소"]
            and "기타 일정" not in picker["chips"] and "위치 미분류" not in picker["chips"],
        "📍 장소 지정 — 일정·정산 항목 제목은 칩에 없음": "아침 식사" in picker["items"]
            and "숙박 체크인" in picker["items"]
            and not ({"아침 식사", "숙박 체크인", "위치 미분류", "기타 일정"} & set(picker["chips"])),
        "📍 장소 지정 — 중복 없음 · 직접 입력+저장 그대로": picker["dupes"] == 0
            and picker["saveBtn"] and picker["labels"] == list(picker["chips"])
            and picker["head"].startswith("📍 장소 지정"),
        "🗑 패널 삭제 → 사진은 위치 미분류로(안 지움)": "하이원 리조트(스키장)" not in rm_names
            and rm_by["위치 미분류"]["count"] == rm["unclass_before"] + 5
            and rm["grid"] == rm["grid_before"],
        "가족·공유 화면에는 장소 관리 버튼 없음": fam["addPlace"] == 0 and fam["panelEdit"] == 0
            and fam["panelDel"] == 0 and not any(p["edit"] or p["del"] for p in out["가족 장소 패널"])
            and out["가족 뷰어"]["placeDisplay"] == "none" and out["공유 뷰어"]["placeDisplay"] == "none",
        "가족도 같은 묶음으로 보임(하이원 6 · 기타 일정 3 · 미분류 1)": famp["하이원 리조트"]["count"] == 6
            and famp["기타 일정"]["count"] == 3 and famp["위치 미분류"]["count"] == 1
            and not famp["기타 일정"]["edit"] and not famp["기타 일정"]["del"],
        "사진 0장에서도 ＋ 장소 → 빈 패널": out["사진 0장"]["empty"] and out["사진 0장"]["addPlace"]
            and len(out["사진 0장 빈 패널"]["panels"]) == 1
            and out["사진 0장 빈 패널"]["panels"][0]["place"] == "빈 장소 패널"
            and out["사진 0장 빈 패널"]["panels"][0]["count"] == 0,
        "사진 0장 콘솔 오류 0": not out["사진 0장 콘솔 오류"],
        "EXIF GPS·촬영시각 파싱": ex.get("lat") == 37.2204 and ex.get("lng") == 128.8166
            and ex.get("takenAt") == "2026-12-13T15:04:05",
        "EXIF 사진 업로드 — lat·lng·place·takenAt 전송": upq.get("lat") == ["37.15"] and upq.get("lng") == ["128.2"]
            and upq.get("place") == ["제천휴게소"] and upq.get("takenAt") == ["2026-12-13T15:04:05"],
        "400m 안 장소 재사용 — 역지오코딩 안 부름": up["geoNew"] == 0 and up_by["기타 일정"]["count"] == 5,
        "먼 곳 GPS → 역지오코딩 장소(1장)도 개별 패널 없이 기타 일정으로": geo["geoNew"] == 1
            and geoq.get("place") == ["정선 아리랑시장"]
            and "lat=37.5" in geo["geoCall"] and "lon=127" in geo["geoCall"]
            and "정선 아리랑시장" not in {p["place"] for p in geo["panels"]}
            and "정선 아리랑시장" in grp_geo["기타 일정"]["places"]
            and grp_geo["기타 일정"]["count"] == up_by["기타 일정"]["count"] + 1,
        "0,0 GPS 사진 → 위치 없이 업로드(0,0 저장 안 함)": out["0,0 GPS"]["lat"] is None
            and out["0,0 GPS"]["lng"] is None and out["0,0 GPS"]["place"] is None
            and out["0,0 GPS"]["takenAt"] == ["2026-12-13T12:00:00"] and out["0,0 GPS"]["geoNew"] == 0,
        "기타 일정에서 5장을 넘기면 독립 패널로 자동 분리": sa["M650 박물관"]["misc"] is False
            and sa["M650 박물관"]["count"] == 5
            and "M650 박물관" not in sa["기타 일정"]["places"]
            and "M650 박물관" in sb["기타 일정"]["places"] and sb.get("M650 박물관") is None
            and sa["기타 일정"]["count"] == sb["기타 일정"]["count"] - 2
            and "📍 M650 박물관 (5)" in split["bar"]["chips"],
    }


def lock_checks(out):
    """🔒 잠금 상태 에서는 편집 버튼이 아예 없고, 🔓 잠금 해제 상태에서만 아이콘으로 보입니다."""
    L = out["잠금 상태"]
    V = out["잠금 뷰어"]
    U = out["잠금 해제"]
    R = out["다시 잠금"]
    return {
        "잠금 상태 — 장소 이름수정(✏️)·삭제(🗑) 버튼 없음": L["lockBtn"] == "🔒" and L["lockOn"] is False
            and L["panels"] == 4 and L["panelEdit"] == 0 and L["panelDel"] == 0
            and L["geditText"] == "" and L["gdelText"] == "",
        "잠금 상태 — 사진별 ✕ 삭제 버튼 없음": L["photoTotal"] == 10 and L["photoDel"] == 0,
        "잠금 상태 — ＋ 장소 도 숨김 · ＋ 사진·영상은 그대로": L["addPlace"] == 0
            and L["addPhoto"] == 1 and L["videoBtn"] == 0 and L["settingsBtn"] == 1
            and "＋ 사진·영상" in L["toolbar"] and "🎬" not in L["toolbar"] and "＋ 장소" not in L["toolbar"],
        "잠금 상태 뷰어 — 삭제·장소 지정 숨김 · ＋·댓글·공유는 그대로": V["open"] and V["delDisplay"] == "none"
            and V["placeDisplay"] == "none" and V["addAct"] == "gal:pick" and V["addBtn"] == "＋"
            and V["cmt"].startswith("💬 댓글") and V["grid"] == 10,
        "잠금 해제 — ✏️·🗑 아이콘만(글자 없음) · aria/title 유지": U["lockBtn"] == "🔓" and U["lockOn"] is True
            and U["panelEdit"] == 2 and U["panelDel"] == 2
            and U["geditText"] == "✏️" and U["gdelText"] == "🗑"
            and U["geditAria"] == "장소 이름 수정" and U["geditTitle"] == "장소 이름 수정"
            and U["gdelAria"] == "장소 패널 삭제" and "이름 수정" not in U["toolbar"],
        "잠금 해제 — 사진별 ✕ 삭제 버튼 · ＋ 장소 보임": U["photoTotal"] == 10 and U["photoDel"] == 10
            and U["addPlace"] == 1 and U["addPhoto"] == 1,
        "다시 잠그면 편집 아이콘이 즉시 사라짐": R["lockOn"] is False and R["panelEdit"] == 0
            and R["panelDel"] == 0 and R["photoDel"] == 0 and R["addPlace"] == 0
            and R["photoTotal"] >= 1,
    }


def media_checks(out):
    """🎬 동영상 — 한 버튼 업로드 · MIME 보정 · GPS/시각으로 사진과 한 장소 패널 · 큰 파일 멀티파트."""
    g = out["영상 GPS"]
    tch = out["영상 시각 매칭"]
    mp = out["영상 멀티파트"]
    mov = out["MOV 타입 보정"]
    bad = out["지원 안 하는 파일"]
    before = {p["place"]: p for p in g["before"]}
    gps = {p["place"]: p for p in g["panels"]}
    tmap = {p["place"]: p for p in tch["panels"]}
    gq = urllib.parse.parse_qs(urllib.parse.urlparse(g["url"]).query)
    tq = urllib.parse.parse_qs(urllib.parse.urlparse(tch["url"]).query)
    big_init = (mp["init"] or [{}])[0]
    parts = [p for p in mp["parts"] if p["key"] == big_init.get("key")]
    done = (mp["done"] or [{}])[0]
    sizes = sorted([p["size"] for p in parts])
    return {
        "영상 GPS(©xyz) → 400m 안 사진 장소(기타 일정)에 함께": gps["기타 일정"]["videos"] == before["기타 일정"]["videos"] + 1
            and gps["기타 일정"]["count"] == before["기타 일정"]["count"] + 1
            and urllib.parse.unquote(gq.get("place", [""])[0]) == "제천휴게소"
            and gq.get("lat") == ["37.15"] and gq.get("lng") == ["128.2"]
            and g["types"][-1]["type"] == "video/mp4",
        "GPS 없는 영상 → 촬영 시각(±2시간) 가까운 사진 장소로": tmap["기타 일정"]["videos"] == before["기타 일정"]["videos"] + 2
            and urllib.parse.unquote(tq.get("place", [""])[0]) == "제천휴게소"
            and "lat" not in tq and tch["types"][-1]["type"] == "video/mp4",
        "큰 동영상 9MB → 멀티파트 2조각(8MB+1MB) · 완료": big_init.get("type") == "video/mp4"
            and len(parts) == 2 and sizes == [1024 * 1024, 8 * 1024 * 1024]
            and all(p["method"] == "POST" for p in parts)
            and done.get("parts") == 2 and done.get("size") == 9 * 1024 * 1024
            and any(p["videos"] >= 1 for p in mp["panels"]),
        "type 빈 MOV → video/quicktime 로 보냄": mov["types"][-1]["type"] == "video/quicktime",
        "올릴 수 없는 파일 → 실패 사유 표시": "올리지 못했습니다" in bad["toast"]
            and "사진·영상" in bad["toast"],
    }


def panel_checks(out):
    """📍 장소 버튼 줄·패널 — 기본 모두 접힘 · 바로가기 토글 · 상단 고정(sticky) · 가족·공유도 같음."""
    first = out["장소 버튼"]
    solo = out["장소 선택"]
    unsolo = out["장소 선택 해제"]
    other = out["다른 장소로 이동"]
    allbtn = out["전체 버튼"]
    allbtn2 = out["전체 버튼 다시"]
    headopen = out["제목 줄 펼치기"]
    headclose = out["제목 줄 접기"]
    folded = out["패널 접기"]
    admin = out["관리 버튼과 접기"]
    refold = out["패널 다시 펼치기"]
    scrolled = out["스크롤 뒤 버튼 줄"]
    hscroll = out["가로 스크롤"]
    stucksel = out["붙은 채 장소 선택"]
    reentry = out["다시 들어온 갤러리"]
    after = out["작업 전 전체 펼침"]
    fam = out["가족 장소 버튼"]
    fam_solo = out["가족 장소 선택"]
    fam_unsolo = out["가족 장소 선택 해제"]
    fam_all = out["가족 전체 펼침"]
    fam_fold = out["가족 패널 접기"]
    shr = out["공유 장소 버튼"]
    shr_solo = out["공유 장소 선택"]
    shr_unsolo = out["공유 장소 선택 해제"]
    shr_all = out["공유 전체 펼침"]
    shr_scroll = out["공유 스크롤 뒤 버튼 줄"]
    empty = out["사진 0장"]
    empty_panel = out["사진 0장 빈 패널"]
    ALL = ["하이원 리조트", "기타 일정", "정선 아리랑시장", "위치 미분류"]

    def chip(name):
        return "📍 " + name

    def open_of(state, place):
        return next((p for p in state["panels"] if p["place"] == place), None)

    def only_open(state, place, n=1):
        return state["openPanels"] == [place] and state["visibleThumbs"] == n

    def all_closed(state):
        return state["openPanels"] == [] and state["visibleThumbs"] == 0 and state["on"] == [] \
            and all(p["closed"] and p["bodyHidden"] and p["caret"] == "▸" and p["aria"] == "false"
                    for p in state["panels"])

    def all_open(state):
        return state["openPanels"] == ALL and state["visibleThumbs"] == 10 and state["on"] == ["전체"]

    def above(state):
        """장소 버튼 줄 바로 위에 붙는 줄의 아래 좌표 — 등록자 바가 있으면 그 아래, 없으면 탭 줄 아래"""
        w = state.get("who")
        return w["bottom"] if w else state["tab"]["bottom"]

    def stuck(state):
        """스크롤해도 (탭 줄 → 📷 등록자 바 →) 장소 버튼 줄 순서로 겹치지 않고 붙어 있음"""
        b, t = state["bar"], state["tab"]
        if not (state["scrollY"] > 0 and b is not None and t is not None):
            return False
        w = state.get("who")
        who_ok = (w is None) or (w["position"] == "sticky" and abs(w["top"] - t["bottom"]) <= 2)
        return (b["position"] == "sticky" and abs(b["top"] - above(state)) <= 2 and who_ok
                and b["zIndex"] == "23" and b["bg"] == "rgb(247, 251, 255)")

    return {
        "📍 장소 버튼 줄 — 전체 + 장소마다 📍 이름 (N) · 기타 일정은 (총 N)": first["shown"]
            and first["chips"] == ["전체", chip("하이원 리조트") + " (6)", chip("기타 일정") + " (총 3)",
                                  chip("정선 아리랑시장") + " (0)", chip("위치 미분류") + " (1)"]
            and all(a == "gal:solo" for a in first["acts"]),
        "장소 버튼 줄 — 한 줄 가로 스크롤 · 탭 줄 아래 (안 가림)": first["bar"]["overflowX"] == "auto"
            and first["bar"]["whiteSpace"] == "nowrap" and first["bar"]["h"] <= 56
            and first["bar"]["scrollW"] > first["bar"]["clientW"]
            and first["bar"]["top"] >= above(first) and first["scrollY"] == 0,
        "장소 버튼 줄 — position: sticky · z-index 23 · 불투명 배경": first["bar"]["position"] == "sticky"
            and first["bar"]["zIndex"] == "23" and first["bar"]["bg"] == "rgb(247, 251, 255)",
        "갤러리 처음엔 모든 장소 패널이 접힌 상태(▸) · 전체 버튼 off": all_closed(first),
        "장소 버튼 → 그 장소만 펼치고 나머지는 접힘(사진도 숨김)": only_open(solo, "기타 일정", 3)
            and solo["on"] == [chip("기타 일정") + " (총 3)"]
            and all(p["bodyHidden"] and p["caret"] == "▸" and p["aria"] == "false"
                    for p in solo["panels"] if p["place"] != "기타 일정"),
        "같은 장소 버튼을 한 번 더 → 모든 패널 접힘(선택 해제)": all_closed(unsolo),
        "다른 장소 버튼을 누르면 그 장소만(앞서 펼친 것은 접힘)": only_open(other, "하이원 리조트", 6)
            and other["on"] == [chip("하이원 리조트") + " (6)"],
        "「전체」 버튼 → 모두 펼침": all_open(allbtn),
        "「전체」 버튼을 한 번 더 → 모두 접힘": all_closed(allbtn2),
        "모두 접힘에서 제목 줄을 누르면 그 패널만 펼침": only_open(headopen, "하이원 리조트", 6)
            and headopen["on"] == [chip("하이원 리조트") + " (6)"],
        "한 장소만 보던 중 그 제목 줄을 다시 → 모두 접힘": all_closed(headclose),
        "전체 펼침에서 제목 줄 클릭 → 그 패널만 접힘(▸) · 다른 패널 그대로": open_of(folded, "하이원 리조트")["closed"]
            and open_of(folded, "하이원 리조트")["bodyHidden"]
            and open_of(folded, "하이원 리조트")["caret"] == "▸"
            and open_of(folded, "기타 일정")["caret"] == "▾" and not open_of(folded, "기타 일정")["closed"]
            and folded["visibleThumbs"] == 4 and folded["docH"] < allbtn["docH"] and folded["on"] == [],
        "✏️ 이름 수정 버튼은 접기/펼치기를 같이 누르지 않음": admin["sheet"]
            and open_of(admin["state"], "하이원 리조트")["caret"] == "▸"
            and open_of(admin["state"], "하이원 리조트")["closed"]
            and open_of(admin["state"], "기타 일정")["caret"] == "▾" and not open_of(admin["state"], "기타 일정")["closed"],
        "접힌 패널 제목 줄을 다시 누르면 펼쳐짐": len(refold["openPanels"]) == 4 and refold["visibleThumbs"] == 10,
        "아래로 스크롤해도 장소 버튼 줄은 (등록자 바 아래) 상단 고정": stuck(scrolled)
            and scrolled["bar"]["bottom"] <= scrolled["tab"]["bottom"] + scrolled["bar"]["h"]
                + ((scrolled["who"] or {}).get("h") or 0) + 1,
        "장소 버튼 줄 가로 스크롤(맨 끝까지 밀림)": hscroll["bar"]["scrollLeft"] > 0
            and hscroll["bar"]["scrollW"] > hscroll["bar"]["clientW"],
        "붙은 채로도 장소 버튼이 동작 — 누른 장소만 펼침": only_open(stucksel, "위치 미분류")
            and abs(stucksel["bar"]["top"] - above(stucksel)) <= 2,
        "다른 탭을 갔다 다시 들어오면 모두 접힌 기본 상태": all_closed(reentry),
        "이어지는 단계를 위한 전체 펼침": all_open(after),
        "가족 공유(?family=) — 기본 모두 접힘 · sticky": all_closed(fam) and fam["bar"]["position"] == "sticky",
        "가족 공유 — 장소 버튼만 펼침 · 다시 누르면 모두 접힘": only_open(fam_solo, "기타 일정", 3)
            and fam_solo["on"] == [chip("기타 일정") + " (총 3)"] and all_closed(fam_unsolo),
        "가족 공유 — 전체 펼침 · 제목 줄로 접기": all_open(fam_all) and fam_fold["panels"]
            and open_of(fam_fold, "하이원 리조트")["closed"],
        "공유(?share=) — 기본 모두 접힘 · sticky": all_closed(shr) and shr["bar"]["position"] == "sticky",
        "공유(?share=) — 장소 버튼 토글 · 전체 펼침": only_open(shr_solo, "기타 일정", 3) and all_closed(shr_unsolo)
            and all_open(shr_all),
        "공유(?share=) — 스크롤에도 탭 줄 아래 고정": stuck(shr_scroll),
        "장소 패널 없으면 버튼 줄 숨김 · 빈 패널 만들면 다시 보임": empty["jumpBar"] is False
            and empty_panel["jump"]["shown"] and empty_panel["jump"]["chips"] == ["전체", "📍 빈 장소 패널 (0)"]
            and empty_panel["jump"]["openPanels"] == ["빈 장소 패널"],
    }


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
    n1 = out["업로드"]["items"]            # 처음 10장 + 올린 3장
    ups = out["업로드"]
    add = out["뷰어에서 추가"]
    fam = out["가족 화면"]
    fam_after = out["가족 뷰어 추가"]
    checks = {
        "galFile = accept image/*,video/* + multiple": inp["fileAccept"] == "image/*,video/*" and inp["fileMultiple"],
        "🎬 보조 버튼·#galVideo 없음 · 툴바 ＋ 사진·영상": inp["videoInput"] is False
            and "＋ 사진·영상" in inp["toolbar"] and "🎬" not in inp["toolbar"],
        "＋ 사진·영상 → galFile 하나": out["버튼이 연 input"] == ["galFile"],
        "이름 없으면 먼저 등록자 시트(파일 선택 전)": out["이름 없이 버튼"]["picked"] == [] and out["이름 없이 버튼"]["sheet"]
            and out["이름 없이 버튼"]["chips"] == ["아빠", "엄마", "선우", "은우"],
        "등록자 고르면 저장 + 바로 파일 선택": out["이름 고른 뒤"]["saved"] == "아빠" and not out["이름 고른 뒤"]["sheet"]
            and out["이름 고른 뒤"]["picked"] == ["galFile"],
        "올릴 때 uploader=아빠 로 보냄": len(out["업로드 uploader"]) >= 3
            and all("uploader=" + urllib.parse.quote("아빠") in u for u in out["업로드 uploader"]),
        "배치 끝나면 알림 1번 (3장·아빠·구독 없음)": any(
            h["body"].get("count") == 3 and h["body"].get("uploader") == "아빠"
            and h["body"].get("excludeEndpoint") == "" and h["url"].endswith("/push/notify")
            for h in out["알림 호출"]),
        "올리는 중… 1 / 3 표시": any("올리는 중" in s and "1 / 3" in s for s in ups["statusSeen"]),
        "올린 뒤 토스트 + 목록 13장": "3개 올렸습니다" in ups["toast"] and ups["grid"] == 13,
        "뷰어 1 / N": out["열림"]["count"] == "1 / %d" % n1 and out["열림"]["prevDisabled"] and not out["열림"]["nextDisabled"],
        "vbody touch-action pan-y": out["열림"]["touchAction"] == "pan-y",
        "하단 안전영역 padding": out["열림"]["vnavPadBottom"].startswith("14px"),
        "가장자리 화살표 44px": out["열림"]["vswW"] >= 44,
        "마우스 드래그 → 2 / N": out["마우스 드래그 왼쪽"]["count"] == "2 / %d" % n1,
        "› 버튼 → 3 / N + 사진": out["› 버튼"]["count"] == "3 / %d" % n1 and out["› 버튼"]["tag"] == "IMG",
        "동영상은 직접 그린 재생 버튼(기본 컨트롤 없음)": out["동영상 열림"]["vwrap"]
            and out["동영상 열림"]["playBtn"] and out["동영상 열림"]["vidControls"] is False,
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
        "동영상 열기 → 10 / N": out["동영상 열림"]["vwrap"] and out["동영상 열림"]["count"] == "10 / %d" % (n1 + 1),
        "동영상에서 ‹ 로 이전": out["동영상에서 ‹"]["count"] == "9 / %d" % (n1 + 1),
        "뷰어에서 삭제 → 장 수·목록 감소": out["삭제"]["before"] == "1 / %d" % (n1 + 1)
            and out["삭제"]["state"]["count"] == "1 / %d" % n1 and out["삭제"]["grid"] == n1,
        "가족 화면 같은 버튼": fam["fileAccept"] == "image/*,video/*" and fam["fileMultiple"]
            and "＋ 사진·영상" in fam["toolbar"] and fam["videoInput"] is False,
        "가족 삭제 버튼 숨김": fam["delBtns"] == 0 and out["가족 뷰어"]["delDisplay"] == "none",
        "가족 뷰어 ‹ › · 스와이프": out["가족 뷰어"]["count"] == "1 / 10" and out["가족 뷰어 다음"]["count"] == "2 / 10"
            and out["가족 뷰어 스와이프"]["count"] == "3 / 10",
        "가족 뷰어 ＋ → 추가": out["가족 뷰어 ＋"] == ["galFile"] and fam_after["state"]["count"] == "3 / 12",
        "공유(share) 뷰어 동작": out["공유 뷰어"]["count"] == "1 / 10" and out["공유 뷰어 다음"]["count"] == "2 / 10"
            and out["공유 뷰어"]["addAct"] == "gal:pick",
        "콘솔 오류 0": not out["모바일 콘솔 오류"] and not out["가족 콘솔 오류"] and not out["공유 콘솔 오류"],
    }
    checks.update(share_checks(out))
    checks.update(comment_checks(out))
    checks.update(timeplace_checks(out))
    checks.update(place_checks(out))
    checks.update(lock_checks(out))
    checks.update(media_checks(out))
    checks.update(panel_checks(out))
    print("\n--- checks ---")
    for k, v in checks.items():
        print(("PASS  " if v else "FAIL  ") + k)
    print("RESULT:", "PASS" if all(checks.values()) else "FAIL")
    return 0 if all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
