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

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/health` | `{ ok:true, bucket:true, auth:true }` |
| GET | `/list?trip=<여행ID>` | `{ ok:true, items:[{key,name,size,type,uploaded}] }` |
| POST | `/upload?trip=<여행ID>&name=<파일명>` | body=파일 원본, `Content-Type` 그대로 |
| GET | `/file/<key>?token=<토큰>` | 파일 스트리밍(이미지 `<img>` 용) |
| DELETE | `/object?key=<key>` | 삭제 |

- 인증: `Authorization: Bearer <UPLOAD_TOKEN>` — `/file` 은 `<img>` 때문에 쿼리 토큰도 허용합니다.
- 업로드 최대 크기: 기본 200MB (`MAX_BYTES` 로 조정). 영상은 압축하지 않고 그대로 올립니다.
- 모든 응답에 CORS 헤더를 붙이며, `ALLOWED_ORIGIN` 으로 출처를 제한합니다.

## 5. 앱이 사진을 넣는 방식

1. 브라우저에서 **긴 변 2000px · JPEG/WebP** 로 줄입니다(원본 화질 유지, 용량 1/5~1/10).
2. `POST /upload` 로 올립니다.
3. 목록은 `GET /list` 로 받아 썸네일로 보여주고, 크게 볼 때 `GET /file` 을 씁니다.
4. 삭제는 `DELETE /object`.

Worker를 설정하지 않으면 앱은 사진을 **브라우저(IndexedDB)** 에만 저장합니다(그 기기에서만 보임).
