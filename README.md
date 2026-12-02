# Project Dial

여러 Git 저장소의 운영 지표를 환경별로 보는 읽기 전용 Electron 앱입니다.

## 실행

Node.js 22.12 이상과 npm이 필요합니다.

```sh
git clone https://github.com/thisis-joe/project_dial.git
cd project_dial
npm ci
npm start
```

Apple Silicon macOS에서 소스 실행과 네이티브 전체화면을 검증했습니다. Windows와 설치본은 검증 전입니다.

## 처음 사용하기

1. **저장소 추가**에서 이름·로컬 경로·Git URL 중 하나와 환경을 지정합니다. 기본 환경은 Production입니다.
2. 소스 URL을 입력해 연결을 확인합니다. 주소가 없으면 **저장소만 추가**한 뒤 **연결·설정**에서 연결하세요.
3. 처음 연결하면 사용 가능한 카드가 선택됩니다. 필요한 카드만 남겨 저장하세요.

**예시 둘러보기**는 모의 저장소 2개를 추가합니다. CI·배포·컨테이너·오류 로그·변경 이벤트는 예시 전용입니다. `store-platform`의 워커 경고를 열면 worker-2의 메모리 추이와 상한을 볼 수 있습니다.

## 소스와 지표

| 보고 싶은 지표 | 연결할 소스 |
| --- | --- |
| 호스트 CPU·RAM | node_exporter를 수집하는 Prometheus. CPU는 5분 유휴율, RAM은 총량과 가용량으로 계산합니다. |
| API 메서드·경로 템플릿 | OpenAPI / Swagger 명세 URL(JSON 또는 YAML) |
| 경로별 호출량·p95 응답시간 | 정규화된 경로 라벨과 클래식 히스토그램(`_count`, `_bucket`)을 수집하는 Prometheus |

Prometheus에는 기본 URL을 입력합니다. 공유 서버에서는 `job`·`instance`로 범위를 좁히세요. HTTP 계측의 기본 히스토그램은 `http_request_duration_seconds`, 라벨은 `method`·`route`이며 변경할 수 있습니다. 모든 소스 URL에서 로그인 정보·쿼리·프래그먼트는 제외하세요.

응답시간 카드는 고정한 API, 평소 대비 p95 증가량 상위 5개, 현재 p95 상위 5개 순입니다. 증가량은 지난 7일 같은 시간대와 비교하며 두 구간에 각각 표본 20건 이상이 필요합니다.

## 대시보드 사용

- **항목 편집**에서 카드 순서(드래그 또는 ↑·↓)와 표시 여부를 바꿉니다. 카드 제목을 눌러 상세를 열고, 배경 클릭이나 Esc로 닫습니다. 상세에서 전체화면을 전환할 수 있습니다.
- 화면에 보이는 저장소·환경을 1분마다 갱신합니다. 설정 중에는 멈추고, 조회 실패 시 마지막 성공값과 시각을 표시합니다.
- 카드 순서·숨김, 고정 경로, 알림 설정, 마지막 성공값은 저장소·환경별로 로컬 `userData/dashboard.json`에 보관합니다.

## 검증

```sh
npm test
npm run test:desktop
```

데스크톱 테스트는 GUI 세션에서 별도 앱 프로필과 로컬 모의 소스로 실행합니다.

실제 Prometheus와 호스트 카드 값을 대조하려면 테스트 인스턴스에 `job="acceptance"`, `instance="acceptance-host"`, RAM 총 8 GiB·가용 5 GiB를 설정하세요. CPU 유휴 카운터가 초당 약 0.60씩 증가한 표본을 5분 이상 수집하면 예상 사용률은 약 40%입니다. OpenAPI·HTTP 계측은 이때도 모의 소스를 사용합니다.

```sh
PROJECT_DIAL_TEST_PROMETHEUS_URL=http://127.0.0.1:9090 npm run test:desktop
```
