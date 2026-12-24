# prod 반영 절차 (CI/CD·이미지 보안·GitOps, #744)

기준: main `8796b29`의 Git 파일과 2026-12-24 09:51 KST prod 조회(읽기 전용, Secret은 이름·키만). 이번에 승인받아 실행하는 범위는 8절뿐이고, 나머지 단계는 각각 따로 승인받는다.

## 1. 지금 prod 상태 (2026-12-24 조회)

- 노드 3대 Ready. 앱 7개(Pod 1개씩)와 RabbitMQ 정상.
- Argo CD v3.6.1. Application 9개(서비스 7, rabbitmq, network-policies)는 수동 Sync이고 모두 Healthy·OutOfSync(11월 말 이후 Git 변경 미반영).
- AppProject는 `peakorder-prod` 하나이고 예전 상태다. ServiceAccount·PDB·HPA·Istio 종류가 없어, 갱신하지 않으면 서비스 Sync가 거부된다. `platform-prod`·`access-prod`는 없다.
- `peakorder`의 앱용 Secret 9개는 필요한 키까지 있다. `monitoring`의 `grafana-admin`·`alertmanager-discord`는 없다.
- `peakorder`·`argocd` namespace에 PSA 라벨이 없다. 실행 중인 앱에는 보안 설정(securityContext)이 없어, 서비스 Sync 전에 restricted를 강제하면 새 Pod가 거부된다.
- worker requests: w1 535m·1,984Mi, w2 400m·1,408Mi.
- Kyverno, RBAC, 서비스 ApplicationSet, metrics-server, 모니터링, 메시는 반영 전.
- 실행 중인 서비스 이미지 7개는 서명 도입(#543) 전 이미지다. Git은 #738로 서명된 이미지 digest로 바뀌었다.

## 2. Git의 dev와 prod 차이

| 항목 | 차이 | 성격 |
| --- | --- | --- |
| HPA(백엔드 6개) | 최대 개수가 dev 3, prod 2 | DB 연결 한도 때문에 정한 차이(#743) |
| 서비스 이미지 | 같은 이미지. prod는 digest로 고정(#738) | 서비스 Sync 때 반영 |
| network-policies·rabbitmq·rbac·metrics-server | 없음 | 같음 |
| kyverno-policies | prod만 `Audit·Warn` | 임시 예외(서명 이미지 배포 전) |

메시·추적·모니터링·Falco는 각 담당 PR에서 다룬다.

## 3. 팀에서 정할 것

| 항목 | 제안 |
| --- | --- |
| 8절 등록 실행 | 승인 후 시작 시각을 공지하고 lth1202가 실행한다 |
| PSA 라벨(`peakorder`, `argocd`) | 이번 승인 범위에서 뺀다. 두 namespace 각각 실행 중인 Pod의 restricted 호환성과 새 Pod 생성을 확인한 뒤 따로 승인받는다. `peakorder`는 모든 서비스와 RabbitMQ Sync가 끝난 뒤에 확인한다. `namespaces.yaml`은 Argo CD 대상이 아니라 적용 방법도 그때 정한다 |
| CPU requests 조정 여부 | 9절. 전체 배포를 판정하기 전에 정한다 |

## 4. 반영 순서

12/23 팀 배포 계획의 순서를 따르고, 이 문서의 담당 범위만 적는다.

| 순서 | 할 일 | 확인 |
| --- | --- | --- |
| 1 | (완료) 서비스 이미지 승격(#738). 병합만으로 prod는 안 바뀐다 | 7개 서명 확인, digest 고정 |
| 2 | AppProject 3개, 서비스 ApplicationSet, `metrics-server-prod` | 8절 |
| 3 | `kyverno-prod` → `kyverno-policies-prod` 등록·Sync(`Audit·Warn`) | admission 2개가 다른 노드에서 Running |
| 4 | `rbac-prod` 등록·Sync | 권한 확인 |
| 5 | 서비스 Sync를 하나씩. 순서는 11/30 계획을 기본으로 각 담당과 확정 | Pod 2개 Ready, 마이그레이션(order V7, cooking V4), 기능 확인 |
| 6 | PSA 라벨. namespace별 확인 후 별도 승인(3절) | 새 Pod 정상 생성 |
| 7 | 정책 결과 위반 0건 확인 → `Audit·Warn` patch를 지우는 PR → Sync | 서명 없는 이미지 dry-run 거부 |

- Sync는 Argo CD 화면이나 CLI로 한다. Application에 operation을 직접 넣으면 `ServerSideApply`가 빠져 Kyverno CRD 적용이 실패한다.
- 첫 서비스 Sync에는 이미지뿐 아니라 그동안 쌓인 변경(ServiceAccount, securityContext, PDB, HPA, 노드 분산)이 함께 들어간다. Sync 전에 diff와 DB 백업·복구 방법을 확인한다.

## 5. Kyverno에 필요한 자원

| 구성 | 개수 | CPU 요청 | 메모리 요청 | 메모리 한도 |
| --- | --- | --- | --- | --- |
| admission | 2 (서로 다른 worker) | 200m | 384Mi | 768Mi |
| background·cleanup·reports | 각 1 | 300m | 384Mi | 768Mi |
| 합계 | 5 | 500m | 768Mi | 1536Mi |

반영 전에 worker별 남은 요청량을 확인한다.

## 6. 중단 조건

- ApplicationSet 등록 후 기존 앱의 UID·Sync 이력이 바뀌거나 Pod가 다시 뜸
- 새 Pod가 5분 넘게 Ready가 되지 않음
- 새 Kyverno admission이 5분 넘게 Pending
- 정상 이미지가 거부됨(`FailedCreate`)

## 7. 되돌리기

| 대상 | 방법 |
| --- | --- |
| 서비스 이미지·설정 | 승격 PR을 revert → 수동 Sync |
| AppProject·ApplicationSet·Metrics Server | 8절의 되돌리기 |
| Kyverno | docs/advanced/kyverno.md의 되돌리기·비상 해제 |

**주의**
- 승격 전 prod 이미지는 서명이 없다. 4절 7번(차단 전환) 뒤에는 그 이미지로 되돌릴 수 없다. 안정 확인 전에는 7번을 하지 않는다.
- 실패 정책 Fail은 prod에도 적용된다. `Audit·Warn`이어도 Kyverno가 응답하지 못하면 `peakorder`의 새 Pod가 만들어지지 않는다.

## 8. 등록 절차 (4절의 2번)

팀 승인과 시작 공지 뒤에 한다. 결과는 #744에 남긴다. AppProject·ApplicationSet·Application은 Argo CD가 스스로 등록하지 못해 `kubectl apply`로 등록한다(11/26 최초 등록과 같은 방식).

**승인 범위에 없는 것**

- 기존 앱 9개의 Sync, Kyverno·메시 설치
- PSA 라벨(3절)
- `monitoring-prod`·`logging-prod` 등록과 모니터링 Secret. #735의 PR과 승인으로 따로 진행한다.

**진행 규칙**

- 같은 터미널에서 `~/prod-reg`에 있는 상태로 이어서 한다. 다시 접속했으면 0)의 함수와 변수만 다시 넣는다(`snap before`는 다시 하지 않는다. 백업을 덮어쓴다).
- 블록을 하나씩 실행하고 결과를 확인한 뒤 다음으로 간다. 앞 명령이 실패하면 같은 블록의 다음 명령은 실행되지 않는다.
- 호스트 키 경고, diff·dry-run 오류, 예상과 다른 변경이 나오면 적용하지 않고 멈춘다.

**0) 준비와 백업** (`t2-prod-cp`)

```bash
SHA=8796b295ebab3458b7a70093611612a7dddafe61   # 승인받은 커밋
REPO="https://github.com/ktcloud-cloudnative-2026/team02-5xx"
RAW="https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team02-5xx/${SHA}/deploy/argocd/prod"
SET="${REPO}//deploy/argocd/services/overlays/prod?ref=${SHA}"
# kubectl diff는 차이가 있으면 1, 오류면 2 이상으로 끝난다. 오류일 때만 실패로 본다.
precheck() { kubectl diff "$@"; [ $? -le 1 ] && kubectl apply --dry-run=server "$@"; }
confirm() { read -r -p "위 결과가 예상과 같으면 yes: " a && [ "$a" = yes ]; }
snap() {
  kubectl -n argocd get applications -o json > "apps-$1.json" &&
  kubectl -n peakorder get pods -o json | jq -S '[.items[] | {name: .metadata.name, uid: .metadata.uid, restarts: [.status.containerStatuses[].restartCount]}]' > "pods-$1.json"
}
# 기존 앱의 UID·Sync 이력·자동 Sync 꺼짐·spec(ignoreDifferences, syncPolicy 제외)과 Pod를 비교한다.
compare() {
  jq -en --slurpfile b apps-before.json --slurpfile a apps-after.json '
    def n: [.items[] | {name: .metadata.name, uid: .metadata.uid, last: .status.operationState.finishedAt,
      history: (.status.history // [] | length), spec: (.spec | del(.ignoreDifferences, .syncPolicy))}] | sort_by(.name);
    ($b[0] | n) == ($a[0] | n) and ([$a[0].items[] | select(.spec.syncPolicy.automated != null)] | length == 0)' &&
  diff pods-before.json pods-after.json && echo "기존 앱과 Pod 변화 없음"
}
[ "$(hostname)" = t2-prod-cp ] && mkdir -p ~/prod-reg && cd ~/prod-reg && snap before &&
  kubectl -n argocd get appproject peakorder-prod -o json > project-before.json &&
  jq -r '.items[].metadata.name' apps-before.json
```

- 기존 앱 9개의 이름이 나와야 한다. 이 파일들이 되돌릴 때 쓰는 백업이다.

**1) AppProject 3개**

```bash
F=(-f "${RAW}/project.yaml" -f "${RAW}/platform-project.yaml" -f "${RAW}/access-project.yaml")
precheck "${F[@]}" && confirm && kubectl apply "${F[@]}" && kubectl -n argocd get appprojects,applications
```

- `peakorder-prod`는 허용 종류 7개(ServiceAccount, PDB, HPA, Istio 4종)가 늘기만 하고 빠지는 것은 없어야 한다.
- 기존 앱 9개는 계속 Healthy여야 한다.

**2) 서비스 ApplicationSet**

```bash
precheck -k "${SET}" && confirm && kubectl apply -k "${SET}" && sleep 15 && snap after && compare
kubectl -n argocd get applicationset peakorder-services-prod -o jsonpath='{range .status.conditions[*]}{.type}={.status} {.message}{"\n"}{end}'
jq -c '.items[] | [.metadata.name, .metadata.ownerReferences[0].name, .spec.ignoreDifferences, .spec.syncPolicy]' apps-after.json
```

- `true`와 "기존 앱과 Pod 변화 없음"이 나와야 한다. 아니면 아래 "ApplicationSet 되돌리기"를 한다.
- 마지막 목록에서 정상인 변경은 두 가지뿐이다. 서비스 7개의 OWNER가 `peakorder-services-prod`가 되고, 백엔드 6개에 `ignoreDifferences`(replicas)와 `RespectIgnoreDifferences=true`가 추가된다. #508 변경이 prod에 등록된 적이 없어서 생기는 차이다.
- `rabbitmq-prod`·`network-policies-prod`는 아무것도 바뀌지 않아야 한다.

**3) Metrics Server**

등록 파일은 SHA로 고정하지만 Application은 `main`을 읽는다. 등록 전에 `main`의 내용이 승인한 커밋과 같은지 확인하고, 다르면 멈춘다.

```bash
P="${REPO}//deploy/platform/prod/metrics-server"
kubectl kustomize "${P}?ref=${SHA}" > ms-approved.yaml && kubectl kustomize "${P}?ref=main" > ms-main.yaml &&
  diff ms-approved.yaml ms-main.yaml && echo "승인한 내용과 같음" &&
  precheck -f "${RAW}/metrics-server.yaml" && confirm && kubectl apply -f "${RAW}/metrics-server.yaml"
```

Argo CD 화면에서 `metrics-server-prod`만 연다. diff가 새 리소스 9개(ServiceAccount, Service, Deployment, APIService, ClusterRole 2, ClusterRoleBinding 2, RoleBinding)뿐인지 본 뒤, Sync 창의 Revision에 승인한 SHA를 넣고 Sync한다. 그다음 확인한다.

```bash
kubectl -n argocd get application metrics-server-prod -o jsonpath='{.status.sync.status} {.status.health.status} {.status.operationState.syncResult.revision}{"\n"}' &&
  kubectl -n kube-system rollout status deploy/metrics-server --timeout=120s &&
  kubectl wait --for=condition=Available apiservice/v1beta1.metrics.k8s.io --timeout=120s &&
  kubectl top nodes && kubectl -n peakorder top pods
```

성공 기준:

- Application이 Synced·Healthy이고 Sync한 revision이 승인한 SHA다.
- APIService가 Available이다.
- `kubectl top`에 노드 3대와 `peakorder` Pod 8개의 값이 나온다.

**되돌리기**

ApplicationSet: 먼저 ApplicationSet만 지우고(Application과 앱은 남는다) 기존 앱의 spec을 백업으로 복원한다. 순서를 바꾸면 ApplicationSet이 다시 덮어쓴다.

```bash
[ -s apps-before.json ] && kubectl -n argocd delete applicationset peakorder-services-prod --cascade=orphan &&
for app in $(jq -r '.items[].metadata.name' apps-before.json); do
  jq --arg n "$app" '[{op: "replace", path: "/spec", value: (.items[] | select(.metadata.name == $n) | .spec)}]' apps-before.json > restore.json &&
    kubectl -n argocd patch application "$app" --type json --patch-file restore.json || break
done
snap after && compare
```

AppProject: `peakorder-prod`는 백업한 spec으로 복원한다. 새로 만든 두 개는 쓰는 Application이 없을 때만 지운다.

```bash
jq '[{op: "replace", path: "/spec", value: .spec}]' project-before.json > restore-project.json &&
  kubectl -n argocd patch appproject peakorder-prod --type json --patch-file restore-project.json
```

Metrics Server: 성공 기준을 채우지 못하면 이 Application과 그 리소스만 지운다. 설치 전 prod에는 metrics-server 리소스가 없었으므로(12-24 조회) 지우면 설치 전 상태가 된다.

```bash
kubectl -n argocd patch application metrics-server-prod --type merge -p '{"metadata":{"finalizers":["resources-finalizer.argocd.argoproj.io"]}}' &&
  kubectl -n argocd delete application metrics-server-prod --timeout=120s
kubectl -n kube-system get deploy,svc,sa | grep metrics-server
kubectl get apiservice,clusterrole,clusterrolebinding -o name | grep metrics
```

- 마지막 두 명령의 결과가 비어 있어야 한다. HPA(#743)를 Sync한 뒤에는 HPA가 이 값을 쓰므로 지우기 전에 이중화 담당과 확인한다.

## 9. CPU 여유 (2026-12-24 계산)

dev worker 2대의 requests 합계(CPU 4,310m, 메모리 12,290Mi)를 prod에 그대로 올린다고 본 어림값이다. worker 1대 장애 줄은 노드당 DaemonSet requests(230m, 914Mi)를 한 번 뺐다.

| 상황 | CPU requests | 메모리 requests |
| --- | --- | --- |
| worker 2대 | 4.31 / 8코어 (54%) | 12,290 / 31,652Mi (39%) |
| worker 1대 장애 | 4.08 / 4코어 (102%) | 11,376 / 15,826Mi (72%) |

- 분모는 할당 가능량(allocatable)이다. prod worker는 전체 CPU와 할당 가능 CPU가 모두 4코어다(12-24 조회). 시스템용으로 따로 빼 둔 CPU가 없다는 뜻이라, 실제 여유는 표보다 작다.
- 12-18 계산(98%, [env-parity.md](env-parity.md) 3절)보다 늘었다. Falco 등이 더해졌기 때문이다. 서비스 Pod를 2개로 고정하는 #743 기준과 같다.
- #734의 dev worker 장애 시험에서도 남은 worker의 자원이 모자라 일부 대체 Pod가 Pending이 됐다.

**판정 조건:** 아래를 다시 계산하기 전에는 prod가 전체 배포나 이중화를 수용할 수 있다고 판정하지 않는다. 8절의 등록과 Metrics Server 설치는 이 판정이 아니다.

- 최종 prod requests와 노드별 allocatable, DaemonSet
- 시스템 예약분(지금은 없음)
- 롤링 업데이트 중 추가되는 Pod
- DB 연결 한도(147)
- worker 1대 장애 때 남은 worker의 수용량
