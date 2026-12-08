# Local 환경 검증 기록

## 1. 클러스터 구축 (#496)

검증일: 2026-12-08

### 검증 환경

| 항목 | 측정 환경 |
| --- | --- |
| OS | Windows 11 / WSL2 |
| Architecture | AMD64 |
| Docker Desktop | 4.102.0 |
| Docker Engine | 29.10.1 |
| kind | v0.33.0 |
| kubectl | v1.37.2 |
| Kubernetes | v1.37.0 |
| Virtual CPU | 4 vCPU |
| Virtual RAM | 7.76GiB |

### 기능 검증

| 검증 항목 | 결과 |
| --- | --- |
| 노드 이미지 AMD64/ARM64 manifest | PASS |
| AMD64 클러스터 생성 | PASS |
| Kubernetes 버전 일치 | PASS |
| Control Plane 1대 / Worker 2대 | PASS |
| API Server 응답 | PASS |
| API Server localhost 바인딩 | PASS |
| Pod CIDR 할당 | PASS |
| 현재 네트워크 CIDR 충돌 여부 | 충돌 없음 |
| ARM64 실제 구동 | 미검증 |
| 노드 Ready 및 CoreDNS | CNI 설치 후 검증 |

### 리소스 측정

측정 조건: 클러스터 생성 후, Calico 설치 전 단일 시점.

| 노드 | CPU | Memory |
| --- | --- | --- |
| Control Plane | 10.98% | 453.40MiB |
| Worker 1 | 2.87% | 96.01MiB |
| Worker 2 | 4.10% | 96.98MiB |
| 합계 | 17.95% | 646.39MiB |

| 항목 | 측정값 |
| --- | --- |
| 가상화 전체 메모리 | 7.76GiB |
| 가용 메모리 | 6.50GiB |
| 전체 메모리 사용량 추정 | 1.26GiB |
| Swap 사용량 | 0GiB |
| Docker 이미지 | 1.343GB |
| Docker 컨테이너 | 4.399MB |
| Docker 볼륨 | 1.991GB |

전체 메모리 사용량 추정치는 MemTotal에서 MemAvailable을 차감한 값이다. 이후 구성 요소별 리소스 사용량 비교의 초기 기준으로 활용한다.

### 확인 사항

- kind 기본 CNI 미설치 상태에서 노드 NotReady 및 CoreDNS Pending 확인.
- kind 기본 local-path-provisioner는 #498에서 교체 예정.
- ARM64 실제 구동은 별도 검증 필요.