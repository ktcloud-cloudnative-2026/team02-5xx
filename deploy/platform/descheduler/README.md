# Descheduler

## 목적
서비스 Pod를 노드 두 곳에 나눠 두면 노드 하나가 멈춰도 다른 노드의 Pod가 서비스를 계속한다(이중화).
그런데 노드가 멈추면 그 노드의 Pod가 남은 노드에 다시 뜨고, 노드가 복구된 뒤에도 쿠버네티스는 이미 떠 있는 Pod를 옮기지 않는다. 그래서 Pod가 한쪽 노드에 몰린 채로 남고, 그 노드까지 멈추면 서비스 전체가 멈춘다.
Descheduler는 노드 복구 뒤 몰린 Pod를 하나씩 내보내(Eviction) 스케줄러가 비어 있는 노드에 다시 띄우게 한다. 몰린 상태가 계속 남는 것을 막아 이중화를 유지한다.

## 범위
- dev 전용이다. dev는 서비스마다 Pod가 2개 이상이라 하나를 내보내도 남은 Pod가 서비스를 계속한다. prod는 서비스마다 Pod가 1개라, 내보내면 새 Pod가 뜰 때까지 서비스가 멈춘다.
- prod에는 values만 두고 Argo CD Application은 만들지 않는다. prod에 실수로 반영될 여지를 없애기 위해서다. prod가 필요해지면 따로 PR로 올린다.
- 대상은 `peakorder`와 `envoy-gateway-system`(Gateway Envoy Pod 2개, #695 분산 규칙) 네임스페이스다. Envoy는 모든 요청의 입구라 한 노드에 몰려 있으면 그 노드가 멈출 때 전체가 멈추므로 넣었다. Envoy는 `deploy/platform/gateway.yaml`의 `envoyPDB`(`minAvailable: 1`)로 1개 이상 유지된다. 그 밖의 시스템 구성 요소(kyverno, istio 등)는 건드리지 않는다.

## 설정
values: `deploy/platform/descheduler/values.yaml`

| 항목 | 값 | 이유 |
| --- | --- | --- |
| 차트 | descheduler 0.37.0 (이미지 v0.37.0) | |
| 실행 방식 | CronJob, 2분마다 | 한 번 돌고 끝나서 멈추기(suspend)가 쉽다 |
| 대상 | `peakorder`, `envoy-gateway-system` 네임스페이스 | 그 밖의 시스템 구성 요소는 건드리지 않는다 |
| 전략 | RemovePodsViolatingTopologySpreadConstraint | 노드 간 분산 규칙(Topology Spread)을 어긴 Pod만 내보낸다 |
| nodeFit | true | 옮겨 갈 노드가 없으면 내보내지 않는다(노드 장애 중에는 동작하지 않음) |
| 한 번에 내보내는 수 | 1개 | 같은 서비스 Pod 2개가 한꺼번에 빠지지 않게 천천히 나눈다 |

주의
- podProtections를 직접 쓰면 차트 기본값이 덮어써진다. 우리 서비스는 emptyDir을 써서 `PodsWithLocalStorage` 보호에 걸리므로, `defaultDisabled`에 꼭 넣는다(빠지면 하나도 내보내지 않는다).
- `PodsWithoutPDB` 보호는 넣지 않는다. v0.37.0 Local 시험에서 PDB가 있는 Pod까지 "PDB 없음"으로 걸러 전부 막았다. PDB는 Eviction API가 따로 지킨다.

## Local 검증 결과 (2026-12-16)
환경: Local kind worker 2대, main 최신(#695, #696 반영). 개인 overlay로 이중화(ha) 설정을 얹고, Local에는 HPA가 없어 백엔드 6개는 replicas 2로 맞췄다. 서비스 7개 모두 worker·worker2에 1개씩인 상태에서 시작했다.

| 시각 | 일 | 결과 |
| --- | --- | --- |
| 15:43 | worker2 정지(`docker stop`) | 15:44 NotReady, 약 15:49 Pod 7개가 worker에 새로 뜸(서비스마다 2개 모두 worker) |
| 15:49~16:36 | 장애 중(약 53분) | 디스케줄러는 계속 돌았지만 내보낸 Pod 0개. 옮길 노드가 없어 nodeFit에 걸림 |
| 16:36 | worker2 재시작(`docker start`) | 16:38 Ready |
| 17:02~17:14 | 재분산 | 2분마다 1개씩 내보내고 새 Pod가 worker2에 뜸. 12분 만에 서비스 7개 모두 worker·worker2 1개씩으로 복구 |
| 17:18 | 다 나뉜 뒤 | 내보낸 Pod 0개. 반복 Eviction 없음 |

- rabbitmq는 PVC 보호로 매번 제외됐다.
- 16:38 Ready 뒤 17:02까지 재분산이 늦어진 것은 위 "설정"의 주의 두 가지(podProtections) 때문이다. 고친 뒤 바로 시작됐다.
- 멈추기 확인(12-16 17:25): `--set suspend=true`로 upgrade하면 CronJob SUSPEND가 True가 된다.

재분산 중 k6 부하로 서비스 응답을 보는 것은 Local에서 하지 않고 dev에서 확인했다(아래 "dev 재분산 시험 결과").

## dev 설치 결과 (2026-12-23)
- 10:18 Argo CD `descheduler-dev` 수동 Sync, Synced·Healthy.
- 10:20·10:22·10:24 3회 실행 모두 Complete, eviction 0. 설치 전부터 서비스 7개와 Envoy가 w1·w2에 1개씩 나뉘어 있어 내보낼 Pod가 없었다.
- 설치 전(10:08)과 후(10:25) `peakorder`·`envoy-gateway-system` Pod 이름과 재시작 횟수가 같다.
- 노드 장애·복구 뒤 재분산은 아래 "dev 재분산 시험 결과"에 적었다.

## dev 재분산 시험 결과 (2026-12-23)
통합 검증(#734)에서 k6 부하를 넣은 채로 두 방향을 확인했다. 전체 기록은 #734 댓글에 있다.

성공 기준(#699): 노드 Ready 뒤 20분 안에 서비스 7개와 Envoy의 노드 간 Pod 수 차이 1개 이하, 그 뒤 eviction 3회 연속 0, 그동안 k6 실패 0건.

| 시험 | 재분산 | 그 뒤 eviction | k6 |
| --- | --- | --- | --- |
| w1 장애·복구 (w2에 몰림 → w1) | 15:57:05 w1 Ready, 16:00:14에 모두 1개씩(약 3분). eviction 2건(web-frontend, Envoy) | 16:02~16:16 8회 연속 0 | 복구 구간(15:59:50~16:27:52) 17,088건 실패 0 |
| w2 비운 뒤 복귀 (w1에 몰림 → w2) | 17:11:09 w2 uncordon, 17:11:11~17:24:02에 서비스 7개와 Envoy를 한 번씩 eviction 8건 | 17:26~17:30 3회 연속 0 | 8,545건 실패 0 |

- w1 장애 때 eviction이 2건뿐인 이유: 백엔드 6개의 새 Pod는 w2 메모리 부족으로 Pending이었다가 w1이 돌아오자 바로 w1에 떴다. 디스케줄러는 w2에 2개씩 떠 있던 web-frontend와 Envoy만 옮겼다.
- 장애 중에는 eviction이 0이었다.
- 두 번째 시험에서 w1보다 작은 w2로도 나뉘었고 반복 Eviction은 없었다.
- PDB: 서비스 7개의 허용 수가 0일 때 order Pod를 dry-run으로 내보내 보니 PDB 위반으로 거절됐다.

시험의 한계
- w1 장애 시험은 kubelet만 멈췄다. 전원이 꺼지는 실제 노드 장애와는 다를 수 있다.
- 첫 번째 시험은 w1 Ready 뒤 첫 eviction(15:58:02) 전에 주문 3건이 503으로 실패했다(15:57:16~15:57:36). RabbitMQ 재기동 중 order가 주문을 거부한 것으로, 재분산 때문은 아니다. k6 실패 0건은 재분산이 시작된 뒤를 기준으로 본 것이다.
- 부하가 없던 시간: 첫 번째 시험은 k6를 바꾸던 15:59:06~15:59:50, 두 번째 시험은 첫 eviction(17:11:11) 직후까지(k6 시작 17:11:17)와 k6가 끝난 17:25:18 뒤다. 두 번째 시험의 3회 연속 0은 부하 없이 확인했다.
- PDB 거절은 dry-run으로만 확인했다.

## 멈추는 방법

디스케줄러는 CronJob이라 지우지 않고 일시 정지(suspend)할 수 있다. 기본값은 `suspend: false`(켜짐)다.
CronJob 이름은 dev가 `descheduler-dev`(Argo CD Application 이름을 따름), Local은 `descheduler`다. 아래 명령은 dev 기준이고, Local은 이름만 바꾼다.

급할 때(바로 멈춤)
```sh
kubectl -n kube-system patch cronjob descheduler-dev -p '{"spec":{"suspend":true}}'
```
- Argo CD로 관리하는 환경에서는 Sync 때 Git 값(켜짐)으로 되돌아간다. 오래 멈출 거면 아래처럼 Git에 올린다.

평소(오래 멈춤)
- values.yaml에 `suspend: true`를 넣어 PR로 반영한다.
- Local(Helm 직접 설치)은 upgrade로 바꾼다.
```sh
helm upgrade descheduler descheduler/descheduler -n kube-system -f deploy/platform/descheduler/values.yaml --set suspend=true
```

다시 켜기
- Git의 `suspend: true`를 되돌리거나, Local은 `--set suspend=true`를 빼고 같은 명령으로 upgrade한다.
- `--reuse-values`를 붙이면 지난번 값(`suspend=true`)이 그대로 남아 켜지지 않는다.

확인
```sh
kubectl -n kube-system get cronjob descheduler-dev
```
SUSPEND가 True면 멈춘 상태, False면 켜진 상태다. 멈춰도 이미 실행 중인 Job은 끝까지 돈다(최대 한 번).

## 멈춰야 하는 경우
아래 상황에서는 시작 전에 멈추고(suspend), 끝나면 다시 켠다. 멈추고 켠 사람이 팀에 알린다.

| 상황 | 이유 | 할 일 |
| --- | --- | --- |
| k6 부하 시험·장애 시험 중 | 시험 중에 Pod를 내보내면 시험 결과에 디스케줄러 영향이 섞인다 | 시험 전에 멈추고 끝난 뒤 켠다. 디스케줄러의 재분산을 확인하는 시험(#699)은 켜 둔 채로 한다 |
| Kyverno 또는 istiod webhook 이상 | 실패 정책이 Fail이라(Kyverno #704, istiod 사이드카 주입) 응답하지 못하면 새 Pod 생성이 거부된다. 디스케줄러가 Pod를 내보내면 새 Pod가 뜨지 못해 그 서비스는 Pod 1개로 버틴다 | 바로 멈춘다. `FailedCreate` 이벤트(`failed calling webhook`)가 보이면 멈춤 대상이다 |
| 노드가 한꺼번에 재시작된 직후(예: dev VM 아침 재시작) | 복구 뒤 몇십 분 동안 2분마다 Pod를 1개씩 내보낸다. 정상 동작이지만 그동안 Pod 교체가 계속 일어난다 | 멈출 필요는 없다. 그 시간에 다른 dev 작업을 하면 재분산 중인지 먼저 확인한다 |
| 메시 정책 반영·확인 중(`mesh-policies-dev` Sync 전후) | 메시 인가 확인은 sidecar 카운터(rbac.denied 등)의 Pod별 전후 차이로 보는데, Pod가 바뀌면 카운터가 0부터 다시 쌓여 비교가 안 된다 | 시작 전에 멈추고, 확인이 끝나면 켠다 |
| EnvoyProxy·`gateway.yaml` 적용 중 | 적용 때문에 Envoy가 재시작됐는지 Pod 이름을 전후로 비교해 확인하는데, 디스케줄러가 같은 Pod를 내보내면 원인을 구분할 수 없다 | 적용 전에 멈추고, Pod 이름 비교가 끝나면 켠다 |

## 한계

| 한계 | 내용 | 대응 |
| --- | --- | --- |
| 같은 노드로 되돌아가 반복될 수 있음 | 내보낸 Pod가 다시 몰린 노드에 뜨면 다음 실행에서 또 내보낸다 | nodeFit true, 한 번에 1개로 줄였다. Local과 dev 시험 모두 다 나뉜 뒤 반복 Eviction이 없었다 |
| prod에는 쓸 수 없음 | prod는 서비스마다 Pod가 1개라 내보내면 새 Pod가 뜰 때까지 서비스가 멈춘다 | dev 전용으로 둔다(위 "범위") |
| 내보낸 Pod가 Error로 끝남 | 종료되는 Pod가 Completed가 아니라 Error 상태로 남는 현상이 있다(디스케줄러가 아닌 일반 종료에서도 보임) | 원인 확인 전이다. 서비스 동작에는 영향이 없었다. 후속 과제로 본다 |
| 노드 장애 중에는 동작하지 않음 | 옮길 노드가 없으면 내보내지 않는다(nodeFit). 장애 동안의 쏠림은 이중화와 PDB가 버틴다 | 의도한 동작이다 |
| 분산만 맞춘다 | 노드 간 Pod 개수(Topology Spread)만 보고, CPU·메모리 사용량 차이는 보지 않는다 | 필요하면 다른 전략을 따로 검토한다 |
| 검증 범위 | dev에서 노드 장애·복구 뒤 재분산(Envoy 포함)과 재분산 중 서비스 응답(k6)을 확인했다. 노드 장애는 kubelet 정지로 만들었고, 노드 전원이 꺼지는 경우는 확인하지 않았다 | 결과는 위 "dev 재분산 시험 결과"에 있다 |
| dev 반복 Eviction 가능성 | dev는 w1·w2 크기가 달라(#708), 분산 규칙이 권고(ScheduleAnyway)인 Pod는 내보낸 뒤 다시 w1에 떠서 2분마다 또 내보내질 수 있다. 12/23 시험에서는 나타나지 않았지만, 노드 자원 상황이 바뀌면 생길 수 있다 | 재분산 뒤에도 디스케줄러 로그의 eviction 수가 0으로 멈추지 않으면 suspend로 멈추고 원인을 확인한다 |

## 권한

Local에서 차트가 만든 ClusterRole `descheduler`를 확인했다(2026-12-18, 차트 0.37.0).

| 리소스 | 동작 | 용도 |
| --- | --- | --- |
| pods, nodes, namespaces, persistentvolumeclaims, poddisruptionbudgets, priorityclasses | get, watch, list | 상태 조회(판단용) |
| pods/eviction | create | Pod 내보내기 요청 |
| events | create, update | 내보낸 기록 남기기 |

- `pods`에 delete 권한이 없다. Pod를 직접 지우지 않고 Eviction API로만 내보낸다. Eviction API는 PDB(#696, maxUnavailable 1)를 지키므로, PDB가 막으면 내보내지 않는다.
- Secret, ConfigMap, Deployment 등 다른 리소스 권한은 없다.
- 한계: ClusterRole이라 권한상으로는 모든 네임스페이스의 Pod를 내보낼 수 있다. `peakorder`와 `envoy-gateway-system`만 대상으로 하는 것은 values 설정(namespaces include)이고, 권한으로 막는 것은 아니다. 범위를 권한으로도 줄이려면 차트 기본 RBAC을 끄고 직접 만들어야 해서 이번에는 하지 않는다.
