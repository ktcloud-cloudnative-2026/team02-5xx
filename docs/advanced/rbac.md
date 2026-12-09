# 사용자 RBAC와 ServiceAccount 권한 (#579)

계획서 요구사항 "k8s RBAC 기반 사용자 및 ServiceAccount 최소 권한 적용"을 위한 구성이다. 진행 순서는 **Local kind 검증 → PR 리뷰 → 병합 → dev 반영 → prod 반영**이다. 지금은 Local 검증 단계다.

## 현재 상태 (dev 읽기 전용 조회, 2026-12-09)

- **사용자**: 팀원 모두 `t2-dev-cp`에서 kubeadm의 `kubernetes-admin`(그룹 `kubeadm:cluster-admins` → cluster-admin)을 함께 쓴다. 사람별 계정·권한 구분이 없다.
- **앱 ServiceAccount**: `peakorder`에는 `default`만 있고 RoleBinding이 없다. 앱·RabbitMQ·Redis는 API 토큰 자동 마운트를 껐다(#516, #527).

## 역할

매니페스트: `deploy/platform/base/rbac/` (Local·Dev·Prod 공통, overlay `deploy/platform/{local,dev,prod}/rbac`)

| 그룹 | 대상 | 권한 |
| --- | --- | --- |
| `team02:viewers` | 팀원 전원 | 기본 `view`(namespace 리소스, Secret 제외)와 `team02-viewer`(노드·namespace·PV·StorageClass·CRD·webhook·Argo CD Application·Gateway·모니터링 CR·Istio 설정·metrics 조회) |
| `team02:operators` | 장애 시험·대응 담당 | `peakorder`·`monitoring`: Pod 삭제·eviction·port-forward, Deployment·StatefulSet replica 조정(scale 하위 리소스). `envoy-gateway-system`·`kube-system`: Pod 삭제·eviction·port-forward |
| `kubernetes-admin` (기존) | 비상용·GitOps 담당 | 변경 없음. 일상 사용에서 빼는 시점은 팀 합의 후 정한다 |

operators 인증서에는 `team02:viewers`도 함께 넣는다(조회 권한은 viewers에서 받는다). Istio 설치 후 `istio-system`의 Pod 삭제 권한(istiod 장애 시험)은 메시 작업(#510)에서 RoleBinding을 추가한다.

넣지 않은 권한과 이유:

- **Secret 조회**: DB·JWT·RabbitMQ 자격 증명이 들어 있다.
- **`exec`**: 컨테이너 안에서 환경 변수로 주입된 Secret 값을 볼 수 있다.
- **Deployment 본문 수정(patch)**: Secret을 환경 변수로 꺼내거나 이미지를 바꿀 수 있다. 재시작은 Pod 삭제로 한다. dev는 Argo CD가 Git 값을 기준으로 관리하므로 변경은 PR로 한다.
- **RBAC 변경·Pod 생성**: 권한 상승 경로다.

장애 시험 절차(`tests/k6/README.md`)의 Pod 삭제 대상(`peakorder`, `envoy-gateway-system`의 proxy, `kube-system`의 CoreDNS)은 operators로 할 수 있다. 노드 장애(kubelet stop)는 노드 SSH 작업이라 RBAC와 무관하다.

## Local 검증 결과 (2026-12-09)

환경은 팀 Local 구성(`deploy/local`)이다. `kubectl apply -k deploy/platform/local/rbac`로 적용한 뒤, 사용자 가장(`--as`, `--as-group`)으로 `kubectl auth can-i`를 실행했다. 하위 리소스는 `--subresource`로 확인했다.

| 동작 | viewers | operators | 그룹 없음 |
| --- | --- | --- | --- |
| Pod·로그 조회, 노드 목록, PolicyReport·Argo CD Application 조회 | 허용 | 허용 | 거부 |
| Secret 조회 (namespace, 전체) | 거부 | 거부 | 거부 |
| Pod 삭제 `peakorder`·`kube-system` | 거부 | 허용 | 거부 |
| Pod 삭제 `argocd` | 거부 | 거부 | 거부 |
| port-forward·eviction `peakorder` | 거부 | 허용 | 거부 |
| `exec` | 거부 | 거부 | 거부 |
| replica 조정 `peakorder` / `kube-system` | 거부 | 허용 / 거부 | 거부 |
| Deployment 본문 수정, Pod 생성, RoleBinding 생성, ClusterRole escalate | 거부 | 거부 | 거부 |

CSR로 시험 사용자 인증서(`O=team02:viewers`, `O=team02:operators`, 유효 1시간)를 실제 발급해 kubeconfig로 접속했다. `auth whoami`에 두 그룹이 표시됐다. Pod 조회·삭제와 replica 조정은 성공했고, Secret 조회·`exec`·이미지 변경은 Forbidden이었다. 시험 CSR과 키는 검증 후 지웠다.

## 사용자 인증서 발급·회수 절차

인증서는 Kubernetes CSR API(`kubernetes.io/kube-apiserver-client`)로 발급한다. **개인 키는 본인 PC에서만 만들고 Git·채팅·문서에 올리지 않는다.** CSR 파일은 공개 정보라 전달해도 된다.

1. 팀원(본인 PC): 키와 CSR을 만든다. `CN`은 GitHub ID, `O`는 그룹이다.

   ```sh
   openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out <id>.key
   openssl req -new -key <id>.key -subj "/CN=<id>/O=team02:viewers" -out <id>.csr
   ```

   operators는 `-subj "/CN=<id>/O=team02:viewers/O=team02:operators"`로 만든다.

2. GitOps 담당(클러스터): CSR을 등록·승인하고 인증서를 돌려준다. 유효 기간은 30일로 한다.

   ```sh
   cat <<EOF | kubectl apply -f -
   apiVersion: certificates.k8s.io/v1
   kind: CertificateSigningRequest
   metadata:
     name: <id>-<yyyymmdd>
   spec:
     request: $(base64 -w0 <id>.csr)
     signerName: kubernetes.io/kube-apiserver-client
     expirationSeconds: 2592000
     usages: [client auth]
   EOF
   kubectl certificate approve <id>-<yyyymmdd>
   kubectl get csr <id>-<yyyymmdd> -o jsonpath='{.status.certificate}' | base64 -d > <id>.crt
   ```

   승인 전에 CSR 안의 그룹이 요청한 역할과 맞는지 `openssl req -in <id>.csr -noout -subject`로 확인한다.

3. 팀원: 받은 인증서와 본인 키로 kubeconfig를 만든다. CA와 API 주소는 기존 kubeconfig의 cluster 항목을 쓴다.

   ```sh
   kubectl config set-credentials <id> --client-certificate=<id>.crt --client-key=<id>.key --embed-certs
   kubectl config set-context <id>@dev --cluster=<기존 cluster 이름> --user=<id>
   kubectl auth whoami
   ```

회수:

- Kubernetes는 발급한 인증서를 폐기할 수 없다. 그래서 유효 기간을 30일로 짧게 두고, 만료되면 다시 발급한다.
- RBAC에는 거부 규칙이 없어 특정 사람만 막을 수 없다. 즉시 막아야 하면 Binding의 그룹 이름을 바꾸고 남은 인원을 새 그룹으로 다시 발급한다.
- 역할이 바뀌면 새 그룹으로 다시 발급한다.

## ServiceAccount 권한 현황 (dev 읽기 전용, 2026-12-09)

`kube-system`을 제외하고 ClusterRoleBinding으로 클러스터 권한을 받은 ServiceAccount다.

| 수준 | ServiceAccount |
| --- | --- |
| 전체 권한(`*`) | `argocd/argocd-application-controller` (Argo CD 기본 설치. 모든 리소스를 배포하는 역할이며, AppProject 허용 목록으로 범위를 제한한다) |
| Secret 조회 포함 | `argocd/argocd-server`, `argocd/argocd-applicationset-controller`, `envoy-gateway-system/envoy-gateway`, `monitoring/monitoring-kube-prometheus-operator`, `tigera-operator/tigera-operator` |
| 그 외 | Calico, MetalLB, local-path-provisioner, Alloy, Prometheus, kube-state-metrics |
| 권한 없음 | `peakorder`의 앱·RabbitMQ·Redis (`default` ServiceAccount, 토큰 마운트 끔) |

설치형 구성요소의 기본 권한은 각 도구의 동작에 필요해 이번에는 바꾸지 않는다. 서비스별 ServiceAccount는 메시 작업(#510)에서 추가하며, RoleBinding 없이 쓴다.

## dev·prod 반영안 (리뷰 대상)

- **배포 경로**: `platform-dev`·`platform-prod` AppProject(#577)에 대상 namespace(`peakorder`, `monitoring`, `envoy-gateway-system`)를 추가하고, Application `rbac-dev`·`rbac-prod`로 `deploy/platform/{dev,prod}/rbac`를 배포한다. prod는 수동 Sync한다.
- **사용자 전환**: 역할을 배포한 뒤 팀원별 인증서를 발급한다. `kubernetes-admin`의 일상 사용을 멈추는 시점은 팀과 합의한다. 장애 시험·발표 준비 일정과 겹치지 않게 한다.
