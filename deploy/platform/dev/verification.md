# Dev Falco 통합 검증 결과 (#717)

2026-12-22 기준 Dev에서 Block A~E를 완료했다. 시각은 KST 기준이다.
정상 운영 900초, 별도 주문 처리, Menu Service Pod 교체에서 WARNING 이상은 없었다.
HTTP 활성화 후 격리 시험에서는 WARNING·ERROR 8건이 모두 30초 이내 Discord에 개별 전달됐다.
RabbitMQ exec 초기화 중 UID·Capability 감사 누락은 #726에서 Dev W1의 정규 Probe로 수정 효과를 확인했다.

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

## RabbitMQ exec 감사 추적 (#726)

2026-12-22 09:07:32~09:09:02 W1에서 RabbitMQ cgroup의 성공한 `setuid` 46건과 `capset` 8건에 대응하는 Falco 감사 이벤트는 0건이었다.
15:53:40~15:55:06 독립 관측에서는 cgroup 10959에 속한 9개 PID에서 `setuid` 54건과 `capset` 9건이 성공했다.
이 63건은 RabbitMQ cgroup(10959) 안에서만 집계했다. 같은 9개 PID의 Falco 진단 기록에는 이동 전 호출 9건이 더 포함됐다.
진단 기록 72건은 모두 `container.id=host`, `k8s.ns.name=null`이었다.
예를 들어 PID 301335는 cgroup 4528에서 처음 `setuid`를 호출한 뒤 10959에서 `setuid` 6회와 `capset` 1회를 호출했다.
따라서 syscall은 수집됐지만 [기존 규칙](../base/falco/rules/peakorder-rules.yaml)의 `po_scope` 조건을 통과하지 못했다.

[Falco 0.45.2](https://github.com/falcosecurity/falco/blob/0.45.2/cmake/modules/falcosecurity-libs.cmake)가 사용하는
[libs 0.26.1](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/parsers.cpp)은 프로세스 생성·exec 이벤트에서 스레드의 cgroup 정보를 기록한다.
[Container Plugin 0.7.6](https://github.com/falcosecurity/plugins/blob/plugins/container/v0.7.6/plugins/container/src/caps/parse/parse.cpp#L260-L325)은 생성·exec·chroot 등에서 귀속을 계산한다.
`setuid`·`capset`에서는 [저장된 ID를 읽기](https://github.com/falcosecurity/plugins/blob/plugins/container/v0.7.6/plugins/container/src/caps/extract/extract.cpp#L560-L585) 때문에 외부에서 cgroup만 옮겨도 즉시 갱신되지는 않는다.
이 구간을 직접 보완하는 Falco 설정이나 공식 패치는 확인하지 못했다.

[runc 1.3.4](https://github.com/opencontainers/runc/blob/v1.3.4/libcontainer/process_linux.go#L281-L306)는 exec 자식을 만든 후 대상 cgroup으로 이동시킨다.
[1.4 계열의 변경](https://github.com/opencontainers/runc/blob/v1.4.3/CHANGELOG.md#L193-L195)은 cgroup v2에서 `clone3(CLONE_INTO_CGROUP)`로 처음부터 대상에 생성한다.
[실패 시 기존 경로로 재시도](https://github.com/opencontainers/runc/blob/v1.4.3/libcontainer/process_linux.go#L430-L455)할 수 있어 버전만으로 성공을 판정하지 않는다.

### 기존 감사 규칙으로 검증

동일 환경 안에서 실행 중인 `peakorder/rabbitmq-0`에 UID/GID 999로 `/bin/true`를 한 번씩 실행했다.
숫자는 Falco가 기록한 성공 요청 수다. 스레드 수에 따라 달라지며 실제 권한 상승 횟수를 뜻하지 않는다.

|환경과 runc|Falco PID|setuid|capset|주 스레드 관측|
|---|---:|---:|---:|---|
|Local 1.3.4|24742|5|0|주 스레드 누락|
|Local 1.4.3|24822|6|1|UID·Capability 모두 탐지|
|Local 1.4.5|27666|7|1|UID·Capability 모두 탐지|
|Dev W1 1.4.3 단발 실행 16:13:41|316574|7|1|UID 0과 999 요청 및 capset 탐지|

Dev 단발 실행에서 대상 cgroup에 대한 `CLONE_INTO_CGROUP` 사용 로그를 확인했다.
기존 `PeakOrder UID Change Request`와 `PeakOrder Capability Change Request`의 8건 모두 `evt.rawres=0`, `container.id=34aac12c253e`, `peakorder/rabbitmq-0`였다.
임시 바이너리를 제거한 뒤 기본 1.3.4에서 정규 Probe의 누락은 계속됐다.
Falco 규칙·차트·감사 범위와 RabbitMQ 설정은 변경하지 않았다.

### Dev W1 적용 및 정규 Probe 결과

16:16:49에 W1의 기존 containerd shim이 패키지 경로보다 먼저 검색하는 `/usr/local/sbin/runc`에
[공식 1.4.5 linux/amd64](https://github.com/opencontainers/runc/releases/tag/v1.4.5)를 설치했다.
1.4.3의 조기 cgroup 진입을 유지하면서 [1.4.4](https://github.com/opencontainers/runc/releases/tag/v1.4.4)와 1.4.5의 보안 수정을 포함한다.
릴리스 SHA-256과 해당 태그의 `runc.keyring`으로 분리 서명을 검증했다.
설치 파일은 root 소유, 모드 0755이며 SHA-256은 `22e59962a5735051866690cbc71ccfd529dbbd35d912078b4f3bc313435f1b41`이다.
패키지 파일을 교체하거나 containerd·Pod를 재시작하지 않았다.

- 62초간 W1에서 cgroup 10959의 syscall 종료를 bpftrace로 독립 관측했다. 16:17:03~16:18:03의 정규 Probe 6개 PID에서 `setuid` 42건, `capset` 6건이 모두 성공했다.
- 기존 규칙의 동일 PID 기록과 비교해 **48/48건 일치**했다. UID는 PID·TID·유형·결과별, TID가 출력되지 않는 capset은 PID·유형·결과별 건수를 대조했다. 전부 `/usr/local/sbin/runc`와 `34aac12c253e`, `peakorder/rabbitmq-0`에 귀속됐다.
- 적용 전후 W1 Pod 27개의 준비 상태·재시작 횟수·단계가 같았다. RabbitMQ는 Ready, 재시작 6회를 유지했다. 적용 직후 확인 구간에 W1 containerd 오류 로그와 Falco WARNING 이상은 0건이었다. 신규 Pod 생성·삭제와 장기 안정성은 검증하지 않았다.

### Dev W2 적용 및 통합 검증 준비

2026-12-22 16:25:33 KST에 W2에도 W1에서 검증한 동일한 linux/amd64 파일을 설치했다.
두 노드의 `/usr/local/sbin/runc`는 1.4.5 (커밋 `553be1d2`)이며 위 SHA-256과 일치했다.
W2의 기존 패키지 1.3.4는 그대로 두었다. 적용 전후 `/usr/bin/runc`와 `/usr/sbin/runc`의 해시가 같고 `dpkg -V runc`에서 차이가 없었다.

- W2의 기본 런타임은 runc이고 `BinaryName`은 비어 있었다. 기존 shim의 PATH에서 `/opt/containerd/bin`은 비어 있고 `/usr/local/sbin`이 패키지 경로보다 앞섰다.
- W2의 기존 web-frontend Pod에서 `kubectl exec`로 `/bin/true` 실행에 성공했다. 같은 구간의 `sched_process_exec`에서 부모가 `containerd-shim`인 PID 112135와 112154가 실제로 `/usr/local/sbin/runc`를 실행했다.
- W2 Pod 36개가 모두 Running·Ready였고 적용 전후 이름·준비 상태·재시작 횟수·단계가 같았다. containerd와 kubelet은 active였고 적용 직후 확인 구간에 containerd 오류 로그는 0건이었다. 서비스 재시작과 Pod 교체는 하지 않았다.
- Dev 노드 3대 모두 Ready, Falco 2/2, Sidekick 1/1, Menu와 웹 각각 2/2였다. 관련 Argo CD 애플리케이션 5개는 모두 Synced·Healthy였다. Dev CP에서 Gateway를 통한 `GET /`와 `GET /api/v1/menus`는 각각 HTTP 200이었다.
- RabbitMQ는 W1에서 1/1 Ready를 유지했다. W1 감사 검증은 앞선 결과를 사용했다. W2 재배치 후 두 감사 규칙의 탐지 확인은 통합 Dev 검증에 남겨 두었다.

### Dev 런타임 관리 및 원복

W1·W2에서 이 경로를 사용하는 모든 컨테이너의 이후 생성·exec·종료에 영향을 준다.
노드 로컬 파일은 Argo CD 동기화 대상에서 제외되며 Ubuntu 패키지 업데이트보다 우선한다.
Dev 별도 설치본의 보안 업데이트는 [#726](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/726) 담당자 이은제(@MyaNiss)가 관리한다.
runc 보안 공지 발표 시, Ubuntu runc 패키지 갱신 시, 통합 Dev 검증 전에 공식 공지와 패키지 수정 내역을 설치 버전과 대조해 갱신 필요성을 판단한다.
노드 재구축·교체 후에도 아래 절차로 실제 경로를 확인한다.

현재 W1·W2의 원복 기준은 위에서 검증한 1.4.5의 SHA-256이다. 바이너리를 갱신할 때는 이 문서의 원복 기준도 해당 워커에서 검증한 버전과 SHA-256으로 함께 갱신한다. 이전 설치 시점의 검증 기록은 보존한다.

1. 변경 전 대상 Dev 워커, 기존 바이너리와 패키지 버전·해시, shim PATH, containerd의 `BinaryName`, 노드와 Pod 상태를 기록한다. 기존 파일이나 심볼릭 링크가 예상과 다르면 덮어쓰지 않는다.
2. 승인된 릴리스의 아키텍처·SHA-256과 공식 키링을 통한 분리 서명을 확인한다. Local 검증 후 워커 한 대씩 적용한다. 이번에는 root 전용 임시 파일에 복사해 해시와 버전을 확인한 뒤 소유자 root:root, 모드 0755로 같은 디렉터리의 빈 대상 경로에 하드 링크를 만들고 임시 이름을 제거했다.
3. 각 워커에서 `/usr/local/sbin/runc --version`과 `sha256sum /usr/local/sbin/runc`를 대조한다. 기존 Pod의 무해한 exec와 해당 시점의 shim 자식 실행 경로를 확인하고 Pod 준비 상태·재시작 횟수·containerd 오류를 비교한다. 이상이 있으면 다음 노드 적용을 중단한다.
4. 원복 전에 대상 워커의 패키지 runc 무결성과 대체 경로를 확인한다. `/usr/local/sbin/runc`가 심볼릭 링크가 아닌 일반 파일이며 해당 워커의 원복 기준 SHA-256과 일치할 때만 해당 노드에서 `sudo rm -- /usr/local/sbin/runc`를 실행한다. 불일치하면 작업을 멈추고 변경 이력을 확인한다.
5. 새 셸에서 패키지 경로와 버전을 확인하고 3단계의 실제 실행 경로 및 워크로드 검사를 반복한다. 기존 1.3.4 경로로 복귀하면 감사 누락이 재발할 수 있으므로 해당 노드의 통합 검증 준비 상태를 재평가한다.

## 잔여 위험과 유지보수

- **통합 Dev 검증** — 시험 전에 노드별로 실제 실행되는 runc의 경로·버전·SHA-256을 기준 기록에 남긴다. 노드 장애·복구·Pod 재분산 각 구간에서 노드별 containerd 오류와 Pod 시작 실패 건수(0건 포함)를 기록한다. 발생 시 시각·대상 Pod·오류 메시지를 함께 남긴다. RabbitMQ가 W2로 재배치되면 UID·Capability 감사 규칙의 탐지 결과도 대조한다.
- **Prod 배포 전 확인** — Prod는 변경·검증하지 않았다. Dev의 노드 로컬 파일은 Argo CD로 Prod에 배포되지 않아 같은 감사 누락이 재현될 수 있다. Prod에 Falco를 배포하기 전에 노드별 runc 버전과 실제 실행 경로를 확인하고 Dev와 동일한 조치가 필요한지 결정한다.
- **실행 인자 교체** — Dev의 Strategic Merge 패치는 이름으로 Falco 컨테이너를 선택한 뒤 `args` 목록 전체를 교체한다. 향후 [Base](../base/falco/kustomization.yaml)에 인자가 추가되면 Dev에서 빠질 수 있다. Base 또는 차트 버전을 바꿀 때 두 렌더링의 전체 실행 인자를 비교하고, 필요한 인자와 순서를 Dev 패치에도 반영한다.

## GitOps 복구 절차

복구 계획이며 이번 검증 중 실행하지 않았다.

1. 장애 구간의 stdout, Loki, Pod별 카운터, Relay 상태와 적용 Revision을 보존한다. Discord 전달 경로에 한정된 문제라면 최신 main에서 #723의 Dev HTTP 활성화 패치만 되돌리는 PR을 작성한다.
2. 렌더링에서 HTTP 인자만 제거되고 규칙 체크섬·stdout·메트릭·보안 설정이 유지되는지 확인한다. 리뷰와 병합 후 승인된 시간에 `falco-dev`의 Diff를 확인하고 Prune 없이 수동 Sync한다.
3. Worker별 Ready 복구, HTTP 기본값 비활성 및 실행 인자 제거, stdout·Loki·Prometheus와 서비스 상태를 확인한다. 센서 교체 구간과 새 Pod 카운터를 별도로 기록한다. Sidekick, Relay, Secret 및 관측성 리소스는 유지한다.
4. 다른 구성의 장애는 해당 Application 소스만 마지막 정상 사양으로 Git에서 복원하고 같은 절차로 검토·반영한다. 공통 Namespace와 선행 리소스는 유지한다. 전달 경로 복구 후 HTTP 재활성화도 승인된 Git 변경으로 진행한다.
