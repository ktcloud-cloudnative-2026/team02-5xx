# Dev Falco 통합 검증 결과 (#717)

2026-12-22 기준 Dev에서 Block A~E를 완료했다. 시각은 KST 기준이다.
정상 운영 900초, 별도 주문 처리, Menu Service Pod 교체에서 WARNING 이상은 없었다.
HTTP 활성화 후 격리 시험에서는 WARNING·ERROR 8건이 모두 30초 이내 Discord에 개별 전달됐다.
RabbitMQ 초기화 중 UID·Capability 감사 불일치는 Prod 배포 전 재평가한다.

## A·B — 배포 구성과 관측성

[PR #720](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/720)에서 공통 Base를 재사용한 Dev Overlay와 수동 Sync 구성 3개를 추가했다.
Local 렌더링은 유지했다. [배포 순서](../../argocd/README.md)에 따라 Alloy 설정 반영 후 기존 로그·Trace 수집 연속성을 확인하고 센서와 관측성을 배포했다.
두 Worker에서 Non-TTY Shell과 UID Change Request 총 4건의 컨테이너 식별, 규칙 카운터, stdout JSON, Loki가 일치했다.

[PR #723](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/723) 병합 후 세 Application 모두 검증 시점 main인 `18b36073213e7fb6f03a55f17064c3282ba0e40f`와 비교해 Synced / Healthy였다.
마지막으로 실제 수동 Sync한 Revision은 다음과 같다. Auto Sync와 Prune은 사용하지 않았다.

| Application | 마지막 Sync Revision | 관리 대상 |
|---|---|---|
| falco-dev | `18b36073213e7fb6f03a55f17064c3282ba0e40f` | Worker 센서 및 NetworkPolicy |
| falco-observability-dev | `d327ffd7a1046fe542d158bb3327fcaa30504278` | Grafana 대시보드, PodMonitor, ServiceMonitor |
| falco-sidekick-dev | `e20bf65dd24ce31aff86ae712fd24c28bf1426d9` | Sidekick·Relay, Service, ConfigMap 및 NetworkPolicy |

- Falco 0.45.2가 modern eBPF와 containerd를 사용한다. Stable 5.2.0 기본 파일, `stable-output-overrides.yaml`, `peakorder-rules.yaml` 순으로 로드한다.
- 활성 규칙 42개(Stable 25개, PeakOrder 17개)를 유지했다. 두 센서의 규칙 체크섬은 `02ca77e308b84396e094f577333ef215e33974701bd3f44f344cb083baf8e449`이다.
- stdout JSON은 Alloy를 거쳐 Loki에 수집한다. HTTP 출력은 Falcosidekick 2.32.0으로 보내고 WARNING 이상만 같은 Pod의 Node.js 24.24.0 기반 Relay를 거쳐 Discord에 전달한다.

## C — 정상 업무와 보안 탐지

| 구간 | 관측 결과 |
|---|---|
| 정상 운영 900초 | 인증·조회 8건 성공. Kyverno 배포 관련 NOTICE 7건, WARNING 이상 0건. stdout·Loki·Prometheus 일치 |
| 주문·모의 결제·조리 | API 36/36 성공. 재고 총량/예약/가용 수량이 14/0/14 → 14/1/13 → 13/0/13으로 변했고 조리 및 주문 완료 확인. Falco 이벤트 0건 |
| Menu Service 단일 Pod 교체 | PDB 준수. Istio 초기화 후 약 32초에 2/2 Ready 복구. 메뉴 API 29/29 성공. NOTICE 29건, WARNING 이상 0건 |
| 두 Worker의 대표 보안 탐지 | Stable 복수 WARNING, 민감 파일 접근 거부, UID 변경 거부, Capability 감사, 격리 디렉터리 모드 변경 ERROR 확인 |

기존 메뉴 컨테이너에서 셸 실행 약 10초 후 애플리케이션 정상 종료 로그를 확인했다.
종료 코드 143은 SIGTERM과 부합하며 `preStop` 훅 자체의 종료 코드는 확인하지 못했다.
새 Pod가 Ready가 되기 전 Startup Probe에서 HTTP 500이 4회 발생했다. 같은 구간에 외부 메뉴 API 오류는 없었다.

## D — HTTP 활성화와 Discord 개별 전달

Sidekick·Relay 2/2 Ready와 ServiceMonitor Target UP을 먼저 확인했다.
[Dev 센서 패치](falco/kustomization.yaml)의 렌더링 차이는 HTTP 활성화와 Sidekick 주소를 지정하는 실행 인자 네 줄이었다.
수동 Sync 후 Worker 2, Worker 1 순으로 교체했다.

| Worker | 기존 센서 종료 시작 | 신규 센서 Ready | 경과 |
|---|---|---|---|
| 2 | 11:18:47 | 11:19:08 | 21초 |
| 1 | 11:19:08 | 11:19:30 | 22초 |

위 구간은 Kubernetes Killing 이벤트부터 Ready까지다. **실제 커널 수집 중단 시간과 유실 이벤트 수는 미확정**이다.
12월 22일 VM 재부팅과 센서 교체 전후의 누적값을 분리했다.
실제 Prometheus scrape 시각과 Pod 신원을 기준으로 신규 시계열의 누적값을 로그와 대조했다. 관측 전 시계열 부재를 0으로 간주하지 않았다.

11:20:10~11:21:00에 Worker별 비특권 시험 Pod 한 개씩 사용했다.
메모리 기반 빈 시험 디렉터리의 모드만 변경했고 다른 비특권 UID로의 변경 요청은 거부됐다.

| 규칙 (PeakOrder) | 심각도 | Worker 1 | Worker 2 | Discord |
|---|---|---:|---:|---:|
| UID Change Request | NOTICE | 8 | 8 | 0 |
| Capability Change Request | NOTICE | 1 | 1 | 0 |
| User Or Mount Namespace Unshare Request | NOTICE | 1 | 1 | 0 |
| Sensitive File Opened For Reading | WARNING | 2 | 2 | 4 |
| UID Change Denied | WARNING | 1 | 1 | 2 |
| Sensitive File Mode Set | ERROR | 1 | 1 | 2 |
| 합계 | | 14 | 14 | 8 |

읽기 WARNING은 시험 볼륨 마운트 준비 중 Worker별로 서로 다른 시각에 발생한 두 이벤트다.
각 Worker의 stdout과 Loki 이벤트를 정렬한 JSON 해시가 일치했다. 규칙 카운터 합계와 Sidekick 입력도 각각 28건이었다.

- NOTICE 20건 미전송. WARNING 6건과 ERROR 2건은 Sidekick 출력 성공 8건, Relay 최초 시도 HTTP 200 8건, Discord 고유 메시지 8건으로 일치했다.
- 사용자 수신 본문의 Dev 환경, 규칙·심각도·시각 및 대상 정보가 일치했다. 누락·중복이나 민감정보 노출은 관측되지 않았다.
- Discord Snowflake의 서버 생성 시각 `(ID >> 22) + 1420070400000`(Unix ms)에서 Falco 탐지 시각을 뺐다. **8/8건이 30초 이내였으며 평균 1.444초, 최대 2.660초**였다. 단말 표시 지연은 측정하지 않았다.

## E — 최종 운영 상태

### Grafana

[대시보드](../base/falco-dashboard/peakorder-falco-security.json) UID는 `peakorder-falco-security`다.
Git과 배포 ConfigMap의 JSON이 일치했다. D의 50초 구간에서 배포된 LogQL을 직접 조회하고, 사용자가 인증 후 브라우저에서 **전체 7개 패널 렌더링**을 확인했다.

| 패널 | 확인 결과 |
|---|---|
| 조회 기준 | 안내 문구 표시 |
| 전체 탐지 건수 | 28건 |
| 심각도별 탐지 건수 | NOTICE 20건, WARNING 6건, ERROR 2건 |
| 대상별 탐지 건수 | Namespace `peakorder`, 컨테이너 `probe` 28건 |
| 시간대별 탐지 추이 | 그래프 정상 표시. 5초 간격 직접 조회에서 두 구간 각각 14건 |
| 최근 이벤트 및 센서 로그 | 두 시험 Pod 각 14건. 최근 이벤트 목록, 대상 및 센서 메타데이터 표시 정상 |
| 이벤트 상세 및 원문 | 28건의 규칙별 분포 일치, JSON 원문 표시 정상 |

직접 조회에서 Warning, `peakorder`, Worker 1 시험 Pod, UID Change Denied를 함께 지정하면 1건이었다.
**발생 시각 클릭에 따른 상세 필터 연동은 별도로 확인하지 않았다.**

### 가용성과 자원

11:27 기준 두 센서 2/2, Sidekick·Relay 2/2 Ready, Prometheus 센서 Target 2개와 Sidekick Target 1개가 모두 UP이었다.
백엔드 6개와 웹은 각각 2/2, RabbitMQ는 1/1 Available이었다. D 직후 대비 기존 Pod 신원과 재시작 횟수는 동일했다.
직전 10분간 관측한 커널·출력 큐 Drop 및 OOM 증가는 없었다. Istio 503 누적값은 1건으로 유지됐고 HTTP 서버 5xx 별도 시계열은 없었다.
Relay 로그에서 전달 오류를 발견하지 못했다. 시험 Pod 두 개는 삭제했고 관련 임시 리소스와 포트 포워딩, 시험 프로세스가 남아 있지 않았다.

노드별 순간 사용량은 CPU(mCPU) / 메모리(MiB) 순이다.

|시점|Control Plane|Worker 1|Worker 2|
|---|---:|---:|---:|
|B 배포 전|280 / 4524|166 / 6188|220 / 6013|
|B 배포 후|294 / 4471|405 / 6171|244 / 6267|
|C 부분 통합|302 / 4555|201 / 6252|258 / 6115|
|D HTTP 활성화 직전|368 / 4371|344 / 6041|319 / 5732|
|D 통합 직후|340 / 4515|362 / 6260|285 / 5906|
|E 최종|241 / 4361|299 / 6123|244 / 5856|

최종 센서 사용량은 Worker 1에서 9m / 66 MiB, Worker 2에서 14m / 71 MiB였다.
Sidekick 1m / 17 MiB, Relay 16m / 21 MiB를 포함하면 총 40m / 175 MiB였다.
Worker 2의 메모리 사용률은 75%, node_exporter의 `MemAvailable`은 약 2,633 MiB였다. 세 노드 모두 Pressure가 없었다.
재부팅, 측정 시점 및 다른 워크로드의 영향이 섞인 노드 사용량 차이를 Falco의 효과로 귀속하지 않았다.
장기 최대 부하와 장애 시 전달 안정성은 이번 검증 범위에 포함하지 않았다.

## 잔여 위험과 유지보수

- **RabbitMQ 감사 불일치** — 12월 22일 09:07:32~09:09:02 독립 관측에서 RabbitMQ cgroup의 `setuid` 성공 46건과 `capset` 성공 8건에 대응하는 Falco 이벤트는 0건이었다. cgroup 소속만으로 규칙 평가 시점의 컨테이너 귀속을 확정할 수 없다. 다른 앱에서 정상 탐지됐어도 이 초기화 구간의 감사 누락 위험은 남는다. 근본 원인은 미확정이며 Prod 배포 전에 감사 범위와 영향을 재평가한다.
- **실행 인자 교체** — Dev의 Strategic Merge 패치는 이름으로 Falco 컨테이너를 선택한 뒤 `args` 목록 전체를 교체한다. 향후 [Base](../base/falco/kustomization.yaml)에 인자가 추가되면 Dev에서 빠질 수 있다. Base 또는 차트 버전을 바꿀 때 두 렌더링의 전체 실행 인자를 비교하고, 필요한 인자와 순서를 Dev 패치에도 반영한다.

## GitOps 복구 절차

복구 계획이며 이번 검증 중 실행하지 않았다.

1. 장애 구간의 stdout, Loki, Pod별 카운터, Relay 상태와 적용 Revision을 보존한다. Discord 전달 경로에 한정된 문제라면 최신 main에서 #723의 Dev HTTP 활성화 패치만 되돌리는 PR을 작성한다.
2. 렌더링에서 HTTP 인자만 제거되고 규칙 체크섬·stdout·메트릭·보안 설정이 유지되는지 확인한다. 리뷰와 병합 후 승인된 시간에 `falco-dev`의 Diff를 확인하고 Prune 없이 수동 Sync한다.
3. Worker별 Ready 복구, HTTP 기본값 비활성 및 실행 인자 제거, stdout·Loki·Prometheus와 서비스 상태를 확인한다. 센서 교체 구간과 새 Pod 카운터를 별도로 기록한다. Sidekick, Relay, Secret 및 관측성 리소스는 유지한다.
4. 다른 구성의 장애는 해당 Application 소스만 마지막 정상 사양으로 Git에서 복원하고 같은 절차로 검토·반영한다. 공통 Namespace와 선행 리소스는 유지한다. 전달 경로 복구 후 HTTP 재활성화도 승인된 Git 변경으로 진행한다.
