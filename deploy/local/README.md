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

## 주의사항

- Docker 내장 Kubernetes는 사용하지 않는다.
- 기존 Docker, WSL, VPN 네트워크와 CIDR 충돌 여부를 확인한다.
- Kubernetes 작업 시 Local context를 명시한다.
- Dev·Prod 환경의 인증 정보 및 데이터를 사용하지 않는다.
- kind 기본 CNI는 비활성화되어 있으며, Calico 설치 전 노드는 NotReady 상태일 수 있다.

## 관련 이슈

- #494 Local kind 공통 개발 및 테스트 환경 구축
- #496 Local kind 클러스터 설정 및 버전 관리