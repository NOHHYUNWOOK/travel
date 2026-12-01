# ✈️ 여행 (Travel)

여행 일정을 **연도별로** 정리하는 개인용 웹앱입니다.
앱: **https://nohhyunwook.github.io/travel/**

- 설치 없이 폰·PC 브라우저에서 열고, 홈 화면에 추가하면 앱처럼 씁니다(PWA).
- 자료는 **GitHub 비공개 저장소**(`NOHHYUNWOOK/travel-data`)에, 사진은 **Cloudflare R2** 에 저장합니다.
- 이 저장소(공개)에는 여행 자료·토큰이 들어가지 않습니다.

## 화면

| 화면 | 내용 |
|---|---|
| 홈 | 연도 칩(`2026`, `2027` …) → 그 해 여행 카드 목록. 여행 추가·수정·삭제 |
| 여행 상세 | 6개 탭 — 📅 일정 · 📝 메모 · 🅿️ 주차 · 🎒 준비물 · 🔒 정산 · 📷 갤러리 |

모든 탭에서 **일정(날짜·오전/오후) · 구분 · 항목** 세 칸은 고정으로 보이고, 탭마다 다른 칸이 붙습니다.
PC는 표, 모바일(390px)은 날짜·오전/오후 헤더 + 3열 배치로 가로 넘침 없이 보입니다.

### 일정
- 여행 제목 + 시작일·종료일만 넣으면 날마다 `오전`·`오후`가 자동으로 생깁니다.
- 첫날 오전에 **이동 · 집출발**(준비물 `옷, 속옷, 양말`), 마지막 날 오후에 **이동 · 집으로** 가 기본으로 들어갑니다(수정·삭제 가능).
- 구분 배지: **이동(주황) · 식사(연두) · 일정(하늘)** + 직접 추가한 구분.
- 항목 추가/수정/삭제는 **모든 탭에 자동 반영**됩니다. ↑/↓ 로 같은 오전·오후 안에서 순서를 바꿉니다.

### 메모 · 주차
- 메모는 표 안에서 바로 입력해 저장합니다.
- 주차는 `도보 · 매장앞` + 직접 추가. 🅿️ 를 누르면 **네이버지도 · 카카오맵**에서 그 장소를 바로 찾습니다.

### 준비물
- `옷, 속옷, 양말` 처럼 쉼표로 적은 준비물을 **하나씩 체크**합니다(형광펜 표시).
- 진행률(`3 / 8`)과 직접 추가·삭제.

### 🔒 정산
- **비밀번호 `1019`** 로만 열립니다(이 탭만 잠금, 다시 잠글 수 있음).
- 예산·집행에 `=12000+3500` 같은 **수식 입력** 지원(`=` 버튼으로 `=금액+` 채우기).
- **차액 = 집행 − 예산** — 남으면 **파랑**, 초과하면 **빨강**, 맨 아래 **총합** 행.

### 📷 갤러리
- 여행별 사진·영상 업로드, 썸네일 그리드, 클릭하면 확대/재생.
- 올릴 때 브라우저에서 **긴 변 2000px · JPEG/WebP로 자동 압축**합니다.
- R2 Worker를 설정하지 않으면 **이 기기(브라우저)** 에만 저장되고, 설정하면 폰·PC에서 함께 봅니다.

## 처음 설정 (사용자)

1. **자료 동기화** — ⚙️ 설정 → GitHub 토큰
   - GitHub → Settings → Developer settings → **Fine-grained tokens** → Generate new token
   - Repository access: **Only select repositories → `travel-data`**
   - Permissions → Repository permissions → **Contents: Read and write**
   - 토큰(`github_pat_…`)을 앱 설정에 붙여넣고 저장. 토큰은 이 브라우저(localStorage)에만 저장됩니다.
2. **갤러리(R2)** — 아래 `worker/README.md` 대로 Worker를 배포하고, Worker 주소와 `UPLOAD_TOKEN` 을 앱 설정에 넣습니다.

## 파일

```
index.html            화면 뼈대
styles.css            스타일(PC 표 / 모바일 3열)
app.js                상태·렌더·동기화·정산·준비물
gallery.js            갤러리(R2 업로드/목록/뷰어, IndexedDB 미리보기)
manifest.webmanifest  PWA
icons/                앱 아이콘
worker/travel-r2-worker.js   Cloudflare Worker + R2 (사진 저장)
worker/README.md             Worker 배포 안내
```

## 자료 형식

`travel-data/data/trips.json` — 여행 배열 하나에 일정·메모·주차·준비물·예산/집행이 모두 들어 있습니다.
자세한 예시는 [`NOHHYUNWOOK/travel-data`](https://github.com/NOHHYUNWOOK/travel-data) 의 README 참고.

## 보안

- 공개 저장소에는 자료·사진·토큰이 없습니다. 앱은 토큰이 없으면 **이 기기에만** 저장합니다.
- 정산 잠금(`1019`)은 화면 잠금입니다(브라우저 안에서 동작). 민감한 금액은 공용 기기에서 잠금 상태로 두세요.
- R2 Worker의 `ALLOWED_ORIGIN` 을 `https://nohhyunwook.github.io` 로 제한하는 것을 권장합니다.
