# 교내 장소 자동 판별과 외부 등록 차단

## 적용한 규칙

| 좌표 위치 | 표시 | 새 신고 등록 |
| --- | --- | --- |
| 지도에 등록된 교내 건물 | 해당 건물 이름 | 허용 |
| 대운동장·육상 구역 | 운동장 | 허용 |
| 중앙 잔디광장·백마상·분수대 주변 | 중앙 광장 | 허용 |
| 위 영역에 속하지 않는 교내 위치 | 길 | 허용 |
| 서울캠퍼스 경계 밖 | 캠퍼스 외부 알림 | 차단 |
| 좌표 없음 | 지도 위치 미등록 | 분실 신고 허용, 새 발견 신고 차단 |

판별 기준은 현재 위치 버튼 또는 지도 클릭·핀 이동으로 **선택한 좌표**입니다.
사진의 EXIF/GPS를 읽거나 촬영 위치·실제 현장 방문을 인증하는 기능은 아닙니다.
사용자가 외부에서 찍은 사진을 올리고 교내 핀을 선택하는 행동까지 검증하지는 않습니다.

분실 신고는 지도 좌표가 선택 사항이며 예상 장소·상세 위치만 입력해 등록할 수 있습니다.
새 발견 신고에는 교내 좌표를 함께 보내야 합니다. 현재 위치 권한은 필수가 아니며 지도에서 직접 선택할 수 있습니다.
웹 화면은 장소를 자동으로 채우고, 외부 위치에서는 알림과 비활성화된 등록 버튼을 표시합니다.
서버도 외부 좌표와 한쪽만 입력한 좌표를 422로 거절하며, 새 발견 신고는 좌표 누락도 거절합니다.
좌표 없는 분실 신고는 좌표로 교내 여부를 판별할 수 없습니다.
multipart 사진 분석+등록 API는 교내 여부를 유료 AI 호출과 사진 저장보다 먼저 검사합니다.

분실 신고는 기존 좌표를 제거하고 예상 장소만 입력해 수정할 수 있습니다. 예상 장소 선택란은 좌표가 있어도
변경할 수 있으며, 다른 장소를 선택하면 이전 좌표가 제거되어 장소와 지도 핀이 어긋나지 않습니다.
좌표가 있는 발견 신고를 수정할 때에는 교내 좌표가 필요하며, 지도 위치 제거 후 다른 교내 위치를 다시 선택해야 저장할 수 있습니다.
분실 신고를 발견 신고로 바꿀 때에도 교내 좌표가 필요합니다.
이미 존재하는 좌표 없는 신고는 그대로 조회·수정할 수 있습니다. 기존 데이터를 임의로 이동·삭제하지 않습니다.
기존 외부 좌표 신고는 조회할 수 있지만 전체 수정 저장 시 교내 위치를 다시 선택해야 합니다. 분실 신고는 좌표를 제거해도 됩니다.

## 데이터와 범위

`resources/soongsil-campus.geojson` 하나를 서버와 브라우저가 함께 사용합니다.
브라우저는 `/api/campus`에서 이 데이터만 받아 로컬로 판별합니다. 건물 이름을 찾기 위해 외부 서버로
사용자 좌표를 보내지 않습니다. 배경 지도 이미지 요청은 이전처럼 OpenStreetMap으로 전달됩니다.

OpenStreetMap의 캠퍼스 relation/19035920 외곽선 3개와 건물 도형을 사용했습니다.
창의관·정보과학관 구역을 포함하며 캠퍼스 전체를 하나의 사각형으로 둘러싸지 않습니다.
가까운 건물을 반환하는 역지오코딩 대신, 선택한 점이 실제 다각형 안에 있는지 검사합니다.
캠퍼스 외곽선 위의 점은 교내로 취급하며, 다중 구역·오목한 모양·내부 빈 영역을 처리합니다.

학교의 [공식 캠퍼스맵](https://ssu.ac.kr/학교소개/캠퍼스안내/캠퍼스맵/)과 대조한 주요 건물 24곳:

문화관, 교육관, 백마관, 글로벌브레인홀, 창신관, 연구관, 전산관, 미래관, 레지던스홀,
형남공학관, 베어드홀, 한국기독교박물관, 한경직기념관, 벤처중소기업센터, 중앙도서관,
신양관, 조만식기념관, 웨스트민스터홀, 진리관, 학생회관, 숭덕경상관, 창의관, 안익태기념관, 정보과학관.

그 밖에 이름 없는 부속 건물 25개의 도형을 포함합니다. 이름은 `건물(이름 미확인)`으로 표시합니다.
중앙 광장은 OSM에 이름이 없는 닫힌 보행로 외곽선을 앱에서 광장 영역으로 분류한 것입니다.
공개 지도는 학교가 인증한 경계가 아니므로 팀원이 실제 범위, 특히 교문·중앙 광장·건물 이름을 확인해야 합니다.
데이터 출처·ID·라이선스와 갱신 절차는 [resources 안내](../resources/README.md)에 기록했습니다.

## API 변경

- `GET /api/campus`: GeoJSON 경계 데이터와 출처 정보.
- `POST /api/items`, `POST /api/items/report`: 분실 신고는 위도·경도 생략 또는 둘 다 `null` 허용(JSON 기준). 발견 신고는 필수. 좌표가 있으면 서울캠퍼스 외부 거절.
- `PUT /api/items/{id}`: 분실 신고는 좌표 제거 허용. 좌표가 있으면 외부 거절. 기존에 좌표가 있는 발견 신고의 좌표 제거는 거절.
- 목록·상세·저장 응답의 `campus_location`: 서버가 좌표로 계산한 `kind`, `label`, `feature_id`.
  입력 JSON에서 이 값을 조작해도 판별을 바꿀 수 없습니다.
- DB 스키마 변경과 새 Python 패키지는 없습니다. 원래의 장소 설명·좌표를 유지하며 판별 결과를 계산합니다.

새 신고 예시 좌표(중앙도서관): `latitude: 37.4962342`, `longitude: 126.9585774`.
발견 신고를 등록하는 API 클라이언트는 두 필드를 함께 보내야 하며, 분실 신고(`report_type: "lost"`)는 생략할 수 있습니다.
원래의 `location` 문자열은 상세 장소 설명으로 유지됩니다. 브라우저는 핀 선택 시 그 앞의 장소 이름을 자동으로 채웁니다.
API에서 보낸 장소 설명이 좌표와 다르더라도 `campus_location`은 좌표에 따라 독립적으로 계산됩니다.

## 검증

```powershell
.\.venv313\Scripts\python.exe -X utf8 -m pytest -q
node --test tests/test_ui_logic.cjs tests/test_map_ui.cjs tests/test_campus_locations.cjs
.\.venv-deploy\Scripts\python.exe -X utf8 -m scripts.verify_runtime
```

건물 24곳과 야외·교외 등 31개 기준 위치를 서버와 브라우저에서 검사합니다.
경계 꼭짓점·오목한 모양·별도 교내 구역·내부 빈 영역, 외부·누락·위조 값 거절,
기존 신고 편집, AI 호출 전 차단과 운영 재시작·백업·복구도 검사합니다.
실제 사용자의 위치나 유료 AI 요청은 사용하지 않습니다.

최종 결과: Python 140개·JavaScript 19개 통과. 분리된 운영 환경에서 재시작·백업·복구 검사도 통과했습니다.
실제 브라우저에서 위치 누락 안내, 문화관 자동 입력, 중앙 광장·운동장·길 저장과 상세 표시,
교외 알림과 비활성화된 등록 버튼을 확인했습니다. 390px 화면에서 가로 넘침과 브라우저 오류가 없었습니다.
실제 촬영 위치·GPS 허용 절차, Docker 이미지 실행과 클라우드 배포는 이번 검증에 포함하지 않았습니다.

## 이번 작업의 GitHub 업로드 목록

아래 파일을 팀 저장소의 같은 위치로 복사하고 팀원의 다른 변경과 비교해 합칩니다.
`resources/`는 사용자 DB를 넣는 `data/`와 다른 **소스 데이터 폴더**이므로 반드시 올려야 합니다.
Leaflet 라이브러리 자체는 이번에 변경하지 않았습니다.

```text
Dockerfile
main.py
schemas.py
README.md
.github/workflows/deployment-check.yml
routers/items.py
routers/campus.py
services/ownership.py
services/campus.py
resources/soongsil-campus.geojson
resources/README.md
templates/index.html
static/css/integration.css
static/js/app.js
static/js/campus-map.js
static/js/campus-locations.js
scripts/import_campus_map.py
scripts/smoke_deployment.py
tests/conftest.py
tests/test_items.py
tests/test_report_management.py
tests/test_map_integration.py
tests/test_ui_logic.cjs
tests/test_map_ui.cjs
tests/test_campus.py
tests/test_campus_locations.cjs
tests/fixtures/campus-locations.json
docs/MAP_INTEGRATION.md
docs/CAMPUS_LOCATION.md
```

커밋 제목: `feat: 교내 장소 자동 판별과 캠퍼스 외부 신고 차단`

```text
- 서울캠퍼스 경계와 건물·운동장·중앙 광장 데이터 추가
- 지도 위치 선택 시 장소 자동 입력 및 전체 건물 선택 목록 확장
- 외부 위치 경고와 화면·API의 등록 차단 적용
- 분실 신고의 지도 좌표 선택화, 발견 신고의 필수 좌표와 좌표 없는 기존 신고 편집 유지
- 위치 판별·우회 차단·정적 데이터·운영 검증 추가
- 지도 데이터 출처와 ODbL 라이선스 안내 포함
```
