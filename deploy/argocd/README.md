# Argo CD GitOps

[팀 규칙](../../CLAUDE.md)과 [역할표](../../docs/roles.md)에 따라 승인된 Git 배포 설정을 Argo CD로 동기화한다. 현재 Dev 서비스 7개는 자동 Sync, Prod는 순차 수동 Sync다. 서비스 Application 14개(dev 7·prod 7)는 [ApplicationSet 템플릿 하나](#서비스-application-일원화-applicationset)로 만든다. 아래 최초 등록 절차·11/18 점검은 역사적 기록이며 [최종 배포·검증 상태](#최종-배포검증-상태-2026-12-01)와 구분한다.

## 서비스 Application 일원화 (ApplicationSet)

서비스 Application(dev 7·prod 7)은 파일 14개를 따로 두지 않고 `services/`의 템플릿 하나로 만든다(#626). 이전에는 같은 설정을 바꿀 때마다 파일을 하나씩 고쳤다(replicas 비교 제외만 dev PR 6개 + prod 1개).

| 경로 | 내용 |
| --- | --- |
| `services/base/applicationset.yaml` | 공통 템플릿. 서비스 7개 목록과 서비스별 HPA 여부. base만 적용하면 환경 목록이 비어 Application을 만들지 않는다 |
| `services/overlays/dev` | `peakorder-services-dev`. env `dev`, project `peakorder-dev`, 자동 Sync(prune·selfHeal 끔). 서비스별 자동 Sync 일시 중지 허용([아래](#서비스-하나의-자동-sync-잠시-끄기-dev)) |
| `services/overlays/prod` | `peakorder-services-prod`. env `prod`, project `peakorder-prod`, 수동 Sync |

- 만들어지는 Application은 `<서비스>-<환경>`이다. 이름·설정은 기존 파일과 같다(아래 Local 검증).
- HPA가 있는 백엔드 6개만 Deployment `/spec/replicas` 비교 제외와 `RespectIgnoreDifferences=true`를 둔다. web-frontend는 HPA가 없어 두지 않는다.
- dev와 prod의 차이는 overlay에 적은 env·project·autoSync와, dev의 자동 Sync 일시 중지 예외(`ignoreApplicationDifferences`)뿐이다. 공통 설정은 base 한 곳에서만 바꾼다.
- ApplicationSet은 Argo CD가 관리하지 않는다. 바꾸면 병합 SHA로 다시 적용해야 반영된다.
- 생성된 Application을 Argo CD UI·CLI·`kubectl`로 직접 고치지 않는다. applicationset-controller가 템플릿 값으로 되돌린다. 예외는 dev의 자동 Sync 켜고 끄기 하나다.
- 목록에서 서비스를 빼면 그 Application이 지워진다. Application에 finalizer가 없어 Deployment 등은 남지만 Argo CD 관리에서 빠진다. 서비스 추가·제거는 영향을 검토한 PR로 한다.
- dev 자동 태그 PR(#281)의 "자동 Sync / 수동 Sync 필요" 표시는 이 목록과 dev overlay의 `autoSync`로 판단한다(`.github/ci/dev-image-tags.mjs`). 아래 방법으로 잠시 끈 서비스도 "자동 Sync"로 표시된다.
- 여러 서비스의 Deployment를 바꾸는 작업(예: 메시 편입)을 한 서비스씩 반영하려면 서비스별 PR로 나누는 것이 기본이다. 한 PR로 묶어야 하면 아래 방법으로 아직 반영하지 않을 서비스의 자동 Sync를 잠시 끈다.

### 서비스 하나의 자동 Sync 잠시 끄기 (dev)

부하·장애 시험처럼 dev에서 서비스 하나만 Git 반영을 잠시 멈춰야 할 때 쓴다(#627 리뷰). dev ApplicationSet은 Application의 `spec.syncPolicy.automated`만 되돌리지 않는다. prod는 이 예외가 없고 원래 수동 Sync다.

- 끄기: Argo CD UI에서 해당 `<서비스>-dev` → App Details → Sync Policy → Disable Auto-Sync. 또는:

  ```bash
  kubectl -n argocd patch application order-service-dev --type merge -p '{"spec":{"syncPolicy":{"automated":{"enabled":false}}}}'
  ```

- 다시 켜기: UI에서 Enable Auto-Sync(Prune·Self Heal은 끈 채로). 또는 위 명령에서 `false`를 `true`로 바꾼다.
- **Git이 되돌리지 않는다.** 끈 사람이 시험이 끝나면 직접 켜고 팀에 알린다. 꺼져 있는 동안 병합된 그 서비스의 변경은 반영되지 않는다.
- 꺼진 서비스 확인(ApplicationSet이 만든 dev Application 중 `true`가 아닌 것만 나온다. 빈 결과면 모두 켜짐):

  ```bash
  kubectl -n argocd get applications -o custom-columns=NAME:.metadata.name,OWNER:.metadata.ownerReferences[0].name,AUTO:.spec.syncPolicy.automated.enabled | awk '$2 == "peakorder-services-dev" && $3 != "true"'
  ```

- syncOptions·ignoreDifferences·경로 같은 다른 설정은 계속 템플릿 값으로 유지된다.

### 등록·변경 (dev)

승인·병합 후 dev에서 병합 커밋 SHA로 적용한다. 같은 이름의 기존 Application은 지우지 않고 ApplicationSet이 그대로 넘겨받는다.

```bash
hostname
kubectl config current-context
GITOPS_REVISION='<승인·병합된 전체 커밋 SHA>'
GITOPS_SERVICES="https://github.com/ktcloud-cloudnative-2026/team02-5xx//deploy/argocd/services/overlays/dev?ref=${GITOPS_REVISION}"
# 사전 확인 1: applicationset-controller가 Running인지
kubectl -n argocd get deploy argocd-applicationset-controller
# 사전 확인 2(최초 등록만): 기존 Application에 손으로 바꾼 설정이 없는지. #627 병합 직전 main의 파일과 비교해 차이가 없어야 한다.
# 차이가 있으면 등록 때 템플릿 값으로 덮어쓰므로, 먼저 그 서비스 담당과 확인한다.
OLD_REVISION='2de9e092eb7a5cbecec6309351c2fabca03069ac'
for app in auth-service cooking-service inventory-service menu-service order-service payment-service web-frontend; do
  kubectl diff -f "https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team02-5xx/${OLD_REVISION}/deploy/argocd/dev/${app}.yaml"
done
# 적용 전 상태 기록(UID·OWNER·spec 전체, syncPolicy 포함)
kubectl -n argocd get applications -o jsonpath='{range .items[*]}{.metadata.name} {.metadata.uid} {.metadata.ownerReferences[0].name} {.spec}{"\n"}{end}' > apps-before.txt
kubectl -n peakorder get pods -o custom-columns=NAME:.metadata.name,UID:.metadata.uid,RESTARTS:.status.containerStatuses[0].restartCount > pods-before.txt
kubectl apply --dry-run=server -k "${GITOPS_SERVICES}"
kubectl apply -k "${GITOPS_SERVICES}"
kubectl -n argocd get applicationset peakorder-services-dev -o jsonpath='{range .status.conditions[*]}{.type}={.status} {.message}{"\n"}{end}'
```

적용 후 같은 두 명령으로 `apps-after.txt`·`pods-after.txt`에 기록하고 `diff`로 비교한다. 서비스 Application 7개는 UID와 spec(syncPolicy 포함)이 그대로이고 OWNER만 `peakorder-services-dev`로 바뀌어야 한다. 최초 등록 뒤에는 spec에 `ignoreApplicationDifferences`가 생기지 않는다(ApplicationSet 쪽 설정이다). Pod 이름·UID·재시작 횟수는 같아야 한다.

prod는 `overlays/prod`로 같은 절차를 따른다. prod 등록은 prod 반영 일정에 맞춰 prod 접근 권한이 있는 담당이 한다. 등록만으로는 Sync가 일어나지 않으며(수동 Sync), 서비스 반영은 기존처럼 Application을 하나씩 수동 Sync한다.

### 되돌리기

ApplicationSet만 지우고 Application은 남긴 뒤, 이 변경 전 커밋의 Application 파일을 다시 적용한다.

```bash
kubectl -n argocd delete applicationset peakorder-services-dev --cascade=orphan
# 이전 커밋 SHA의 deploy/argocd/dev/<서비스>.yaml 7개를 raw URL로 apply
```

`--cascade=orphan` 없이 지우면 Application 7개가 함께 지워진다. 이때도 `preserveResourcesOnDeletion: true`와 finalizer 없음 때문에 서비스 리소스는 남지만, 다시 등록할 때까지 Argo CD 관리에서 빠진다.

### Local 검증 (2026-12-10, Local kind + Argo CD v3.6.1)

dev·prod overlay 각각 같은 순서로 시험했다. Local에는 dev·prod 이미지·Secret이 없어 렌더링 결과의 경로만 `overlays/local`로 바꿨고, 나머지는 실제 파일과 같다.

1. 지울 Application 파일 7개(경로만 local)와 AppProject를 등록하고 상태를 기록했다.
2. ApplicationSet을 적용했다. controller 로그는 "updated Application"(새로 만들지 않음)이었다.
3. 결과: 7개 모두 UID 같음, spec 정확히 같음(web-frontend의 syncPolicy 없음 포함), OWNER는 ApplicationSet, finalizer 없음, Sync 이력·operation 변화 없음. Pod·ReplicaSet·Deployment·재시작 횟수 변화 없음. prod는 자동 Sync 없이 그대로였다.
4. `--cascade=orphan` 삭제 후 Application 7개가 남는 것, 다시 적용하면 다시 넘겨받는 것, 일반 삭제 시 Application은 지워지고 서비스 리소스 25개와 Pod는 남는 것을 확인했다.

자동 Sync 일시 중지(2026-12-14, 같은 방식으로 dev overlay만 경로를 local로 바꿔 시험):

| 시험 | 결과 |
| --- | --- |
| `order-service-dev`를 `automated.enabled: false`로 바꿈 | ApplicationSet이 다시 처리한 뒤에도 false 유지 |
| `payment-service-dev`의 `automated`를 통째로 지움 | 지운 상태 유지 |
| 그 상태에서 템플릿의 `targetRevision`을 바꿨다가 되돌림 | 두 Application 모두 새 값이 반영됨(일시 중지 상태는 유지) |
| 다시 켜기(`true`, `automated` 다시 넣기) | 켠 상태 유지 |
| 대조: 예외 설정을 빼고 false로 바꿈 | 바로 `true`로 되돌려짐 |

### dev 등록 (2026-12-16)

2026-12-16 09:24 KST에 [등록·변경 (dev)](#등록변경-dev) 절차로 `peakorder-services-dev`를 dev에 등록했다. 기준 커밋은 main `4252a8cbdaf1a4e48d04e5e4a7b54fe262ff9136`(#674 병합)이다. prod(`peakorder-services-prod`)는 아직 등록하지 않았다.

| 확인 | 결과 |
| --- | --- |
| 사전 확인 | applicationset-controller 1/1. 기존 Application 7개는 #627 이전 파일(`2de9e09`)과 `kubectl diff` 차이 없음(손으로 바꾼 설정 없음) |
| 적용 | 서버 dry-run 후 생성. 상태 조건은 `ErrorOccurred=False`, `ResourcesUpToDate=True` |
| controller 로그 | 7개 모두 "updated Application"(새로 만들지 않음) |
| Application | argocd의 Application 17개 모두 UID·spec(syncPolicy 포함)이 적용 전과 같음. 서비스 7개만 OWNER가 `peakorder-services-dev`로 바뀜. finalizer 없음 |
| Sync | 이력·operation 변화 없음. 7개 모두 Synced·Healthy, 자동 Sync 켜짐 |
| Pod | `peakorder`의 Pod 15개 이름·UID·재시작 횟수 같음. 서비스마다 w1·w2에 1개씩 |

## dev 플랫폼 Application (#711)

dev의 RabbitMQ·NetworkPolicy·metrics-server를 prod처럼 Argo CD Application으로 관리한다. 전에는 `kubectl apply -k deploy/platform/dev/<구성>`으로 직접 적용했다.

| Application | 프로젝트 | 경로 | 대상 namespace |
| --- | --- | --- | --- |
| `rabbitmq-dev` | `peakorder-dev` | `deploy/platform/dev/rabbitmq` | `peakorder` |
| `network-policies-dev` | `peakorder-dev` | `deploy/platform/dev/network-policies` | `peakorder` |
| `metrics-server-dev` | `platform-dev` | `deploy/platform/dev/metrics-server` | `kube-system` |

- prod 파일과 같은 구조다. 다른 dev 플랫폼 Application(`kyverno-dev` 등)처럼 수동 Sync이고, 자동 Sync·prune을 두지 않는다.
- AppProject 허용 범위를 prod와 같게 맞췄다. `peakorder-dev`에 StatefulSet·NetworkPolicy, `platform-dev`에 `kube-system` 대상과 APIService를 더했다.
- `rabbitmq-secret`은 Git에 없고 Application이 관리하지 않는다. StatefulSet이 만든 PVC도 관리 대상이 아니다.
- 등록 전 확인(2026-12-18, 읽기 전용): dev 현재 리소스와 Git 렌더 결과를 `kubectl diff`로 비교해 3개 모두 차이가 없었다. 그래서 첫 Sync는 기존 리소스에 Argo CD 추적 표시만 더하고, Pod 템플릿은 바뀌지 않아 RabbitMQ·metrics-server가 재시작하지 않는다.

### 등록 (dev, 병합 후)

담당자 확인을 받고, dev 부하·장애 시험이나 다른 dev 반영과 겹치지 않는 시간에 한다. `<SHA>`는 병합 커밋이다.

```sh
R=https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team02-5xx/<SHA>/deploy/argocd/dev
# 1. 등록 전 상태 기록과 차이 확인(차이가 있으면 멈추고 담당자와 확인한다)
kubectl -n peakorder get pods -o custom-columns=N:.metadata.name,UID:.metadata.uid,R:.status.containerStatuses[*].restartCount
kubectl -n kube-system get pods -l k8s-app=metrics-server -o custom-columns=N:.metadata.name,UID:.metadata.uid
# (저장소 체크아웃에서) kubectl kustomize deploy/platform/dev/<구성> | kubectl diff -f -
# 2. AppProject 갱신 후 Application 생성
for f in project platform-project; do kubectl apply --dry-run=server -f $R/$f.yaml && kubectl apply -f $R/$f.yaml; done
for f in rabbitmq network-policies metrics-server; do kubectl apply --dry-run=server -f $R/$f.yaml && kubectl apply -f $R/$f.yaml; done
# 3. Argo CD에서 하나씩 Sync: rabbitmq-dev → metrics-server-dev → network-policies-dev
```

AppProject를 먼저 갱신한 뒤 Application을 만든다. 순서가 바뀌어 Application이 갱신 전 프로젝트로 판정되면 `not permitted`·destination 오류가 남는다. 이때는 프로젝트 갱신 후 Application을 hard refresh(`argocd.argoproj.io/refresh=hard` annotation)하고 Sync한다(Local 시험에서 확인).

확인
- 3개 모두 Synced·Healthy
- `peakorder` Pod와 metrics-server Pod의 이름·UID·재시작 횟수가 등록 전과 같음
- `kubectl top nodes`, HPA `TARGETS`가 값을 보임(metrics-server)
- 서비스 API 정상, 앱 로그에 RabbitMQ 연결 오류 없음
- 메시 지표 수집 유지(network-policies-dev Sync 뒤): dev는 mTLS STRICT라 Prometheus가 15020으로만 수집한다. `allow-monitoring-mesh-metrics`가 빠지면 서비스 지표가 0이 되고, 대상이 0개라 TargetDown도 울리지 않는다. dev Prometheus에서 `count by (job) (up{namespace="peakorder"} == 1)`이 서비스마다 Ready Pod 수와 같으면 정상이다.

### Local 검증 (2026-12-18, Local kind + Argo CD v3.6.1)

Local에는 dev 이미지·Secret이 없어 Application 경로만 Local 것으로 바꿨다(`deploy/platform/local/rabbitmq`, `deploy/platform/local/metrics-server`, `deploy/platform/base/network-policies`). 기준은 이 브랜치다. 먼저 Local 리소스를 `kubectl apply -k`로 Git과 같게 맞춰 dev와 같은 "직접 적용, 차이 0" 상태를 만들었다.

| 시험 | 결과 |
| --- | --- |
| 대조: 갱신 전 AppProject(main)로 Sync | `network-policies-dev` `NetworkPolicy is not permitted in project peakorder-dev`, `metrics-server-dev` `kube-system` destination 불일치로 거부 |
| 갱신한 AppProject로 하나씩 Sync | 3개 모두 Succeeded, Synced·Healthy. StatefulSet에 Argo CD 추적 annotation이 붙음 |
| Pod·리소스 | RabbitMQ·metrics-server Pod 이름·UID·재시작 횟수 같음, StatefulSet revision 같음, NetworkPolicy 10개 UID·generation 같음. metrics-server Deployment generation만 1 → 2(Deployment는 annotation이 바뀌어도 올라간다). ReplicaSet은 revision 1 그대로라 Pod 템플릿 변화 없음 |
| metrics-server 동작 | `kubectl top nodes` 정상 |
| 되돌리기(Application 삭제) | 3개 삭제 뒤 StatefulSet·NetworkPolicy 10개·metrics-server가 남고 Pod UID 같음 |

시험 뒤 Application을 지우고 Local AppProject를 main 내용으로 되돌렸다.

### 되돌리기

Application에 finalizer가 없어 Application만 지우면 리소스는 남고 전처럼 직접 적용 상태가 된다. 되돌린 뒤 AppProject는 그대로 두어도 된다(허용만 한다).

```sh
kubectl -n argocd delete application rabbitmq-dev network-policies-dev metrics-server-dev
```

## dev Falco 수동 Sync (#717)

공통 [namespaces.yaml](../platform/namespaces.yaml)의 `falco`와 기존 `monitoring` namespace, Prometheus Operator의 두 Monitor CRD가 필요하다. 각 Application은 Namespace를 생성하거나 소유하지 않는다. 먼저 [platform-dev](dev/platform-project.yaml)를 갱신한다. NetworkPolicy 허용은 이 프로젝트의 모든 대상 namespace에 적용된다. `monitoring-dev` 권한은 그대로 사용한다.

먼저 기존 [logging-dev](dev/logging.yaml)의 Argo CD Diff를 확인한다. [Alloy 설정](../platform/logging/alloy-values.yaml)의 Falco 로그 수집이 이미 반영됐다면 다시 Sync하지 않는다. 미반영 상태라면 예상한 변경만 있는지 확인하고 `logging-dev`를 수동 Sync한다. Loki 등 다른 변경이 섞여 있으면 중단하고 담당자와 확인한다. 반영 전후 같은 서비스의 로그가 Loki에, Trace가 Tempo에 계속 유입되는지 확인한다. 수집 공백이나 Alloy 오류가 있으면 다음 단계로 진행하지 않는다.

아래 순서로 하나씩 수동 Sync한다. 자동 Sync와 자동 prune은 설정하지 않는다. 센서와 Sidekick의 NetworkPolicy는 각 Application 안에서 wave `-1`로 먼저 적용한다.

| 순서 | Application | 프로젝트 / 대상 | 관리 항목과 확인 사항 |
| --- | --- | --- | --- |
| 1 | [falco-dev](dev/falco.yaml) | platform-dev / falco | 공통 Base의 센서와 8765 수신 정책. DaemonSet Ready, 42개 규칙 로드, HTTP 비활성 상태와 센서 stdout 이벤트의 Loki 유입을 확인한다. |
| 2 | [falco-observability-dev](dev/falco-observability.yaml) | monitoring-dev / monitoring | 대시보드, PodMonitor, ServiceMonitor. Prometheus 센서 대상 UP과 Grafana 대시보드의 데이터 표시를 확인한다. Sidekick 배포 전에는 해당 ServiceMonitor 대상이 없다. |
| 3 | [falco-sidekick-dev](dev/falco-sidekick.yaml) | platform-dev / falco | 1·2단계의 센서 및 관측성 검증이 완료되고 기존 Secret `falco-discord`의 `webhook-url` 키가 준비된 후에만 Sync한다. Sidekick과 Relay(`ALERT_ENVIRONMENT=Dev`), Service, Relay ConfigMap과 두 수신 정책을 관리한다. |

센서 HTTP 출력은 별도 활성화 전까지 비활성 상태로 유지한다. Sidekick 배포만으로 Discord 전달이 시작되지 않는다.

## 최초 확인한 환경 (2026-11-18)

2026-11-18 점검에서 dev `t2-dev-cp`의 Argo CD `v3.6.1` 구성요소가 Running이고 `argocd`, `peakorder` namespace가 Active임을 확인했다. 저장소는 공개되어 있어 읽기 전용 Git 접근에 별도 토큰이 필요하지 않으며, repo-server에서 Git main 조회가 성공했다.

`dev/project.yaml`은 이 저장소와 현재 dev 클러스터의 `peakorder` namespace를 허용한다. 최초 Auth 구성에 필요한 Deployment·Service를 허용하며, 서비스 종류가 늘어나면 필요한 리소스를 리뷰로 추가한다.

dev·prod 서비스 AppProject(`peakorder-dev`·`peakorder-prod`)는 서비스별 ServiceAccount와 Istio 메시 설정(PeerAuthentication·AuthorizationPolicy·DestinationRule·VirtualService)도 허용한다(#510). Istio 설치(`istio-system`·CRD·webhook)는 별도 platform AppProject로 둔다. dev 모니터링 AppProject(`monitoring-dev`)는 메시 적용 후 sidecar Pod의 15020 포트를 수집하는 PodMonitor도 허용한다(#521). AppProject는 Argo CD가 관리하지 않으므로 병합 후 위 절차대로 수동 적용해야 반영된다. 메시 정책은 Application `mesh-policies-dev`(`dev/mesh-policies.yaml`, #628)로 `peakorder-dev`에서 수동 Sync한다(`istiod-dev` 다음). `mesh-policies-dev`는 서비스 앱이 아닌 플랫폼 정책이라 ApplicationSet(#627) 대상이 아니며 개별 파일로 둔다.

`dev/auth-service.yaml`(당시 파일. 지금은 ApplicationSet이 만든다)은 main의 `deploy/apps/auth-service/overlays/dev`를 읽는다. Argo CD 관리 리소스의 namespace는 설치 위치인 `argocd`다. 최초 연결은 수동 동기화로 검증했다. Issue #209에서는 당시 등록된 Auth·Cooking·Order·Payment dev Application에 자동 동기화를 설정했다. 실제 활성화는 PR 승인·병합 후 Application 관리 객체를 갱신한 시점부터이며, prod·모니터링은 변경하지 않는다.

## 최초 등록과 리뷰

공통 인프라 변경이므로 PR 검사 통과 및 작성자 외 팀원 1명 승인 후 병합한다. 다음 최초 등록은 승인·병합된 Git 파일로 dev에서 수행한다. dev SSH 별칭과 접속 클러스터를 확인하고, 병합 커밋의 전체 SHA를 사용한다.

```bash
hostname
kubectl config current-context
GITOPS_REVISION='<승인·병합된 전체 커밋 SHA>'
GITOPS_RAW_ROOT="https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team02-5xx/${GITOPS_REVISION}/deploy/argocd/dev"
kubectl apply --dry-run=server -f "${GITOPS_RAW_ROOT}/project.yaml"
kubectl apply --dry-run=server -f "${GITOPS_RAW_ROOT}/auth-service.yaml"
kubectl apply -f "${GITOPS_RAW_ROOT}/project.yaml"
kubectl apply -f "${GITOPS_RAW_ROOT}/auth-service.yaml"
```

이 단계는 Argo CD 관리 객체의 최초 등록이다. Auth Deployment·Service는 Application의 Git 소스를 통해 Argo CD가 반영한다. AppProject의 서버 검증 후 Application을 등록한다.

## 관리 화면 접속

dev SSH 터미널에서 로컬 루프백 포트 전달을 실행한다.

```bash
kubectl -n argocd port-forward --address 127.0.0.1 svc/argocd-server 18443:443
```

Windows의 별도 터미널에서 SSH 터널을 연다.

```powershell
ssh -N -L 127.0.0.1:18443:127.0.0.1:18443 t2-dev-cp
```

브라우저에서 `https://localhost:18443`을 열고 승인된 계정으로 로그인한다. 설치된 내부 인증서와 접속 대상을 확인한다. 비밀번호·세션 토큰은 문서·채팅·로그에 남기지 않는다.

## 첫 dev 동기화와 확인

1. Application의 저장소 URL·main·Auth dev 경로·대상 namespace를 확인한다.
2. Argo CD 화면에서 `auth-service-dev`의 Diff를 확인한다. 대상은 Auth Deployment와 ClusterIP Service다.
3. Sync로 승인된 설정을 반영하고 상태가 Synced·Healthy인지 확인한다.
4. dev에서 실행 상태와 이미지를 조회한다.

```bash
kubectl -n peakorder rollout status deployment/auth-service --timeout=180s
kubectl -n peakorder get deployment auth-service -o jsonpath='{.spec.template.spec.containers[0].image}'
kubectl -n peakorder get pods -l app=auth-service
kubectl -n peakorder port-forward --address 127.0.0.1 svc/auth-service 18080:8080
```

다른 dev 터미널에서 응답을 확인한다.

```bash
curl --fail --silent --show-error http://127.0.0.1:18080/v3/api-docs
curl --fail --silent --show-error --output /dev/null --write-out '%{http_code}\n' http://127.0.0.1:18080/swagger-ui/index.html
```

검증 결과에는 Application의 Git revision, 이미지 SHA, Synced·Healthy 상태와 HTTP 응답을 기록한다. 포트 전달 종료 후 해당 터미널의 프로세스를 종료한다.

## 후속 결정

- dev 자동 삭제·selfHeal의 추가 활성화 여부(이번에는 모두 비활성)
- Prod AppProject/Application·수동 Sync는 아래 최종 상태대로 반영. 추가 운영 정책 변경은 별도 승인
- 운영 복제본·자원·노출 경로·TLS 및 서비스별 Secret 전달 방식
- Dev 태그 PR 생성은 #282 구현, 일부 실증·입력 판정 개선은 #281 후속

복구는 [Auth 배포 문서](../apps/auth-service/README.md)의 이전 SHA 변경 PR 절차를 따른다.

[Argo CD 최초 연결](https://argo-cd.readthedocs.io/en/stable/getting_started/), [선언형 설정](https://argo-cd.readthedocs.io/en/stable/operator-manual/declarative-setup/), [동기화 설정](https://argo-cd.readthedocs.io/en/stable/user-guide/auto_sync/)을 참고한다.

## 서비스 dev 자동 동기화 — Issue #209

초기 배포 검증을 마친 서비스 dev Application은 다음 정책을 사용한다. 등록 대상은 Auth·Cooking·Order·Payment 4개(#209)와 Inventory·Menu·web-frontend 3개(#290)로, dev 서비스 Application 7개 모두이다. 모니터링 같은 플랫폼 Application과 prod는 이번 변경 대상이 아니다.

```yaml
spec:
  syncPolicy:
    automated:
      enabled: true
      prune: false
      selfHeal: false
      allowEmpty: false
```

- enabled: Git의 배포 설정과 현재 리소스가 달라지면 자동 Sync한다. 승인된 배포 PR 병합이 배포 시작점이 되며 매번 Sync 버튼을 누를 필요가 없다.
- prune=false: Git에서 사라진 리소스를 자동 삭제하지 않는다. 서비스 제거가 필요하면 대상과 삭제 영향을 검토한 별도 변경으로 처리한다.
- selfHeal=false: 서버에서 생긴 차이만을 이유로 자동 복구를 반복하는 옵션은 켜지 않는다. 새 Git 변경에 따른 Sync는 계속 적용되므로 수동 변경을 영구 보존하는 기능은 아니다.
- allowEmpty=false: 빈 대상에 대한 보호를 유지한다.

### 배포 PR 병합 전 준비

자동 Sync는 GitHub Actions의 완료 여부를 직접 조회하거나 기다리지 않는다. 기존 CI 통과·필수 리뷰 절차를 지키고, 이미지 게시가 이미 완료된 고정 SHA 태그와 필요한 Secret·DB 설정을 확인한 배포 PR을 병합한다. 코드 PR의 main 빌드 중 아직 존재하지 않는 이미지 태그를 미리 넣지 않는다.

GHCR에 새 이미지가 생기는 것만으로 실행 버전이 바뀌지 않는다. 해당 서비스 dev Overlay의 이미지 태그도 Git에서 갱신해야 한다. Issue #281부터는 main CI가 소스가 바뀐 서비스의 dev 태그 갱신 PR을 자동으로 만든다([CI 문서](../../docs/ci.md#dev-이미지-태그-갱신-pr-자동-생성--issue-281)). 자동 PR도 승인 후 병합해야 배포되며, 자동 Sync가 아닌 Application은 병합 후 수동 Sync가 필요하다.

Inventory·Menu·Frontend도 #291로 자동 Sync 정책이 반영됐다. 기존 syncOptions·ignoreDifferences가 있다면 같은 syncPolicy에 보존한다. Order #205의 RespectIgnoreDifferences=true 및 Deployment /spec/replicas 예외와 함께 사용할 수 있으며, HPA 예외를 지우거나 다른 팀원 PR을 직접 수정하지 않는다.

### 최초 정책 활성화

Application 자체는 이 서비스 Application의 관리 대상에 포함되지 않는다. 따라서 이 파일들이 main에 병합됐다고 기존 Application의 자동 Sync 설정까지 스스로 바뀌지는 않는다. 승인·병합 후 dev 관리자가 정확한 병합 SHA의 **Application 4개만** 갱신한다. Deployment·Gateway 직접 apply나 자동 삭제는 하지 않는다. 일반 서비스 변경은 이후 Argo CD가 Git에서 반영한다.

#290의 Inventory·Menu·web-frontend도 같은 방식으로 병합 SHA의 **Application 3개만** 갱신한다. Inventory는 활성화 시점에 OutOfSync였다면 Git의 desired 이미지가 즉시 배포되고 기동 시 Flyway 마이그레이션이 적용되므로, Inventory 담당 확인 후 활성화하고 Pod Ready·마이그레이션 적용을 확인한다.

활성화 전에 각 Application이 올바른 main/서비스 dev 경로를 보는지, 현재 Diff가 예상한 승인 범위인지 확인한다. 예상하지 못한 미적용 변경이 있으면 정책 적용을 중단하고 원인을 확인한다. 적용 후에는 정책 값, Synced·Healthy, 진행 중 operation·오류와 실행 이미지를 확인한다. OutOfSync가 없는 상태에서 정책만 켠 것은 새로운 자동 배포 동작까지 검증한 결과가 아니므로, 이후 실제 서비스 배포 PR에서 자동 Sync를 확인한다. 검증만을 위한 서비스 이미지·리소스 변경은 만들지 않는다.

### 복구

이전 이미지·설정을 Git의 되돌림 PR로 복구하고 Argo CD가 그 Git 변경을 반영하는 절차를 사용한다. DB 역마이그레이션은 자동 수행하지 않는다. 자동 Sync 정책을 되돌리려면 `services/overlays/dev`의 `autoSync`를 false로 바꾼 PR을 승인·병합하고 ApplicationSet에도 반영한다. 자동 Sync가 켜진 상태에서 Argo CD의 과거 이력 Rollback 버튼을 기본 복구 절차로 사용하지 않는다.

정책 근거와 옵션 설명: [Argo CD 3.6 자동 동기화](https://argo-cd.readthedocs.io/en/release-3.6/user-guide/auto_sync/).

## prod 준비

prod는 Argo CD **수동 동기화**만 쓴다. prod에 직접 `kubectl apply`로 서비스 리소스를 만들지 않는다(CLAUDE.md 8절). 강사님 예외 승인(11/26)은 Argo CD 설치와 Secret 생성까지만이다.

- `prod/project.yaml`: AppProject `peakorder-prod`. 허용 종류는 Deployment·Service·HTTPRoute·SecurityPolicy(서비스), StatefulSet·NetworkPolicy(공통 인프라). PodDisruptionBudget(#507)과 HorizontalPodAutoscaler(#508, 이중화 작업의 prod HPA용)도 허용한다. HPA는 처음에 prod 범위에서 제외했다가(11/26) 12/8 이중화 협의로 바뀌었다.
- `services/overlays/prod`: 서비스 Application 7개(`<서비스>-prod`)를 만드는 ApplicationSet `peakorder-services-prod`. 등록은 [서비스 Application 일원화](#서비스-application-일원화-applicationset) 절차로 prod 반영 일정에 맞춰 한다.
- `prod/platform-project.yaml`, `prod/metrics-server.yaml`: AppProject `platform-prod`(대상 `kube-system`·`istio-system`·`falco`)와 Application `metrics-server-prod`(#508). 매니페스트는 `deploy/platform/prod/metrics-server` → `base/metrics-server`(v0.9.1, dev와 같은 설정). prod HPA보다 먼저 수동 Sync한다.
- `platform-prod`·`dev/platform-project.yaml`(`platform-dev`)은 Istio(#510)·Falco(#575) 설치를 미리 허용한다(#577). Kyverno 허용과 Application `kyverno-<환경>`·`kyverno-policies-<환경>`은 #590에서 추가했다(구성·반영 순서: [docs/advanced/kyverno.md](../../docs/advanced/kyverno.md#devprod-배포-구성-590)). Application과 values는 각 담당 PR로 들어온다.
  - 저장소: `https://blob.istio.io/istio-release/charts`(`istio-release.r2.istio.io`로 redirect되지만 repoURL은 이 주소 그대로 쓴다), `https://falcosecurity.github.io/charts`
  - 허용 종류: 공식 차트(Istio base·istiod·cni 1.31.5, Falco 9.2.2와 Falcosidekick) 렌더 결과를 기준으로 하며 dev에는 Falco NetworkPolicy도 허용한다(#717). ConfigMap, Secret, Service, ServiceAccount, Deployment, DaemonSet, Role·RoleBinding, HPA, PDB(istiod 2개 이상일 때), ClusterRole·ClusterRoleBinding이다.
  - 클러스터 범위는 이름으로 좁혔다. Namespace는 `istio-system`·`falco`·`kyverno`만(Application의 `CreateNamespace=true`용), CRD는 `*.istio.io`·`*.kyverno.io`·`*.wgpolicyk8s.io`, admission webhook은 `istio*`만 허용한다(Kyverno webhook은 Kyverno가 실행 중에 만든다). Kyverno 등 다른 구성요소를 이 프로젝트로 배포할 때는 해당 이름을 추가한다.
  - ClusterRole·ClusterRoleBinding은 이름 제한이 없고, prod의 namespace 범위 허용은 기존 `kube-system`에도 적용된다. 그래서 이 프로젝트의 Application은 PR로만 추가·변경하고(필수 리뷰 대상), Argo CD UI·CLI에서 직접 만들거나 고치지 않는다.
  - Secret 허용은 Falcosidekick 차트가 설정 Secret을 만들기 때문이다. 알림 webhook 주소는 Git(values)에 넣지 않고 수동으로 만든 Secret을 `existingSecret`으로 참조한다.
  - Local 검증(2026-12-09, Local kind + Argo CD v3.6.1 임시 설치): `platform-dev`로 Istio 3개·Falco Application을 Sync해 4개 모두 Synced·Healthy. 허용 전에는 `resource :Namespace is not permitted`로 거부됐다. DaemonSet 허용을 빼면 `resource apps:DaemonSet is not permitted`로 거부되는 것도 확인했다. Falcosidekick의 helm test Pod는 Argo CD가 만들지 않는다.
  - Istio dev Application(#616): `dev/istio-base.yaml`(`istio-base-dev`) → `dev/istio-cni.yaml`(`istio-cni-dev`) → `dev/istiod.yaml`(`istiod-dev`) 순서로 수동 Sync한다. values는 `deploy/platform/istio/`(#586)를 main에서 읽는다.
  - Istio Application을 만들 때: istiod가 webhook의 `caBundle`·`failurePolicy`를 실행 중에 바꾸므로 `istio-base`·`istiod` Application 모두에 `ignoreDifferences`(`MutatingWebhookConfiguration`·`ValidatingWebhookConfiguration`에 `jqPathExpressions: [".webhooks[]?.clientConfig.caBundle", ".webhooks[]?.failurePolicy"]`)를 두어야 OutOfSync가 반복되지 않는다. `istio-base`에도 필요한 이유는 base 차트의 `istiod-default-validator`를 istiod가 바꾸기 때문이다(차트 값 `failurePolicy: Ignore`·caBundle 없음 → 실행 중 `Fail`·caBundle 있음, ekimje Local 확인). CRD는 `base` 차트를 `istiod`보다 먼저 Sync한다. Local에서 istiod의 `ignoreDifferences`를 빼면 `istio-validator-istio-system`이 OutOfSync가 되는 것을 확인했다. `istio-base` Application을 지워도 CRD 15개는 차트의 `helm.sh/resource-policy: keep` 때문에 남는다.
  - `istio-system`·`falco`에는 restricted를 강제하지 않는다. 공통 `falco` Namespace는 enforce privileged, audit·warn restricted다.
    - Istio: `istio-cni-node`가 root 실행, `SYS_ADMIN`·`NET_ADMIN` 추가, hostPath(`/opt/cni/bin`, `/etc/cni/net.d` 등)를 써서 `privileged: false`여도 restricted·baseline 모두 위반이다.
    - Falco: 노드 커널 이벤트를 수집하려고 host 접근(eBPF, hostPath)이 필요한 DaemonSet이다. #575는 modern eBPF와 `leastPrivileged` 구성을 우선 검증한다(전체 privileged 실행이 아님). 그래도 hostPath·추가 capability가 남아 restricted·baseline을 만족하지 않는다.
- 서비스 prod Application 6개(백엔드)는 dev처럼 `/spec/replicas` ignoreDifferences와 `RespectIgnoreDifferences=true`를 둔다(#508). HPA가 정한 Pod 수를 Sync가 되돌리지 않게 하기 위함이다.
- `prod/rabbitmq.yaml`, `prod/network-policies.yaml`: 공통 인프라 Application. 매니페스트는 `deploy/platform/prod/rabbitmq`·`deploy/platform/prod/network-policies`(Gateway·플랫폼 담당).
- 반영 순서: dev 검증 → prod overlay PR → 리뷰·승인·병합 → GitOps 담당이 Application을 하나씩 수동 Sync → 각 서비스 담당이 기능 확인. 병합만으로는 prod가 바뀌지 않는다.

### prod Gateway Application (#746)

직접 적용하던 `deploy/platform/gateway.yaml`을 prod에서 Argo CD가 관리한다. 직접 적용에 의존해 prod에 Envoy Proxy 2개 설정(#650)이 빠져 있었다(12/24 조회, Envoy 1개).

| 파일 | 내용 |
| --- | --- |
| `prod/gateway-project.yaml` | 전용 AppProject `gateway-prod`. `envoy-gateway-system`의 Gateway·EnvoyProxy와 GatewayClass `envoy`만 허용 |
| `prod/gateway.yaml` | Application `gateway-prod`. `deploy/platform`에서 `gateway.yaml` 하나만 읽는다. 수동 Sync, 자동 prune 없음 |

- `platform-prod`에 넣지 않은 이유: Istio·Falco 등 다른 Application도 `envoy-gateway-system`의 Secret·Deployment를 바꿀 수 있게 되기 때문이다.
- dev는 아직 직접 적용한다. dev의 EnvoyProxy에는 추적 설정(`telemetry`)이 따로 붙어 있어([gateway-tracing](../platform/dev/gateway-tracing/README.md)), 넘겨받을 때 남는지 먼저 시험해야 한다.
- `gateway.yaml`은 Local·dev·prod가 같이 쓴다. 병합하면 prod는 OutOfSync가 되고, Sync하기 전에는 바뀌지 않는다.

prod 등록과 Sync

1. 등록 전 상태를 기록하고 바뀔 내용을 확인한다(보기만 한다). `<SHA>`는 병합 커밋이다.
```sh
kubectl get gatewayclass,gateway,svc -n envoy-gateway-system -o custom-columns=KIND:.kind,NAME:.metadata.name,UID:.metadata.uid,IP:.status.addresses[*].value,LB:.status.loadBalancer.ingress[*].ip
kubectl diff -f https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team02-5xx/<SHA>/deploy/platform/gateway.yaml
```
2. AppProject를 먼저, Application을 나중에 등록한다. 등록만으로는 Gateway가 바뀌지 않는다.
3. **Sync하는 동안 접속이 잠깐 끊긴다.** 팀에 알리고 사용이 없는 시간에 한다. Prune은 켜지 않는다.
4. 확인: Synced·Healthy, Envoy 2개가 w1·w2에 1개씩, Gateway UID와 IP(`10.10.22.200`)가 1번과 같음, 외부 주소 200.

되돌리기

- Argo CD 관리만 떼기: Application `gateway-prod`를 지운다. finalizer가 없어 Gateway와 Envoy는 남는다.
- Envoy 설정까지 되돌리기: 이전 커밋 `858184d3dd43f3c71937d005b37e3cbb944859b4`로 Sync한다. 이때도 잠깐 끊긴다. Local에서는 같은 파일을 직접 적용해 1개로 돌아가는 것까지 확인했고, Argo CD로 되돌리는 것은 시험하지 않았다.
- 이전 커밋으로 되돌려도 Prune을 켜지 않으므로 EnvoyProxy `peakorder-proxy`는 남고, 앱은 OutOfSync로 보일 수 있다. Gateway가 참조하지 않아 동작에는 영향이 없으니 지우지 않고 둔다. 다시 최신 커밋으로 Sync하면 그대로 쓰인다.

Local 검증(2026-12-24, Local kind + Argo CD v3.6.1). prod와 같은 상태(11/20 설정, EnvoyProxy 없음, Envoy 1개)로 만든 뒤 시험했다.

| 시험 | 결과 |
| --- | --- |
| 등록 후 관리 대상 | EnvoyProxy·Gateway·GatewayClass 3개만 표시 |
| Sync | Synced·Healthy. Envoy 1개 → 2개, worker마다 1개 |
| 넘겨받기 | GatewayClass·Gateway·Service의 UID와 IP가 Sync 전과 같음 |
| Sync 중 접속 | 약 1초 간격 90회 중 85회 200, 5회 연결 실패(요청 제한 시간 2초) |
| Application 삭제 | Gateway·EnvoyProxy·PDB와 Envoy Pod 2개가 그대로 남음 |

prod 적용 결과(2026-12-24 15:51 Sync, revision `8996a59`)

| 확인 | 결과 |
| --- | --- |
| Envoy | 1개(w1) → 2개(w1·w2에 1개씩) |
| 넘겨받기 | GatewayClass·Gateway·Service의 UID와 IP(`10.10.22.200`)가 Sync 전과 같음 |
| Sync 중 접속 | 52회 중 6회 실패(15:51:31~15:51:41), 이후 90회 모두 200 |
| 수집 | 메트릭 대상 31/31 UP, 로그 Drop 0, Trace 수신 거절 0 |

worker 1대를 멈췄을 때 접속이 유지되는지는 아직 시험하지 않았다. 측정 기록은 #746 댓글에 있다.

### 초기 Prod 준비 기록 (2026-11-27)

| 항목           | 상태                                                                                                                                                                                                                                                  | 담당                   |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Argo CD        | v3.6.1 설치(11/26 15:21 KST, `install.yaml` `--server-side`). AppProject·서비스 Application 7개 등록(11/26)                                                                                                                                           | CI/CD                  |
| Gateway·도메인 | `peakorder-gateway`(`10.10.22.200`) Programmed, `https://peakorder.jpexstudio.com` 인증서 정상. Gateway 자체는 보존한다                                                                                                                               | 플랫폼(Gateway)        |
| Secret         | 9개 준비. Auth 3개·서비스별 DB 5개(DB 담당, 6개 DB 계정 실제 로그인 확인), `rabbitmq-secret`(플랫폼 담당). 값은 Git·문서·채팅에 남기지 않는다                                                                                                         | DB·Auth·플랫폼         |
| Auth           | 11/27 동기화 완료(Synced/Healthy, Flyway V1·V2, JWKS 200)                                                                                                                                                                                             | Auth                   |
| JWT 값         | issuer `https://peakorder.jpexstudio.com`(끝 슬래시 없음), audience `peakorder-api-prod`, JWKS `http://auth-service.peakorder.svc.cluster.local:8080/api/v1/auth/jwks`. 각 서비스 prod SecurityPolicy는 이 값과 글자까지 같아야 한다(다르면 전부 401) | Auth·각 서비스         |
| 관리자 API     | prod에서도 연다(팀 결정 11/26). dev와 같이 Gateway JWT(SecurityPolicy)와 서비스 역할 검사를 함께 둔다. Order는 SecurityPolicy가 적용되기 전에는 Sync하지 않는다(고객 경로가 신원 헤더를 지우지 않음)                                                  | 각 서비스·Gateway 리뷰 |
| 회원가입       | 연다(팀 결정 11/26). 시연용 약관 버전 `demo-v1`                                                                                                                                                                                                       | Auth                   |
| 연결 풀        | prod 6개 서비스 Hikari 4/1(t2-db `max_connections` 150, 보수적 합계 dev 120 + prod 24 = 144)                                                                                                                                                          | 각 서비스·DB           |

### 당시 동기화 계획 (11/30 실행 전)

1. Auth(완료) → Menu → Inventory
2. RabbitMQ(`rabbitmq-prod`) → Payment → Cooking → Order(SecurityPolicy 포함)
3. web-frontend
4. 모든 서비스 기능 확인 후 NetworkPolicy(`network-policies-prod`)

한 번에 하나씩 Sync하고, Synced/Healthy·Pod Ready·재시작 0을 확인한 뒤 다음으로 넘어간다. DB 연결 수는 DB 담당이 동기화 전후로 확인한다.

### prod Secret 계약 (이름·키만, 값은 Git 밖)

| Secret                                                                                 | 키                                                                         | 읽는 서비스                    |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------ |
| `auth-service-db`                                                                      | `DB_URL`, `DB_USER`, `DB_PASSWORD`                                         | Auth                           |
| `auth-service-runtime`                                                                 | `issuer`, `audience`, `key-id`, `allowed-origins`                          | Auth                           |
| `auth-service-jwt`                                                                     | `private-key.pem`, `public-key.pem` (prod 전용 RSA 2048, dev 키 복사 금지) | Auth                           |
| `menu-service-db`                                                                      | `MENU_DB_URL`, `MENU_DB_USERNAME`, `MENU_DB_PASSWORD`                      | Menu                           |
| `inventory-service-db`, `order-service-db`, `payment-service-db`, `cooking-service-db` | `DB_URL`, `DB_USER`, `DB_PASSWORD`                                         | 각 서비스                      |
| `rabbitmq-secret`                                                                      | `username`, `password` (RabbitMQ 첫 기동 때만 계정에 반영)                 | RabbitMQ·Order·Payment·Cooking |

- `DB_URL`은 `jdbc:postgresql://10.10.22.10:5432/<서비스>_prod`, `DB_USER`는 `<서비스>_prod_user`. t2-db는 prod 노드(`10.10.22.21~23`)에서만 prod DB 접속을 허용한다.

## 최종 배포·검증 상태 (2026-12-01)

기준 main `b14b0fc91842d406fe1a684a06d706c948aa7e27`. 위 11/27 준비 상태·계획은 역사 기록이며 현재 미완료 작업 목록이 아니다.

- Dev 서비스 Application 7개 자동 Sync(prune/selfHeal 끔), 백엔드6개 replicas 비교 제외·RespectIgnoreDifferences=true. monitoring-dev·logging-dev는 수동 Sync다.
- Prod는 서비스7개+RabbitMQ+NetworkPolicy의 Application9개가 11/30 Synced/Healthy로 확인됐다([#415 P-01](../../docs/integration-test/auth-cicd.md)). Prod HPA·모니터링은 미적용·시연 범위 제외다.
- **실제 순서:** NetworkPolicy 11/30 09:58 선적용 후 JWKS200·주문401·재시작/브로커 연결 확인, Order11:14·Menu11:15·Inventory11:32·Frontend13:51 순차 수동 Sync 기록이다. 위 계획의 “NetworkPolicy 마지막”과 실제를 구분한다.
- 최종 고정 이미지는 [종합 표](../../docs/development-changes.md#4-1-git-설정과-실행게시-근거)를 따른다. main 병합·GHCR 게시·실제 Sync·기능 PASS를 서로 대체하지 않는다.
- CT-09는 **Dev Frontend 한 서비스**의 Git PR 롤백(#469)·복원(#475), 각각 병합→Ready61초/2분50초·시험 응답 실패0이다. Prod 롤백 시험·DB 역마이그레이션 결과가 아니다.
- CT-10 완료·Dev 영업/접수 false/false 복원은 [최종 보고](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/193#issuecomment-7302543482)를 따른다. Prod 합의 범위 검증 완료와 Prod 실제 주문·결제·조리 E2E 미검증을 함께 유지한다.
- #186은 종료됐고 LimitRange·ResourceQuota·PDB·topologySpreadConstraints·Prod HPA·추가 쓰기 부하는 후속이다. 연결 예산144/147은 보수적 가정이며 동시 최악 상황 실측이 아니다.
