# Project Dial

Project Dial은 여러 Git 저장소의 운영 상태를 한 창에서 확인하는 읽기 전용 Electron 앱입니다. 저장소와 환경을 선택하면 연결된 호스트의 CPU·RAM, API 경로, 호출량과 p95 응답시간을 확인할 수 있습니다.

## 실행

Node.js 22.12 이상과 npm이 필요합니다. 저장소를 클론한 뒤 다음 명령을 실행합니다.

```sh
git clone https://github.com/thisis-joe/project_dial.git
cd project_dial
npm ci
npm start
```

소스 실행과 네이티브 전체화면은 Apple Silicon macOS에서 검증했습니다. Windows 실행과 설치본은 검증 전입니다.

## 처음 사용하기

1. **저장소 추가**에서 이름, 로컬 경로, Git URL 중 하나를 입력합니다. 기본 환경은 Production입니다.
2. 소스 주소를 넣고 **연결 확인 및 카드 선택**을 누릅니다. 주소가 아직 없으면 **저장소만 추가**를 누른 뒤 **연결·설정**에서 연결합니다.
3. 첫 연결에서는 조회할 수 있는 카드가 미리 선택됩니다. 필요한 카드만 남겨 저장합니다. **항목 편집**에서는 드래그나 ↑·↓로 순서를 바꾸고 숨긴 카드를 다시 표시할 수 있습니다.
4. 카드를 열어 중앙 상세를 확인합니다. 배경을 클릭하거나 Esc를 누르면 닫힙니다. 상세의 **전체화면** 버튼으로 화면을 확장하거나 원래 크기로 돌아갈 수 있습니다.

**예시 둘러보기**를 누르면 모의 저장소 두 개가 추가됩니다. `store-platform`의 워커 경고에서 worker-2의 메모리 추이와 상한을 볼 수 있습니다. CI, 실배포, 컨테이너 및 오류 로그 카드는 이 모의 데이터로 제공됩니다.

자동 조회는 대시보드 창이 화면에 표시되는 동안 현재 선택한 저장소와 환경에서 1분마다 실행됩니다. 연결 설정 창을 열면 자동 조회를 잠시 멈춥니다.

## 지원 소스

| 소스 | 입력과 카드 |
| --- | --- |
| Prometheus 호스트 자원 | Prometheus 기본 URL과 선택적인 `job`·`instance`. node_exporter의 5분 CPU 유휴 비율과 RAM 전체·가용 바이트에서 호스트별 CPU·RAM을 계산합니다. |
| OpenAPI / Swagger | JSON 또는 YAML 명세 URL. HTTP 메서드 및 경로 템플릿을 표시합니다. |
| Prometheus HTTP 계측 | Prometheus 기본 URL. 해당 저장소와 환경의 전용 주소를 사용하거나 `job`·`instance`를 지정합니다. 기본 히스토그램은 `http_request_duration_seconds`, 기본 메서드와 경로 라벨은 `method`와 `route`입니다. 설정에서 변경할 수 있습니다. |

HTTP 계측은 정규화된 경로 라벨을 가진 클래식 Prometheus 히스토그램(`_count`, `_bucket`)을 사용합니다. 응답시간 카드는 고정한 API, 평소 대비 p95 증가량 상위 5개, 현재 p95 상위 5개 순으로 표시합니다. 평소 대비 순위는 지난 7일의 같은 시간대와 비교하며 현재·비교 구간에 각각 20개 이상의 표본이 있어야 합니다.

이전에 성공한 소스에서 조회가 실패하면 마지막 성공값과 시각을 표시합니다. 소스 주소에는 로그인 정보, 쿼리 또는 프래그먼트를 넣을 수 없습니다. 카드 순서·숨김, 고정 경로, 알림 설정과 마지막 성공값은 저장소와 환경별로 Electron의 로컬 `userData`에 있는 `dashboard.json`에 저장됩니다.

## 검증

```sh
npm test
npm run test:desktop
```

데스크톱 테스트에는 GUI 세션이 필요합니다. 기본 실행은 별도의 앱 프로필과 테스트가 띄운 로컬 모의 소스를 사용합니다.

실제 Prometheus로 호스트 카드와 원본 값을 대조하려면 아래처럼 제어된 테스트 인스턴스를 지정합니다. 테스트는 `job="acceptance"`, `instance="acceptance-host"`에 RAM 총 8 GiB·가용 5 GiB와 약 40% CPU 사용률을 기대합니다. CPU 유휴 카운터가 초당 약 0.60씩 증가하도록 설정하고 5분 이상 수집한 뒤 실행합니다. 이 모드에서도 OpenAPI와 HTTP 계측은 모의 소스를 사용합니다.

```sh
PROJECT_DIAL_TEST_PROMETHEUS_URL=http://127.0.0.1:9090 npm run test:desktop
```
