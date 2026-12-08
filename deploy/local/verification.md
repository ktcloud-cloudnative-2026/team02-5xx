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

## 3. 스토리지 및 데이터 인프라 구축 (#498)

검증일: 2026-12-08

### 적용 구성

| 항목 | 실제 적용값 |
| --- | --- |
| Local Path Provisioner | v0.0.37 |
| Helper Image | busybox:1.37.0 |
| StorageClass | local-path (default) |
| ReclaimPolicy | Delete |
| VolumeBindingMode | WaitForFirstConsumer |
| Node Storage Path | /opt/local-path-provisioner |
| PostgreSQL | 16.16-alpine |
| PostgreSQL Container | peakorder-local-postgres |
| PostgreSQL Volume | peakorder-local-postgres-data |
| PostgreSQL Network | kind |
| PostgreSQL Container IP | 172.18.0.5 |
| PostgreSQL Service | postgresql:5432 |
| PostgreSQL EndpointSlice | postgresql-external |
| PostgreSQL DB / User | 각각 6개 |
| PostgreSQL Password Encryption | SCRAM-SHA-256 |
| RabbitMQ | 4.3.7-management |
| RabbitMQ Replicas | 1 |
| RabbitMQ PVC | 2Gi / ReadWriteOnce |
| Redis | 미설치 |

### 이미지 아키텍처 검증

| 이미지 | AMD64 | ARM64 |
| --- | --- | --- |
| rancher/local-path-provisioner:v0.0.37 | PASS | PASS |
| busybox:1.37.0 | PASS | PASS |
| postgres:16.16-alpine | PASS | PASS |
| rabbitmq:4.3.7-management | PASS | PASS |

이미지 manifest 기준으로 확인했다.
실제 구축 및 기능 검증은 Windows 11 / WSL2 / AMD64 환경에서 수행했다.

### Local Path Provisioner 검증

| 검증 항목 | 결과 |
| --- | --- |
| 기존 PV·PVC 미사용 확인 | PASS |
| 기존 kind Provisioner 중지 및 교체 | PASS |
| Provisioner v0.0.37 기동 | PASS |
| 기존 standard StorageClass 제거 | PASS |
| local-path 기본 StorageClass 지정 | PASS |
| Helper 이미지 버전 고정 | PASS |
| 128Mi PVC 동적 프로비저닝 | PASS |
| PV·PVC Bound 및 Pod 볼륨 마운트 | PASS |
| Pod 재생성 후 동일 PV 연결 | PASS |
| Pod 재생성 후 기존 데이터 읽기 | PASS |
| PVC 삭제 후 PV 자동 삭제 | PASS |
| 노드 내부 테스트 저장 디렉터리 삭제 | PASS |

테스트 Pod는 Worker 2에 배치됐으며 재생성 후에도
동일한 PV와 저장 데이터가 유지됐다.

### PostgreSQL 검증

| 검증 항목 | 결과 |
| --- | --- |
| PostgreSQL 16.16 컨테이너 기동 | PASS |
| Docker Named Volume 연결 | PASS |
| 서비스별 DB 생성 | 6/6 PASS |
| 서비스별 로그인 사용자 생성 | 6/6 PASS |
| DB별 Owner 일치 | 6/6 PASS |
| 서비스별 SCRAM-SHA-256 비밀번호 설정 | 6/6 PASS |
| Kubernetes Service 및 EndpointSlice 생성 | PASS |
| Pod에서 Service DNS를 통한 접속 | PASS |
| 서비스별 실제 DB 인증 | 6/6 PASS |
| 자기 DB CONNECT 권한 | 6/6 허용 |
| 다른 서비스 DB CONNECT 권한 | 30/30 차단 |
| Menu 사용자로 Order DB 실제 접속 | 차단 확인 |
| 기본 DB PUBLIC CONNECT 권한 제거 | 적용 완료 |
| public 스키마 USAGE·CREATE 권한 | 6/6 PASS |
| 기존 Base와 Secret 이름·Key 일치 | PASS |
| DB Secret 생성 | 6/6 PASS |
| Secret 기반 실제 DB 인증 | 6/6 PASS |
| 컨테이너 재시작 후 기존 데이터 유지 | PASS |
| 컨테이너 재시작 후 Service 연결 복구 | PASS |
| 테스트 테이블 및 Pod 삭제 | PASS |

서비스 간 DB 접근 권한은 전체 36개 조합을 확인했다.
Secret 기반 인증은 6개의 Init Container에서 각각 실행했다.

컨테이너 재시작 전후 Docker IP는 172.18.0.5로 유지됐다.
컨테이너 IP가 변경되는 경우 EndpointSlice 갱신이 필요하다.

### RabbitMQ 검증

| 검증 항목 | 결과 |
| --- | --- |
| Local Kustomize 렌더링 | PASS |
| Server Dry-run | PASS |
| Local Secret 생성 | PASS |
| StatefulSet 1/1 Ready | PASS |
| 2Gi PVC 자동 생성 및 Bound | PASS |
| AMQP Service DNS 연결 | PASS |
| Secret 기반 AMQP 인증 | PASS |
| Publisher Confirm | PASS |
| 메시지 발행 및 소비 | PASS |
| Consumer ACK | PASS |
| 소비 이후 Queue 잔여 메시지 0개 | PASS |
| Durable Queue 및 영속 메시지 발행 | PASS |
| RabbitMQ Pod 삭제 및 재생성 | PASS |
| Pod 재생성 후 기존 PVC 연결 유지 | PASS |
| Pod 재생성 후 Queue 유지 | PASS |
| Pod 재생성 후 영속 메시지 유지 | PASS |
| 복구 후 메시지 소비 및 ACK | PASS |
| 테스트 Queue 및 Client Pod 삭제 | PASS |

AMQP 검증은 임시 Python Client Pod와 Pika 1.3.2를 사용했다.
Client Pod에는 기존 NetworkPolicy의 RabbitMQ 접근 허용 조건과
일치하는 Order Service 라벨을 적용했다.

Python 및 Pika는 검증 전용이며 운영 기술 스택에 포함하지 않는다.

### 단계별 리소스 측정

측정 환경은 #496 및 #497과 동일한 4 vCPU / 7.76GiB 환경이다.

| 측정 항목 | 전체 네트워크 | 스토리지 | PostgreSQL | RabbitMQ |
| --- | ---: | ---: | ---: | ---: |
| 가상화 메모리 사용량 추정(GiB) | 2.85 | 2.80 | 2.87 | 3.00 |
| 가용 메모리(GiB) | 4.91 | 4.96 | 4.89 | 4.76 |
| 컨테이너 CPU 합계(%) | 34.79 | 35.03 | 29.29 | 48.34 |
| 전체 4 vCPU 대비 CPU(%) | 8.70 | 8.76 | 7.32 | 12.09 |
| 컨테이너 메모리 합계(GiB) | 4.35 | 4.29 | 4.38 | 4.61 |
| Docker 이미지(GB) | 1.350 | 1.350 | 1.785 | 1.785 |
| Docker 컨테이너(GB) | 1.787 | 1.787 | 1.787 | 1.787 |
| Docker 볼륨(GB) | 5.573 | 5.679 | 6.091 | 6.383 |
| Swap 사용량(KiB) | 232 | 236 | 1,396 | 1,600 |

PostgreSQL 구축 이후 컨테이너 합계에는 PostgreSQL 컨테이너가 포함된다.

각 측정값은 단계별 테스트 리소스 정리 이후의 단일 시점 측정값이다.
캐시, 이미지 다운로드 및 백그라운드 작업의 영향을 포함하므로
구성 요소별 순수 리소스 사용량으로 해석하지 않는다.

실제 애플리케이션 및 관측성 인프라가 추가된 이후
최소·권장 시스템 요구사항을 확정한다.

### 트러블슈팅

| 현상 | 원인 | 해결 |
| --- | --- | --- |
| 기존 kind StorageClass 및 이미지 불일치 | kind 기본 Provisioner 구성과 프로젝트 적용 기준의 차이 | 기존 Provisioner 중지 후 공식 v0.0.37 구성 적용 |
| 공식 local-path가 기본 StorageClass로 지정되지 않음 | 공식 매니페스트에 기본 클래스 Annotation 없음 | standard 제거 및 local-path 기본 지정 |
| Helper 이미지 태그 미지정 | 공식 ConfigMap에서 BusyBox 버전 생략 | busybox:1.37.0으로 고정 |
| PostgreSQL 초기화 SQL 재실행 실패 | 기존 auth_local_user 존재 | ON_ERROR_STOP으로 즉시 중단, 기존 DB 및 사용자 유지 |

PostgreSQL 초기화 SQL은 신규 환경에서 한 번만 실행한다.
재실행 가능한 마이그레이션 스크립트가 아니다.

### 최종 결과

- Kubernetes 노드 3대 Ready.
- 모든 실행 중인 Pod Ready 및 현재 재시작 횟수 0회.
- PostgreSQL 및 RabbitMQ 정상 동작.
- 임시 테스트 Pod·PVC·테이블·Queue 정리 완료.
- RabbitMQ 운영용 PVC 및 PostgreSQL Named Volume 유지.
- 가상화 가용 메모리 약 4.76GiB.
- 기존 공통 RabbitMQ Base 및 NetworkPolicy 재사용.
- Dev·Prod 배포 설정 변경 없음.
- 실제 인증 정보 Git 저장 없음.

### 검증 범위 및 한계

- ARM64 실제 구동은 미검증 상태다.
- macOS/Linux Bash 구축 절차 및 통합 Secret 생성 명령은 별도 실행 검증이 필요하다.
- 공통 초기화 SQL 파일의 신규 환경 일괄 실행은 미검증 상태이며, 동일 SQL 명령의 개별 실행은 검증했다.
- PostgreSQL 컨테이너 삭제·재생성 및 kind 클러스터 전체 재구축 이후의 데이터 유지 여부는 직접 검증하지 않았다.
- Local Path의 노드 장애 대응 및 PostgreSQL·RabbitMQ 이중화는 검증 범위에 포함하지 않는다.
- 실제 애플리케이션 기동, Flyway 마이그레이션 및 초기 업무 데이터는 #499에서 검증한다.
