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

## 2. 네트워크 인프라 구축 (#497)

검증일: 2026-12-08

### 적용 구성

| 항목 | 실제 적용값 |
| --- | --- |
| Calico | v3.33.0 |
| IPAM | Calico |
| Pod CIDR | 10.244.0.0/16 |
| Block Size | /26 |
| VXLAN | Always |
| IPIP | Never |
| Dataplane | Iptables |
| BGP | Enabled |
| NAT Outgoing | Enabled |
| Calico Control Plane Replicas | 2 |
| MTU | 1450 (자동 감지) |
| Envoy Gateway | v1.9.3 |
| Envoy Proxy | distroless-v1.39.5 |
| MetalLB | v0.16.1 |
| MetalLB Mode | L2 |
| Docker Network | 172.18.0.0/16 |
| LoadBalancer IP Pool | 172.18.255.200-172.18.255.250 |
| Gateway IP | 172.18.255.200 |
| NetworkPolicy | 기존 공통 정책 9개 |

### 기능 검증

| 검증 항목 | 결과 |
| --- | --- |
| Kubernetes 노드 3대 Ready | PASS |
| Calico 설정 및 버전 일치 | PASS |
| TigeraStatus Available / Degraded 없음 | PASS |
| CoreDNS 및 Service DNS 조회 | PASS |
| 서로 다른 Worker 간 Pod 통신 | PASS |
| ClusterIP Service 통신 | PASS |
| NetworkPolicy Ingress 차단 | PASS |
| NetworkPolicy 명시적 Client 허용 | PASS |
| Envoy Gateway Controller 및 Proxy | PASS |
| MetalLB Controller 및 Speaker | PASS |
| GatewayClass Accepted | PASS |
| Gateway Programmed | PASS |
| LoadBalancer IP 할당 | PASS |
| HTTPRoute Accepted / ResolvedRefs | PASS |
| 호스트 Port-forward HTTP 200 | PASS |
| Docker 네트워크 내 LoadBalancer 직접 접근 | PASS |
| 기존 NetworkPolicy Gateway 접근 허용 | PASS |
| Gateway 우회 직접 접근 차단 | PASS |
| 임시 테스트 리소스 정리 | PASS |

### 단계별 리소스 측정

측정 환경은 #496과 동일한 4 vCPU / 7.76GiB 환경이다.

| 측정 항목 | kind 단독 | Calico | Envoy Controller | 전체 네트워크 |
| --- | ---: | ---: | ---: | ---: |
| 가상화 메모리 사용량 추정(GiB) | 1.26 | 2.36 | 2.59 | 2.85 |
| 가용 메모리(GiB) | 6.50 | 5.40 | 5.17 | 4.91 |
| 노드 CPU 합계(%) | 17.95 | 25.80 | 28.34 | 34.79 |
| 전체 4 vCPU 대비 노드 CPU(%) | 4.49 | 6.45 | 7.09 | 8.70 |
| 노드 컨테이너 메모리 합계(GiB) | 0.63 | 3.60 | 3.97 | 4.35 |
| Docker 이미지(GB) | 1.343 | 1.343 | 1.343 | 1.350 |
| Docker 컨테이너(GB) | 0.004 | 1.787 | 1.787 | 1.787 |
| Docker 볼륨(GB) | 1.991 | 4.304 | 4.846 | 5.573 |
| Swap 사용량(KiB) | 0 | 228 | 228 | 232 |

각 단계의 단일 시점 측정값이다. 이미지 다운로드, 캐시,
기존 시스템 Pod의 활성화 영향이 포함되어 있으므로 구성 요소별
순수 리소스 사용량과는 다르다.

Docker 노드 컨테이너 메모리 합계와 가상화 전체 메모리 사용량 추정치는
측정 기준이 다르다.

### 트러블슈팅

| 현상 | 원인 | 해결 |
| --- | --- | --- |
| kubectl run Invalid JSON Patch | PowerShell JSON 인자 전달 문제로 추정 | YAML 표준 입력 방식으로 변경 |
| 테스트 Service 생성 실패 | 테스트 Pod 라벨 누락 | Pod 라벨 추가 후 Service 생성 |

### 최종 결과

- 노드 3대 Ready, 전체 실행 중인 Pod 정상 가동 및 재시작 0회.
- 네트워크 인프라 구축 후 가용 메모리 약 4.91GiB.
- 기존 Namespace, Gateway 및 NetworkPolicy 재사용.
- Dev·Prod 배포 설정 변경 없음.
- 현재 Calico 구성 유지. 전체 환경 구축 이후 경량화 필요성 재검토.
- MetalLB IP Pool은 개인 Docker 네트워크에 따라 변경해야 한다.
- ARM64 실제 구동 및 애플리케이션 JWT·서비스 간 통신은 별도 검증 대상이다.