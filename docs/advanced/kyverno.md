# Kyverno 배포 정책 (#570)

계획서 요구사항 "승인되지 않은 이미지 및 정책 위반 배포 제한"을 Kyverno로 적용한다. 진행 순서는 **Local kind 검증 → 검토 → Dev 반영 → Prod 수동 Sync**이며, Local 검증(#570)을 마쳤고, Dev·Prod 배포 구성(Argo CD AppProject·Application)은 #590에서 추가했다.

## 구성

| 항목 | 위치 | 내용 |
| --- | --- | --- |
| 공통 values | `deploy/platform/kyverno/values.yaml` | 차트 3.10.0(v1.20.0), admission 2개(노드마다 1개)·나머지 컨트롤러 각 1개, webhook 실패 정책 Fail(2단계, #703) |
| 정책 base | `deploy/platform/base/kyverno-policies/` | 아래 3개. 대상은 `peakorder` Pod, Deployment·StatefulSet 규칙 자동 생성 |
| Local | `deploy/platform/local/kyverno-policies/`, `deploy/local/README.md` | Helm 직접 설치 + Kustomize 정책 적용. 직접 빌드 이미지 `peakorder/*` 허용 추가 |

Kyverno 1.20부터 `ClusterPolicy` 등 기존 API는 실행되지 않으므로 `policies.kyverno.io/v1`(CEL)로 작성했다.

| 정책 | 종류 | 검사 |
| --- | --- | --- |
| `restrict-image-registries` | ValidatingPolicy | 팀 GHCR, RabbitMQ `4.3.7-management`, Istio sidecar `proxyv2:1.31.5`(#510)만 허용. 정책은 `peakorder`에만 적용되므로 istio-system 구성요소(install-cni·pilot)는 목록에 두지 않는다(#713) |
| `disallow-latest-tag` | ValidatingPolicy | `latest` 또는 태그 없는 이미지 금지(digest 지정은 허용) |
| `verify-image-signatures` | ImageValidatingPolicy | 팀 GHCR 이미지만 대상으로 `pr-ci.yml@refs/heads/main` cosign keyless 서명 확인(#543). 팀 GHCR 이미지가 없는 Pod(RabbitMQ, Istio 구성요소, Local 직접 빌드 이미지)는 평가하지 않음 |

모두 `validationActions: [Deny]`다. 위반하면 Pod·Deployment·StatefulSet 생성과 변경이 거부된다. prod만 서명 이미지 승격 전까지 overlay에서 `[Audit, Warn]`(경고와 PolicyReport만)이다. 아래 [Enforce(Deny) 전환](#enforcedeny-전환)을 본다.

Istio 허용 정리(#713, Local 2026-12-18 `--dry-run=server`): `install-cni`·`pilot`을 뺀 뒤 `proxyv2:1.31.5`·RabbitMQ·팀 GHCR 이미지는 통과하고, `install-cni:1.31.5`·`pilot:1.31.5`·`nginx:1.27`은 `restrict-image-registries`로 거부됐다. dev `peakorder`가 쓰는 Istio 이미지는 `proxyv2`뿐이다(12-18 조회, sidecar·init 28개). dev 반영(`kyverno-policies-dev` 수동 Sync) 전후로 기존 Pod의 background 평가 실패 수를 비교해 같으면 정상으로 본다.

```sh
kubectl -n peakorder get policyreport -o jsonpath='{range .items[*]}{.summary.fail}{" "}{end}'
```

## Local 검증 결과 (2026-12-09)

환경: 팀 Local 구성(`deploy/local/kind-config.yaml`, kind v0.33.0, Kubernetes v1.37.0, Calico v3.33.0, Envoy Gateway v1.9.3, namespace PSA restricted, RabbitMQ, 앱 7개 `deploy/local/apps`). PostgreSQL과 앱 Secret은 구성하지 않아 앱은 기동 전 단계이며, 정책 판정(admission·background)만 확인했다.

| 확인 항목 | 결과 |
| --- | --- |
| Helm 설치(hook 포함) | 컨트롤러 4개 Running, 정책 3개 READY |
| Local 매니페스트(앱 7개·RabbitMQ) | 허용 목록·latest 정책 모두 통과 |
| 서명 정책: #543 이전 이미지(앱 7개) | FAIL "no signatures found"(예상) |
| 서명 정책: #543 이후 main `eed8008` 서명 이미지(auth) | 정책 3개 모두 PASS. cosign v3 서명을 Kyverno 1.20이 검증 |
| 자원 실사용 | 컨트롤러 4개 합계 CPU 약 16m, 메모리 약 190Mi (리뷰어 macOS ARM64 설치 직후 측정: 약 70m, 210Mi) |
| 리뷰 반영 후 재검증 | 직접 빌드 이미지(`peakorder/web-frontend`)·RabbitMQ는 서명 정책 결과 없음, 허용 목록 통과. 서명 이미지(auth)는 3개 모두 PASS |
| 제거 | `helm uninstall` 후 CRD 5개·`kyverno` namespace가 남음. 완전 제거 후 webhook·CRD·ClusterRole 0개, 재설치 정상 |

같은 날 별도 kind 시험에서 `nginx:latest`·`busybox`(태그 없음) Pod가 경고 2건과 함께 생성되고, admission controller가 0개일 때도 Pod 생성이 막히지 않는 것(Ignore)을 확인했다.

## Dev·Prod 배포 구성 (#590)

| 항목 | 위치 | 내용 |
| --- | --- | --- |
| 허용 | `deploy/argocd/{dev,prod}/platform-project.yaml` | Kyverno 차트 저장소, `kyverno` namespace, CRD `*.kyverno.io`·`*.wgpolicyk8s.io`, `ValidatingPolicy`·`ImageValidatingPolicy`, hook `Job` |
| 엔진 | `deploy/argocd/{dev,prod}/kyverno.yaml` | `kyverno-<환경>`: 차트 3.10.0 + 공통 values. 수동 Sync, `CreateNamespace`, `ServerSideApply` |
| 정책 | `deploy/argocd/{dev,prod}/kyverno-policies.yaml` | `kyverno-policies-<환경>`: `deploy/platform/<환경>/kyverno-policies` → base 그대로 |

- **반영 순서(병합 후)**: AppProject 적용 → Application 2개 등록 → `kyverno-<환경>` Sync → `kyverno-policies-<환경>` Sync. dev는 장애 시험 일정과 조율한다. prod는 dev 확인 후 같은 순서로 수동 Sync한다.
- **Sync는 Argo CD UI·CLI로 한다.** Application의 `syncOptions`는 UI·CLI의 Sync 요청에 채워진다. Application 리소스에 operation을 직접 넣으면 `ServerSideApply`가 빠지고, CRD가 annotation 크기 제한(262144 bytes)에 걸려 실패한다(Local 확인).
- **aggregated ClusterRole**(`kyverno:admission-controller` 등 4개)의 `rules`는 Kubernetes가 채운다. Argo CD v3.6.1 기본값이 이 차이를 무시해 `ignoreDifferences`를 두지 않았다. Local에서 확인했고, dev `argocd-cm`도 같은 기본값이다(`resource.compareoptions` 미설정).
- **helm hook**: `pre-install`·`pre-upgrade` Job은 PreSync, `post-upgrade` Job은 PostSync로 실행된다. `post-upgrade`인 migration Job은 #740에서 껐다(아래 [migration Job](#migration-job-740)). helm test Pod 5개는 Argo CD가 만들지 않는다.
- **Local 검증(2026-12-09)**: Local kind의 Argo CD v3.6.1에 `platform-dev`와 dev Application 2개를 적용했다(소스는 작업 브랜치). Helm으로 설치했던 Kyverno는 먼저 제거했다. 결과는 다음과 같다.
  - 두 Application 모두 Synced·Healthy. PreSync·PostSync Job 모두 Succeeded
  - 정책 3개 READY
  - PolicyReport: 레지스트리·latest는 Local GHCR 이미지 모두 pass. 서명 검증은 7개 Deployment 모두 fail로, Local 이미지 태그가 #543 이전 서명 없는 이미지이기 때문이다.
  - prod AppProject·Application은 server dry-run으로 형식만 확인했다.
- 반영 후 dev PolicyReport 위반 수를 기준선에 기록한다.

### dev 반영 결과 (2026-12-09 반영, 12-10 측정)

- 정책 결과: [b-baseline 4-2](b-baseline.md#4-2-배포-정책-local-검증-570). 허용 목록·latest 위반 0, 서명 검증 fail 2(#543 이전 이미지인 auth·web-frontend)
- 컨트롤러 자원(12-10, 노드 재부팅으로 재시작된 지 약 30분 뒤 `kubectl top`):

| 컨트롤러 | CPU | 메모리 | 요청 / 한도 |
| --- | --- | --- | --- |
| admission | 5m | 143Mi | 128Mi / 384Mi |
| background | 3m | 99Mi | 64Mi / 128Mi |
| cleanup | 2m | 92Mi | 64Mi / 128Mi |
| reports | 11m | 88Mi | 64Mi / 128Mi |

- background·cleanup·reports는 차트 기본 한도(128Mi)의 70~77%를 쓴다. admission은 요청보다 많이 쓴다. Enforce 전환(admission 이중화)과 함께 공통 values의 요청·한도를 다시 정한다. 반영 직후(12-09)에는 reports가 첫 검사로 CPU 216m를 썼다.

### admission controller 이중화 (#613)

Enforce 전환 공통 조건을 먼저 갖춘다. 정책은 Audit·Warn 그대로다.

| 항목 | 이전 | #613 |
| --- | --- | --- |
| admission controller | 1개 | 2개, 노드별 분산(`topologySpreadConstraints` hostname, ScheduleAnyway), PDB `minAvailable: 1` |
| admission 메모리 요청 / 한도 | 128Mi / 384Mi | 192Mi / 384Mi |
| background·cleanup·reports 메모리 요청 / 한도 | 64Mi / 128Mi | 128Mi / 256Mi (replica 1 유지, leader election) |

- worker가 2대라 admission은 2개로 했다. 3개면 한 노드에 2개가 몰린다.
- Local 시험(2026-12-10, kind worker 2대). 0.5초 간격으로 latest 태그 Deployment를 `--dry-run=server`로 만들어, Warn 응답이 왔는지(검사가 실행됐는지) 셌다.

| 시험 | admission 1개 | admission 2개 |
| --- | --- | --- |
| admission Pod 1개 삭제 | 60회 중 24회 검사 없이 통과(약 20초 동안) | 60회 모두 검사 |
| worker 1대 정지(`docker stop`) | — | 120회 모두 검사. 응답 중앙값 217ms, 최대 506ms |

- 실패 정책을 Ignore로 강제하고 있어, 1개일 때 검사가 빠진 요청은 거부되지 않고 그냥 통과했다. Enforce 뒤라면 이 동안 서명 없는 이미지도 배포될 수 있었다.
- 확인하지 못한 것: kind의 `docker stop`은 멈춘 Pod 주소로의 연결이 바로 실패한다. 실제 VM이 꺼지면 연결이 시간 초과(webhook 기본 10초)까지 기다릴 수 있다. dev 노드 장애 시험에서 같은 방식으로 다시 잰다.
- Local 실사용(2026-12-14, Windows x86_64, kind worker 2대, 정책 Audit·Warn): 컨트롤러 5개 합계 CPU 약 21~28m, 메모리 약 510Mi(admission 2개 약 113~133Mi씩, background 약 81Mi, cleanup 약 80Mi, reports 약 102Mi). 요청량은 CPU 500m, 메모리 768Mi다.
- dev 요청 증가: CPU +100m, 메모리 약 +450Mi.
- dev 노드 메모리(2026-12-15 조회, requests 기준)
  - worker 2대의 요청 합계는 9,682Mi(w1 3,826Mi, w2 5,856Mi)다. 이중화(#642) 반영으로 늘었다.
  - 이 합계는 worker 1대의 할당 가능 메모리(약 7,774Mi)를 이미 넘는다. Kyverno 반영 후에는 약 10,130Mi다.
  - 그래서 worker 1대가 멈추면 일부 Pod는 남은 노드에 자리가 없어 Pending이 된다. 12-15 w1 시험에서는 3개였다.
  - 12-10 기준 계산(합계 6,226Mi, 1대 안에 들어간다)은 이중화 전 값이라 더 이상 맞지 않는다.
- worker 1대 장애 때 Kyverno에 미치는 영향
  - 남은 노드의 admission은 이미 실행 중이어서 새 자리가 필요 없고, 계속 검사한다.
  - 멈춘 노드의 admission을 대신할 Pod는 anti-affinity 때문에 Pending으로 남는다. 의도한 동작이고, 메모리를 차지하지 않는다.
  - background·cleanup·reports가 멈춘 노드에 있었고 남은 노드에 자리가 없으면, 보고서와 정리 작업만 늦어진다. 배포 검사(admission)에는 영향이 없다.
  - 노드 1대로 전체 Pod를 받을 용량을 맞추는 일은 이중화 용량 문제로, 이 문서에서는 다루지 않는다.

### migration Job (#740)

차트의 `kyverno-migrate-resources` Job은 Kyverno를 업그레이드할 때 저장된 정책 데이터를 새 버전 형식으로 바꾼다. 공통 values에서 껐다(`crds.migration.enabled: false`).

**끈 이유**

- Argo CD는 이 hook을 PostSync로 다루어, 차트 버전이 그대로인 Sync에서도 매번 실행한다.
- dev에서 2026-12-21 16:02:38에 만든 Job을 Argo CD가 1초 뒤 성공으로 기록하고, Job이 쓰는 ServiceAccount·ClusterRole·ClusterRoleBinding을 지웠다. Job은 `serviceaccount "kyverno-migrate-resources" not found`로 Pod를 만들지 못하고 재시도를 반복했다.
- 이전 Sync에서 성공한 같은 이름의 Job을 새 Job의 상태로 본 것으로 추정한다. 차트는 ServiceAccount 등에만 성공 뒤 삭제를 지정하고 Job에는 지정하지 않아, 성공한 Job이 다음 Sync까지 남는다. Local에서 같은 조건으로 1번 Sync했을 때는 재현되지 않았다.
- 정책 동작에는 영향이 없었다. dev의 Kyverno CRD는 저장 버전(`status.storedVersions`)이 모두 1개라 바꿀 데이터가 없다.

**Local 확인 (2026-12-24, Argo CD v3.6.1)**

| 확인 | 결과 |
| --- | --- |
| 렌더 비교(차트 3.10.0, main values와 비교) | migration의 ServiceAccount·ClusterRole·ClusterRoleBinding·Job 4개만 빠짐. 추가된 것 없음 |
| Job을 끈 설정으로 Sync | Succeeded, Synced·Healthy. migration 리소스를 만들지 않음 |
| Sync 전후 비교 | Kyverno Pod 5개의 UID·재시작 횟수, 정책 3개, validating webhook 목록 같음 |
| 남은 Job 삭제 | `argocd.argoproj.io/hook-finalizer`가 있으면 20초 넘게 삭제 대기에 머문다. finalizer를 비우면 바로 지워지고 다시 생기지 않는다 |

**dev에 남은 Job 정리 (병합 후)**

hook은 Sync 상태 비교에 들어가지 않아, 설정만 바꿔서는 남은 Job이 지워지지 않는다. Job만 지우면 되고 `kyverno-dev` Sync는 필요 없다.

```sh
kubectl -n kyverno delete job kyverno-migrate-resources --wait=false
# 삭제 대기에 머물면 Argo CD hook finalizer를 비운다
kubectl -n kyverno patch job kyverno-migrate-resources --type merge -p '{"metadata":{"finalizers":null}}'
# 확인: Job 없음, Kyverno Pod 5개 Running, 정책 3개 READY
kubectl -n kyverno get job,pods
kubectl get vpol,ivpol
```

**Kyverno 차트 버전을 올릴 때**

1. 버전을 올리는 PR에서 `crds.migration.enabled: true`로 바꾼다.
2. Sync 전에 남아 있는 `kyverno-migrate-resources` Job이 없는지 확인한다. 있으면 위 방법으로 지운다.
3. Sync 뒤 Job이 `Complete`인지 확인한다. Argo CD의 성공 표시만으로 판단하지 않는다.
4. 확인한 뒤 Job을 지우고, 다시 `false`로 되돌리는 PR을 올린다.

## Enforce(Deny) 전환

### 전환 조건과 상태 (2026-12-15)

| 정책 | 조건 | 상태 |
| --- | --- | --- |
| 레지스트리·latest | Dev·Prod PolicyReport 위반 0건 | dev 0건(12-15 #618 Sync 후 PolicyReport 67건 모두 pass). prod는 Kyverno 반영 전 |
| 서명 검증 | 서비스 7개 모두 #543 이후 서명 이미지로 교체(dev 태그 PR, prod는 #553 승격 PR) 후, 팀 GHCR 이미지를 쓰는 Deployment 7개 각각의 `verify-image-signatures` 결과가 pass인지 확인. pass 건수 합계로 판단하지 않는다 | dev 7개 각각 pass. prod 이미지 7개는 #543 이전이라 Local 시험에서 모두 거부 |
| 공통 | admission controller 2개와 PDB(#613) | values 반영(#618). dev는 12-15 Sync 완료(admission 2개, PDB). 노드 분리(required anti-affinity)는 #688로 12-16 dev 반영 |

그래서 Local·dev는 Deny로 바꾸고, prod는 `deploy/platform/prod/kyverno-policies` overlay에서 `[Audit, Warn]`으로 되돌려 둔다(임시 예외). 서명 이미지로 승격하고 prod PolicyReport 위반 0건을 확인한 PR에서 이 patch를 지운다.

### 결정

| 항목 | 결정 | 이유 |
| --- | --- | --- |
| webhook 실패 정책 | Fail(`forceFailurePolicyIgnore` 끔). 1단계(#688)가 아니라 2단계(#703)에서 켠다 | Ignore면 Kyverno가 응답하지 못하는 동안 서명 없는 이미지도 검사 없이 통과한다 |
| admission 배치 | 서로 다른 노드 강제(required anti-affinity), 롤아웃 1개씩(maxSurge 0, maxUnavailable 1) | 노드 분산을 선호만 하면(ScheduleAnyway) 노드 장애 뒤 2개가 한 노드에 모이고, 그 노드가 다시 멈추면 약 6분 동안 검사가 멈춘다 |

- Fail은 공통 values라 prod에도 적용된다. prod 정책이 Audit·Warn이어도 Kyverno가 응답하지 못하면 peakorder의 Pod와 Deployment·StatefulSet 생성·수정이 거부된다. prod에 반영하기 전에 따로 확인한다.

### 두 단계로 나누는 이유

| 단계 | 바꾸는 것 | 실패 정책 |
| --- | --- | --- |
| 1단계(#688, 12-16 dev 반영) | 정책 Deny, admission 노드 분리(required anti-affinity), 1개씩 교체 | Ignore 그대로 |
| 2단계(#703, 12-21 dev 반영) | 실패 정책 Fail | Fail |

- 한 번의 `kyverno-dev` Sync로 둘을 같이 바꾸면, admission이 서로 다른 노드에 있는지 확인하기 전에 Fail이 켜진다. 노드 장애 시험(아래)에서 보듯 admission이 한 노드에 모인 채 Fail이면 복구 배포가 막힌다.
- 나누면 문제가 생겼을 때 배치 때문인지 Fail 때문인지 구분할 수 있고, 되돌릴 때도 Fail을 먼저 끈 뒤 배치를 되돌리면 된다.
- Fail일 때 Kyverno가 응답하지 못하는 경우의 비상 해제는 1단계(#688)에서 Local로 시험해 정했다(아래 "비상 해제"). 2단계(#703)에서는 Fail 환경에서 전체 복구를 다시 시험하고 dev 중단·복구 조건을 정했다(아래 "2단계").
- worker가 2대라, 노드 1대를 비우거나(drain) 장애가 난 동안 admission은 1개다. PDB `minAvailable: 1`과 맞는다. 대체 Pod는 노드가 돌아올 때까지 Pending이다.
- 정책 대상은 `peakorder` namespace뿐이다. kube-system·kyverno·monitoring 등은 Kyverno 상태와 관계없이 막히지 않는다.

### Local 시험 (2026-12-15)

환경: 개인 Local kind(worker 2대, v1.37.0), Kyverno 1.20.0(#618 values), Istio 1.31.5. main 정책 3개를 이름·대상 namespace만 바꿔 Deny로 적용했다(기존 정책과 `peakorder`는 그대로). 끝난 뒤 모두 지우고 Kyverno 설정을 되돌렸다.

| 확인 | 결과 |
| --- | --- |
| 팀 GHCR 서명 이미지(main 기준 dev 태그 7개) | 7개 모두 허용 |
| 팀 GHCR 서명 없는 이미지, prod 현재 태그 7개 | 모두 거부(`verify-image-signatures`) |
| `nginx:1.27`, 비슷한 이름(`.../team02-5xx-evil/...`), initContainer `busybox:1.36` | 거부(`restrict-image-registries`) |
| 팀 GHCR `:latest`, 태그 없는 `busybox` | 거부(`disallow-latest-tag`) |
| `rabbitmq:4.3.7-management`, Istio sidecar 주입 Pod | 허용 |
| 서명 없는 이미지의 Deployment | Deployment 생성 단계에서 거부 |
| 서명 검증 응답 시간 | 4~8초(GHCR·Rekor 조회). webhook 제한 시간 15초 |
| 1·2단계 설정 전체(Fail, admission 배치, Local overlay Deny)를 `peakorder`에 적용 | admission 2개가 worker마다 1개, webhook 모두 Fail. web-frontend·RabbitMQ·auth 재시작 Pod 생성 허용 |

worker 1대를 `docker pause`로 멈추고(실제 VM 정지와 비슷) 서명 없는 이미지를 반복해 넣었다.

| 상황 | Ignore | Fail |
| --- | --- | --- |
| admission 2개가 다른 노드, 70초 정지 | 1회 검사 없이 통과, 이후 거부 | 2회 webhook 실패로 거부(16초·10초 대기), 이후 거부. 통과 0회 |
| admission 2개가 한 노드, 그 노드 7분 30초 정지 | 약 6분(Pod 축출 후 다른 노드에 다시 뜰 때까지) 검사 없이 통과 | (같은 시간 peakorder Pod 생성 전부 거부) |
| admission을 0개로 줄임 | 통과 | 통과. Kyverno가 종료하면서 webhook 설정을 지운다 |

admission 배치 방식별로 worker 1대를 7분 30초 멈췄다(Pod 축출 포함).

| 배치 | 롤아웃 | 노드 장애 중 | 노드 복구 뒤 |
| --- | --- | --- | --- |
| ScheduleAnyway(#613) | 정상 | 대체 Pod가 남은 노드에 뜸 | 2개가 한 노드 |
| DoNotSchedule | 멈춤(taint 있는 control-plane이 빈 노드로 계산됨) | — | — |
| DoNotSchedule + `nodeTaintsPolicy: Honor` | 정상 | 대체 Pod가 남은 노드에 뜸 | 2개가 한 노드 |
| required anti-affinity + 1개씩 롤아웃 | 정상, 재시작해도 분산 유지 | 대체 Pod Pending, 남은 1개로 검사 계속 | 노드마다 1개 |

- 노드가 멈춘 직후 약 20초는 배치와 관계없이 첫 요청이 늦거나(Fail은 거부) 검사 없이 통과했다(Ignore). 멈춘 Pod가 아직 Service 대상에 남아 있는 동안이다.
- required anti-affinity에서 원래 설정으로 되돌릴 때도 롤아웃이 멈췄다(기존 Pod의 required 규칙). 되돌릴 때도 1개씩 롤아웃이 필요하다.

### dev 노드 장애 시험 (2026-12-15, 이중화 시험 #642와 함께)

dev worker w1의 kubelet을 멈췄다(VM은 켜 둠). 이때 dev Kyverno는 #618 반영 전이라 admission 1개였고, w1에 있었다. 정책은 Audit·Warn, 실패 정책 Ignore였다.

| 시각 | 내용 |
| --- | --- |
| 12:19:22 직전 | w1 kubelet 정지 |
| 12:21:24 | w1 NotReady |
| 12:25:14 | Pod 축출. 새 admission Pod가 w2에 생성, 백엔드 새 Pod도 생성 |
| 12:26:15 | 새 admission Ready(생성 후 약 61초) |
| 축출 후 약 30초 | 백엔드 새 Pod Ready |

- NotReady부터 새 admission Ready까지 약 5분 동안 응답할 admission이 없었다(추정: 이 시험에서 Kyverno 응답을 직접 재지는 않았다). 백엔드 새 Pod는 이 구간에 만들어져 검사 없이 통과했을 것이다.
- 같은 상황에서 admission 1개와 Fail이었다면 백엔드 새 Pod 생성이 거부돼 복구가 늦어진다. 그래서 Fail은 admission 2개를 서로 다른 노드에 둔 뒤에 켠다(1단계 → 2단계).
- kubelet만 멈추면 w1의 컨테이너는 계속 실행돼 NotReady 전까지 요청에 응답한다. VM 전원이 꺼져 멈춘 Pod로 간 요청이 시간 초과까지 기다리는 경우는 이 시험으로 확인되지 않았다.

### #618 dev Sync (2026-12-15)

#688보다 먼저 main의 #618(admission 2개, PDB, 자원 재설정)을 dev에 Sync했다. 정책은 Audit·Warn, 실패 정책은 Ignore 그대로다.

- 14:29:11~14:30:42(KST). Argo CD `kyverno-dev` Synced/Healthy.
- admission 2개 Running. w1·w2에 하나씩 있지만 ScheduleAnyway라 우연히 나뉜 것이다.
- PDB 최소 1개(허용 중단 1). 요청량은 admission 192Mi, background·cleanup·reports 128Mi다.
- `peakorder` Pod 재시작 없음. PolicyReport 67건 모두 pass, 위반 0건.
- worker 메모리 요청: w1 6,392Mi, w2 3,738Mi(합계 10,130Mi, 예상과 같음).

### dev 반영 순서 (병합 후)

dev 부하·장애 시험 일정과 조율하고, 각 단계 전에 담당자 확인을 받는다. 두 Application 모두 수동 Sync라 병합만으로는 dev가 바뀌지 않는다.

1. `kyverno-dev` Sync. Sync 전에 worker별 메모리 requests와 Pending Pod가 없는지 보고 기록한다. VM을 다시 켜면 Pod가 다시 배치돼 노드별 값이 바뀐다(12-16 09:02 재시작 뒤 w1 4,536Mi, w2 5,722Mi로 12-15 값과 다름). 교체 때 새 admission(192Mi)은 기존 admission이 빠진 노드에 들어간다. admission 개수와 요청량은 #618 Sync(위)에서 이미 바뀌었다. 이번 Sync는 배치 규칙(anti-affinity)과 교체 방식만 바꾸고, admission은 한 번에 1개씩 교체된다. 실패 정책은 Ignore 그대로다. Sync한 뒤에는 admission 2개가 서로 다른 worker에서 Running인지, webhook 실패 정책이 Ignore인지 확인한다. 새 admission이 5분 넘게 Pending이면 다음 단계로 넘어가지 않고 원인을 본다. 그동안에도 남은 admission 1개가 검사하고, Ignore라 배포는 막히지 않는다.

   ```sh
   # Sync 전
   kubectl describe node t2-dev-w1 t2-dev-w2 | grep -E "^Name:|^  memory"
   kubectl get pods -A --field-selector=status.phase=Pending
   # Sync 후
   kubectl -n kyverno get pods -l app.kubernetes.io/component=admission-controller -o wide
   kubectl get validatingwebhookconfigurations kyverno-resource-validating-webhook-cfg -o jsonpath='{range .webhooks[*]}{.name}={.failurePolicy}{"\n"}{end}'
   ```

2. `kyverno-policies-dev` Sync. 정책 3개 READY(`kubectl get vpol,ivpol`), `validationActions`가 `[Deny]`인지 확인한다.
3. 거부 확인(실제로 만들지 않는다). `peakorder`는 PSA restricted라 보안 설정을 넣어야 Kyverno까지 간다. `restrict-image-registries`로 거부되면 된다.

   ```sh
   kubectl -n peakorder run kyverno-check --image=nginx:1.27 --dry-run=server \
     --overrides='{"spec":{"securityContext":{"runAsNonRoot":true,"seccompProfile":{"type":"RuntimeDefault"}},"containers":[{"name":"kyverno-check","image":"nginx:1.27","securityContext":{"allowPrivilegeEscalation":false,"capabilities":{"drop":["ALL"]}}}]}}'
   ```

4. 다음 dev 태그 갱신 배포가 정상인지, HPA 확장 때 새 Pod 생성 시간이 늘었는지 확인한다.
5. 1~4가 정상이고 admission이 서로 다른 노드에 있으면, 2단계 PR(#703, Fail)을 병합한다.

### dev 반영 결과 (2026-12-16)

#688 병합(main `db86c40`) 후 팀에 공지하고 위 순서 1~3을 했다. 서비스 Pod에는 변화가 없었다.

| 단계 | 결과 |
| --- | --- |
| Sync 전 | worker 메모리 requests w1 4,536Mi, w2 5,722Mi. Pending Pod 0개. admission w1·w2에 1개씩. PolicyReport 67건 모두 pass |
| 1. `kyverno-dev` Sync (12:20:22~12:21:38) | OutOfSync는 admission Deployment 하나였다. w2 → w1 순서로 1개씩 교체됐고, 교체 중에도 admission 1개 이상이 Ready였다. 끝난 뒤 w1·w2에 1개씩 Running, anti-affinity(`kubernetes.io/hostname`)·maxSurge 0·maxUnavailable 1 적용, PDB 허용 중단 1, webhook 실패 정책 Ignore |
| 2. `kyverno-policies-dev` Sync (12:23:41~12:23:47) | 정책 3개 `[Deny]`, READY |
| 3. 확인(`--dry-run=server`, Pod를 만들지 않음) | `nginx:1.27`은 `restrict-image-registries`, 팀 GHCR `latest`는 `disallow-latest-tag`, 서명 없는 팀 GHCR 이미지(#543 이전)는 `verify-image-signatures`로 거부. dev 서비스 7개가 쓰는 이미지는 모두 통과 |
| 끝난 뒤 | `peakorder` Pod 이름·UID·재시작 횟수 Sync 전과 같음. Pending 0개. PolicyReport 67건 모두 pass |

- 서명 검증까지 가는 요청은 dry-run 1건에 약 4.5~6.5초 걸렸다(서비스 이미지 7개 허용, 서명 없는 이미지 거부). 서명 검증 전에 거부되는 요청은 0.1~0.6초였다. Pod를 새로 만들 때마다 이만큼 늦어질 수 있어, 4번(HPA 확장 시간)에서 확인한다.
- 4번 중 HPA 확장 때 서명 검사 시간은 12-16 14:30에 쟀다(아래 2단계 "dev 서명 검사 시간"). dev 태그 배포는 12-21 #719(Auth)가 거부 없이 끝났고, 5번(2단계 #704 병합)도 같은 날 했다(아래 2단계 "dev 반영 결과").

### 2단계: 실패 정책 Fail (#703)

공통 values의 `features.forceFailurePolicyIgnore.enabled`를 `false`로 바꾼다. 그러면 Kyverno가 응답하지 못할 때 `peakorder`의 Pod와 Deployment·StatefulSet 생성·수정이 거부된다.

- 새 Pod가 뜨지 못한다(배포, HPA 확장, 노드 장애 뒤 재생성). HPA가 개수를 바꾸는 것 자체(`deployments/scale`)는 webhook 대상이 아니라 막히지 않지만, 늘어날 Pod는 만들어지지 않는다.
- Deployment·StatefulSet을 바꾸는 Argo CD Sync와 `kubectl rollout restart`도 거부된다.
- 다른 namespace는 영향이 없다. 근거(dev, 12-18 확인)
  - Kyverno 검사 webhook 2개(`vpol.validate.kyverno.svc-ignore`, `ivpol.validate.kyverno.svc-ignore-finegrained-verify-image-signatures`)의 namespaceSelector는 `peakorder`만 고른다. 정책 3개도 `peakorder`만 대상으로 한다.
  - 나머지 1개 `protect-generation-labels.kyverno.svc`는 모든 namespace를 보지만 `generate.kyverno.io/policy-name` 라벨이 붙은 리소스에만 걸린다. generate 정책이 없어 dev에 이 라벨이 붙은 리소스는 없다(Pod·Deployment·StatefulSet·DaemonSet·ConfigMap·Secret·Service·ServiceAccount 조회).
  - 그래서 monitoring(Alloy·Tempo 등), `kyverno`, `kube-system` Pod는 Kyverno가 응답하지 못해도 만들어진다. 비상 해제의 `kyverno` namespace scale도 막히지 않는다.

병합 조건: 1단계 dev 반영 순서 4번이 정상이어야 한다. Deny 적용 뒤 dev 태그 배포가 거부 없이 끝나고, HPA 확장 때 서명 검사 시간이 webhook 제한 시간(15초)보다 충분히 짧아야 한다. Fail에서는 15초를 넘긴 요청이 거부되기 때문이다. 서명 검사 시간은 아래와 같이 확인했고, dev 태그 배포는 아래 "병합 조건 확인"과 같이 끝났다.

#### 병합 조건 확인: dev 태그 배포 (2026-12-21)

Deny 적용(12-16) 뒤 처음으로 새 서명 이미지를 dev에 실제 배포했다. Auth README 변경(#716)으로 main CI가 Auth 이미지를 만들어 Trivy 검사·Cosign 서명 후 GHCR에 올렸고, 자동 태그 PR #719(작성자 외 1명 승인)를 병합해 Argo CD 자동 Sync로 배포됐다.

- 14:56~14:57 Auth Pod 2개가 1개씩 교체돼 2/2 Ready, 재시작 0, w1·w2에 1개씩
- 새 Pod 2개 PolicyReport: 정책 3개 모두 pass. `peakorder` FailedCreate·거부 이벤트 0
- 그래서 #704를 병합했다(main `57f2d16`).

#### 차트 렌더 비교 (2026-12-18)

`kyverno-dev` Application과 같은 조건(차트 저장소 `https://kyverno.github.io/kyverno/`, 차트 3.10.0, release `kyverno`, namespace `kyverno`, CRD 포함)으로 main의 values와 이 PR의 values를 각각 `helm template`했다. helm은 Argo CD repo-server에 든 것(v4.3.1)을 Local kind에서 썼다.

| 항목 | 결과 |
| --- | --- |
| 렌더 결과 | 두 쪽 모두 92,894줄 |
| 차이 | 1줄. `kyverno-admission-controller` Deployment 인자 `--forceFailurePolicyIgnore=true` → `false` |
| dev 현재 값 | admission 인자 `--forceFailurePolicyIgnore=true`(main 렌더와 같음) |

- 다른 리소스(webhook 설정, RBAC, CRD, 다른 컨트롤러)는 바뀌지 않는다. Sync하면 admission Pod 템플릿만 바뀌어 1개씩 교체된다.
- webhook 설정은 렌더 결과가 아니라 admission이 실행 중에 만든다. 그래서 Fail 적용 여부는 Sync 뒤 클러스터에서 확인한다(dev 반영 순서 2번).

#### dev 서명 검사 시간 (2026-12-16 14:30)

dev 백엔드 6개 Deployment의 Pod 템플릿 그대로 Pod 생성 요청을 `--dry-run=server`로 보냈다. Pod는 만들어지지 않고, Kyverno를 포함한 admission 전체 응답 시간이 잡힌다. 측정 때 dev는 정책 Deny, webhook 실패 정책 Ignore였고, 메시에 편입된 서비스는 order뿐이었다. HPA 최대가 3개라 한 번에 늘어나는 Pod는 서비스마다 1개다. 그래서 6개 서비스가 함께 늘어나는 경우를 동시 6건으로 봤다.

| 요청 | 시간 | 결과 |
| --- | --- | --- |
| 1건씩, 6개 서비스 × 2회 | 4.6~5.7초 | 12건 모두 통과 |
| 6건 동시, 3회 | 4.9~8.3초 | 18건 모두 통과 |

- 가장 느린 요청도 webhook 제한 시간(15초)보다 6.7초 짧았다. 끝난 뒤 `peakorder` Pod 수는 그대로(15개)였다.
- 30건이 webhook 오류로 검사 없이 통과(Ignore)한 것이 아님을 dev Prometheus의 API 서버 지표로 확인했다(12-18 조회). 측정 구간(14:25~14:35)에 Kyverno webhook 2개(`vpol.validate.kyverno.svc-ignore`, `ivpol.validate.kyverno.svc-ignore-finegrained-verify-image-signatures`)가 각각 약 30건에 HTTP 200으로 응답했고, 400·503 응답과 `apiserver_admission_webhook_fail_open_count` 증가는 0이었다.
- 서명 검사는 Audit·Warn일 때(12-09 dev 반영)부터 Pod 생성 때마다 해 왔다. 그래서 Deny 전환으로 검사 단계가 새로 생기지는 않았다. Fail은 검사 내용이 같아 응답 시간도 같을 것으로 보지만, Fail 상태에서는 재지 않았다. Fail에서 달라지는 것은 15초를 넘기거나 webhook 호출이 실패한 요청이 통과 대신 거부된다는 점이다.
- 확인하지 못한 것
  - 실제 HPA 확장과 새 Pod Ready까지의 시간
  - Fail 상태의 응답 시간과 부하 중 응답 시간
  - 동시 6건을 넘는 경우(여러 서비스 동시 배포와 HPA 확장이 겹치거나, 노드 장애로 Pod 여러 개가 한꺼번에 다시 만들어질 때)
  - 외부 조회 장애. 서명 검증은 GHCR과 Rekor 등 외부 서비스를 조회한다. 이 조회가 느려지거나 실패해 15초를 넘으면 Fail에서는 Pod 생성이 거부된다(배포, HPA 확장, 노드 장애 뒤 재생성 모두). 시험하지 않았고, Kyverno의 검증 결과 캐시로 이 영향이 줄어드는지도 확인하지 않았다. 반영 뒤에는 중단 조건의 "dry-run 10초 초과 반복"과 `FailedCreate`로 알아챈다.
  - 메시 편입 뒤 Pod 템플릿(앱, `istio-validation`, `istio-proxy` 컨테이너). 12-17 백엔드 6개가 모두 편입됐다. `istio/proxyv2`는 서명 검증 대상이 아니어서 시간은 거의 늘지 않을 것으로 보지만 재지 않았다. dev 반영 순서 3번에서 잰다.
- k6 부하로 실제 HPA 확장을 일으켜 새 Pod Ready까지의 전체 시간을 재는 것은 하지 않기로 했다(12-16). Kyverno 때문에 늘어나는 시간은 admission 단계뿐이고 위에서 쟀다. 부하 중 Kyverno가 느려질 가능성은 낮다고 판단했다(측정 아님). admission에 CPU 한도가 없고(요청 100m), 측정 때 worker CPU 사용률은 3~4%였다(12-08 k6 부하 중에도 9%). 반영 뒤 느려지면 아래 중단 조건(dry-run 10초 초과 반복)으로 잡는다.

#### Local 시험 (2026-12-16)

Local kind(worker 2대)의 main 설정(Deny, admission 노드 분리)에서 admission 인자만 `--forceFailurePolicyIgnore=false`로 바꿨다. 시험용 namespace에 Deny 정책을 두고, 서명된 팀 GHCR 이미지와 서명 없는 이미지(#543 이전)를 `--dry-run=server`로 만들었다. 끝난 뒤 시험 정책과 namespace를 지우고 main 설정(Ignore)에 되돌렸다. 되돌리기는 개인 Local에 따로 등록해 둔 Argo CD Application(dev와 같은 이름 `kyverno-dev`, Helm 차트 3.10.0)의 Sync로 했다. Local README의 Helm 직접 설치와 다른 개인 시험 구성이다.

| 상황 | 결과 |
| --- | --- |
| 정상 | webhook 3개 Fail, admission 노드마다 1개. 서명 이미지 통과, 서명 없는 이미지 거부 |
| worker 1대 정지(`docker pause`, 60초 동안 6건) | 거부된 정상 요청 0건. 남은 노드의 admission이 계속 검사했다 |
| worker 2대 정지(admission 모두 응답 불가) | 모든 요청이 webhook 호출 실패로 거부(10~16초 기다린 뒤) |
| → admission 0개로 축소만 | Pod가 정상 종료하지 못해 webhook 설정(Fail)이 남고 계속 거부 |
| → webhook 설정 2개 삭제(비상 해제 B) | 바로 검사 없이 통과 |
| → 복구(worker 재개, admission 2개) | 49초 뒤 validating(Fail)·mutating 설정 다시 생성, admission 노드마다 1개, 서명 이미지 통과, 서명 없는 이미지 거부, 정책 READY |
| 정책이 잘못 거부한다고 가정 → 0개로 축소(비상 해제 A) | 정상 종료하면서 webhook 설정이 지워져 바로 통과 |
| → 복구(admission 2개) | 38초 뒤 위와 같이 모두 정상 |

- 노드 1대 장애는 배포를 막지 않았다. 1단계에서 admission을 노드마다 1개로 둔 덕분이다. 다만 12-15 Local 시험에서는 노드가 멈춘 직후 첫 요청이 10~16초 기다린 뒤 거부된 적이 있다. dev에서도 노드 장애 직후 짧게 거부가 생길 수 있고, 이때는 Deployment가 다시 시도한다.
- Local의 서명 검사 dry-run은 1건에 4~10초였다.

#### dev 반영 순서 (병합 후)

각 단계 전에 담당자 확인을 받는다. `kyverno-dev`는 수동 Sync라 병합만으로는 dev가 바뀌지 않는다.

Sync는 Argo CD 화면이나 `argocd app sync`로 한다. `kubectl patch`로 `operation`을 넣으면 Application의 syncOptions가 적용되지 않는다. 그러면 `ServerSideApply=true`가 빠져, 바뀐 것이 없는 큰 CRD 3개(`clusterpolicies`·`policies`·`mutatingpolicies`)가 annotation 크기 초과로 실패한다(12-21 확인). patch를 쓸 때는 `operation.sync.syncOptions`에 `CreateNamespace=true`, `ServerSideApply=true`를 함께 넣는다.

1. 팀에 공지하고, dev 부하·장애 시험이나 다른 dev 반영(메시 등)과 겹치지 않는 시간에 한다. 거부가 생겼을 때 원인을 구분하기 위해서다. Sync 전에 admission 2개가 w1·w2에서 Ready인지, Pending Pod가 없는지, worker별 메모리 requests를 확인해 기록한다.
2. `kyverno-dev` Sync. admission 인자만 바뀌고 1개씩 교체된다. 끝나면 webhook 3개가 Fail이고 admission이 노드마다 1개 Ready인지 확인한다.
3. 확인(`--dry-run=server`): nginx는 `restrict-image-registries`로 거부, dev 서비스 7개 이미지는 통과(각각 걸린 시간 기록), 서명 없는 이미지는 `verify-image-signatures`로 거부. 메시 편입 뒤 백엔드 6개 Pod 템플릿(sidecar 포함)으로 1건씩·동시 6건 시간도 Fail 상태에서 다시 잰다(위 "dev 서명 검사 시간"과 같은 방법). 명령은 위 "dev 반영 순서"와 "비상 해제"의 복구 확인과 같다.
4. Sync 후 30분 동안 아래를 본다. PolicyViolation 이벤트는 정책 위반만 남기고 webhook 호출 실패는 남기지 않는다. 호출 실패로 Pod 생성이 거부되면 ReplicaSet에 `FailedCreate` 이벤트(`failed calling webhook`)가 남고 Deployment의 Ready 수가 모자란다.

   ```sh
   kubectl -n peakorder get events --field-selector reason=FailedCreate
   kubectl -n peakorder get deploy
   kubectl -n peakorder get rs | awk 'NR==1 || $2!=$3'
   kubectl get events -A --field-selector reason=PolicyViolation
   ```

   `FailedCreate`가 없고, Deployment가 모두 원하는 수만큼 Ready이고, 원하는 수와 현재 수가 다른 ReplicaSet이 없으면 정상이다. `FailedCreate`가 있으면 아래 "비상 해제"의 webhook 구분부터 본다.

#### dev 반영 결과 (2026-12-21)

#704 병합 후 팀에 공지하고 16:00~16:36에 위 순서 1~4를 했다. 서비스 Pod에는 변화가 없었다.

| 단계 | 결과 |
| --- | --- |
| 1. 사전 상태 | admission 2개 w1·w2 Ready, Pending Pod 0, Deployment 7개 2/2·RabbitMQ 1/1, FailedCreate 0. 메모리 requests w1 5,496Mi(34%), w2 6,682Mi(85%) |
| 2. Sync | 바뀐 리소스는 `kyverno-admission-controller` Deployment 1개. admission 1개씩 교체(약 1분), 새 Pod가 w1·w2에 1개씩 Ready. 검사 webhook 2개(`vpol.validate.kyverno.svc-fail`, `ivpol.validate.kyverno.svc-fail-finegrained-verify-image-signatures`) Fail |
| 3. 거부·허용 | `nginx:1.27` 거부(`restrict-image-registries`), 서명 없는 이미지(prod 현재 Auth 태그) 거부(`verify-image-signatures`). 서비스 7개 Pod 템플릿(sidecar 포함) 모두 통과 |
| 3. 시간(Fail) | 1건씩 5.3~8.4초, 백엔드 6개 동시 3회 5.0~9.1초. 제한 15초 안, 중단 기준(10초 반복) 없음 |
| 4. 30분 관찰 | 5분마다 확인. FailedCreate 0, Deployment 모두 Ready, ReplicaSet 불일치 0, admission 재시작 0, PolicyReport fail 0. PolicyViolation 3건은 모두 3번의 시험용 dry-run |

- 서명 검사 최대 9.1초는 중단 기준 10초에 가깝다. 12-16 Ignore 상태(4.6~8.3초)와 큰 차이는 없다. 느려지면 아래 중단 조건으로 판단한다.

#### 중단·되돌리기 조건

| 상황 | 할 일 |
| --- | --- |
| 새 admission이 5분 넘게 Pending이거나 Ready가 되지 않음 | 다음 단계로 가지 않는다. 남은 admission 1개가 검사하는 동안 원인을 보고, 풀리지 않으면 되돌린다 |
| 서비스 이미지(서명됨)가 Kyverno webhook 호출 실패·시간 초과로 거부됨(`FailedCreate`) | 되돌린다 |
| 서비스 이미지 확인 dry-run이 10초를 넘는 일이 반복됨(제한 15초에 가까움) | 되돌리고 서명 검사 지연 원인(Rekor 등)을 본다 |
| admission 2개 모두 응답하지 않음 | 비상 해제 B로 먼저 풀고, 그다음 되돌린다 |

되돌리기는 위 "되돌리기" 1번과 같다. #703을 revert한 PR을 병합하고 `kyverno-dev` Sync 후 webhook이 Ignore인지 확인한다. 급하면 비상 해제(A 또는 B)로 먼저 풀고 Git으로 되돌린다. 해제·되돌리기를 한 사람이 팀에 알린다.


### 되돌리기

required anti-affinity는 이미 떠 있는 admission에도 걸려 있다. 그래서 기존 롤링 전략(새 Pod를 먼저 띄움)으로 한 번에 되돌리면, 새 Pod가 어느 노드에도 뜨지 못해 롤아웃이 멈춘다(Local 확인). #688을 그대로 revert하지 않고 아래 순서로 되돌린다.

1. 2단계(Fail)를 적용했다면 먼저 끈다(2단계 PR revert → `kyverno-dev` Sync → webhook 실패 정책 Ignore 확인).
2. 정책을 `[Audit, Warn]`으로, admission은 anti-affinity만 지우고 maxSurge 0·maxUnavailable 1은 남긴 PR을 병합한다. `kyverno-policies-dev`, `kyverno-dev` 순서로 Sync하고 admission 2개가 Running인지 확인한다.
3. 롤링 전략을 원래대로 되돌리는 PR을 병합하고 `kyverno-dev` Sync 후 admission 2개 Running을 다시 확인한다.

### 비상 해제

먼저 어느 webhook이 거부했는지 본다. `peakorder` Pod 생성은 Kyverno와 istiod(sidecar 주입) webhook을 모두 거치고, 둘 다 실패 정책이 Fail이다. 거부 메시지(`FailedCreate` 이벤트)의 `failed calling webhook "<이름>"`에서 이름을 확인한다.

- `vpol.validate.kyverno.svc…`, `ivpol.validate.kyverno.svc…`: Kyverno다. 아래 A·B를 쓴다.
- `*.sidecar-injector.istio.io`: istiod(메시)다. A·B로는 풀리지 않는다. 메시 담당에게 알리고 메시 문서(`deploy/components/mesh/README.md`의 되돌리기, `deploy/platform/istio/README.md`)를 따른다.

| 상황 | 1단계(Ignore) | 2단계(Fail) |
| --- | --- | --- |
| Kyverno는 응답하는데 정책이 잘못 거부 | A. admission을 0개로 줄인다. 정상 종료하면서 webhook 설정을 지워 검사 없이 통과한다(Local 확인) | A와 같다 |
| Kyverno가 응답하지 못함(Pod 멈춤·노드 장애) | 해제할 필요가 없다. 제한 시간 뒤 검사 없이 통과한다(배포가 늦어질 뿐 막히지 않는다) | B. 0개로 줄인 뒤 webhook 설정을 직접 지운다. 0개로 줄이기만 하면 Pod가 정상 종료하지 못해 webhook 설정이 남고 계속 거부된다(Local 확인) |

```sh
# A
kubectl -n kyverno scale deploy kyverno-admission-controller --replicas=0
# B: A를 먼저 한다. admission이 살아 있으면 지운 webhook 설정을 다시 만든다.
kubectl -n kyverno scale deploy kyverno-admission-controller --replicas=0
kubectl delete validatingwebhookconfiguration kyverno-resource-validating-webhook-cfg
kubectl delete mutatingwebhookconfiguration kyverno-resource-mutating-webhook-cfg
```

Local 시험(2026-12-15, kind worker 2대): 실패 정책을 Fail로 바꾸고 admission 2개가 모두 있는 worker를 `docker pause`로 멈췄다. 시험용 namespace에 Deny 정책을 두고 서명 없는 이미지를 `--dry-run=server`로 만들었다. 끝난 뒤 시험 정책을 지우고 main 설정(Ignore)에 되돌렸다(개인 Local에 등록한 Argo CD Application `kyverno-dev`의 Sync, 아래 12-16 시험과 같음).

| 단계 | 결과 |
| --- | --- |
| 정상 | 정책으로 거부(7초) |
| worker 정지(응답 불가) | webhook 호출 실패로 거부(15초, 35초) |
| A. admission 0개로 축소 | Pod가 Terminating에 머물고 webhook 설정(Fail)이 남아 계속 거부 |
| B. webhook 설정 삭제 | 바로 검사 없이 통과 |
| 복구: worker 재개, admission 2개 | 약 40초 뒤 webhook 설정(Fail) 다시 생성, 정책으로 거부(5~7초), 정책 READY |

복구 확인 보강(2026-12-16, 리뷰 반영): 12-15 시험은 validating 설정과 거부만 봤다. 그래서 B와 복구를 Local main 설정(Ignore)에서 다시 해, 나머지 확인 항목을 봤다. 시험용 Deny 정책과 namespace는 끝난 뒤 지웠다.

| 단계 | 결과 |
| --- | --- |
| 시작 | 서명 이미지 통과, 서명 없는 이미지 정책으로 거부 |
| B. 0개로 줄이고 webhook 설정 2개 삭제 | 서명 없는 이미지도 검사 없이 통과 |
| 복구: admission 2개 | 39초 뒤 validating(Ignore)·mutating 설정 모두 다시 생성(mutating은 webhook 목록 없음, 삭제 전과 같음). 서명 이미지 통과, 서명 없는 이미지 거부, 정책 READY |

- Argo CD는 수동 Sync라 줄인 개수를 되돌리지 않는다. 해제 동안은 승인되지 않은 이미지도 배포된다. 해제한 사람이 팀에 알린다.
- 복구: 원인을 해결한 뒤 `kyverno-<환경>` Sync로 admission을 2개로 되돌리고, 아래가 모두 맞으면 정상으로 본다.
  1. admission 2개가 서로 다른 worker에서 Running(`kubectl -n kyverno get pods -l app.kubernetes.io/component=admission-controller -o wide`)
  2. 지운 webhook 설정 2개가 모두 다시 생기고, validating의 실패 정책이 예상과 같다(1단계 Ignore, 2단계 Fail). mutating 설정은 지금 mutating 정책이 없어 webhook 목록이 비어 있는 것이 정상이다.
  3. 정책 3개 READY(`kubectl get vpol,ivpol`)
  4. 거부 확인 명령(dev 반영 순서 3)이 `restrict-image-registries`로 거부된다
  5. 지금 쓰는 서명 이미지는 통과한다(잘못 막지 않는다)

  ```sh
  kubectl get validatingwebhookconfigurations kyverno-resource-validating-webhook-cfg -o jsonpath='{range .webhooks[*]}{.name}={.failurePolicy}{"\n"}{end}'
  kubectl get mutatingwebhookconfigurations kyverno-resource-mutating-webhook-cfg
  # 5. auth-service가 쓰는 이미지로 dry-run. "created (server dry run)"이면 통과다.
  IMG=$(kubectl -n peakorder get deploy auth-service -o jsonpath='{.spec.template.spec.containers[0].image}')
  kubectl -n peakorder run kyverno-allow-check --image="$IMG" --dry-run=server \
    --overrides="{\"spec\":{\"securityContext\":{\"runAsNonRoot\":true,\"seccompProfile\":{\"type\":\"RuntimeDefault\"}},\"containers\":[{\"name\":\"kyverno-allow-check\",\"image\":\"$IMG\",\"securityContext\":{\"allowPrivilegeEscalation\":false,\"capabilities\":{\"drop\":[\"ALL\"]}}}]}}"
  ```
- 이 조작(`kyverno` namespace의 Deployment 변경, webhook 설정 삭제)을 할 수 있는 사람이 곧 우회할 수 있는 사람이다. 사람별 클러스터 계정과 함께 정한다.

### 남은 확인

- 실제 VM이 꺼졌을 때 첫 요청 대기·거부 시간: 12-15 dev 시험은 kubelet 정지라 확인되지 않았다. VM 전원 끄기 시험 때 잰다.
- 2단계(#703): dev 반영과 30분 관찰을 마쳤다(12-21). Fail은 공통 values라 prod에도 적용되므로 prod 반영 전에 따로 확인한다(위 2단계).
- prod: 서명 이미지 승격 → prod PolicyReport 위반 0건 → prod overlay patch 삭제.

## 허용 목록 변경·예외

- RabbitMQ 태그를 올리거나 새 외부 이미지를 쓰려면 `restrict-image-registries.yaml`의 `allowedImages`를 같은 PR에서 바꾼다.
- 일시 예외는 `PolicyException`(policies.kyverno.io)으로 대상·기한을 좁혀 PR로 올린다. 지금은 예외가 없다.
