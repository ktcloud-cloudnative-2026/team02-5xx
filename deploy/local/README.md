# Peak Order Local Environment

## 공통 환경 구성

| 항목 | 구성 |
| --- | --- |
| Container Runtime | Docker |
| kind | v0.33.0 |
| Kubernetes | v1.37.0 |
| kubectl | v1.37.2 권장 |
| Architecture | AMD64 / ARM64 |
| Control Plane | 1대 |
| Worker | 2대 |
| Cluster | peakorder-local |
| Context | kind-peakorder-local |
| Pod CIDR | 10.244.0.0/16 |
| Service CIDR | 10.96.0.0/12 |
| CNI | Calico v3.33.0 |
| API Server | 127.0.0.1 |
| Envoy Gateway | v1.9.3 |
| MetalLB | v0.16.1 (L2) |
| Host Access | localhost:8080 (port-forward) |

## 시스템 요구사항 후보

| 항목 | 최소 | 권장 |
| --- | --- | --- |
| Host RAM | 16GB | 32GB |
| Virtual CPU | 4 vCPU | 8 vCPU 이상 |
| Virtual RAM | 8GB | 16GB |
| Disk | 50GB | 80GB 이상 |

실제 환경 구축 및 리소스 측정 후 확정한다.

## 공통 설정 파일

- `kind-config.yaml`: 클러스터 구성 및 노드 이미지 버전 정의
- `verification.md`: 구축 검증 및 리소스 측정 기록
- `calico-installation.yaml`: Calico 공통 네트워크 설정
- `metallb-pool.example.yaml`: 개인 환경별 LoadBalancer IP Pool 설정 양식

## 클러스터 생성 및 삭제

저장소 루트에서 실행한다.

### 생성

```sh
kind create cluster --config deploy/local/kind-config.yaml
```

### 삭제

```sh
kind delete cluster --name peakorder-local
```

클러스터 삭제 시 노드 내부의 데이터와 리소스도 삭제된다.

## 네트워크 인프라 구성

### Calico

```sh
kubectl --context kind-peakorder-local apply --server-side -f https://raw.githubusercontent.com/projectcalico/calico/v3.33.0/manifests/v1_crd_projectcalico_org.yaml
kubectl --context kind-peakorder-local apply --server-side -f https://raw.githubusercontent.com/projectcalico/calico/v3.33.0/manifests/tigera-operator.yaml
kubectl --context kind-peakorder-local -n tigera-operator rollout status deployment/tigera-operator --timeout=180s
kubectl --context kind-peakorder-local apply --server-side -f deploy/local/calico-installation.yaml
kubectl --context kind-peakorder-local wait --for=condition=Ready nodes --all --timeout=300s
kubectl --context kind-peakorder-local -n kube-system rollout status deployment/coredns --timeout=180s
kubectl --context kind-peakorder-local get tigerastatus
```
TigeraStatus의 모든 항목이 Available=True, Degraded=False인지 확인한다.
Calico IPAM, VXLAN Always, Iptables, BGP Enabled,
Control Plane Replicas 2를 사용한다. MTU는 자동 감지한다.

### Envoy Gateway 및 MetalLB

```sh
kubectl --context kind-peakorder-local apply --server-side -f https://github.com/envoyproxy/gateway/releases/download/v1.9.3/install.yaml
kubectl --context kind-peakorder-local apply --server-side -f https://raw.githubusercontent.com/metallb/metallb/v0.16.1/config/manifests/metallb-native.yaml
kubectl --context kind-peakorder-local -n envoy-gateway-system rollout status deployment/envoy-gateway --timeout=300s
kubectl --context kind-peakorder-local -n metallb-system rollout status deployment/controller --timeout=300s
kubectl --context kind-peakorder-local -n metallb-system rollout status daemonset/speaker --timeout=300s
```

### LoadBalancer IP Pool

```sh
docker network inspect kind
```

`metallb-pool.example.yaml`을 참고하여 개인 Docker 네트워크의
IPv4 대역에 맞는 IP Pool을 구성하고 적용한다.

- Gateway 및 기존 컨테이너 IP와 중복되지 않아야 한다.
- Docker IPAM에서 별도로 예약된 범위는 아니므로 충돌 여부를 확인한다.
- 개인별 IP Pool 변경값은 공통 설정 파일에 커밋하지 않는다.

### 공통 네트워크 리소스

```sh
kubectl --context kind-peakorder-local apply -f deploy/platform/namespaces.yaml
kubectl --context kind-peakorder-local apply -k deploy/platform/base/network-policies
kubectl --context kind-peakorder-local apply -f deploy/platform/gateway.yaml
kubectl --context kind-peakorder-local -n envoy-gateway-system wait --for=condition=Programmed gateway/peakorder-gateway --timeout=300s
```

### 호스트 접근

```sh
kubectl --context kind-peakorder-local -n envoy-gateway-system get svc
```

생성된 Envoy Proxy의 LoadBalancer Service 이름을 확인한다.

```sh
kubectl --context kind-peakorder-local -n envoy-gateway-system port-forward svc/<SERVICE_NAME> 8080:80 --address 127.0.0.1
```

호스트에서는 localhost:8080을 통해 접근한다.
실제 HTTP 응답은 애플리케이션 및 HTTPRoute 배포 이후 확인할 수 있다.

## 주의사항

- Docker 내장 Kubernetes는 사용하지 않는다.
- 기존 Docker, WSL, VPN 네트워크와 CIDR 충돌 여부를 확인한다.
- Kubernetes 작업 시 Local context를 명시한다.
- Dev·Prod 환경의 인증 정보 및 데이터를 사용하지 않는다.
- kind 기본 CNI는 비활성화되어 있으며, Calico 설치 전 노드는 NotReady 상태일 수 있다.

## 관련 이슈

- #494 Local kind 공통 개발 및 테스트 환경 구축
- #496 Local kind 클러스터 설정 및 버전 관리
- #497 Local 네트워크 인프라 구축
