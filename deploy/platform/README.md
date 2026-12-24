# platform (공통 인프라)

RabbitMQ, Gateway, Namespace 등 서비스들이 함께 쓰는 인프라 매니페스트입니다.

[Dev Falco 통합 검증 결과 및 GitOps 복구 절차 (#717)](dev/verification.md)

## 1. Argo CD 설치 (v3.6.1 고정)
```bash
kubectl create namespace argocd
kubectl apply -n argocd --server-side --force-conflicts \
  -f https://raw.githubusercontent.com/argoproj/argo-cd/v3.6.1/manifests/install.yaml
```
> 일반 `kubectl apply`는 ApplicationSet CRD 크기 제한(256KB) 에러가 나므로 `--server-side`를 사용합니다.

## 2. Namespace 먼저 만들기
Secret을 넣을 `peakorder` 네임스페이스가 있어야 다음 단계가 성공합니다.
```bash
kubectl apply -f namespaces.yaml
```

Pod Security Admission(#529): `namespaces.yaml`의 라벨로 namespace별 Pod 권한 기준을 강제합니다.

| namespace | 강제(enforce) | 경고·감사(warn·audit) | 비고 |
|---|---|---|---|
| peakorder | restricted | restricted | 서비스·플랫폼 권한 제한(#516·#527) 적용 후. Istio sidecar는 istio-cni 사용이 전제 |
| argocd | restricted | restricted | |
| monitoring | 없음 | 없음 | node-exporter·Alloy가 hostPath·host namespace 사용 |

라벨을 바꾸기 전에 `kubectl label --dry-run=server --overwrite ns <namespace> pod-security.kubernetes.io/enforce=<등급>`으로 기존 Pod 위반 여부를 먼저 확인합니다(경고로 위반 Pod가 표시됨).

## 3. Secret 만들기
실제 값은 Git에 올리지 않습니다. 팀 비공개 채널에서 받아 입력하세요.
```bash
kubectl create secret generic rabbitmq-secret -n peakorder \
  --from-literal=username='<사용자이름>' \
  --from-literal=password='<비밀번호>'
```
> RabbitMQ 아이디·비밀번호는 저장 공간(PVC)이 비어 있는 **첫 기동 때만** 적용됩니다. 이후 `rabbitmq-secret`을 바꿔도 RabbitMQ 비밀번호는 바뀌지 않습니다.
## 4. 나머지 적용
```bash
kubectl apply -f gateway.yaml
kubectl apply -k dev/rabbitmq      # 내용은 base/rabbitmq (#503)
```

> prod의 `gateway.yaml`은 #746부터 Argo CD Application `gateway-prod`(수동 Sync)로 반영합니다. prod에 직접 적용하지 않습니다([절차](../argocd/README.md#prod-gateway-application-746)). 위 `kubectl apply -f gateway.yaml`은 dev·Local용입니다.

> dev는 #711부터 RabbitMQ·NetworkPolicy·metrics-server를 Argo CD Application(`rabbitmq-dev`·`network-policies-dev`·`metrics-server-dev`, 수동 Sync)으로 관리합니다. 아래 `kubectl apply -k dev/...`는 Argo CD 등록 전 새 클러스터를 처음 만들 때만 씁니다. 등록 뒤 변경은 PR 병합 후 Argo CD Sync로 합니다([deploy/argocd/README.md](../argocd/README.md#dev-플랫폼-application-711)).

### NetworkPolicy (`base/network-policies/`)

`peakorder`에 들어오는 요청을 **기본 차단**하고 서비스별로 필요한 호출만 엽니다(Gateway 우회 차단, #112). namespace 전체 통신에 바로 영향을 주므로 **접속한 클러스터를 반드시 확인**한 뒤 적용합니다.

```bash
hostname                          # t2-dev-cp 인지 확인
kubectl config current-context    # dev 클러스터인지 확인
kubectl apply --dry-run=server -k dev/network-policies
kubectl apply -k dev/network-policies
```

- **prod에는 이 명령으로 적용하지 않습니다.** prod NetworkPolicy는 CLAUDE.md 8절에 따라 Git PR → Argo CD 경로로 적용합니다(prod Argo CD 구성 후 별도 작업). prod 일회성 예외(#169·PR #171)는 `namespaces.yaml`·`gateway.yaml` 두 파일에만 해당합니다.
- 새 서비스를 배포할 때는 이 파일에 허용 규칙을 같이 추가해야 합니다. 허용 명단은 아래 표를 따릅니다.

| 받는 쪽 | 허용하는 보내는 쪽 |
|---|---|
| auth-service, web-frontend, order-service | Gateway(`envoy-gateway-system`), 모니터링(`monitoring`) |
| menu-service | Gateway, 모니터링, order-service, cooking-service, inventory-service |
| cooking-service | Gateway, 모니터링, order-service |
| inventory-service | Gateway, 모니터링, order-service |
| payment-service | 모니터링, order-service |
| rabbitmq (5672) | order-service, payment-service, cooking-service |
| rabbitmq (15692) | 모니터링(`monitoring`) |

**한계**
- `namespaceSelector`로 허용한 namespace(Gateway·모니터링)는 그 안의 모든 Pod를 신뢰합니다. 같은 `app` 라벨을 단 Pod나 허용된 내부 호출자가 침해된 경우의 사칭은 이 정책만으로 막지 못합니다.
- Kubernetes NetworkPolicy는 대상 Pod가 실행 중인 **같은 노드에서 오는 트래픽**을 차단하는 수단이 아닙니다([공식 문서](https://kubernetes.io/docs/concepts/services-networking/network-policies/#what-you-cant-do-with-network-policies-at-least-not-yet)). 노드 접근 권한 관리가 함께 필요합니다.
- 모니터링은 앱 포트 8080과 RabbitMQ 지표 포트 15692만 허용합니다(#197). RabbitMQ 5672에는 모니터링이 접근할 수 없습니다.

### metrics-server (`base/metrics-server/`) — #508

HPA와 `kubectl top`이 쓰는 리소스 사용량 API입니다. 공식 v0.9.1 매니페스트를 그대로 보관하고, kubeadm kubelet 인증서 때문에 `--kubelet-insecure-tls`만 patch로 더합니다.

- dev: Argo CD `metrics-server-dev`(프로젝트 `platform-dev`, #711)로 수동 Sync합니다. 처음에는 직접 설치했고, `dev/metrics-server`와 내용이 같아 Sync로 넘겨받았습니다.
- prod: Argo CD `metrics-server-prod`(프로젝트 `platform-prod`)로 수동 Sync합니다. 확인: `kubectl top nodes`.

## 5. 확인
```bash
kubectl get pod -n peakorder   # rabbitmq-0 Running
kubectl get pvc -n peakorder   # data-*-0 Bound
kubectl get pod -n argocd      # 전부 Running
```
## 6. 서비스에서 접속하는 주소
같은 `peakorder` 네임스페이스의 서비스는 아래 주소로 접속합니다. 서비스 배포 시 환경 변수에 넣습니다(앱 기본값 `localhost`는 클러스터에서 동작하지 않음).

| 대상 | 환경 변수 | 값 |
|---|---|---|
| RabbitMQ | `RABBITMQ_HOST` / `RABBITMQ_PORT` | `rabbitmq` / `5672` |

## prod 일회성 예외 적용 기록 (2026-11-20)

강사 제공 prod 공개 주소(`peakorder.jpexstudio.com`, Cloudflare HTTPS → 터널 → prod Gateway IP:80)를 연결하려면 prod에 Gateway가 있어야 합니다. prod에는 아직 Argo CD Application이 없어 **"prod 직접 `kubectl apply` 금지" 규칙의 일회성 예외**로 적용합니다.

| 항목 | 내용 |
|---|---|
| 승인 | 팀장 승인(일회성 예외), Argo CD 담당 확인 |
| 범위 | `namespaces.yaml`, `gateway.yaml` **두 파일만** (아래 고정 커밋 기준) |
| 사전 확인 | prod에 Envoy Gateway(`envoy-gateway` 1/1), MetalLB `prod-pool`(10.10.22.200-10.10.22.223) 설치됨, GatewayClass·Gateway·`peakorder` namespace 없음 |
| 영향 확인 | 적용 전 `kubectl diff`와 `--dry-run=server`로 기존 prod 리소스 변경 여부 확인 |
| 후속 | prod Argo CD Application 구성 시 이 리소스도 GitOps 관리 대상으로 전환 → `gateway.yaml`은 #746에서 `gateway-prod`로 전환 |

적용 명령(prod control plane, main 커밋 고정 — 두 파일은 dev와 같은 내용):
```bash
REV='858184d3dd43f3c71937d005b37e3cbb944859b4'
B="https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team02-5xx/${REV}/deploy/platform"
kubectl diff -f "$B/namespaces.yaml" -f "$B/gateway.yaml"
kubectl apply --dry-run=server -f "$B/namespaces.yaml" -f "$B/gateway.yaml"
kubectl apply -f "$B/namespaces.yaml" -f "$B/gateway.yaml"
kubectl get gateway -A
```

결과(Gateway 상태·ADDRESS, bastion `curl` 응답)는 이 PR 댓글과 팀 채널에 남깁니다. 공개 주소가 붙으면 Gateway를 지우고 다시 만들지 않습니다(IP가 바뀌면 강사에게 알림).
