# 캠퍼스 찾음

숭실대학교 서울캠퍼스의 분실·습득물을 연결하는 웹 서비스입니다.
FastAPI + SQLAlchemy + SQLite 백엔드와 React 기반 반응형 화면을 하나의 서버에서 제공합니다.
회원가입·로그인, 관리자 계정·신고 관리, 지도 검색, Gemini 사진 분석과 1차 소유 검증을 지원합니다.
건물명은 공개하고 사진·상세 위치·정확한 좌표·설명은 작성자·관리자 또는 해당 물품의 1차 검증 통과자에게만 제공합니다.
발견 신고는 물품 종류에 관계없이 등록된 특징으로 소유 확인 문항을 자동 생성합니다. 이름·종류·색상은 공개 검색에 사용하고, 재질·구별되는 키워드·설명은 검증 전에는 숨깁니다.
신고 등록·수정에는 공개 정보 이외의 키워드 또는 설명이 하나 이상 필요합니다. 기존 신고는 서버 재시작 시 새 검증 기준으로 갱신하며, 구별되는 특징이 부족하면 작성자가 신고 수정에서 추가해야 합니다.
현재 로컬 실행과 검증을 완료한 상태이며 실제 클라우드 배포는 아직 진행하지 않았습니다.

## 저장소 구성

- `main.py`, `config.py`, `database.py`, `models.py`, `schemas.py`: 앱 실행·설정·DB·요청/응답 스키마
- `routers/`, `services/`: API와 인증·권한·이미지·지도·검증 로직
- `templates/`, `static/`: 웹 화면·스타일·브라우저 코드와 라이브러리 라이선스
- `resources/`: 캠퍼스 지도 데이터와 소유 검증 질문
- `tests/`: Python API 테스트와 JavaScript 화면·지도·카메라 테스트
- `scripts/`, `docs/`: 관리자 생성·백업·시연·실행 도구와 기능 문서
- `.github/workflows/`, `Dockerfile`, `compose.yaml`: CI와 컨테이너 실행 설정
- `.env.example`, `.env.production.example`: 비밀값이 없는 환경변수 예시

실제 `.env`·DB·업로드 사진·백업·임시 검증 결과는 저장소에서 제외합니다.
`output/ownership-demo.html`은 예시 데이터만 사용하는 독립 UI 데모입니다.

## 로컬 실행

Python 3.11 이상(검증 환경: 3.13), JavaScript 테스트에는 Node.js가 필요합니다.

```powershell
py -3.13 -m venv .venv313
.\.venv313\Scripts\python.exe -m pip install -r requirements-dev.txt
# .env가 없을 때만 복사하세요. 기존 비밀값을 덮어쓰지 마세요.
Copy-Item .env.example .env
.\.venv313\Scripts\python.exe -m uvicorn main:app --reload
```

[홈](http://127.0.0.1:8000/), [회원가입](http://127.0.0.1:8000/signup),
[로그인](http://127.0.0.1:8000/login), [API 문서](http://127.0.0.1:8000/docs)를 이용합니다.
개발 모드에서 Gemini 키가 없어도 공개 조회·가입·수동 신고·사진 업로드는 가능하며 AI 분석만 503을 반환합니다.

## 계정과 권한

- 아이디: 영문·숫자·밑줄 4~32자, 대소문자를 구분하지 않습니다. 표시 이름: 공백 제외 1~50자.
- 신규 일반 가입에는 **숫자 8자리 학번**이 필수이며 같은 학번으로 중복 가입할 수 없습니다. 학번은 문자열로 저장해 앞자리 0을 보존합니다.
  학번은 공개 신고·일반 로그인 사용자 요약 응답에 노출하지 않으며, 관리자 전용 계정 관리 화면에서만 확인·수정합니다. 형식과 중복을 검사하며 학교의 실제 재학 여부를 확인하는 기능은 아닙니다.
  기존 계정과 서버 명령으로 생성하는 관리자는 학번 없이 유지하며, 로그인 방식은 기존 아이디·비밀번호 그대로입니다.
- 비밀번호: 10~128자이며 확인 값과 일치해야 합니다. Argon2id(`argon2-cffi`)와 무작위 salt로 해시합니다.
- 공개 가입은 승인 없이 즉시 일반 사용자(`user`)로 로그인합니다. `role`, `id` 등 추가 가입 필드는 거부합니다.
- 비로그인 방문자는 목록·검색·공개 상세·지도·독립 소유 확인 데모를 이용합니다.
- 신고 등록·업로드·AI 분석·내 정보·실제 소유 검증은 로그인해야 합니다.
- **신고 사진은 공개 목록에서 숨깁니다.** 작성자와 관리자는 즉시 확인하고, 다른 사용자는 해당 물품의 최신 소유 확인 설정으로
  1차 검증을 통과한 경우에만 확인합니다. 핵심 특징 일치로 2차 검증 대상(`secondary`, `exact` 또는 `additional`)이 된 경우를 통과로 봅니다.
  최신 시도가 불일치이거나 정답 설정 버전이 변경되면 사진 접근을 다시 차단합니다. 통과 기록은 계정별로 저장돼 다른 기기에서도 적용됩니다.
  검증 통과 화면에 사진을 표시하며, 목록·상세에서도 확인할 수 있습니다. 검증이 없는 분실 신고나 확인용 특징이 없는 신고는 작성자·관리자만 사진을 봅니다.
  비로그인·미통과 응답은 `image_path=null`, `has_image=true`, `image_locked=true`를 반환하며 사진 URL을 포함하지 않습니다.
  `/static/uploads/{filename}`도 서버가 매번 권한을 검사합니다. URL을 알아도 검증을 우회할 수 없으며 GET·HEAD·부분 다운로드에 같은 권한을 적용합니다.
  아직 신고에 연결하지 않은 새 업로드는 업로더와 관리자만 볼 수 있고, 다른 사용자의 사진 주소를 자신의 신고에 연결하는 요청은 거부합니다.
- **건물명은 공개하고 상세 위치와 정확한 좌표는 사진과 같은 권한으로 보호합니다.** 미통과 사용자에게는 `location`에 건물명만 반환하고
  `latitude`, `longitude`, `campus_location`은 `null`, `location_locked`는 비공개 위치가 있을 때 `true`로 반환합니다. `building`은 항상 공개 건물명입니다.
  목록·상세·검증 질문 API에 같은 정책을 적용하며, 장소·키워드 검색도 열람 가능한 위치만 검색해 숨긴 층·호실을 추측할 수 없게 합니다.
  소유 검증 통과 화면에서는 사진이 없어도 상세 위치를 확인할 수 있습니다. 분실 신고는 사진과 동일하게 작성자·관리자만 상세 위치를 봅니다.
  상세 위치는 전용 입력란에 적어 주세요. 제목·키워드 등 공개 필드에 직접 쓴 위치 정보는 별도 보호 대상이 아닙니다.
- **설명도 사진과 같은 권한으로 보호합니다.** 미통과 사용자의 목록·상세 응답에는 `description=null`을 반환하며,
  비공개 설명이 있으면 `description_locked=true`로 안내합니다. 화면에는 **설명은 1차 검증 후 공개**라고 표시합니다.
  키워드 검색은 열람 가능한 설명만 검색하고, 작성자·관리자·해당 물품의 유효한 검증 통과자만 원문을 봅니다.
  검증 설정 버전 변경·최신 불일치·세션 만료 시 다시 숨깁니다. 기존 설명 원문은 삭제하거나 덮어쓰지 않습니다.
- 내 신고는 표시 이름이나 클라이언트 ID가 아닌 DB의 `author_user_id`로 판별합니다. 다른 기기에서도 같은 계정으로 관리합니다.
- 일반 사용자는 자신의 신고만 수정·삭제·상태 변경하고 비공개 확인용 특징을 조회·설정합니다.
- 관리자는 상단 **관리자** 메뉴에서 전체 신고를 조회하고 상세에서 본문 수정·삭제·처리 상태를 변경합니다.
  수정해도 원래 작성자 계정은 유지합니다. 관리자는 습득 신고 상세의 **소유 확인용 정답 보기**로 등록 정답을 조회할 수 있습니다.
  정답은 별도 관리자 API에서만 불러오고 **정답 숨기기**나 상세 닫기로 화면에서 지웁니다. 공개 목록·상세 응답에는 포함하지 않습니다.
  정답 설정·변경은 작성자만 할 수 있습니다.
- 같은 화면의 **일반 계정 관리**에서 일반 사용자의 아이디·표시 이름·학번을 수정하고 계정을 삭제할 수 있습니다.
  관리자 자신과 다른 관리자 계정은 변경·삭제할 수 없고, 역할 변경도 제공하지 않습니다.
  **비밀번호 재설정**에서 대상 아이디와 새 비밀번호·확인 값을 입력하면 일반 계정의 비밀번호를 새로 지정할 수 있습니다.
  기존 비밀번호 원문은 복원할 수 없는 Argon2id 해시로 저장하므로 관리자도 조회할 수 없습니다. 새 비밀번호 역시 해시로 저장하며 API 응답이나 로그에 포함하지 않습니다.
  재설정 시 해당 계정의 모든 로그인 세션을 폐기하며 다음 로그인부터 새 비밀번호를 사용합니다.
  계정 수정·삭제 시 해당 사용자의 모든 기기 세션을 즉시 폐기합니다. 아이디 변경 후에는 새 아이디와 기존 비밀번호로 로그인합니다.
  표시 이름을 수정해도 과거 신고에 저장된 작성자 표시 이름은 보존하며 소유권은 같은 계정 ID로 유지합니다.
  삭제는 `deleted_at`을 기록하는 논리 삭제입니다. 목록에서 제외하고 로그인을 차단하며 기존 신고·사진·비공개 설정·소유 검증 기록은 그대로 보존합니다.
  계정 정보와 비밀번호 해시는 보존하고 같은 아이디·학번의 재가입을 차단해 소유권과 검증 제한이 초기화되지 않도록 합니다.
  삭제 전에 대상 아이디를 다시 입력해야 합니다. 복구·개인정보 영구 파기 화면은 제공하지 않습니다.
- 로그아웃·다른 계정 로그인·다른 탭 계정 변경 시 화면을 새로 불러옵니다. 인증 응답과 화면은 `no-store`이며
  브라우저 뒤로 가기 캐시 복귀와 창 재활성화 시에도 계정을 확인합니다.

### 최초 관리자 생성

서버와 같은 환경변수·DB 경로를 사용하는 터미널에서만 실행합니다. 공개 API로 관리자 생성이나 승격을 제공하지 않습니다.

```powershell
.\.venv313\Scripts\python.exe -m scripts.create_admin --username campus_admin --display-name "관리자"
```

비밀번호와 확인 값을 화면에 표시하지 않는 프롬프트로 입력합니다. 자동 실행에서는 서버 환경변수 `ADMIN_PASSWORD`를
외부에서 주입할 수 있습니다. 명령행 인수나 소스에 비밀번호를 넣지 마세요. 기존 아이디는 중복으로 거절하며 자동 승격하지 않습니다.
생성 후 일반 로그인 화면에서 로그인합니다.

## 세션과 CSRF

세션은 무작위 256비트 토큰의 SHA-256 해시와 사용자 ID·만료 시간을 SQLite에 저장합니다.
토큰 원문은 `HttpOnly`, `SameSite=Lax`, `Path=/` 쿠키로만 전달하고 JSON에 포함하지 않습니다.
운영에서는 `Secure`와 `__Host-campus-session` 쿠키를 사용하며 Domain을 설정하지 않습니다.
로그인·가입 시 이전 세션을 폐기하고 새 세션을 발급하며, 로그아웃 시 DB에서 즉시 폐기합니다.
기본 절대 만료 시간은 24시간입니다. 서버에서 `login_sessions` 행을 삭제하면 해당 세션이 즉시 무효화됩니다.
계정의 모든 세션을 폐기하려면 해당 `user_id` 행들을 삭제합니다. 만료 세션은 새 세션 발급 시 정리합니다.

API 클라이언트는 먼저 `GET /api/auth/csrf`로 익명 세션 쿠키와 CSRF 토큰을 받고, 쿠키를 보존하며
모든 POST·PUT·PATCH·DELETE에 `X-CSRF-Token`을 넣습니다. 가입·로그인도 같은 절차를 따릅니다.
인증 후 세션과 CSRF가 교체되므로 `/api/auth/csrf`를 다시 조회합니다. CSRF 토큰은 인증 세션 토큰과 별개입니다.
서버는 세션에 연결된 CSRF 값, Origin, Fetch Metadata를 검사합니다. 프런트엔드는 이를 자동 처리합니다.
비밀값이나 CSRF·세션 토큰을 URL에 넣지 마세요. 비밀번호와 입력값은 검증 오류 응답에도 포함하지 않습니다.

가입은 IP당 1시간에 5회, 로그인은 IP당 15분에 50회 및 아이디당 15분에 10회로 제한합니다.
실패와 중복 시도도 포함합니다. SQLite 카운터는 재시작·쿠키 변경 후에도 남습니다.
소유 검증은 같은 물품에 계정당 15분에 5회로 제한합니다. 공유 IP의 별도 남용 방지 상한은 같은 물품에 15분에 50회이며, 다른 계정의 5회 시도를 곧바로 합산해 차단하지 않습니다. 재로그인·브라우저 토큰 교체로 초기화되지 않습니다.
프록시 헤더는 애플리케이션에서 직접 신뢰하지 않습니다. 신뢰한 프록시에서만 ASGI client 주소를 복원해야 합니다.

## 기존 데이터 이전

1. 서버를 중지하고 DB와 업로드 폴더를 백업합니다. 기존 백업 도구도 사용할 수 있습니다.
   `python -m scripts.data_backup backup --output backups/before-accounts.zip`
2. 동일한 `DATABASE_URL`, `UPLOAD_DIR`로 새 코드를 실행합니다. 시작 시 멱등적인 추가 마이그레이션을 수행합니다.
   사용자·세션·시도 제한 테이블과 `items.author_user_id`, `ownership_attempts.user_id` 및 인덱스를 추가합니다.
   기존 행·사진·비공개 특징·검증 기록·날짜를 삭제하거나 이름으로 연결하지 않습니다.
   학번 도입 시 `users.student_id`와 고유 인덱스를 추가하고 기존 계정 값은 `NULL`로 보존합니다.
   계정 관리 도입 시 `users.deleted_at`을 추가하며 기존 계정은 활성 상태(`NULL`)로 유지합니다.
   사진 보호 도입 시 `uploaded_images` 테이블을 추가해 새 업로드의 작성자를 저장합니다. 기존 사진 파일과 경로는 바꾸지 않으며
   기존 신고에 연결된 사진은 신고의 계정·검증 기록으로 권한을 판별합니다. 연결되지 않은 과거 사진의 업로더는 추정하지 않아 관리자만 접근할 수 있습니다.
   위치 보호 도입 시 `items.public_building`을 추가해 기존 장소에서 알려진 건물명만 분리합니다. 기존 `location` 원문과 좌표는 그대로 보존합니다.
   건물명을 식별할 수 없는 이전 장소는 좌표의 건물 분류를 사용하고, 둘 다 없으면 공개 위치를 `기타`로 표시합니다.
3. 이전 신고를 등록한 **같은 브라우저·같은 origin**에서 계정을 만들거나 로그인합니다.
4. **내 정보 → 이 브라우저의 이전 신고 가져오기**를 직접 누릅니다. 서버가 `X-Owner-Token` 해시를 확인해
   아직 계정에 연결되지 않은 신고만 원자적으로 연결하고 이전 토큰 해시를 지웁니다.
5. 이후 다른 기기에서는 같은 계정으로 관리합니다. 다른 계정의 중복 가져오기 및 이전 토큰을 사용한 수정은 불가능합니다.

이전 localStorage의 `campus-find-owner-v1` 값이 없거나 주소·브라우저가 달라 토큰을 잃은 경우,
또는 원래 토큰 없이 저장된 신고는 새 계정에 귀속할 수 없습니다. 이름이 같아도 연결하지 않습니다.
이러한 신고도 공개 목록·사진은 보존되며 관리자가 상태 변경·삭제할 수 있습니다.
과거 검증 기록은 원래 브라우저 식별값 그대로 보존하되 새 계정의 기록으로 임의 이전하지 않습니다.
계정 도입 전 기록에는 계정 정보가 없으므로 기존 브라우저 기반 제한을 계정에 소급 연결할 수 없습니다.
실행 중인 버전에서 구버전으로 되돌려 서비스를 재개하지 마세요. 구버전은 새 계정 소유권을 검사하지 않습니다.
복구 시에는 서버를 중지하고 백업을 새 디렉터리에 복원해 경로를 전환하세요.

## 환경변수와 운영 설정

| 변수 | 용도 |
| --- | --- |
| `APP_ENV` | `development` / `production` |
| `DATABASE_URL` | 기본 프로젝트 `database.db`, 운영은 DATA_DIR 내부 파일 SQLite |
| `DATA_DIR`, `UPLOAD_DIR` | 운영 영구 저장 루트 및 업로드 경로; 기본 개발 사진은 `static/uploads` |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | 서버 전용 AI 키와 모델; 운영 키 필수 |
| `PUBLIC_ORIGIN` | 운영 필수 `https://실제호스트` (경로 없음); Origin 검증에 사용 |
| `SESSION_COOKIE_SECURE` | 운영은 반드시 `true`; 개발 HTTP만 `false` |
| `SESSION_HOURS` | 세션 절대 수명, 기본 24시간, 1~168 |
| `CORS_ORIGINS` | 같은 origin이면 비움; 추가 허용 주소만 명시, 운영 HTTPS만 허용 |
| `ALLOWED_HOSTS` | 운영 실제 호스트 필수, 와일드카드 금지 |
| `ENABLE_API_DOCS` | 운영 기본 false |
| `FORWARDED_ALLOW_IPS` | Uvicorn에서 신뢰할 프록시 IP만 지정 |
| `ADMIN_PASSWORD` | 관리자 생성 명령의 선택적 서버 전용 비밀번호; 일반 서버 실행에 불필요 |

`.env.example`, `.env.production.example`에는 예시만 있습니다. 운영 비밀값은 서버 환경변수로 주입하며
운영 모드에서는 개발 `.env`를 읽지 않습니다. `APP_ACCESS_USERNAME/PASSWORD`는 본 서비스에서 더 이상 사용하지 않습니다.
공개 조회와 회원가입을 Basic 인증으로 막지 않습니다. 기존 [배포 가이드](docs/DEPLOYMENT.md)의 Basic 인증 설명보다
이 README의 계정·HTTPS 설정이 우선합니다. 쿠키 사용 CORS에는 credentials가 허용되며 명시된 origin에만 응답합니다.
실제 운영은 HTTPS 역방향 프록시와 영구 디스크를 준비해야 합니다. 로컬 HTTP를 운영 쿠키 설정으로 완화하지 마세요.
업로드 폴더를 Nginx·CDN 등의 공개 정적 경로로 직접 제공하면 사진 권한 검사를 우회하므로, `/static/uploads/` 요청도 FastAPI로 전달해야 합니다.
사진 응답은 `private, no-store`로 제공하지만, 이전에 이미 내려받거나 별도로 저장한 사진 사본까지 회수할 수는 없습니다.

공개 HTTPS 주소로 서버를 배포하고 `PUBLIC_ORIGIN`·`ALLOWED_HOSTS`를 해당 주소에 맞추면 다른 사람도 접속해 즉시 일반 계정으로 가입할 수 있습니다.
현재 `127.0.0.1:8000` 실행은 이 PC에서만 접근할 수 있는 로컬 서버이며, 클라우드 배포는 아직 실행하지 않았습니다.
배포 시 DB·사진은 영구 저장 경로에 두고 비밀값을 서버 환경변수로 주입합니다. 관리자용 정답 조회와 비밀번호 재설정은 공개 배포 후에도 관리자 인증·권한 검사를 거칩니다.

## 시연과 검증

`python -m scripts.share_preview`는 실제 DB와 분리된 임시 데이터로 시작합니다. 가입한 계정·신고는 종료 시 사라집니다.
공개 조회와 직접 가입이 가능하며 예시 신고는 주인 없는 이전 신고로 보존합니다.
추가 팀 접속 제한이 꼭 필요한 시연에서만 `--private`를 사용하면 전체 시연 서버에 Basic 게이트를 덧붙입니다.
이 선택적 게이트는 개인 계정 인증을 대신하지 않습니다. 이 명령만으로 외부 터널이나 클라우드 배포를 생성하지 않습니다.
`python -m scripts.preview_qa --ownership`도 임시 DB로 검증하며, 비공개 특징 수정은 계정 가입 후 기존 토큰 가져오기가 필요합니다.

```powershell
.\.venv313\Scripts\python.exe -m pytest tests -q --basetemp=tmp/pytest-accounts
node --test tests/*.cjs
.\.venv313\Scripts\python.exe -m scripts.verify_runtime
```

마지막 명령은 실제 DB와 AI 호출 없이 개발 HTTP 임시 서버로 계정·사진·재시작·백업/복구를 검증합니다.
운영 HTTPS 쿠키와 필수 설정은 별도 테스트로 검증합니다. `scripts.smoke_deployment`는 `SMOKE_USERNAME`, `SMOKE_PASSWORD`의
전용 계정으로 로그인하며 원격 주소는 HTTPS만 허용합니다. 결과 파일에는 비밀번호나 세션 토큰을 기록하지 않습니다.

## 주요 API

| 메서드 | 경로 | 권한 |
| --- | --- | --- |
| GET | `/api/auth/csrf`, `/api/auth/me` | 누구나; 현재 사용자 정보 또는 CSRF 값 |
| POST | `/api/auth/register`, `/api/auth/login` | CSRF 필요; 가입·로그인 |
| POST | `/api/auth/logout` | 로그인·CSRF |
| GET | `/api/items`, `/api/items/{id}`, `/api/campus`, `/api/ownership/profiles` | 공개 |
| POST | `/api/items`, `/api/items/report`, `/api/images`, `/api/images/analyze` | 로그인·CSRF |
| GET / HEAD | `/static/uploads/{filename}` | 로그인·사진 권한 검사 (작성자·관리자·해당 물품 1차 검증 통과자) |
| GET | `/api/items?mine=true` | 로그인 |
| PUT | `/api/items/{id}` | 작성자 또는 관리자·CSRF |
| PATCH / DELETE | `/api/items/{id}/status`, `/api/items/{id}` | 작성자 또는 관리자·CSRF |
| GET | `/api/items/admin/list` | 관리자 |
| GET | `/api/admin/users` | 관리자 전용 일반 계정 목록·페이지 조회 |
| PUT | `/api/admin/users/{id}` | 관리자 전용 일반 계정 수정·CSRF (`username`, `display_name`, 선택적 `student_id`) |
| DELETE | `/api/admin/users/{id}` | 관리자 전용 일반 계정 논리 삭제·CSRF (`confirm_username` 필수) |
| POST | `/api/admin/users/{id}/password` | 관리자 전용 일반 계정 비밀번호 재설정·CSRF (`confirm_username`, `password`, `password_confirm`) |
| GET | `/api/admin/items/{id}/ownership/reference` | 관리자 전용 소유 확인용 정답 조회 (읽기 전용, no-store) |
| POST | `/api/items/import-legacy` | 로그인·CSRF·이전 토큰 |
| GET / PUT | `/api/items/{id}/ownership/settings` | 작성자 전용; PUT은 CSRF |
| GET / POST | `/api/items/{id}/ownership/challenge`, `/check`, `/latest` | 로그인; POST는 CSRF |

JSON 등록은 `title`, `category`, `location` 등의 기존 입력과 `author`를 받지만 작성자 표시 이름은 서버의 계정 값으로 저장합니다.
`author_user_id`·표시 이름으로 소유권을 지정할 수 없습니다. 상세 필드와 제한은 개발 OpenAPI를 참조하세요.
사진은 JPG·PNG·WEBP 최대 5MiB이며 기존 경로 검증·실패 시 파일 정리·수동 등록을 유지합니다.
신고 삭제 후에도 공유 가능성이 있는 원본 사진은 보존합니다. 연락처는 공개 응답에 포함되므로 공개 가능한 값만 입력하세요.

[지도](docs/MAP_INTEGRATION.md), [캠퍼스 위치](docs/CAMPUS_LOCATION.md), [촬영](docs/CAMERA_CAPTURE.md),
[소유 검증](docs/OWNERSHIP_CHECK.md), [독립 UI 데모](docs/OWNERSHIP_DEMO.md)를 참고하세요.
2차 소유 검증·물품 인계 승인, 이메일 인증, 사용자 스스로 비밀번호 찾기·변경, 사용자 본인의 탈퇴 화면, 관리자 감사 로그는 아직 제공하지 않습니다.

보안 구현 참고: [argon2-cffi 공식 API](https://argon2-cffi.readthedocs.io/en/stable/api.html),
[OWASP CSRF 방어](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).
