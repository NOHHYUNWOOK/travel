# 갤러리 저장소 — Cloudflare Worker + R2

여행 앱의 **📷 갤러리**가 사진·영상을 올리고 읽는 서버입니다.
사진은 여행별 폴더(`trips/<여행ID>/`)에 저장되고, 앱은 Worker 주소와 토큰만 알면 됩니다.
R2 무료 한도(저장 10GB · 읽기 10만 회/월)로 사진 수천 장이 들어갑니다.

## 1. 준비물

- Cloudflare 계정 (무료)
- Node.js (wrangler 설치용)

## 2. 배포

```bash
npm i -g wrangler
wrangler login

# 사진을 담을 R2 버킷
wrangler r2 bucket create travel-photos

# Worker 배포 (R2 바인딩 이름은 반드시 BUCKET)
wrangler deploy worker/travel-r2-worker.js --name travel-r2 --compatibility-date=2024-11-01

# 비밀 값 2개
wrangler secret put UPLOAD_TOKEN     # 앱 ⚙️ 설정의 '업로드 토큰'과 같은 값 (길고 무작위로)
wrangler secret put ALLOWED_ORIGIN   # https://nohhyunwook.github.io
```

> R2 바인딩은 `wrangler.toml` 로 잡아도 됩니다.
> ```toml
> name = "travel-r2"
> main = "worker/travel-r2-worker.js"
> compatibility_date = "2024-11-01"
>
> [[r2_buckets]]
> binding = "BUCKET"
> bucket_name = "travel-photos"
> ```
> 그리고 `wrangler deploy`.

배포하면 주소가 나옵니다: `https://travel-r2.<계정>.workers.dev`

## 3. 앱에 연결

여행 앱 → ⚙️ 설정 → **갤러리 사진 저장소** 에

- Worker 주소: `https://travel-r2.<계정>.workers.dev`
- 업로드 토큰: 위에서 넣은 `UPLOAD_TOKEN`

을 넣고 **연결 테스트** → `R2 Worker 연결 성공` 이 뜨면 끝입니다. 폰·PC 각각 한 번만 넣으면 됩니다.

## 4. API

### 앱 본체(노현욱 님) — `Authorization: Bearer <UPLOAD_TOKEN>` 필요

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/health` | `{ ok:true, bucket:true, auth:true, share:true, family:true, meta:true, multipart:true }` |
| GET | `/list?trip=<여행ID>` | `{ ok:true, items:[{key,name,size,type,uploaded,place,lat,lng,takenAt,comments}], customPlaces:[] }` |
| POST | `/upload?trip=<여행ID>&name=<파일명>&lat=&lng=&place=&takenAt=` | body=파일 원본(**스트림 그대로** R2 로), `Content-Type` 그대로. 위치·장소·촬영시각은 R2 `customMetadata` 에 남습니다 |
| POST | `/upload/init?trip=&name=&type=` | **큰 동영상** 멀티파트 시작 → `{ ok:true, key, uploadId, chunk:8388608 }` (8MB 조각) |
| PUT/POST | `/upload/part?key=&uploadId=&part=<n>` | 조각 body → `{ ok:true, partNumber, etag }` |
| POST | `/upload/complete` | body `{ key, uploadId, parts:[{partNumber,etag}] }` → R2 에서 합침 |
| GET | `/file/<key>?token=<토큰>` | 파일 스트리밍(이미지 `<img>` 용) |
| DELETE | `/object?key=<key>` | 삭제 |
| POST | `/meta?trip=<여행ID>` | **관리자 전용** — 장소 지정·패널 관리 (아래 4-2) |
| POST | `/comment?trip=<여행ID>` | 댓글 `{ key, author, text }` → `{ ok:true, comment, comments:[...] }` |
| DELETE | `/comment?trip=<여행ID>&key=<사진key>&id=<댓글id>` | 댓글 삭제(관리자) |

### 가족 공유 링크 — 토큰 없이 `shareId` 만으로 (삭제 불가)

| 메서드 | 경로 | 인증 | 설명 |
|---|---|---|---|
| POST | `/share/create` | 관리자 | body `{ shareId, tripSnapshot }` → `shares/<shareId>.json` 저장(정산·토큰 제거) |
| DELETE | `/share/<shareId>` | 관리자 | 공유 회수(링크 즉시 무효) |
| GET | `/share/<shareId>` | 불필요 | `{ ok:true, tripId, updatedAt, packingUpdatedAt, trip }` |
| GET | `/share/<shareId>/list` | 불필요 | 그 여행 폴더(`trips/<tripId>/`)의 사진 목록 — 장소·댓글 합쳐서 |
| POST | `/share/<shareId>/upload?name=<파일명>&lat=&lng=&place=&takenAt=` | 불필요 | 사진·영상만 그 여행 폴더로 업로드 |
| POST | `/share/<shareId>/upload/init·part·complete` | 불필요 | 큰 동영상 멀티파트(`key` 는 `trips/<그 여행>/` 안만) |
| POST | `/share/<shareId>/comment` | 불필요 | 댓글 `{ key, author, text }` (삭제는 관리자만) |
| POST | `/share/<shareId>/packing` | 불필요 | 가족이 고친 준비물 반영 `{ items:[{id,pack}], packExtra, packCheck }` |
| GET | `/sharesub/<shareId>/file/<key>` | 불필요 | 파일 — `<key>` 가 `trips/<tripId>/` 로 시작할 때만 |

- 공유 목록에 **삭제 엔드포인트가 없습니다**. 사진 삭제는 관리자 `/object` 만.
- `/packing` 은 **준비물 필드만** 손댑니다. 기존 준비물은 지워지지 않고 **합집합**으로 더해지며, 일정·메모·제목·예산은 그대로입니다.
- 공유 스냅샷은 만들 때(`/share/create`)와 저장할 때 모두 `budget`·`spend`·토큰류를 제거합니다.
- 공유 키는 24자 이상 난수(`A-Za-z0-9_-`)만 받습니다.

### 👨‍👩‍👧‍👦 가족 전체 공유 — 토큰 없이 `familyKey` 만으로 (삭제 불가)

| 메서드 | 경로 | 인증 | 설명 |
|---|---|---|---|
| POST | `/family/create` | 관리자 | body `{ familyKey, trips:[...], packingBase }` → `families/<familyKey>.json` 저장(정산·토큰 제거) |
| DELETE | `/family/<familyKey>` | 관리자 | 가족 공유 끄기(링크 즉시 무효) |
| GET | `/family/<familyKey>` | 불필요 | `{ ok:true, updatedAt, packingUpdatedAt, trips:[...] }` |
| GET | `/family/<familyKey>/trip/<tripId>/list` | 불필요 | 그 여행 폴더(`trips/<tripId>/`)의 사진 목록 — 장소·댓글 합쳐서 |
| POST | `/family/<familyKey>/trip/<tripId>/upload?name=<파일명>&lat=&lng=&place=&takenAt=` | 불필요 | 사진·영상만 그 여행 폴더로 업로드 |
| POST | `/family/<familyKey>/trip/<tripId>/upload/init·part·complete` | 불필요 | 큰 동영상 멀티파트(`key` 는 `trips/<그 여행>/` 안만) |
| POST | `/family/<familyKey>/trip/<tripId>/comment` | 불필요 | 댓글 `{ key, author, text }` (삭제는 관리자만) |
| POST | `/family/<familyKey>/trip/<tripId>/packing` | 불필요 | 가족이 고친 준비물 반영 `{ items:[{id,pack}], packExtra, packCheck }` |
| GET | `/family/<familyKey>/trip/<tripId>/file/<key>` | 불필요 | 파일 — `<key>` 가 `trips/<tripId>/` 로 시작할 때만 |

- 가족 스냅샷에는 **예산·집행·토큰이 들어가지 않습니다**(`/family/create` 에서 서버가 한 번 더 제거).
- 가족이 올린 사진은 관리자와 **같은 `trips/<tripId>/` 폴더**에 쌓여 앱 갤러리에도 그대로 보입니다. 가족 경로에는 삭제 엔드포인트가 없습니다.
- `POST /family/create` 는 그 사이 가족이 바꾼 준비물(`packingUpdatedAt` 이 `packingBase` 보다 최신)을 **합쳐서 보존**합니다.
- 공유에 없는 `tripId` 는 404 — 가족이 다른 여행 폴더를 들여다볼 수 없습니다.

### 공통
- 인증: `Authorization: Bearer <UPLOAD_TOKEN>` — `/file` 은 `<img>` 때문에 쿼리 토큰도 허용합니다.
- 업로드 최대 크기: 기본 200MB (`MAX_BYTES` 로 조정). 영상은 압축하지 않고 그대로 올립니다.
- 모든 응답에 CORS 헤더를 붙이며, `ALLOWED_ORIGIN` 으로 출처를 제한합니다.

## 4-2. 📍 장소·댓글 메타 (`meta/<tripId>.json`)

사진별 장소와 댓글은 R2 의 여행별 메타 파일 하나에 모읍니다.

```json
{
  "places": { "trips/t1/168...-a.jpg": { "place": "하이원 리조트", "lat": 37.2204, "lng": 128.8166 } },
  "comments": { "trips/t1/168...-a.jpg": [ { "id": "c...", "author": "아빠", "text": "여기 뷰 좋다!", "createdAt": 1765600000000 } ] },
  "customPlaces": [ "정선 아리랑시장" ]
}
```

- `places` 는 사진 자체의 위치(`customMetadata.place`)를 덮어씁니다. `place: ""` 는 「위치 미분류」로 못박은 것.
- `customPlaces` 는 **사진이 아직 없어도 미리 만들어 둔 장소 패널**입니다. 앱 목록 응답의 `customPlaces` 로 내려갑니다.
- `POST /meta?trip=` body — **관리자 토큰 필요**. 가족(`/family/.../meta`)·공유(`/share/.../meta`) 경로는 열지 않습니다(404).

| body | 하는 일 |
|---|---|
| `{ key, place, lat?, lng? }` | 사진 한 장의 장소 지정/변경 (`place: ""` → 위치 미분류) |
| `{ keys: [...], place, lat?, lng? }` | 여러 장을 한 번에 같은 장소로 (패널 이름 일괄 변경도 이 방식) |
| `{ oldPlace, newPlace }` | 그 장소인 사진 전부와 빈 패널 이름을 한 번에 변경 |
| `{ addPlace }` | 사진 없이 장소 패널만 추가 (`customPlaces`) |
| `{ removePlace, keys? }` | 패널 삭제 — 사진은 지우지 않고 「위치 미분류」로 옮깁니다 |

- 댓글은 관리자·가족·공유 **모두 작성**할 수 있고(`author` 20자·`text` 500자 제한), 삭제는 관리자 `DELETE /comment` 만.
- 사진 `key` 는 반드시 `trips/<tripId>/...` 여야 합니다(다른 여행 메타에 끼어들지 못하게).

## 4-1. 이미 배포한 Worker를 새 버전으로 올리기 (공유·가족 전체 공유)

공유 링크 기능은 Worker 코드가 새 버전이어야 동작합니다. **기존 설정(R2 버킷·UPLOAD_TOKEN·ALLOWED_ORIGIN)은 그대로** 두고 코드만 바꿉니다.

1. Cloudflare 대시보드 → **Workers & Pages → `travel-r2` → Edit code**
2. `worker/travel-r2-worker.js` 전체를 복사해 붙여넣고 **Deploy**
   - 저장소 원본: https://github.com/NOHHYUNWOOK/travel/blob/main/worker/travel-r2-worker.js
3. 앱 ⚙️ 설정 → **연결 테스트** 로 확인하고, 홈 **👨‍👩‍👧‍👦 → 가족 공유 켜기** (여행별 공유는 여행에서 **🔗**)

> `wrangler` 를 쓰신다면: `wrangler deploy worker/travel-r2-worker.js --name travel-r2 --compatibility-date=2024-11-01`

## 5. 앱이 사진을 넣는 방식

1. 브라우저에서 **긴 변 2000px · JPEG/WebP** 로 줄입니다(원본 화질 유지, 용량 1/5~1/10).
2. `POST /upload` 로 올립니다.
3. 목록은 `GET /list` 로 받아 썸네일로 보여주고, 크게 볼 때 `GET /file` 을 씁니다.
4. 삭제는 `DELETE /object`.
5. 가족 공유 링크로 연 기기는 `GET /share/<shareId>/list` · `POST /share/<shareId>/upload` · `GET /sharesub/...` 로 같은 폴더를 읽고 씁니다(토큰 없이, 삭제는 불가).

Worker를 설정하지 않으면 앱은 사진을 **브라우저(IndexedDB)** 에만 저장합니다(그 기기에서만 보임).
