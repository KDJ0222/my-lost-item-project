# 신고 지도 연결

> 후속 작업에서 교내 장소 판별과 외부 등록 차단을 추가했습니다.
> 현재 정책은 [교내 장소 안내](CAMPUS_LOCATION.md)를 우선합니다. 분실 신고는 지도 좌표가 선택 사항이며,
> 발견 신고는 교내 좌표가 필수입니다. 좌표가 있는 발견 신고는 위치 제거 후 다른 교내 위치를 선택해야 저장할 수 있습니다.

팀원이 작성하고 사용자가 대화에 붙여 준 `static/map_test.html`을 바탕으로 구현했습니다.
원본의 Leaflet 1.9.4, 캠퍼스 기본 중심 `[37.4966, 126.9544]`, OpenStreetMap 배경,
클릭·핀 드래그·현재 위치와 오차 원·권한 확인·실패 안내 방식을 활용했습니다.
팀원 브랜치의 파일을 직접 가져오거나 병합하지는 않았습니다.

독립 HTML의 전역 DOM 조작은 현재 React 화면에 맞게 `static/js/campus-map.js`로 옮겼습니다.
컴포넌트 종료 때 지도를 정리하고 화면 크기가 바뀌면 크기를 갱신합니다.

## 구현한 기능

- 등록: 지도 클릭·핀 이동·현재 위치로 좌표를 선택해 신고와 함께 저장합니다.
- 수정: 기존 좌표를 불러오고 유지·변경·제거합니다. 저장 전에 취소하면 서버 데이터는 유지됩니다.
- 상세: 저장한 좌표에 읽기 전용 핀을 표시합니다. 좌표가 없으면 미등록 안내를 표시합니다.
- 분실 신고의 위치 선택은 선택 사항입니다. 예상 장소·상세 위치만 입력해 등록할 수 있습니다.
- 지도에 초점을 맞춘 뒤 방향키로 이동하고 Enter를 누르면 지도 중심을 선택합니다.
- 현재 위치 확인 중 지도 클릭·핀 이동·위치 제거·저장·화면 종료가 발생하면 늦은 위치 응답을 무시합니다.
- 위치 요청 실패가 기존 선택을 지우지 않으며, 지도 로딩 실패가 분실 신고의 텍스트 등록을 막지 않습니다.
- `*:Zone.Identifier`를 기존 `.gitignore`에 추가했습니다.

현재 위치를 열자마자 요청하지 않으며 사용자가 버튼을 누를 때만 요청합니다.
선택한 좌표는 등록·수정 저장 버튼을 누르기 전까지 신고 DB에 보내지 않습니다.
저장한 좌표는 다른 사람이 상세 화면과 API에서 볼 수 있습니다. 지도 배경을 불러올 때에는
현재 지도의 영역에 해당하는 이미지 요청이 OpenStreetMap 서버로 전달됩니다.

현재 위치에는 HTTPS 또는 localhost와 브라우저 위치 권한이 필요합니다. 실제 사용자 위치를
가져오는 허용 절차는 사용자가 직접 수행합니다. 거부 시에도 지도에서 직접 지정할 수 있습니다.
현재 위치는 발견 위치와 다를 수 있고 실내 층수·호실을 판단하지 못하므로 상세 위치를 직접 입력합니다.
핀 좌표를 선택하면 장소 이름을 자동으로 채웁니다. 분실 신고에서 장소를 직접 바꾸면 이전 좌표는 제거됩니다.

## 의존성과 제공 범위

Leaflet 1.9.4 배포 파일·CSS·이미지·소스맵·BSD 2-Clause 라이선스를 `static/vendor/leaflet/`에 포함했습니다.
라이브러리 CDN에 접속하지 않고 앱의 `/assets/vendor/leaflet/`에서 제공합니다.
지도 배경은 `https://tile.openstreetmap.org/{z}/{x}/{y}.png`를 사용하며 인터넷 연결이 필요합니다.
OpenStreetMap 출처를 지도에 표시하고, 지도 이미지에 한해 Referer가 전달되도록 설정했습니다.
이미지를 미리 대량 다운로드하거나 캐시를 우회하는 기능은 추가하지 않았습니다.

자동 주소·건물명 변환, 거리순 검색, 길찾기, 여러 신고를 한 지도에 표시하는 기능은 포함하지 않습니다.
이번 작업은 기존 좌표 API를 사용하므로 DB 스키마 변경·새 Python 패키지·별도 지도 API 키가 필요하지 않습니다.
Dockerfile은 이미 `static/js/`, `static/css/`, `static/vendor/`를 복사하므로 변경할 필요가 없습니다.

참고: [Leaflet 1.9.4 API](https://leafletjs.com/reference-1.9.4.html),
[브라우저 현재 위치](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation/getCurrentPosition),
[OpenStreetMap 지도 이미지 정책](https://operations.osmfoundation.org/policies/tiles/).

## 검증 방법

```powershell
.\.venv313\Scripts\python.exe -X utf8 -m pytest -q
node --test tests/test_ui_logic.cjs tests/test_map_ui.cjs tests/test_campus_locations.cjs
.\.venv-deploy\Scripts\python.exe -X utf8 -m scripts.verify_runtime
```

Python 검사는 좌표 등록·조회·이동·삭제와 로컬 정적 파일 제공을 확인합니다.
JavaScript 검사는 요청에 좌표가 포함되는지, 기존 정보 유지, 핀 변경·제거, 지연 위치 응답,
위치 권한 오류, 화면 종료 후 응답 무시를 가상 위치와 지도 이벤트로 확인합니다.
운영 검증은 임시 데이터로 재시작·백업·복구 후 좌표와 사진이 남는지 확인합니다.
실제 사용자 위치나 Gemini 요청을 사용하지 않습니다.

브라우저 확인은 `python -m scripts.preview_qa`의 임시 DB 화면에서 진행합니다.
등록 → 지도 선택 → 저장 → 상세 확인 → 새로고침 → 수정·취소 → 위치 변경 저장 → 위치 제거 저장,
좌표 없는 기존 신고, 작은 화면, 지도 클릭·키보드 입력을 확인합니다.

이번 검증 결과: Python 95개·JavaScript 12개 검사 통과, 분리된 운영 환경의 재시작·백업·복구 검사 통과.
실제 브라우저에서 등록·새로고침·수정 취소·좌표 변경 저장·제거 저장·기존 좌표 없는 신고를 확인했습니다.
390px 화면에서 지도 배경·핀 로딩과 가로 넘침이 없는 것을 확인했고 브라우저 오류는 없었습니다.
실제 사용자 위치를 요청하거나 권한 설정을 바꾸지는 않았으며 현재 위치 성공·실패는 가상 응답으로 검증했습니다.
Docker 이미지 실행과 실제 클라우드 배포는 이번 검증에 포함하지 않았습니다.

## 이번 작업의 GitHub 업로드 파일

기존 팀 저장소에 아래 구조를 유지해서 복사합니다. 기존 파일에 팀원의 다른 수정이 있으면
변경 내용을 비교해 합칩니다. Leaflet 폴더는 `images/`와 `LICENSE`까지 함께 복사해야 핀이 표시됩니다.

```text
.gitignore
README.md
.github/workflows/deployment-check.yml
docs/MAP_INTEGRATION.md
templates/index.html
static/css/integration.css
static/js/app.js
static/js/campus-map.js
static/vendor/leaflet/                 내부 파일·images 폴더 전체
scripts/smoke_deployment.py
tests/test_ui_logic.cjs
tests/test_map_ui.cjs
tests/test_map_integration.py
```

팀원의 `static/map_test.html`은 원본 테스트 자료로 유지해도 됩니다. 실제 앱은 위 컴포넌트를
사용하므로 그 파일을 새로 만들어야 할 필요는 없습니다. `.env`, 실제 DB·업로드 사진·가상환경은 올리지 않습니다.

커밋 제목 예시: `feat: 팀원 Leaflet 지도와 신고 위치 저장 연결`

설명 예시:

```text
- 팀원 지도 코드의 클릭·핀 이동·현재 위치 선택 기능을 신고 화면에 적용
- 신고 등록·수정에서 좌표 저장·유지·변경·제거 지원
- 상세 화면에 저장 위치 지도와 좌표 없는 신고 안내 추가
- 위치 권한·지연 응답·지도 로딩 오류 처리
- Leaflet 1.9.4 배포 파일과 라이선스 포함
- 좌표 저장·화면 로직·운영 재시작 검증 추가
```
