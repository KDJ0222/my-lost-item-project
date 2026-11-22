# 현장 사진 촬영

신고 화면의 사진 영역을 `사진 촬영`과 `사진 업로드` 두 버튼으로 바꿨습니다.
발견 신고와 같은 폼을 쓰는 분실 신고·수정 화면에서도 사용할 수 있습니다.
사진 없이 수동 입력하는 기능도 유지합니다.

## 사용 흐름

1. `사진 촬영`을 누르고 브라우저의 카메라 사용 요청을 허용합니다.
2. 미리보기에 물품을 맞추고 원형 `사진 찍기` 버튼을 누릅니다.
3. `다시 찍기`로 재촬영하거나 `이 사진 사용`으로 신고 화면에 추가합니다.
4. 필요하면 `AI로 특징 채우기`를 누르고 내용을 확인한 뒤 신고를 저장합니다.

`사진 업로드`는 기존 파일 선택 기능입니다. 촬영과 업로드 어느 쪽이든 선택한 사진 한 장이
미리보기·교체·삭제·AI 분석·신고 저장의 기존 흐름으로 이어집니다.
촬영을 열었다가 취소하거나 카메라 연결이 실패해도 기존 사진은 유지합니다.
사진은 촬영한 즉시 전송하지 않고, AI 분석 또는 신고 저장을 누를 때 전송합니다.

브라우저 카메라는 음성을 요청하지 않고 가능하면 후면 카메라를 선택합니다.
촬영·취소·카메라 닫기·화면 이탈·페이지 종료 때 스트림을 종료합니다.
권한 응답이 늦게 도착해도 이미 닫은 화면의 카메라를 켜 두지 않습니다.
권한 거부·카메라 없음·다른 앱의 카메라 사용·연결 종료는 안내와 재시도 버튼을 제공합니다.

촬영 사진은 긴 변 최대 1920px의 JPG로 만듭니다. 5MiB 이하인지 확인하며,
큰 사진은 JPG 품질을 낮춰 다시 준비합니다. 기존 사진 업로드는 JPG·PNG·WEBP와 5MiB 제한을 유지합니다.
촬영 위치 EXIF를 인증하는 기능은 아니며, 교내 여부는 기존처럼 신고에 선택한 지도 좌표로 검사합니다.

## 기기와 접속 환경

- 브라우저 실시간 촬영은 HTTPS 또는 localhost와 사용자의 카메라 허용이 필요합니다.
- 카메라가 없는 PC는 업로드를 이용할 수 있습니다. 웹캠이 있으면 브라우저에서 촬영할 수 있습니다.
- `휴대폰 카메라 앱으로 열기`는 `accept="image/*" capture="environment"` 입력을 사용합니다.
  기기·브라우저에 따라 카메라 앱 또는 파일 선택 화면이 열립니다. PC에서는 파일 선택으로 열릴 수 있습니다.
- 휴대폰에서 `127.0.0.1`은 휴대폰 자신을 뜻합니다. PC의 앱을 휴대폰으로 시험할 때는
  [README의 임시 HTTPS 공유 방법](../README.md#팀원에게-임시로-공유)이나 배포한 HTTPS 주소를 사용합니다.
  이번 작업에서는 공유 터널이나 클라우드 서비스를 새로 생성하지 않았습니다.
- `index.html`을 파일 탐색기에서 직접 열지 말고 실행 중인 서버 주소를 사용합니다.

참고: [getUserMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia),
[capture 속성](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/capture),
[카메라 트랙 종료](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/stop).

## 검증

```powershell
.\.venv313\Scripts\python.exe -X utf8 -m pytest -q
node --test tests/test_ui_logic.cjs tests/test_map_ui.cjs tests/test_campus_locations.cjs tests/test_camera.cjs
```

카메라 요청에 음성이 포함되지 않는지, 촬영·취소·지연 응답·화면 이탈·연결 종료 때 트랙이 정리되는지,
미리보기·재촬영·사용·인코딩 실패·용량 제한을 가상 스트림과 프레임으로 검사합니다.
기존 사진·신고·권한·지도 검사는 함께 실행합니다.

실제 하드웨어를 사용하지 않고 브라우저에서 촬영 전체 흐름을 확인하려면:

```powershell
.\.venv313\Scripts\python.exe -X utf8 -m scripts.preview_qa --fake-camera
```

주소는 `http://127.0.0.1:8001/`입니다. 임시 DB와 합성 지갑 영상을 사용하며 상단에 합성 모드가 표시됩니다.
`다음 카메라 요청 거부`로 권한 오류를 재현할 수 있습니다. 카메라 스트림 수가 촬영·닫기 후 0인지 확인합니다.
합성 카메라 코드는 이 옵션을 사용한 임시 서버에만 주입하며 정상 앱에서는 제공하지 않습니다.
실제 카메라·마이크·유료 AI 요청과 사용자 DB는 사용하지 않습니다.
실제 휴대폰의 권한 허용·후면 카메라 선택과 카메라 앱 전환은 실기기에서 별도 확인해야 합니다.

검증 결과: Python 140개·JavaScript 28개 통과. 카메라에 관한 JavaScript 검사는 9개입니다.
브라우저에서 합성 영상 촬영·재촬영·사진 사용·권한 거부·이전 사진 보존·기존 업로드와
휴대폰 촬영 입력 경로를 확인했습니다. 촬영한 사진은 실제 임시 신고에 JPG(960×720)로 저장되고
상세 화면에서 표시됐습니다. 390px 모바일 화면과 663px 화면에 가로 넘침이 없었고,
촬영 후 스트림 수는 0, 브라우저 오류는 없었습니다. 운영 모드의 정적 파일 제공과 재시작·복구 검증도 통과했습니다.
정상 사이트에는 합성 카메라가 주입되지 않는 것을 확인했습니다.

## 이번 작업의 GitHub 업로드 목록

아래 파일을 기존 팀 저장소의 같은 위치에 복사합니다. 팀원의 수정이 있는 파일은 비교하여 합칩니다.

```text
README.md
templates/index.html
static/css/integration.css
static/js/app.js
static/js/photo-capture.js
scripts/preview_qa.py
scripts/smoke_deployment.py
tests/test_camera.cjs
tests/test_frontend.py
tests/fixtures/fake-camera.js
.github/workflows/deployment-check.yml
docs/CAMERA_CAPTURE.md
```

백엔드 API·DB 스키마·Python 패키지·Leaflet 파일은 이번 작업에서 변경하지 않았습니다.
Dockerfile은 기존 정적 폴더 복사 설정으로 새 촬영 모듈을 포함합니다.
실제 `.env`, DB·업로드 사진·가상환경은 올리지 않습니다.

커밋 제목: `feat: 현장 사진 촬영과 사진 선택 UI 추가`

```text
- 사진 촬영과 기존 사진 업로드를 나란히 제공하는 UI 추가
- 카메라 미리보기·촬영·재촬영·사진 사용 지원
- 촬영 사진을 JPG로 준비해 기존 AI 분석·신고 저장과 연결
- 권한 거부·카메라 연결 오류 및 스트림 종료 처리
- 휴대폰 카메라 앱 입력과 기존 업로드 유지
- 합성 영상 기반 촬영·취소·사진 저장 검증 추가
```
