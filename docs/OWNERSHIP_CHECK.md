# 실제 1차 소유 검증

## 사용 흐름

1. 서버를 재시작합니다. 기존 신고는 보존하며 `item_verifications`, `ownership_attempts` 테이블을 생성합니다.
2. 신규 **발견 신고** 하단의 **소유 확인용 특징**에서 물품 종류와 모든 확인용 특징을 고릅니다.
   선택하지 않으면 기존처럼 일반 신고만 저장합니다. 선택한 경우 신고와 확인용 특징을 하나의 DB 트랜잭션으로 저장합니다.
3. 기존 신고는 **내 정보 → 물품 상세 → 소유 확인용 특징 설정**에서 등록하거나 수정합니다.
   토큰이 없는 과거 신고는 임의의 사람에게 관리 권한을 주지 않습니다.
4. 다른 브라우저의 사용자가 해당 물품 상세에서 **내 물건인지 1차 검증하기**를 선택합니다.
5. 모든 문항에 답하면 서버가 비교하고 결과를 저장합니다. 같은 브라우저에서는 새로고침해도 최근 결과를 조회합니다.
6. 전체 일치 또는 부가 특징만 불일치하면 **1차 통과·2차 검증 대상**, 핵심 특징이 하나라도 다르면 **불일치**입니다.

2차 검증은 보류한 상태입니다. 1차 통과만으로 소유 승인·연락처 추가 공개·물건 인계·신고 해결 처리를 하지 않습니다.
자신이 등록한 물건은 신청할 수 없습니다. 브라우저 토큰은 기존 프로젝트의 등록 권한 구분이며 계정 로그인이나 실제 신원 인증이 아닙니다.

## 실제 화면과 데모 구분

- 실제 화면: `/ownership-check?item_id=물품번호` (신청), 뒤에 `&mode=settings` (등록자 설정)
- 예시 데모: `/ownership-demo`, `output/ownership-demo.html` (기존 단일 HTML 시연용)
- 실제 검증에는 서버가 필요합니다. 단일 HTML 데모는 실제 DB에 연결하지 않습니다.

신청 화면은 예시 정답이 들어 있는 `ownership-check.js`, `ownership-demo.js`를 로드하지 않습니다.
실제 화면이 쓰는 `ownership-ui.js`, `ownership-live.js`에는 정답이나 승인 판정 함수가 없습니다.

## API

| 메서드 | 경로 | 내용 |
| --- | --- | --- |
| GET | `/api/ownership/profiles` | 문항·선택지·핵심/부가 구분만 반환 |
| GET | `/api/items/{id}/ownership/settings` | 등록자만 확인용 정답과 버전 조회 |
| PUT | `/api/items/{id}/ownership/settings` | 등록자만 설정 변경. `expected_revision` 필수 |
| GET | `/api/items/{id}/ownership/challenge` | 현재 문항과 `revision` 반환. 정답 없음 |
| POST | `/api/items/{id}/ownership/check` | `revision`, `answers` 제출. 결과를 DB에 저장 |
| GET | `/api/items/{id}/ownership/latest` | 요청한 브라우저의 가장 최근 결과만 조회 |

등록자 설정과 신청·결과 조회에는 기존 `X-Owner-Token` 헤더를 사용합니다.
공개 신고 응답에는 `ownership_check_available` 여부만 추가합니다. 확인용 정답은 별도 테이블에 저장하며
등록자 전용 조회 이외의 API에는 포함하지 않습니다. 비공개 응답에는 `Cache-Control: no-store`를 지정합니다.

신규 JSON 신고의 선택 필드 `verification`에 `{"profile_id":"earbuds", "answers":{...}}`를 넣으면
검증용 특징을 함께 저장합니다. 멀티파트 `/api/items/report`로 신고한 경우에는 별도 설정 API로 추가합니다.

문항은 `resources/ownership-questions.json`에서 관리합니다. 답변 키·선택값·필수 항목을 서버에서 검증하며
임의 키, 누락값, 유효하지 않은 선택지, 문자열이 아닌 답변을 거부합니다.
확인용 특징이 변경되면 버전을 올리고 이전 질문으로 보낸 답변은 409로 거부합니다.
저장된 최근 결과도 현재 버전과 다르면 신청 화면에서 통과 결과로 표시하지 않습니다.

## 기록과 제한

- `item_verifications`: 물품별 확인용 정답·질문 종류·설정 버전·갱신 시각.
- `ownership_attempts`: 물품·신청 브라우저 해시·접속 주소 해시·설정 버전·판정·시각.
  신청자가 고른 개별 답변은 저장하지 않습니다.
- 같은 물품에 대해 신청 브라우저 또는 접속 주소 기준 **15분간 최대 5회**입니다.
  IP는 요청 소켓 주소를 사용하며 별도의 임의 전달 헤더를 직접 신뢰하지 않습니다.
- 제한은 DB 기록으로 계산하며, 동시 검증 요청도 SQLite 쓰기 잠금으로 직렬화합니다.
  제한 시 429와 `Retry-After`를 반환합니다. 누락·형식 오류 요청은 비교 결과로 기록하지 않습니다.
- 프록시 배포에서는 신뢰할 프록시의 주소 전달 설정을 확인해야 합니다. 모든 접속이 같은 주소로 보이면 제한을 공유합니다.
- 물품 삭제 시 확인용 정답과 검증 기록도 삭제합니다. DB 백업에는 이 비공개 정보도 포함됩니다.

공개 사진·제목·기존 검색용 색상에서 답을 알아낼 수 있으므로 이 기능은 후보를 거르는 1차 절차입니다.
실제 소유자 확정은 보류한 2차 확인에서 다뤄야 합니다. 핵심·부가 분류는 초기 정책이며 물품별로 조정할 수 있습니다.
AI를 비교 판정에 호출하지 않으며, 확인용 특징은 현재 등록자가 직접 확인해 선택합니다.

## 검증

```powershell
.\.venv313\Scripts\python.exe -m pytest tests -q
node --test tests/test_ownership_check.cjs tests/test_ui_logic.cjs tests/test_map_ui.cjs tests/test_campus_locations.cjs tests/test_camera.cjs
```

`tests/test_ownership_api.py`가 비공개 응답·권한·등록의 원자성·물품별 규칙·미응답·핵심/부가 차이·버전 충돌·
시도 제한과 동시 요청·기록 조회 권한·재시작 후 복원·삭제 정리를 검사합니다.

브라우저 확인용 분리 서버:

```powershell
.\.venv313\Scripts\python.exe -m scripts.preview_qa --ownership
```

실제 DB 대신 임시 DB의 예시 물품을 사용합니다. 이 서버에서만 물품 1번에 확인용 정답을 미리 설정합니다.
예시 값은 분홍색·애플·실리콘·스크래치 있음·스티커 없음·각인 없음입니다. 실제 운영 데이터에 자동으로 예시 정답을 넣지 않습니다.
