# Project Dial

Git 저장소별 운영 현황을 확인하는 데스크톱 앱입니다. 환경을 선택하면 연결한 소스에서 확인 가능한 카드가 표시됩니다.

## 실행

Node.js 22.12 이상과 npm이 필요합니다. macOS 또는 Windows에서 저장소 디렉터리 안에서 실행하세요.

```sh
npm ci
npm start
```

1. **저장소 추가**에서 이름, 로컬 경로, Git URL 중 하나를 입력합니다. 기본 환경은 Production입니다.
2. **저장소만 추가**로 시작하거나, 소스 주소를 넣고 **연결 확인 및 카드 선택**을 누릅니다.
3. 카드를 선택해 저장합니다. **항목 편집**에서는 드래그나 ↑·↓로 순서를 바꾸고 숨긴 카드를 다시 표시할 수 있습니다.
4. 카드를 열어 중앙 상세를 확인합니다. 배경 클릭과 Esc로 닫을 수 있고, 전체화면 버튼으로 네이티브 전체화면에 진입하거나 돌아올 수 있습니다.

**예시 둘러보기**를 누르면 두 개의 모의 저장소가 추가됩니다. `store-platform`의 워커 경고에서 worker-2의 메모리 추이와 컨테이너 상한을 볼 수 있습니다.

## 지원 소스

| 소스 | 입력과 카드 |
| --- | --- |
| Prometheus 호스트 자원 | Prometheus 기본 URL과 선택적인 `job`·`instance`. node_exporter의 5분 CPU 유휴 비율과 RAM 전체·가용 바이트에서 호스트별 CPU·RAM을 계산합니다. |
| OpenAPI / Swagger | JSON 또는 YAML 명세 URL. HTTP 메서드 및 경로 템플릿을 표시합니다. |
| Prometheus HTTP 계측 | Prometheus 기본 URL. 해당 저장소와 환경의 전용 주소를 사용하거나 `job`·`instance`를 지정합니다. 기본 히스토그램은 `http_request_duration_seconds`, 기본 메서드와 경로 라벨은 `method`와 `route`입니다. 설정에서 변경할 수 있습니다. |

실제 HTTP 계측은 정규화된 경로 라벨이 있는 기본 Prometheus 히스토그램을 사용합니다. 비교 순위는 지난 7일의 같은 시간대 표본과 비교하며 현재·비교 구간 각각에 최소 20개 표본을 요구합니다. 조회 장애 중에는 마지막 성공값과 시각을 함께 표시합니다. 소스 주소에는 로그인 정보나 토큰을 넣을 수 없습니다.

저장소와 환경별 카드 순서, 숨김, 고정 경로, 알림 설정 및 마지막 성공값은 Electron의 로컬 `userData` 디렉터리에 저장됩니다. 초기 릴리스에서 CI, 실배포, 컨테이너 및 오류 로그 카드는 모의 저장소에서 확인할 수 있습니다.

## 검증

```sh
npm test
npm run test:desktop
```

데스크톱 테스트는 별도 앱 프로필과 로컬 관측 소스를 사용합니다. 실행 중인 실제 Prometheus를 연결해 검증하려면 `PROJECT_DIAL_TEST_PROMETHEUS_URL`에 기본 주소를 지정합니다. 테스트 대상에는 `job="acceptance"`와 `instance="acceptance-host"`의 node_exporter CPU·RAM 지표가 있어야 합니다.
