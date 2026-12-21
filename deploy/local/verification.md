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

## 4. 애플리케이션 배포 (#499)

검증일: 2026-12-08. 환경은 #496과 동일한 Windows 11 / Docker Desktop WSL2 / AMD64, 4 vCPU / 7.76GiB이다. 초기 검증 기준 `96bf359`, 최신 Base 호환성 확인 기준 `83bd0e4`.

### 배포 및 데이터 검증

| 항목 | 결과 |
| --- | --- |
| GHCR 인증 및 이미지 pull | 7/7 PASS |
| GHCR 이미지 아키텍처 | 7/7 linux/amd64 단일 이미지 |
| 이미지 kind 노드 로드 | 21/21 PASS |
| 개별 및 통합 Kustomize 렌더링 | 7/7 및 통합 PASS |
| Server Dry-run | 29개 리소스 PASS |
| Deployment | 7/7 Available, 초기 각 1개 |
| Secret | 기존 7개 재사용, Auth 2개 추가 |
| 독립 DB 연결 | 6/6 PASS |
| Flyway | Auth 2, Menu 1, Inventory 2, Order 6, Payment 1, Cooking 3 (총 15) |
| Menu Seed | 카테고리 4, 메뉴 12, 옵션 20, ON_SALE/PAUSED/HIDDEN 8/2/2 |
| Inventory Seed | 10개, 품절 1, 저재고 2(품절 포함), Menu ID 일치 |

Service 7, Deployment 7, HTTPRoute 10, SecurityPolicy 5를 배포했다. 애플리케이션 Request 합계 CPU 625m / Memory 2336Mi, Limit 합계 CPU 6250m / Memory 4736Mi.

### Gateway 및 인증·인가

| 항목 | 결과 |
| --- | --- |
| Gateway Accepted / Programmed | True / True |
| HTTPRoute Accepted / ResolvedRefs | 10/10 True |
| SecurityPolicy Accepted | 5/5 True |
| Frontend 및 index.html, JWKS, 공개 메뉴·재고 API | HTTP 200 |
| 고객·관리자 계정 생성, 로그인 및 내 정보 조회 | PASS |
| JWT 미제공, 비정상 JWT, 비인증 헤더 위조 | HTTP 401 |
| 고객 주문 조회 | HTTP 200 |

| 관리자 API | 비인증 | CUSTOMER | STORE_ADMIN | 고객 헤더 위조 |
| --- | ---: | ---: | ---: | ---: |
| Menu | 401 | 403 | 200 | 403 |
| Inventory | 401 | 403 | 200 | 403 |
| Order | 401 | 403 | 200 | 403 |
| Cooking | 401 | 403 | 200 | 403 |

관리자 권한 16개 조합 및 SecurityPolicy 5개 실제 동작을 확인했다. Windows `localhost:8080` 포트포워딩 HTTP 200, Windows MetalLB IP 직접 접근 Timeout, kind Worker MetalLB IP 직접 접근 HTTP 200. Windows 호스트 직접 접근 제약을 기록하고 공통 포트포워딩 방식을 유지한다.

### 핵심 서비스 연동

| 항목 | 결과 |
| --- | --- |
| 매장 영업·주문 접수 | 활성화 |
| 주문 ID / 번호 / 금액 | 1 / 261208-0001 / 6500원 |
| 재고 임시 확보 | 0 → 1 |
| 결제 | PAID, payment_id 1 |
| OrderConfirmed | SENT, Cooking processed_events ID 일치 |
| Cooking | COOKING → DONE |
| CookingCompleted | SENT, Order processed_events ID 일치 |
| 최종 주문 | COMPLETED |
| 재고 차감 / 예약 해소 | 50 → 49 / 1 → 0 |
| RabbitMQ ready / unacknowledged / DLQ | 0 / 0 / 0 |
| 정상 이벤트 큐 소비자 | 각 1개 |
| 전체 Pod | 8/8 Ready, Restart 0 |

실제 조리 시간 약 180.8초(설정 180초), 주문 생성부터 완료까지 약 184초. 업무 로직의 전수 재검증은 하지 않았다.

### 로컬 이미지 검증

| 항목 | Menu | Web Frontend |
| --- | --- | --- |
| 빌드 아키텍처 | linux/amd64 | linux/amd64 |
| 빌드 시간 | 62.5초 | 8.6초 |
| 이미지 크기 | 약 417MB | 약 94.9MB |
| 노드 로드 / 롤아웃 | 3/3 / PASS | 3/3 / PASS |
| Gateway HTTP | 200 | 200 |
| GHCR 이미지 복원 | HTTP 200 | 롤아웃 성공 |

초기 기준의 CI Dockerfile을 사용했다. Frontend는 CI의 컨텍스트 준비 규칙을 수동 적용했다. 최신 main의 Java 캐시 개선 및 Nginx 버전 변경을 포함한 재빌드는 수행하지 않았다. ARM64 실제 구동 및 나머지 Java 서비스의 개별 빌드는 미검증이다.

### inotify 사전 점검 (#510)

| 설정 | 권장값 | kind Worker 실측 |
| --- | ---: | ---: |
| fs.inotify.max_user_instances | 512 이상 | 8192 |
| fs.inotify.max_user_watches | 524288 이상 | 1048576 |

두 항목 충족. 상향 및 재시작 불필요. 영구 적용 실험은 수행하지 않았다. 근거: [#510 사전 검증 보고](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/510#issuecomment-7508389715).

### 단계별 리소스 측정

핵심 서비스 연동 이후, 로컬 이미지 빌드 및 #516 반영 전 단일 시점 측정값이다.

| 측정 항목 | 데이터 인프라 완료 | 애플리케이션 완료 |
| --- | ---: | ---: |
| 가상화 메모리 사용량 추정(GiB) | 3.00 | 4.88 |
| 가용 메모리(GiB) | 4.76 | 2.88 |
| 컨테이너 CPU 합계(%) | 48.34 | 86.38 |
| 전체 4 vCPU 대비 CPU(%) | 12.09 | 21.60 |
| 컨테이너 메모리 합계(GiB) | 4.61 | 5.93 |
| Docker 이미지(GB) | 1.785 | 2.940 |
| Docker 컨테이너(GB) | 1.787 | 1.787 |
| Docker 볼륨(GB) | 6.383 | 9.828 |
| Swap 사용량 | 1600 KiB | 49 MiB |

| 컨테이너 | CPU | Memory |
| --- | ---: | ---: |
| Control Plane | 19.09% | 1.900GiB |
| Worker 1 | 8.72% | 1.805GiB |
| Worker 2 | 58.38% | 2.162GiB |
| PostgreSQL | 0.19% | 67.16MiB |

가상화 메모리 추정은 MemTotal - MemAvailable 기준이다. 컨테이너 메모리 합계와 집계 방식이 다르며 Docker 디스크 수치는 실제 SSD 점유량과 구분한다. #500에서 관측성 설치 직전의 기준값을 다시 확보해 비교한다.

### 최신 Base 호환성 및 최종 결과

- #516 보안 설정이 포함된 `83bd0e4` 반영 후 Server Dry-run, 앱 7개 롤아웃, 7/7 Available 및 신규 Pod Restart 0 확인.
- MetalLB 경로의 Frontend, Menu, Auth JWKS HTTP 200.
- 기존 데이터와 Secret 유지, RabbitMQ 신규 SecurityContext는 재적용하지 않음.
- 검증용 포트포워딩 종료, Local 클러스터 및 데이터 인프라 유지.

### 검증 범위 및 한계

- ARM64 실제 구동, macOS/Linux Bash 가이드, 공통 CI 함수 호출 및 개인 이미지 Override 예시는 실행 미검증이다.
- 브라우저 화면 렌더링 결과는 별도 확보하지 않았다.
- 최신 Base에서 전체 업무 시나리오를 반복하지 않았다. RabbitMQ 신규 보안 설정 및 전체 환경 재구축은 미검증이다.
- 최소·권장 사양 확정 및 전체 환경 재구축은 #501에서 수행한다.

## 5. Local 관측성 구축 (#500)

검증일: 2026-12-08. Windows 11 / Docker Desktop WSL2 / AMD64, `kind-peakorder-local` 3노드, 4 vCPU, Swap 2GB. 초기 가상화 메모리 8GB에서 전체 관측성 설치를 시험한 뒤 12GB로 변경했다. #499 병합 기준 `dde9cb1`에서 작업했다.

### 적용 구성

| 항목 | 구성 | 운영 방식 |
| --- | --- | --- |
| Metrics Server | v0.9.1, 기존 Base 재사용 | 기본 설치 |
| kube-prometheus-stack | 93.2.2, Dev values + Local override | 선택 설치 |
| Loki | 21.3.1, Dev values | 선택 설치 |
| Alloy | 1.15.0, Dev values, Worker 2대 | Loki와 함께 선택 설치 |
| Grafana | 13.3.1-distroless, CPU Limit 1000m | Local override |
| Prometheus / Loki 저장소 | local-path PVC 10Gi / 5Gi | 제거 후에도 보존 |

Argo CD 없이 Helm으로 설치한다. 공통 Base 및 Dev/Prod values는 변경하지 않는다. Metrics Server는 Local Kustomization에서 기존 Base를 참조한다. Prometheus 보관 7일(크기 한도 8GB), Loki 보관 72시간 등 기존 설정을 유지한다.

### 기능 검증

| 항목 | 결과 |
| --- | --- |
| Metrics Server | Server Dry-run / Apply / APIService Available / `kubectl top` PASS |
| Prometheus 초기 수집 | 전체 27/27 UP, 백엔드 6개 및 RabbitMQ 7/7 UP |
| Grafana | Prometheus·Loki 데이터 소스 조회 PASS |
| Prometheus HTTP 요청률 | 조회 PASS |
| Alloy / Loki | peakorder 로그 조회 및 app별 8개 대상 집계 PASS |
| 실제 서비스 사용 | 고객 주문 수행(실행자 확인), 이후 peakorder 8/8 Ready 및 추가 재시작 없음 |
| 선택 구성 제거 | Alloy, Loki, monitoring 순 제거 성공, Metrics Server 유지 |
| 제거 후 기본 서비스 | 7개 Deployment 및 RabbitMQ Ready 복구, Prometheus·Loki PVC Bound 유지 |
| 전체 관측성 재설치 | 12GB 환경에서 Helm 3개 Release deployed, monitoring Pod 11/11 Ready 확인 |

실제 주문의 ID·최종 조리 상태·재고 수치는 별도 기록하지 않았다. 제거 후 기본 서비스 검증은 Pod 준비 상태와 Metrics Server 수집 확인 범위이며 전체 업무 흐름을 재실행한 결과는 아니다.

### 단계별 리소스 측정

각 열은 단일 시점 측정값이다. CPU 합계는 Docker Stats 기준이며 4 vCPU(400%) 대비 비율로 환산했다. 가상화 메모리 사용량은 MemTotal - MemAvailable 기준이다. PVC 요청 용량과 실제 Docker 디스크 사용량은 다르다.

| 측정 항목 | 8GB 설치 전 | 8GB 전체 설치 | 12GB 전체 설치 (CPU 조정 전) |
| --- | ---: | ---: | ---: |
| 가상화 총 메모리(GiB) | 7.76 | 7.76 | 11.68 |
| 가상화 메모리 사용량 추정(GiB) | 4.75 | 5.98 | 6.36 |
| 가용 메모리(GiB) | 3.01 | 1.78 | 5.32 |
| 컨테이너 CPU 합계(%) | 42.77 | 308.85 | 37.34 |
| 전체 4 vCPU 대비 CPU(%) | 10.69 | 77.21 | 9.34 |
| Swap 사용량(MiB) | 548.27 | 약 999 | 0.24 |
| Docker 이미지(GB) | 3.064 | 3.064 | 3.064 |
| Docker 컨테이너(GB) | 1.787 | 1.800 | 1.827 |
| Docker 볼륨(GB) | 10.20 | 14.22 | 14.38 |

8GB 및 12GB 시험 사이에 호스트 실행 프로세스와 WSL 실행 상태도 달라졌다. 동일 조건에서 관측성 자체의 순수 오버헤드를 분리한 결과는 아니다. Docker 디스크 수치는 전체 Engine 사용량이며 관측성 전용 사용량이 아니다.

12GB 전체 설치 초기, Metrics Server 제외 관측성 컨테이너의 `kubectl top` 합계:

| 구성 | 메모리(Mi) |
| --- | ---: |
| Grafana 및 Sidecar | 555 |
| Prometheus 및 Reloader | 419 |
| Alloy 및 Reloader 2세트 | 334 |
| Loki | 72 |
| node-exporter 3개 | 53 |
| Prometheus Operator | 49 |
| Alertmanager 및 Reloader | 43 |
| kube-state-metrics | 19 |
| 합계 | 1544 |

CPU 합계 48m. Grafana 본체 363Mi, Sidecar 2개 192Mi이며 본체의 512Mi Limit과 Pod 전체 사용량을 혼동하지 않는다.

CPU Limit 1000m 적용 후 실제 주문 수행 및 조회가 이루어진 검증 구간의 측정값: Docker CPU 합계 45.38%(4 vCPU 대비 11.35%), 컨테이너 메모리 합계 약 9.23GiB(Docker Stats 기준). 해당 시점에 peakorder 8/8, monitoring 11/11 Ready였다. 주문 처리 중 최대 사용량을 별도로 연속 수집한 결과는 아니다.

### 트러블슈팅

| 현상 | 확인 근거 및 조치 | 결과 |
| --- | --- | --- |
| 8GB 전체 관측성 설치 후 응답 지연 및 Pod 재시작 | Memory PSI full avg60 44.05%, Swap 약 999MiB, 호스트 Windows 가용 메모리 0.76GiB까지 감소. 선택 구성 제거 후 회복. 일부 호스트 프로세스 종료 및 WSL 메모리 12GB 변경, CPU·Swap 유지 | 12GB 재설치 초기 Memory PSI full avg60 0.22%, I/O full avg60 0.09%. 노드 및 앱 정상 복구 |
| 12GB 환경에서 Grafana 화면 응답 불가 | Health API 5초 Timeout, Readiness 반복 실패, Liveness 실패로 kubelet 재시작(Exit 137, Reason Error, OOMKilled 미확인). 이전 컨테이너 최대 working set 491.44Mi/512Mi, 1분 CPU Throttling 비율의 30분 최댓값 100% | Local CPU Limit만 500m → 1000m 변경. Health API 200/6.3ms 및 Prometheus·Loki 조회 정상 복구. 초기 검증 시 신규 Pod Restart 0 |

Grafana의 CPU 제한이 병목 후보임을 확인했으나 Throttling 최댓값만으로 장애의 근본 원인을 확정하지 않는다. 메모리 Limit도 근접 상태였으므로 후속 검증 시 함께 확인한다. Probe 타임아웃이나 메모리 Limit은 변경하지 않았다. 8GB 시험에서 확인한 노드 MemoryPressure는 False였고 OOMKilled는 확인되지 않았다. WSL 재시작으로 인한 기존 Pod 재시작은 장애에 따른 재시작과 구분한다.

### 검증 범위 및 한계

- 12GB / 4 vCPU 환경에서 관측성 전체 설치 및 실제 서비스 사용 가능성을 확인했다. 최소·권장 사양 확정은 #501에서 수행한다.
- Grafana Local CPU override 적용 후 10분 동안 추가 재시작 없이 동작했으며 Health API HTTP 200/4.9ms를 확인했다. 최종 점검에서 노드 3개 모두 MemoryPressure=False를 확인했다. 이전 장애 발생 시간인 약 17분을 초과하는 안정성 검증은 아직 완료하지 않았다.
- 12GB 환경에서 선택 구성 제거 후 전체 업무 시나리오, 동일 조건의 설치 전후 반복 측정, ARM64 실제 구동, macOS/Linux 명령 실행 및 전체 재구축은 미검증이다.
- Tempo·Istio·Kyverno·Falco 등 후속 심화 기술은 #500 검증 범위가 아니다.

## 6. Local 통합 검증 및 재구축 (#501)

검증일: 2026-12-09. 기준 커밋 `af72c01`.
Windows 11 / Docker Desktop WSL2 / AMD64, 4 vCPU / 가상화 RAM 11.68GiB / Swap 2GiB.

### 공통 설정 기반 재구축

| 항목 | 결과 |
| --- | --- |
| kind 삭제·재생성 및 API Server | PASS, 127.0.0.1:16443 |
| 노드 / CoreDNS / TigeraStatus | 3 Ready / 정상 / 4 Available |
| Envoy Gateway / MetalLB | PASS, Gateway Programmed=True, IP 172.18.255.200 |
| Namespace / NetworkPolicy | 공통 설정 적용 성공 |
| Local Path Provisioner | v0.0.37 교체 및 기본 StorageClass 확인 |
| 외부 PostgreSQL | 기존 DB 6개 유지, Service / EndpointSlice 복구 |
| RabbitMQ | Restricted PSA dry-run 및 배포 PASS, 2Gi PVC Bound, ping 성공 |
| Secret | 9개 재생성 |
| GHCR 이미지 | 기존 AMD64 이미지 7개, 3노드 로드 |
| 앱 배포 | 29개 리소스 dry-run 및 적용, Deployment 7/7 Ready |
| Metrics Server | APIService Available, top 조회 PASS |
| 관측성 | Helm 3개 Release deployed, Prometheus 10Gi / Loki 5Gi PVC Bound |

기존 PostgreSQL 컨테이너와 Named Volume을 유지하고 Kubernetes 리소스 및 노드 내부 데이터를 초기화했다.
기존 메뉴 데이터와 계정으로 다시 로그인할 수 있음을 확인했다.
신규 빈 PostgreSQL에 대한 초기화 SQL 일괄 실행은 수행하지 않았다.

### 핵심 업무 및 관측성 통합 검증

| 항목 | 결과 |
| --- | --- |
| 주문 ID / 번호 | 3 / 261209-0001 |
| 메뉴 / 수량 | 프렌치프라이 / 1개 |
| 결제 | APPROVED / 3800원 |
| 재고 예약 | CONFIRMED, 메뉴 ID 7, 수량 1 |
| 재고 확보·확정 로그 | 확인 |
| 현재 재고 / 예약 수량 | 2 / 0 |
| Cooking / Order | DONE / COMPLETED |
| RabbitMQ | 정상 큐별 소비자 1, ready / unacknowledged / DLQ 0 |
| Prometheus | 업무 대상 UP 합계 7, HTTP 요청률 조회 성공 |
| Loki | 주문 ID 3 관련 로그 9건 |
| 최종 Helm 설정 적용 후 | Prometheus 및 Loki 조회 성공 |

재고 차감 직전 수량은 별도로 측정하지 않았다. 예약 확정 상태, 품목 수량, 현재 재고 및 커밋 후 로그를 확인했다.
차감 전후 수량의 직접 비교는 #499 기존 검증을 근거로 하며 이번 주문에 대해서는 미검증이다.

### 단계별 리소스 측정 종합

#496-#500의 측정값을 종합한 가상화 RAM 8GB(실측 7.76GiB) 환경의 단계별 기록이다.

| 단계 | 사용 메모리 추정(GiB) | 가용 메모리(GiB) | 4 vCPU 대비 CPU(%) | Docker 이미지(GB) | Docker 컨테이너(GB) | Docker 볼륨(GB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| kind | 1.26 | 6.50 | 4.49 | 1.343 | 0.004 | 1.991 |
| Calico | 2.36 | 5.40 | 6.45 | 1.343 | 1.787 | 4.304 |
| 전체 네트워크 | 2.85 | 4.91 | 8.70 | 1.350 | 1.787 | 5.573 |
| 데이터 인프라 | 3.00 | 4.76 | 12.09 | 1.785 | 1.787 | 6.383 |
| 애플리케이션 | 4.88 | 2.88 | 21.60 | 2.940 | 1.787 | 9.828 |
| 전체 관측성 | 5.98 | 1.78 | 77.21 | 3.064 | 1.800 | 14.22 |

#501의 가상화 RAM 12GB(실측 11.68GiB) 환경에서 Metrics Server까지 구축한 상태와 전체 선택 관측성 설치 직후를 비교했다.

| 항목 | 09:26:44 설치 전 | 09:32:52 설치 후 |
| --- | ---: | ---: |
| 전체 메모리(GiB) | 11.68 | 11.68 |
| 사용 메모리 추정(GiB) | 4.89 | 6.56 |
| 가용 메모리(GiB) | 6.80 | 5.12 |
| Swap 사용량(MiB) | 1.98 | 10.45 |
| Docker CPU 합계(%) | 59.11 | 47.87 |
| 전체 4 vCPU 대비 CPU(%) | 14.78 | 11.97 |
| 업무 Pod 메모리(MiB) | 1967 | 1904 |
| 관측성 Pod 메모리(MiB) | - | 1597 |
| Memory PSI full avg60(%) | 0.21 | 0.27 |
| I/O PSI full avg60(%) | 0.06 | 0.03 |
| Docker 이미지(GB) | 3.064 | 3.064 |
| Docker 컨테이너(GB) | 1.787 | 1.794 |
| Docker 볼륨(GB) | 9.56 | 13.43 |
| Docker 빌드 캐시(GB) | 1.566 | 1.566 |

메모리 사용량 추정은 MemTotal - MemAvailable 기준이다. 설치 전후 추정 사용량 차이는 약 1.68GiB, Docker 볼륨 차이는 3.87GB이다.
Grafana 메모리 조정 전 단일 시점의 결과이며, 부하와 캐시가 통제된 비교가 아니다. CPU 감소를 성능 개선으로 해석하지 않는다.
Docker 디스크 수치는 Engine 전체 사용량으로 실제 SSD 여유 공간과 구분한다.

### 트러블슈팅

#### kind API Server 호스트 포트 충돌

- 현상: 기존 kind 클러스터의 API Server에 Windows 호스트에서 접속할 수 없었다. 노드 내부 readyz는 정상이나 Docker의 실제 호스트 포트 매핑은 존재하지 않았다.
- 원인: 기존 동적 포트 62654가 Windows TCP 제외 범위 62577-62676에 포함됐다. 해당 포트의 Docker 바인딩 시험도 실패했다. 제외 범위의 변경 원인은 미확정이다.
- 해결: 사용 가능한 16443을 `kind-config.yaml`의 apiServerPort로 고정한 뒤 클러스터를 재생성했다. 외부 PostgreSQL 데이터는 보존했다.
- 검증: 127.0.0.1:16443 포트 매핑 및 readyz 정상, 공통 환경 재구축과 실제 서비스 사용 확인. 향후 OS 재시작 후의 고정 포트 충돌 여부는 별도 확인이 필요하다.

#### Grafana Explore 조회 중 OOMKilled

- 현상: Grafana 조회 중 포트포워딩이 끊기고 컨테이너가 재시작됐다. 09:46:27 Prometheus 쿼리는 성공(약 367ms)했으나 09:46:28 Grafana 본체가 종료됐다.
- 원인: 컨테이너 종료 Reason OOMKilled, Exit Code 137, Memory Limit 512Mi. #500의 CPU Limit 조정만으로 재발을 방지하지 못했다. 이번 장애는 컨테이너 메모리 제한 초과로 확인했으며 이전 장애의 원인까지 소급 확정하지 않는다.
- 해결: Local Memory Limit 1Gi 임시 적용 후 본체 647Mi(기존 한도 초과), 전체 Pod 804Mi, 재시작 0회를 확인했다. 최종 Local Helm values에 아래 리소스 설정을 반영했다.

| 항목 | 기존 | 최종 |
| --- | --- | --- |
| CPU Request | 50m | 50m |
| CPU Limit | 1000m | 1000m |
| Memory Request | 256Mi | 512Mi |
| Memory Limit | 512Mi | 1Gi |

- 검증: Helm Revision 2, GOMEMLIMIT 921MiB, 신규 Grafana Pod 3/3 Ready 및 초기 재시작 0회. 최종 설정에서 Prometheus 업무 대상 UP 합계 7 및 Loki 주문 로그 9건 조회 성공.
- 한계: 최종 설정의 장시간·고부하 안정성은 별도 시험하지 않았다. Dev/Prod 및 공통 values는 변경하지 않았다.

### 시스템 요구사항 및 확장 기준

| 항목 | 기본 환경 권장 최소 | 전체 관측성 포함 권장 |
| --- | --- | --- |
| Host RAM | 16GB | 32GB |
| Virtual CPU | 4 vCPU | 4 vCPU 이상 (개발·빌드 병행 시 8 vCPU 권장) |
| Virtual RAM | 8GB | 12GB 이상 |
| Swap | 2GB | 2GB |
| 실제 디스크 여유 | 50GB | 80GB 이상 |

8GB 기본 환경은 #496-#500에서 구동을 확인했다. 8GB 전체 관측성 시험에서는 Memory PSI full avg60 44.05%, Swap 약 999MiB 등의 압박이 발생했다.
12GB 환경에서 전체 구성 재구축 및 업무·관측성 기능을 확인했다. 설치 직후 가용 메모리 5.12GiB는 최종 Grafana 조정 전 수치이며 심화 기술 추가 용량을 보장하지 않는다.
Host RAM, 디스크 및 개발·빌드 병행 시 CPU 권장값은 여유를 고려한 계획 기준이며 실측한 절대 최소값이 아니다.
Istio, Tempo, Kyverno, Falco 및 이중화 적용 시 담당자가 설치 전후 CPU·RAM·디스크를 측정하고 요구사항을 갱신한다.

### 상위 이슈 #494 완료 조건 대조

| 완료 조건 | 검증 근거 및 상태 |
| --- | --- |
| 노드, DNS, 노드 간 통신, NetworkPolicy | #497 PASS, #501 재구축 확인 |
| Gateway 외부 접근, HTTPRoute, JWT, 비인가 차단 | #497/#499 PASS, #501 업무 접근 확인 |
| PVC 및 Pod 재생성 시 데이터 유지 | #498 PASS |
| 독립 DB, Flyway, Seed, RabbitMQ | #498/#499 PASS, #501 기존 DB 유지 및 업무 연동 확인 |
| 앱 7개 및 고객·관리자 핵심 흐름 | #499/#501 PASS, 이번 재고 전후 직접 측정 제외 |
| GHCR 및 로컬 빌드 이미지 | #499 PASS, 로컬 빌드 Menu/Frontend 범위 |
| 관측성 설치·조회·선택 제거 | #500/#501 PASS |
| Local context 및 Dev/Prod 격리 | Local 대상 및 전용 설정 사용 |
| AMD64/ARM64 및 팀원 환경 호환성 | AMD64 PASS, ARM64/macOS 실환경 미검증 |
| 단계별 실측, 최적화, 요구사항 | #496-#501 실측 및 Local Grafana 조정 |
| 공통 설정 기반 삭제·초기화·재구축 | kind 재구축 PASS, 외부 DB 보존 및 신규 DB 일괄 초기화 미검증 |
| Git 반영 및 공유 | #501 PR 리뷰 및 병합 이후 완료 |

### 검증 범위 및 한계

- ARM64 실제 구동, macOS Lima 및 Bash 절차의 실환경 실행은 미검증이다. GHCR 앱 이미지는 AMD64이며 ARM64는 로컬 빌드 대체 절차를 사용한다.
- 신규 PostgreSQL 초기화 SQL 일괄 실행 및 완전 초기화는 미검증이다. 이번 재구축은 기존 DB를 보존했다.
- 기존 #497-#500의 개별 시험은 모두 반복하지 않고 기존 검증 기록을 근거로 삼았다.
- 이번 주문의 차감 직전 재고 실측값은 확보하지 못했다.
- 최종 Grafana 설정에서 정상 조회를 확인했으나 장시간 및 고부하 안정성, 조정 후 전체 환경의 추가 리소스 증가는 별도 측정하지 않았다.
- 후속 심화 기술의 실측과 팀원별 환경 구축은 해당 담당자의 작업 범위이다.

## 7. Falco 공통 구성 및 Local 검증 (#575)

검증일: 2026-12-09. 브랜치 기준 `48bce48`. Windows / PowerShell 5.1, Helm v4.3.1, kubectl v1.37.2(Kustomize v5.8.1). 구성 작성 시 에이전트는 클러스터 조회·변경 명령을 실행하지 않았다. 이후 사용자가 직접 수행한 12:23~12:24 KST 실제 검증 결과를 아래에 별도로 반영했다. 설치 및 대표 시험 명령은 [Local README의 Falco 절](README.md#런타임-보안--falco-선택-575)을 따른다.

### 사전 검증 기록의 재사용

다음은 [#575 본문](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/575)의 인계 기록이며 이번 공통 values를 배포한 결과와 구분한다.

- Kubernetes 1.37.0 / WSL2 kernel 6.18.58.1 / AMD64, 노드 3개 Ready 및 BTF 지원, 앱 7개 Running·재시작 0.
- 최초 설치에서 Worker Falco 2/2 Ready, Modern eBPF 초기화·기본 규칙·JSON stdout 정상. 앱 7개 TTY Shell 시험에서 정상 탐지 7건과 메타데이터 누락 중복 7건(kind 공유 커널), 중요 파일 읽기 대표 시험 성공.
- UID 규칙 컴파일 오류 후 Helm revision 4로 롤백되었으나 이후 전체 기능은 미검증이다. 임시 values 및 사용자 정의 규칙 3개는 이번 구성에 포함하지 않았다.

### 최초 구성 검증 (2026-12-09)

공식 Chart 9.2.2 / appVersion 0.45.2를 대상으로 Helm strict lint(1 chart / 0 failed), Helm/Kustomize 렌더링 및 Kubernetes 1.37 strict 스키마 검증(5/5)을 통과했다. 당시에는 `deploy/platform/falco`의 `helmCharts`로 차트를 받아 빌드했고, 빈 캐시에서도 Git 입력만으로 같은 결과를 확인했다. **현재 설치 경로와 Git 고정 방식은 아래 PR #584 리뷰 반영 결과를 따른다.**

최초 검증에서 Modern eBPF·capability 4개/drop ALL·Control Plane 제외·빈 tolerations·버전 고정·JSON stdout·syslog off를 확인했다. hostPath는 4개를 읽기 전용으로 남기고 미사용 /boot·/usr·/lib/modules를 제거했다. RBAC·API token 자동 마운트·hostPID/hostNetwork·artifact follow·사용자 정의 규칙·Falcosidekick·Service·ServiceMonitor는 사용하지 않는다. 이 실행 설정은 이번 구조 이전에서도 유지했다.

### Local 실제 배포 및 기본 동작 검증 (사용자 실행 결과)

검증 시간: **2026-12-09 12:23~12:24 KST**. 기준 커밋: `48bce48` 및 미커밋 #575 공통 구성. 아래는 사용자가 직접 배포·검증하고 전달한 결과이며 에이전트가 클러스터 시험을 재실행한 결과가 아니다.

| 항목 | 실제 결과 |
| --- | --- |
| 렌더링 | `kubectl kustomize deploy/platform/falco --enable-helm -o $manifest` 성공, kubectl 내장 Kustomize 사용 |
| 기존 Helm release 전환 | 기존 release 제거 및 이력 보존 성공 |
| Server-side dry-run 및 적용 | PASS, 리소스 5개 적용 성공 |
| Worker DaemonSet | 2/2 Running, 재시작 0회 |
| Falco / 드라이버 | Falco 0.45.2, Modern eBPF 정상 |
| 기본 규칙 / 플러그인 | falco-rules 5.2.0, Container Plugin 0.7.6 정상 |
| 규칙·플러그인 서명 | 검증 성공 |
| web-frontend TTY Shell | 탐지 성공, Notice JSON 이벤트 및 Kubernetes 메타데이터 확인 |
| kind 공유 커널 중복 | 메타데이터가 누락된 중복 이벤트 1건 확인, 정상 식별 이벤트와 구분 |
| 기존 워크로드 | 애플리케이션 7개 및 RabbitMQ 정상, 재시작 0회 |
| Falco CPU | 두 Pod 각각 25m / 24m |
| Falco Memory | 두 Pod 각각 64Mi / 57Mi |

PSA Restricted 경고는 Falco 전용 Namespace에 허용한 의도된 예외로 기록한다. master 역할 라벨 관련 경고 및 AppArmor deprecated 경고도 확인했다. 이 경고를 제거하기 위한 설정 변경은 수행하지 않았다. 자원 수치는 이번 검증 구간의 측정값이며 설치 전후 동일 부하 성능 비교나 최소·권장 사양을 확정한 결과가 아니다.

### PR #584 리뷰 반영 및 정적 검증 (2026-12-11)

변경 전은 `0de473a`의 실제 배포 구성이다. 최신 `origin/main` `5397579`(22개 커밋)를 `--no-commit` merge하여 Local README의 충돌 3곳에서 Falco·Istio 내용과 이슈 목록을 모두 보존했다. 충돌 해결 후 merge commit은 작성하지 않았다. 실제 배포 설정 비교를 위해 변경 전 최종 렌더 결과를 보관했다.

| 리뷰 반영 | 결과 |
| --- | --- |
| 환경 일원화(#506, metrics-server #511 방식) | `base/falco`에 values·Git 고정 chart·공통 패치, `local/falco`에 base 참조 진입점 배치. 기존 `platform/falco` 제거 |
| Namespace 일원화 | `platform/namespaces.yaml`에 falco 정의 1개로 이동. 기존 PSA와 예외 사유 유지. Falco base/local 빌드에는 Namespace가 없어 선택 제거 시 다른 Namespace와 Helm 이력을 보존 |
| 외부 차트 의존 제거 | helmCharts·차트 캐시·Git 제외 chart.yaml 방식을 제거. 공식 차트 렌더 결과를 `base/falco/chart.yaml`에 고정 |
| 출처와 재생성 | 공식 저장소·소스·9.2.2 아카이브 SHA256·Helm v4.3.1·releaseName/namespace falco·kubeVersion 1.37.0·values 조건을 chart 헤더/README에 기록. `render.ps1`으로 SHA256 검증·재생성·비교 |
| 접근 제한 | 기존 공통 라벨·hostPath 삭제·소켓 readOnly·API token 차단 패치 유지. values 설정값 동일(경로 설명 주석만 갱신) |
| 제외 범위 | 자원 조정·메시 경보 시험·Alloy 등 연동·Dev/Prod Falco 진입점·Application 및 Argo CD 전역 설정·AppProject 변경 없음 |

| 검증 | 실제 결과 |
| --- | --- |
| `kubectl kustomize deploy/platform/local/falco` | PASS, --enable-helm 없이 워크로드 4개 빌드 |
| Helm 없는 PATH에서 일반 Kustomize 빌드 | PASS, 외부 차트 생성기·다운로드 경로 없이 로컬 Git 리소스만 사용 |
| 변경 전후 리소스 단위 비교 | PASS, ServiceAccount·ConfigMap 2개·DaemonSet 전체 동일. Pod template·설정 checksum 포함 |
| Namespace 비교 | PASS, Falco Namespace 내용 동일·정의 위치만 변경. 기존 peakorder·monitoring·argocd 정의는 최신 main과 동일 |
| 렌더 원본 일치 검사 | PASS, 고정 아카이브 SHA256 검증 및 `render.ps1 -Check` 성공 |
| 불일치 검출 시험 | PASS, 저장소 밖 복사본의 image tag만 바꿨을 때 -Check가 예상대로 실패. 실제 values 변경 없음 |
| Kubernetes 1.37.0 strict 스키마(kubeconform v0.7.0) | PASS, 워크로드 4개 + 공통 Namespace 4개 = Valid 8 / Invalid 0 / Errors 0 / Skipped 0 |
| Local Namespace 선택 절차 | PASS, README의 추출 명령이 공통 파일에서 Falco 정의 하나만 선택. 클러스터 명령 미실행 |
| 최신 main 및 변경 범위 보존 | PASS, 최신 main의 README 모든 행·Istio 절 보존, 기존 Namespace 내용 보존. merge 대상 대비 수정은 Falco 구성·공통 Namespace·Local 문서로 한정 |
| `git diff --check` | PASS, 충돌 마커 없음 |

Falco 실행 리소스와 Pod 템플릿이 동일하므로 이번 구조 변경만으로 롤링 재시작이나 탐지 동작 변화는 예상하지 않으며 추가 Local 배포·TTY 시험을 반복하지 않았다. 2026-12-09 실제 기본 동작 검증을 재사용한다. 새 진입점의 실제 server dry-run·적용과 Argo CD repo-server 렌더링·Sync는 미실행이다. 실행 시점의 이미지·규칙·플러그인 다운로드 및 ARM64·독립 VM·동일 부하 비교 등 환경 제약은 그대로다. 재생성 시에만 Helm·차트 저장소가 필요하고 일반 Kustomize 빌드는 외부 차트를 받지 않는다.

### rule_matching 합의 반영 및 정적 검증 (2026-12-11)

기준 커밋 `4715539`, PR #584 브랜치에서 `base/falco/values.yaml`의 `falco.rule_matching: all`만 추가했다. 기본 `first`는 최초 일치에서 평가를 중단하므로, 합의대로 같은 이벤트에 일치하는 다른 규칙도 평가하도록 명시한다. 다른 규칙·권한·자원·배포 구조는 변경하지 않았다. 생성 파일은 직접 수정하지 않고 기존 `render.ps1`으로 차트 9.2.2 아카이브 SHA256 검증 후 `chart.yaml`을 재생성했다.

| 검증 | 결과 |
| --- | --- |
| `render.ps1 -Check` | PASS, 고정 차트 및 values로 재생성한 결과와 일치 |
| `kubectl kustomize deploy/platform/local/falco` | PASS, 기존 4개 리소스 유지 |
| Kubernetes 1.37 strict 스키마(kubeconform v0.7.0) | PASS, Valid 4 / Invalid 0 / Errors 0 / Skipped 0 |
| 변경 전후 리소스 비교 | PASS, ConfigMap falco의 falco.yaml에서 rule_matching first → all 및 DaemonSet의 checksum/config만 변경. 나머지 내용 동일 |
| values 비교 | PASS, falco.rule_matching 추가 외 설정값 동일 |
| `git diff --check` | PASS |

checksum/config는 `2fa2895a96265c38ca1d7577474ac7f34e82056d970742e13c40e7f53580e89b`에서 `56be6accb1b04bb4e2ebaa4c350dda5d7ed24865fe15f751ad1c20e5cdda920d`로 바뀌었다. 이 정적 검증 당시에는 클러스터에 적용하지 않았다. 이후 all 실제 적용·대표 탐지는 아래 PR #584 검증 기록으로 보완한다. 같은 이벤트의 다중 규칙 매칭으로 출력량·평가 비용이 달라질 수 있으므로 2026-12-09 탐지 건수·자원 실측을 all 설정의 성능 검증 결과로 간주하지 않는다. 기존 정적 검증 기록은 보존한다.

### PR #584의 all 실제 적용·대표 탐지 기록 (2026-12-11)

출처는 [병합된 PR #584의 실제 검증 기록](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/584)이며 기준 커밋은 `a3d10c1`이다. #652에서 재실행한 시험과 구분한다.

| 항목 | PR에 기록된 실제 결과 |
| --- | --- |
| 실행 설정·Worker | rule_matching all 확인, Worker 2/2 Ready·재시작 0회 |
| 설정·Stable 규칙 | 양쪽 Pod의 설정 및 Stable 규칙 스키마 검증 성공, Modern eBPF·container plugin 0.7.6 초기화 확인 |
| TTY 대표 시험 | 15:44:24 KST web-frontend에서 `sh -c echo falco-575-all-check`, Notice JSON 및 Namespace·Pod·Container 식별 확인 |
| 반복 확인 | 16:10:13 KST 같은 대표 탐지·식별 확인 |
| kind 공유 커널 | 다른 Worker의 메타데이터 누락 중복 1건, 정상 식별 이벤트와 구분 |
| 기존 워크로드 | 앱 7개 및 RabbitMQ Running 확인. 전체 업무 기능 회귀 시험과 구분 |

따라서 all 자체의 런타임 적용과 기본 TTY 탐지는 미검증이 아니다. 여러 규칙의 동시 일치 상세 시험은 #652의 후속 Local 확인, 동일 부하 성능·event drop 비교는 별도 미검증 사항으로 남긴다.

### 남은 미검증 사항

| 항목 | 현재 상태 |
| --- | --- |
| 실제 Argo CD 렌더링·Sync | 미검증 |
| 보존한 이력을 통한 Helm 복구 | 미검증, 이력 보존 성공과 구분 |
| 독립 VM 탐지 | 미검증, kind 공유 커널 결과와 구분 |
| 설치 전후 동일 부하 성능 비교·event drop 변화 | 미검증 |
| ARM64/macOS, 장시간·부하·장애 시험 | 미검증, 후속 범위 |
| PSA 예외·공통 인프라 관련 담당자 리뷰 | #584 병합 완료. #652 신규 규칙의 제안 심각도·예외 조건은 별도 검토 필요 |

위 #575/#584 작업에서는 Alloy/Loki/Grafana·Falcosidekick·Prometheus 연동, 사용자 정의 규칙 및 Dev·Prod 배포를 제외했다. Local 실제 배포와 기본 동작은 위 사용자/PR 기록으로 확인했다. 아래 #652의 사용자 정의 규칙 추가와 구분하며 기존 검증 기록을 보존한다.

## 8. Local 환경 지속적 동기화 (#638)

검증일: 2026-12-11

### 검증 근거 및 환경

아래 자체 테스트와 Windows AMD64 kind 실환경 결과는 사용자가 수행하고 전달한 결과를 기록한 것이다. 이번 문서화·진행 메시지 보완 작업에서 기존 실환경 시험을 반복하지 않았다. 대상은 기존 `peakorder-local` 클러스터와 `kind-peakorder-local` Context이며, 클러스터를 재구축하지 않고 현재 Local 구성을 동기화했다.

### 자체 테스트 및 실제 적용 결과

| 검증 항목 | 결과 |
| --- | --- |
| CI 전체 자체 테스트 | PASS — LF 환경 262/262 |
| 업데이트 스크립트 자체 테스트 | PASS — 33/33 (진행 메시지 보완 전 결과) |
| 전체 자체 테스트 | PASS — LF 환경 295/295 |
| Windows AMD64 kind 동기화 | PASS |
| 적용 리소스 | Deployment 7개, NetworkPolicy 1개 |
| 애플리케이션 이미지 | 7개 준비 및 갱신 성공 |
| 서비스 기동 | 7개 Ready, 신규 Pod 재시작 0회 |
| RabbitMQ 및 스토리지 | 정상, 기존 PVC·Volume 유지 |
| 백엔드 DB 연결 및 Flyway 검증 | 6개 모두 성공 |
| 추가 마이그레이션 | Order V7, Cooking V4 성공 |
| 적용 후 재실행 계획 | 변경 리소스 0개, 이미지 0개 |

변경 없는 재실행 계획을 통해 추가 배포 대상이 없음을 확인했다. Ready·DB 연결·Flyway 성공을 HTTP 직접 호출이나 전체 업무 흐름 성공으로 확대 해석하지 않는다. 앱 기동에 따른 Flyway 마이그레이션은 수행됐으며, 이미지 롤백만으로 해당 마이그레이션을 되돌릴 수는 없다.

### 미검증 및 제한 사항

- macOS 실환경 실행은 미검증이다.
- 이번 동기화 이후 HTTP 직접 호출은 미검증이다. 다른 절의 과거 HTTP 시험과 구분한다.
- 기존 Windows CRLF 환경의 테스트 1건 실패는 남아 있다. LF 전용 정규식으로 워크플로 concurrency를 검사하는 기존 `image-scope.test.mjs`의 문제이며, LF 환경 전체 자체 테스트 통과와 구분한다.
- 위 실환경 결과를 이후 main 통합 및 진행 메시지 보완 코드의 실환경 재검증 결과로 간주하지 않는다.

### 후속 통합 및 진행 메시지 검증 (2026-12-11)

- `origin/main` 조회 후 작업 브랜치를 `e52aa6e`에서 `5397579`로 fast-forward 통합했다. 추가된 #637 Redis 제거 및 #641 분산 추적 문서 변경은 기존 미커밋 작업과 경로가 겹치지 않았다. 기존 변경 파일 13개와 무시된 Local 갱신 기록 1개의 내용 해시가 유지됨을 확인했다. 새 커밋은 만들지 않았다.
- 이미지별 다운로드·아키텍처 확인·kind 로드·준비 완료, 리소스 적용 순번 및 Deployment별 기동 대기·완료 메시지를 추가했다. 실패 시 완료/다음 배포 메시지가 나오지 않고, 변경이 없으면 진행 단계를 출력하지 않는 회귀 검증 1개를 추가했다.
- Windows PowerShell / Node.js 24.22.3에서 `node --test deploy/local/update.test.mjs` **34/34 PASS**. 외부 클러스터 명령은 테스트 모델로 대체했으며 Git fast-forward 보호는 임시 Git 저장소에서 검증했다.
- 이번 변경에 영향을 받는 스크립트 자체 테스트만 실행했다. CI 전체 테스트 및 기존 실환경 동기화 시험은 반복하지 않았으며, LF 환경 전체 295/295는 위의 기존 결과다.

### Local 무변경 적용 및 재계획 검증 (2026-12-14)

사용자가 전달한 Local 실측 결과다. 문서 갱신 과정에서 클러스터 명령을 다시 실행하지 않았다.

| 단계 | 실측 결과 |
| --- | --- |
| 최초 계획 | 변경 리소스 0개, 이미지 0개 |
| 계획 해시로 승인 후 `--apply` 실행 | `kubectl apply`·rollout·이미지 준비 모두 미실행 |
| 적용 후 재계획 | 변경 리소스 0개, 이미지 0개 |
| 기동 상태 | 기존 애플리케이션 Pod 유지, Deployment 7/7 Ready, RabbitMQ 정상 |

**수동 검토 목록과 계획 해시가 달라진 이유**

- `update.mjs`의 `buildPlan`은 이전 갱신 기록의 `previous.manual`과 현재 `manualFiles`의 파일별 해시를 비교해 수동 검토 목록을 만든다. main에서 추가·변경된 Falco 구성과 Alloy 설정 등도 이 비교 대상이다.
- 승인된 `applyPlan`은 변경 리소스가 0개여도 현재 파일 해시를 `deploy/local/.update-state.json`에 저장한다. 재계획 시 새 기준과 같은 파일은 목록에서 빠진다. 문서 갱신 시 저장된 `manual`과 현재 파일 해시가 일치함을 확인했다. 목록에서 사라진 파일의 설정이 클러스터에 적용됐다는 의미는 아니다.
- 계획 해시에는 현재 파일 해시와 이전 갱신 기록 전체(`previous`)가 포함된다. 승인 실행으로 비교 기준이 갱신되면 리소스와 이미지 변경이 없어도 다음 계획 해시는 달라질 수 있다. 이번 목록과 해시 변화는 정상 동작에 부합한다. 재적용 시에는 새 계획을 검토하고 해당 계획의 해시를 사용한다.

**이번 실측의 미검증 범위**는 변경 리소스가 있는 경우의 실제 적용·롤아웃, PDB 실환경 적용, macOS 실환경 실행이다.

## 9. Falco 사용자 정의 규칙 구현 및 검증 (#652)

### 최초 구현 정적 검증 (이후 Local 결함과 보완은 아래에 기록)

검증일: 2026-12-11. 브랜치 `infra/652-falco-rules`, 기준 `9bdf60d`(검증 시작 시 origin/main과 동일), 작업 시작 시 변경사항 없음. Windows / PowerShell 5.1에서 수행했다. **Kubernetes 조회·변경 및 실제 Local 탐지 시험은 실행하지 않았다.** Commit·Push·PR 생성·병합 및 다른 Worktree 변경도 수행하지 않았다.

현재 규칙별 조건·심각도 및 근거는 [README의 #652 규칙 표](README.md#사용자-정의-탐지-규칙-652)를 따른다. 아래 표는 최초 15개 규칙 구현 시점의 결과다. Stable 원본을 변경하거나 Incubating 전체를 설치하지 않았으며 원본은 render.ps1의 `--set-file` 입력으로 관리했다. 생성 chart.yaml은 직접 편집하지 않았다. 이후 실제 시험에서 드러난 UID 판별·renameat·런타임 노이즈 결함을 정적 컴파일 성공으로 덮지 않는다.

| 정적 검증 | 실제 결과 |
| --- | --- |
| 필드·이벤트 지원 | PASS, 실제 falcosecurity/falco:0.45.2의 --list/--list-events 및 libs 0.26.1 구현 확인. UID raw 인자의 비교 불가를 엔진에서 확인하고 CHARBUF evt.arg.* 조건으로 작성 |
| 실제 엔진 컴파일 | PASS, Falco 0.45.2 + container plugin 0.7.6에서 Stable 5.2.0과 추가 15개 규칙 검증. 최종 렌더 ConfigMap의 설정·규칙을 입력하여 양쪽 schema_valid/successful=true, errors/warnings 빈 목록 확인. Docker에서 파일 검증만 수행, 호스트 socket·privileged·이벤트 수집 없음 |
| 원본·렌더 일치 | PASS, 공식 차트 SHA256 확인 후 render.ps1으로 재생성, render.ps1 -Check 성공. 차트의 YAML block scalar가 제거하는 마지막 개행 외 규칙 내용·YAML 구조 동일 |
| 일반 Local Kustomize | PASS, --enable-helm 없이 리소스 5개(ServiceAccount 1, ConfigMap 3, DaemonSet 1) 빌드 |
| Kubernetes 1.37.0 strict 스키마 | PASS, kubeconform v0.7.0: Valid 5 / Invalid 0 / Errors 0 / Skipped 0 |
| 변경 전후 리소스 비교 | PASS, ConfigMap falco-rules 추가, falco 설정의 rules_files 순서, DaemonSet의 사용자 규칙 volume/mount 및 config/rules checksum만 변경 |
| 보존 범위 | PASS, Stable 규칙·버전·rule_matching all, 기존 capability·PSA·hostPath·소켓 readOnly·토큰 차단·리소스·스케줄링 설정 유지. Alloy·Dev/Prod·공통 Namespace·Kustomize 패치 변경 없음 |
| 규칙 범위·출력 | PASS, 추가 15개 모두 po_scope, 이름 중복·Stable 재정의 없음. 명령 인자·환경 변수·파일 내용 신규 출력 없음. NOTICE 포함 모든 이벤트 기록 설계 유지 |
| git diff --check | PASS |

실제 엔진 컴파일 통과는 이벤트 발생·탐지 성공의 증거가 아니다. 호스트 proc/runtime을 마운트하지 않은 검증 컨테이너에서 host init proc root를 읽을 수 없다는 초기화 진단이 출력되었지만, 규칙 검증 결과는 오류·경고 없이 성공했다. 이번 규칙 ConfigMap 추가와 Pod template 변경은 향후 적용 시 롤링과 동작 변화를 발생시키므로 #584의 TTY 검증만으로 #652를 완료 처리하지 않는다.

### 미확정 설계 및 Local 확인 필요 사항

- 합의된 Non-TTY NOTICE·접근 거부 WARNING·쓰기 열기 ERROR 외 신규 심각도, 고위험 capability 목록 및 정상 예외는 **제안**이다. 읽기 감사의 Stable 중복·정상 초기화, 이미 root인 UID 요청, sandbox Namespace 사용의 노이즈를 검토해야 한다. 기존 Stable 심각도와 Warning 이상 알림 설계는 변경하지 않았다.
- UID/capability의 정확한 이전→이후 상승은 현재 stateless 필드로 확정하지 않았다. UID 요청·결과, capset 감사와 성공 후 고위험 effective 상태를 구분해 기록한다. capset 호출·성공만으로 상승이라고 판단하지 않는다. 실제 차이 판정에는 별도 상태/증거 설계가 필요하다.
- user/mount Namespace 요청은 정상 sandbox와 탈출을 단독 구분하지 못한다. flags와 성공/실패를 기록하며 host Namespace 진입이나 host root 획득을 확정하지 않는다. nstype=0은 실제 종류도 미확정이다.
- 파일은 read/write 가능한 open, 성공한 삭제·rename·mode/owner 설정을 탐지한다. 실제 bytes 읽기/쓰기나 이전 대비 mode/owner 변경은 입증하지 않는다. 실패한 상대 경로, dirfd/FD 상태 누락·alias 및 Shell의 fork-only 동작에는 한계가 있다.
- 최초 시험 계획에는 Shell·파일·FD/dirfd·UID/capset/Namespace 대조가 있었다. 이후 완료된 시험은 아래 사용자 실제 결과로 갱신한다. 실제 중요 파일 대신 승인된 일회성 canary/격리 fixture를 사용하고 PSA·권한을 완화하지 않는다. 현재 정책에서 불가능한 양성 시험은 미검증으로 남긴다.
- rule_matching all의 다중 규칙 출력과 kind 미식별 중복을 구분하고 JSON priority·대상 메타데이터·기존 #585 Loki 수집, 앱 7개/RabbitMQ 보존을 확인해야 한다. 최초 정적 검증 당시에는 수집·조회·알림 실험을 수행하지 않았다. Loki 수집과 앱 상태의 최종 확인 결과는 아래에 기록했다.

### 사용자 Local 증거 및 결함 확인 (2026-12-11)

증거는 저장소 밖 `peakorder-652-probe-20261211-170839/results`의 프로그램 JSONL·Falco 원문이다. 사용자가 실행한 결과를 파일로 확인했으며 에이전트가 Kubernetes 조회/변경이나 탐지 시험을 재실행하지 않았다. Shell 4종·중요 파일 절대/상대 대표·복수 규칙 동시 탐지·일반 파일 읽기 음성 대조·unshare/setns 거부는 사용자 완료 기록을 재사용하고 반복하지 않았다.

| 항목 | 확인된 실제 결과 |
| --- | --- |
| 이벤트 총계 | 162건, 이 중 runc 관련 138건. 이벤트 수이며 고유 행위/공격 수와 구분 |
| FD/dirfd | fchmod/fchown 동일 소유자, fchmodat/fchownat, renameat2/unlinkat 탐지. fchown root 거부는 현재 성공 전용 규칙의 대상이 아님 |
| renameat | 프로그램 rc=0, 중요 경로 이벤트 없음. 고정 fs.path 구현의 상대 dirfd 처리 누락과 일치 |
| UID | 동일 UID 3건 및 root 요청 거부 3건의 일반 NOTICE 탐지. root 거부 3건의 기존 Root UID Request WARNING은 미탐지 |
| 런타임 노이즈 | RabbitMQ 정상 runc의 Root UID WARNING 10건, 시험 Pod 초기화의 중요 디렉터리 읽기 WARNING 1건 |
| capset | 동일 집합 성공 및 SYS_ADMIN 추가 거부의 NOTICE 탐지. 프로그램 전후 UID/capability 유지 확인 |
| 기존 자동 대응 결함 | 고정 ±50ms 때문에 모두 0건 후보로 표시. 실제 Falco 시각이 프로그램보다 약 0.8초 앞섬 |

원본 파일 SHA256을 보존하고 별도 폴더에서 오프라인 재분석했다. 고유 syscall·반환값·파일명으로 얻은 17개 anchor의 센서별 차이 중앙값은 **798.846164ms**(program minus Falco), 범위 폭 **0.025714ms**였다. 시간 보정·호출 순서·실제 인자·host/container PID 매핑으로 19개 호출 중 **17개에 이벤트 후보**를 연결했다. 남은 것은 예상된 fchown 거부와 실제 renameat 미탐지다. 기존 correlation.csv와 원문은 덮어쓰지 않았고 SHA256 일치를 확인했다. 여러 규칙/센서의 이벤트는 원문에서 제거하지 않았으며 대응 후보를 자동 PASS로 처리하지 않는다. 기존 로그에 없는 raw UID와 runtime 실행 신원은 이 분석으로 복원했다고 주장하지 않는다.

### 결함 보완 및 정적 재검증 (2026-12-11)

HEAD `9bdf60d`, fetch한 origin/main `d986eda`(#646)보다 1개 커밋 뒤이며 미커밋 작업을 보존하고 통합하지 않았다. 별도 PR #649는 DIRTY, 요청된 타인 리뷰는 없었다. 이번 저장소 수정은 사용자 규칙 원본·재생성 chart·기존 Local 문서 2개다. 기존 values/render/Kustomize 설정 및 다른 작업 내용은 유지했다.

| 보완 | 구현 및 한계 |
| --- | --- |
| UID 숫자 | raw UID 출력 추가. UID 타입 equality의 기존 실패는 재실행하지 않았다. 소스에서 별도로 처리하는 in(0)을 실제 Falco 0.45.2에서 시험했지만 UID 타입 불가로 실패. rawarg transformer도 지원되지 않아 정확한 root 요청 숫자 필터를 제공한다고 주장하지 않음 |
| 지원되는 UID 대안 | 기존 Root UID Request를 UID Change Denied(EPERM/EACCES, 다른 UID 대상도 포함)와 Root UID State After Change(성공 후 user.uid=0) WARNING으로 교체. 일반 NOTICE 유지. 후자는 euid가 비-root인 ruid/suid-only root 요청·이전→이후 상승을 포괄하지 않음 |
| runtime 분류 | init 단계명·실행 파일·containerd-shim 조상 경로가 모두 일치해야 정상 후보. 성공 후 root 상태는 일반 UID NOTICE로 남고 정확한 중요 디렉터리 read-open은 별도 NOTICE로 남음. 이름만 위장한 내부 프로세스·신원 누락·UID 거부는 분류하지 않음. 기존 로그에 신원이 없어 실제 138건의 조건 일치·노이즈 해소는 아직 미검증 |
| renameat | 이 호출만 evt.abspath.src/dst로 양쪽 dirfd 복원. rename/renameat2는 기존 fs.path 조건 유지. 출력에 양쪽 복원값·raw 경로·dirfd 추가. 다른 성공 파일 규칙은 불변 |
| capset | 실제 요청 bit는 고정 Modern eBPF가 제공하지 않음. event_post_*와 tracked_*를 명시하고 evt.type/vpid 추가. 고위험 상태 조건 유지, 실제 증가라고 표현하지 않음 |
| 시험 도구 | 별도 출력 폴더·센서별 offset 추정·순서·인자·PID 매핑. 구버전 capset 출력에 없는 evt.type은 해당 규칙명으로 보완했다고 표시. ambiguous/no-evidence는 성공 처리하지 않음 |

| 재검증 | 실제 결과 |
| --- | --- |
| 최종 엔진 컴파일 | PASS, Falco 0.45.2 / container 0.7.6, Stable 5.2.0 + 사용자 17개. 최종 렌더 ConfigMap 입력에서 schema_valid/successful=true, errors/warnings 빈 목록 |
| render.ps1 -Check | PASS, 기존 고정 Chart 9.2.2·SHA256·재생성 체계 유지 |
| 일반 Kustomize / Kubernetes 1.37 strict | PASS, Falco 리소스 5/5. 임시 재검증 Pod 1/1도 별도 정적 검증 |
| 보완 전후 렌더 비교 | PASS, falco-rules의 규칙 내용 및 DaemonSet checksum/rules만 변경. config checksum·권한·PSA·볼륨·리소스·버전·Alloy·Dev/Prod는 동일 |
| 성공 규칙 보존 | PASS, Shell 2개·접근 거부·쓰기 열기·삭제·mode·owner·Namespace 2개 총 9개 원문 동일. capability 두 규칙의 조건 동일. Stable 재정의 없음 |
| 증거 보존·도구 준비 | PASS, 원본 SHA256 불변. 새 C 프로그램 -Wall/-Wextra/-Werror 빌드 및 제한된 Docker 예비 실행 18개 반환값 예상 일치. PS 문법/도움말 확인. Kubernetes admission·실제 이벤트 검증과 구분 |
| git diff --check | PASS, 사용자 규칙 원본의 공백도 별도 확인 |

**2026-12-11 당시 Local 재검증 대기:** UID 동일값·root/다른 UID 거부 및 raw 출력, renameat source-only/target-only와 일반 경로 음성 대조, 정상 runc의 실행 신원과 NOTICE 분류, comm만 runc로 바꾼 내부 프로세스의 디렉터리 WARNING 유지, capset post-state 출력. 이미 통과한 전체 시험·앱 재설치/재시작은 반복하지 않는다. 실제 root 전환·고위험 capability 양성은 Restricted를 완화하지 않고 미검증으로 유지한다. Stable이 별도로 발생시키는 WARNING은 유지한다. Kubernetes 조회/변경 및 Commit·Push·PR 생성은 수행하지 않았다.

### 2026-12-14 Local 재검증 및 디렉터리 조건 보완

사용자가 실행한 `peakorder-652-fix-20261211-173211/recheck/results`의 원문과 `analysis-15abda9bd0344ef1a8d7be603631e946`을 대조했다. 아래 실측은 디렉터리 조건 보완 전 결과다. 기존 증거 15개는 original-sha256.json과 일치한다.

| 항목 | 결과 |
| --- | --- |
| 커널 호출 | 18/18 예상 반환값 일치 |
| Falco 탐지 및 일반 경로 대조 | 16/18 기대 일치. 탐지 후보 13건과 일반 경로 음성 대조 3건. 이벤트 122건 중 runc 관련 104건은 호출별 합격 수와 별개 |
| 검증 완료 | renameat 출발지·목적지 경로 복원, UID 원본 숫자와 거부 WARNING, Capability 호출 후 상태 기록. 해당 규칙은 수정하거나 다시 시험하지 않음 |
| 디렉터리 미탐지 | controls.jsonl의 일반 호출과 runc로 이름 변경을 시도한 호출 모두 /etc/sudoers.d를 O_RDONLY 및 O_DIRECTORY로 openat 성공(FD 3). 대응 이벤트 두 건 모두 없음 |
| 정상 runtime 반복 경고 | rabbitmq-0의 PeakOrder Root UID State After Change WARNING 6건. proc.name은 runc:[1:CHILD], proc.pname은 runc, proc.exepath와 proc.aexepath는 모두 /usr/local/sbin/runc |

Stable 5.2.0의 `open_read`는 일반 파일 유형만 허용하므로 디렉터리 분기를 통과할 수 없었다. 기존 파일 규칙과 Stable을 유지하고 정확히 두 디렉터리 루트에 대한 읽기 성공 조건을 분리했다. 기존 runtime 신원 조건 충족 시 NOTICE, 나머지는 WARNING으로 기록한다.

[libs 0.26.1의 compare_full_aexepath](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/sinsp_filtercheck_thread.cpp)는 인덱스가 없으면 확인 가능한 모든 조상을 비교한다. 원문에 shim 경로가 없어 조상 인덱스를 바꿔도 신원을 입증할 수 없다. 실제 조상 부재와 센서의 관측 누락은 구분할 수 없다. 정상 RabbitMQ 반복 WARNING은 잔여 한계로 유지한다. UID 거부 및 Stable 예외는 추가하지 않았다.

**보완 후 정적 검증**

- Helm 4.3.1, 차트 9.2.2 재생성 및 render.ps1 -Check 통과. Local Kustomize와 Kubernetes 1.37.0 strict 스키마 5/5 통과. 보완 직전 대비 규칙 ConfigMap 내용과 DaemonSet checksum/rules만 변경됐다.
- 최종 렌더 설정과 규칙으로 Falco 0.45.2, container 0.7.6, Stable 5.2.0 및 사용자 규칙 18개 컴파일 통과. 검증 컨테이너의 기본 config.d를 비워 플러그인 중복 로드를 방지했다. 두 규칙 파일 모두 schema_valid 및 successful이 true이며 규칙 오류·경고는 없다.
- 이 단계에서는 정적 검증만 수행했다. 아래 최종 실측은 사용자가 이후 실행한 결과다.

### 2026-12-14 최종 Local 실측 및 종료

증거는 저장소 밖 `po652-1557fdd8-273f-42ce-9be6-a341c40529bd/controls/results`의 `controls.jsonl`, `falco.raw.log`, `falco.events.jsonl`이다. 앞선 18건 중 미탐지된 두 호출만 보완 후 다시 실행했다. 전체 18건을 같은 버전에서 재시험한 결과로 합산하지 않는다.

| 호출 | Falco 시각(UTC) | 결과 |
| --- | --- | --- |
| nonruntime-directory-warning | 00:40:24.744444024 | openat 반환 FD 3, WARNING |
| comm-only-runc-directory-warning | 00:40:25.094778035 | openat 반환 FD 3, WARNING. 이름 위장 상태 식별 미확인 |

두 호출 모두 `/etc/sudoers.d`를 열었다. 시험 Pod `po652-dir-1557fdd8`의 호출 시각·순서, 호스트 PID 17190과 컨테이너 PID 12, 실행 경로 `/po652-probe`를 대조했다. `PeakOrder Sensitive Directory Opened For Reading` **2/2 WARNING**을 확인했다. 두 이벤트 모두 `proc.name=po652-probe`였다. 두 번째 호출에서 Falco가 runc라는 이름을 관측하거나 위장을 식별했다고 판단할 수 없다.

최종 수집 구간에도 rabbitmq-0에서 Root UID WARNING 6건이 기록됐다. 정상 runtime을 신뢰할 수 있게 구분할 shim 조상 경로가 확인되지 않아 예외를 확대하지 않았다. UID 변경 거부 및 Stable 탐지를 유지했다.

**사용자가 확인한 운영 결과**

- 기존 Alloy·Loki 경로에서 디렉터리 WARNING 두 건 모두 수집 확인. 알림 전달이나 전체 규칙 수집 범위는 이 결과로 판단하지 않는다.
- 당일 시험 Pod 2개 제거 완료. 기존 애플리케이션 Pod 유지, 애플리케이션 7/7 Ready, RabbitMQ 정상, Falco 2/2 Ready 및 재시작 0회.

**남은 한계**는 실제 권한 상승(루트 전환·고위험 Capability 획득) 양성 및 runtime NOTICE 양성 미검증, 이름 위장 상태 식별 미확인, 정상 runtime WARNING 반복이다. PSA와 권한은 유지했다.

**제출 전 확인**에서 #584와 #646을 포함한 `origin/main`의 `d986eda`로 fast-forward했다. Helm 렌더 재현성 검사 통과, Local Kustomize 출력은 보완 후 컴파일에 사용한 매니페스트와 동일했고 Kubernetes 1.37.0 strict 스키마 5/5가 통과했다. 추가 탐지 시험이나 클러스터 작업은 수행하지 않았다.

### 후속 Local 통합 및 Dev 검증

팀 리뷰에서 제기된 정상 동작의 탐지 영향을 Local 통합 환경과 Dev에서 각각 확인한다. RabbitMQ의 주기적인 exec probe, 백엔드 6개 서비스의 종료 시 Shell 기반 preStop 실행, Istio sidecar의 기동·운영·종료 시점을 구분해 규칙명, 심각도, 대상 컨테이너, 반복 빈도 및 알림 영향을 대조한다. 기존 RabbitMQ runtime WARNING 관측만으로 이 동작들이 원인이라고 단정할 수 없다. 이 항목들은 미검증이며 이번 통합에서 탐지 예외나 심각도를 변경하지 않았다.

## 10. Falco Local 통합 검증 (#678)

2026-12-15, 병합 기준 `d8a4e86`. Local 실측은 사용자가 실행한 결과와 제공한 측정 자료를 기준으로 기록했다.

### 구성과 수집 경로

- Helm 4.3.1에서 센서와 Sidekick의 고정 렌더가 재현됐다. Kustomize 출력 20건 모두 strict 스키마 검증을 통과했다(20/20). Kubernetes 1.37.0 스키마와 고정 버전 kube-prometheus-stack 93.2.2 차트에 포함된 PodMonitor·ServiceMonitor CRD를 사용했다. 실제 클러스터에 설치된 CRD와의 일치 여부는 검증하지 않았다. 센서 활성화본과 복구본을 각각 집계했다.
- 두 센서 매니페스트의 차이는 HTTP 출력 활성화와 URL 인자뿐이었다. Stable 규칙, 사용자 규칙 18개, JSON stdout, 지표, 권한·자원 설정과 NetworkPolicy를 유지했다.
- 대표 Shell 이벤트를 Falco → Alloy → Loki → Grafana에서 대조하고 Prometheus 규칙 일치 카운터를 확인했다.
- 실제 Local CNI에서 센서의 Sidekick 접근과 Prometheus의 센서·Sidekick 지표 접근은 허용됐고 비인가 시험 Pod의 접근은 차단됐다. 대상 Pod가 실행되는 노드에서 오는 트래픽은 예외다. L4 정책은 같은 TCP 2801의 지표 조회와 이벤트 POST를 구분하지 못한다.

### Discord 전달과 Sidekick 중단

| 항목 | 관측 결과와 한계 |
|---|---|
| 메시지 내용 | 확인한 WARNING 6건 모두 환경·심각도·규칙·탐지 시각(UTC)·센서 노드·대상 Namespace·Pod·컨테이너의 허용된 8개 필드로 구성됐다. 이 표본에서 민감정보 노출은 없었다. |
| 시험 Pod 대조 | Loki에서 NOTICE 22건과 WARNING 3건을 확인했다. 제공된 Discord 메시지에서 WARNING 3건이 일치했고 NOTICE는 관측되지 않았다. 전체 채널 내역의 완전성은 확인하지 못했다. |
| 전달 지연 | 대표 WARNING 1건의 탐지부터 Discord 메시지 생성까지 약 4.505초로 해당 표본은 30초 목표를 충족했다. 부하 상태의 Discord 전달 지연과 클라이언트 열람 지연은 측정하지 않았다. |
| Sidekick 중단 | libcurl 연결 실패를 확인했다. 같은 Shell 이벤트가 센서 stdout과 Loki에 기록됐고 Prometheus 규칙 일치 카운터는 1이었다. 모의 수신처의 성공·실패 카운터는 [#662 격리 검증](README.md#격리-검증과-한계)을 참조한다. |

### 반복 UID WARNING 분석

RabbitMQ 5건과 비특권 시험 Pod 2건에서 `PeakOrder Root UID State After Change`가 발생했다. 모두 `runc:[1:CHILD]`의 성공한 `setuid(0)`이었다. 두 Worker의 runc와 containerd-shim-runc-v2 실행 파일 경로는 허용 목록과 일치했지만 이벤트의 `proc.aexepath`에는 `/usr/local/sbin/runc`만 나타났다. shim 조상을 확인할 수 없어 기존 런타임 식별 조건이 성립하지 않았다.

Falco 0.45.2와 libs 0.26.1 소스에서 성공한 `setuid`의 요청값으로 스레드 UID를 갱신한 뒤 규칙을 평가함을 확인했다. 합성 SCAP 재생에서 호출 전 UID가 각각 0과 1000인 두 사례의 UID 이벤트 출력 필드가 동일했다. 이 필드만으로 실제 권한 상승 여부를 판별할 수 없다.

정상 초기화 가능성은 높지만 실제 7건의 호출 전 UID, 조상 정보가 누락된 내부 원인과 RabbitMQ exec probe의 인과관계는 미확인이다. [Dev 적용 조건과 반복 알림 후속 조치](README.md#local-통합-검증-이후-운영-기준-678)를 참조한다.

### 센서 정상·부하 실측

`po678-baseline.json`과 `po678-load.json`에서 각 15분간 30초 간격으로 센서별 31개 시점을 확인했다. CPU·메모리는 각 시점의 두 센서 합계를 구한 뒤 31개 합계의 평균과 최대를 계산했다. 카운터 증가는 구간 마지막 값과 첫 값의 차이다.

| 항목 | 정상 | 부하 |
|---|---:|---:|
| CPU 평균 | 54.37m | 56.38m |
| CPU 최대 | 55.29m | 58.52m |
| 메모리 평균 | 122.61Mi | 130.05Mi |
| 메모리 최대 | 125.76Mi | 131.77Mi |
| 커널 drop 증가 | 0 | 0 |
| 출력 큐 drop 증가 | 0 | 0 |
| 수집 정상 표본 (`up=1`) | 62/62 | 62/62 |
| 센서 재시작 | 0 | 0 |
| Root UID WARNING 증가 | 90 | 90 |
| UID Change Request 증가 | 628 | 628 |
| Capability Change Request 증가 | 90 | 90 |
| User Or Mount Namespace Setns Request 증가 | 90 | 90 |

정상·부하 모두 Root UID WARNING은 30초 간격 30개 구간마다 3건씩 증가했다(분당 6건). 동일 빈도가 1시간 유지된다고 가정하면 시간당 360건이다. 이는 규칙 일치 횟수의 환산값이며 실제 Discord 전송 건수나 1시간 실측값을 뜻하지 않는다.

센서별 커널 이벤트 증가량은 `falcosecurity_scap_n_evts_total`의 구간 차이로 계산했다. 초당 평균 처리량은 각 증가량을 측정 시간 900초로 나눈 값이다.

| 센서 노드 | 정상 증가량(건) | 정상 평균(건/초) | 부하 증가량(건) | 부하 평균(건/초) |
|---|---:|---:|---:|---:|
| `peakorder-local-worker` | 13,428,785 | 14,920.87 | 13,490,780 | 14,989.76 |
| `peakorder-local-worker2` | 13,419,226 | 14,910.25 | 13,489,363 | 14,988.18 |

Local 메뉴 목록 API에 동시 요청 1건, 최대 5 RPS로 부하를 가했다. 4,381건이 성공했고 요청 지연은 부하 파일의 집계값 기준 평균 17.75ms, P95 21.71ms, 최대 1,797.87ms였다.

**실제 Discord 시험 구간의 단기 관측**에서 Sidekick의 최대 CPU는 2.94m, 최대 메모리는 60.51Mi였다. Relay는 각각 24.41m, 101.07Mi로 메모리 제한 128Mi의 약 79%를 사용했다. 센서의 15분 구간과 별도 측정이며 readiness probe와 전송이 겹치는 순간의 최대 사용량은 확정할 수 없다.

이 측정으로 Falco 미설치 대비 순수 오버헤드, 최대 처리량, 전체 이벤트 무손실 또는 장기 안정성을 판단할 수 없다.

### Dev 배포 전 확인 사항 (미검증)

- #678의 메모리 평균(정상 122.61Mi, 부하 130.05Mi)은 Local 센서 **두 개의 사용량 합계**를 시간 평균한 값이다. Kubernetes 배치 용량은 Worker당 센서 requests 100m·512Mi를 기준으로 별도 계산한다.
- [PR #685 리뷰](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/685)에서 kiwoom2002는 Dev Worker 두 대의 메모리 requests 합계가 한 대의 Allocatable을 넘었고, w1 장애 시험에서 신규 Pod 3개가 메모리 부족으로 Pending이었다고 보고했다. 리뷰어가 제공한 관측이며 이번 작업에서 재검증하지 않았다.
- BTF 지원은 Local WSL2에서 확인했다. Dev Worker별 정상·장애 시 수용 여력과 커널 호환성은 [Dev 센서 배포 선행 조건](README.md#dev-센서-배포-선행-조건)에 따라 확인하고, 실제 센서 기동과 커널 이벤트 수집 결과는 Dev 배포 단계에서 기록한다.

### 최종 복구

- Falco 2/2 Ready, HTTP 출력 비활성화, 지표 활성화, Sidekick 0/0을 확인했다. 기존 Secret은 유지하고 시험용 임시 Pod는 삭제했다.
- 애플리케이션 7/7, RabbitMQ 1/1, 모니터링 Pod 11/11 정상, Prometheus 29/29 UP, Loki Ready를 확인했다.
- 센서 복구본(`rollback`), 지표 구성(`metrics`), Sidekick 대기 구성(0 replica) 모두 `kubectl diff` 종료 코드 0이었다.

## 11. Falco 규칙 출력과 중요 경로 보완 (#686)

2026-12-15, 기준 커밋 `ea7e629`과 미커밋 작업본을 격리 비교했다. [Local 전환·복구 절차](README.md#686-local-전환과-복구-기준)에 따른 사용자 실측은 아래에 별도로 기록했다.

### 렌더와 유효 규칙

- Helm 4.3.1 / 차트 9.2.2로 센서를 재생성하고 센서와 Sidekick의 `render.ps1 -Check`를 각각 통과했다. Stable 5.2.0 원문 SHA-256은 `30a1a60263ab97650c851011468da03b17fc0096a7cfa3b6686eba5de73b865b`였다. 재정의 대상은 활성 Stable 이름 25개와 일치했고 각 항목에는 rule·output·override(output만 replace)만 있었다. 별도 복사본에서 이름 변경과 priority 삽입을 각각 시도하자 검사 종료 코드가 모두 1이었다.
- kubectl 1.37.2 / Kustomize 5.8.1로 이전 전체 복구본과 개선된 HTTP 비활성·활성 센서를 렌더했다. kubeconform strict(Kubernetes 1.37.0)에서 세 파일 각 6개, 총 18/18 통과, 건너뜀 0건. 이전 전체 복구본은 동일 커밋의 Git archive에서 재생성한 파일과 해시가 일치했다.
- `prepare.ps1 -WorkingTree`에서 개선본 두 개의 차이는 HTTP 활성화와 URL 인자뿐이었다. 이전 센서와 개선된 비활성 센서의 YAML 구조는 규칙 데이터·로드 순서·설정 및 규칙 체크섬 외에 동일했다. 권한·자원·지표·NetworkPolicy를 유지했다.
- Falco 0.45.2 / libs 0.26.1에서 범위를 변경하지 않은 양쪽 규칙의 `-V` 결과는 오류·경고 0건이었다. 실제 로드 경로를 사용한 `-L`에서 이름·순서·심각도·태그·활성 상태와 `rule_matching: all`을 대조했다. 양쪽 모두 43개(Stable 25, 사용자 18), CRITICAL 3 / ERROR 6 / WARNING 19 / NOTICE 14 / INFO 1이었다. 컴파일된 조건 차이는 일반 파일 읽기의 중복 분기 제거와 중요 경로 거부의 두 루트 추가뿐이었다.

### 합성 SCAP 비교

외부 네트워크와 모든 capability를 제거한 읽기 전용 Docker에서 실행했다. 합성 자료에는 실제 CRI 정보가 없어 첫 다섯 비교에서는 사용자 규칙의 `po_scope`만 합성 PID 101–114로 바꿨다. 추가 입력의 컨테이너 전용 Stable 두 사례는 양쪽 모두 Stable의 container 매크로를 PID 113·114로 대체했다. 마지막 비교는 동일한 추가 입력을 원래 범위와 렌더된 로드 순서로 다시 재생했다.

| 입력 | 이전 일치 | 개선 일치 | 차이 |
|---|---:|---:|---|
| 독립 검수 14개 호출 | 15 | 17 | open으로 두 루트 접근 거부 WARNING 2건 추가 |
| 기존 UID·거부·중요 경로 사례 | 23 | 23 | 없음 |
| 초기 UID 0 비교 자료 | 5 | 5 | 없음 |
| 초기 UID 1000 비교 자료 | 5 | 5 | 없음 |
| 추가 경로·출력 표식 14개 호출 | 10 | 12 | openat·openat2로 각각 한 루트 거부 WARNING 추가 |
| 추가 입력, 원래 규칙 범위 | 2 | 2 | Stable 읽기 2종 유지 |

각 입력 안에서 고유한 이벤트 시각(ns)을 SCAP의 스레드 ID·이벤트 유형 번호와 연결하고, 규칙명·심각도·소스·출력 이벤트 종류(존재 시)를 포함해 중복 횟수까지 비교했다. 기존 60건 모두 유지되고 `PeakOrder Sensitive File Access Denied` 4건만 추가됐다. 같은 입력의 재사용 및 여러 규칙 동시 일치를 포함한 합계다. 중요 하위 파일 거부와 두 루트 읽기 성공은 유지됐고, 유사 경로·일반 경로·ENOENT에는 추가 경보가 없었다.

- `append_output.suggested_output: true` 상태에서 43개 최종 출력 템플릿과 필드를 점검했다. 현재·부모 명령줄, 전체 프로세스 인자와 전체 syscall 인자를 출력하지 않았다. 기존 JSON에서 현재·부모 합성 인자 표식이 `output`과 `output_fields`에 각각 6건 존재했고 개선 후 각각 0건이었다. 기존에 관측한 `proc.cmdline`, `proc.pcmdline`, `proc.args`, `evt.args` 키도 개선본 64건에서 모두 빠졌다. 소켓 domain, PID와 대상 메타데이터 키를 확인했다. 실제 재생 일치는 16종(Stable 4종)이며 43종 전수 양성 시험이나 실제 비밀 유출 확인은 아니다.
- UID 이벤트에 TID·PPID·시작 시각·부모와 조부모 경로 키를 확인했다. 시작 시각 등 일부 값은 없었다. EUID 유지 두 사례의 `raw_euid`와 `user.uid`는 여전히 4294967295였다. 호출 전 UID와 실제 상승 여부는 확정할 수 없으며 내부 추적 한계를 해결하지 않았다. 기존 런타임 예외와 거부 조건은 유지했다.
- 격리 환경에는 호스트 proc과 CRI 소켓을 연결하지 않았다. 실제 메타데이터와 운영 경로는 아래 Local 실측에서 확인했다.

### #686 Local 적용 및 운영 실측

2026-12-15 사용자가 `kind-peakorder-local`에서 확인한 결과다. 적용 전 전체 복구본과 설치본의 `kubectl diff` 종료 코드는 0이었다. 서버 측 dry-run과 개선 센서 적용에 성공했고 Falco 2/2 롤아웃 후 신규 센서 재시작은 0건이었다. 두 센서 모두 Stable → 출력 재정의 → 사용자 정의 규칙 순서로 로드했다. 기존 PodSecurity 및 deprecated 경고 외에 신규 오류는 없었다.

**대표 탐지와 로그** — 시험 Pod `po686-test-50d4eeea`에서 다음 이벤트를 확인했다.

| 규칙 | 심각도 | 탐지 시각(UTC) | 대상·결과 |
|---|---|---|---|
| Terminal shell in container | NOTICE | 03:27:11.495249656 | TTY Shell |
| PeakOrder Sensitive File Access Denied | WARNING | 03:27:12.295891401 | `/etc/pam.d` · openat · EACCES(-13) |
| PeakOrder Sensitive File Access Denied | WARNING | 03:27:12.597728910 | `/etc/sudoers.d` · openat · EACCES(-13) |

- 동일 조회 구간에서 stdout과 Loki의 규칙별 집계가 일치했다(각각 총 55건). 두 경로에서 합성 명령 인자 표식 노출은 0건이었다. 이 표본만으로 전체 로그의 무손실이나 모든 민감정보 제거를 보장하지 않는다.
- 시험 환경 생성 중 `PeakOrder Sensitive File Mode Set` ERROR 2건도 정상 탐지했다. Prometheus에서 대표 규칙 카운터를 확인했고 시험 Pod는 삭제했다.
- 실제 `PeakOrder UID Change Request`에서 TID·PPID·`proc.pid.ts`·부모 및 조부모 실행 경로와 `containerd-shim-runc-v2` 조상 경로를 관측했다. 이 사례로 기존 조상 누락이나 내부 UID 추적 한계가 해소됐다고 판단할 수 없다. 이번 Local 시험에서는 UID 변경 거부를 별도로 실행하지 않았으며 해당 회귀 근거는 위 합성 재생 결과다.

**Grafana** — Namespace·Pod·심각도 필터, 집계 패널, 시간대별 추이, 이벤트 목록과 원본 상세 조회가 정상 동작했다. `/etc/sudoers.d` 거부 WARNING의 상세 시각과 구조화 필드는 stdout·Loki 기록과 일치했다. NOTICE 필터의 최근 3시간 결과 61건은 조회 구간이 달라 앞선 55건과 직접 비교하지 않았다.

**정상 운영 비교** — `po686-before.json`(03:08:03–03:23:03 UTC)과 `po686-after.json`(03:34:47–03:49:47 UTC)에서 각각 15분, 30초 간격의 센서별 31개 표본을 확인했다. 카운터는 각 시계열의 마지막 값에서 첫 값을 뺐다. 위 시험 Pod의 대표 탐지 시각은 두 측정 구간 사이에 있다.

| 항목 | 변경 전 | 변경 후 |
|---|---:|---:|
| peakorder-local-worker 커널 이벤트 증가 | 13,476,926 | 13,456,900 |
| peakorder-local-worker2 커널 이벤트 증가 | 13,478,175 | 13,456,210 |
| 커널 drop 증가 | 0 | 0 |
| 출력 큐 drop 증가 | 0 | 0 |
| 정상 수집 표본(`up=1`) | 62/62 | 62/62 |
| PeakOrder Root UID State After Change WARNING 증가 | 90 | 90 |

두 구간 모두 첫 번째 Worker에서 관측된 Root UID WARNING은 30초마다 3건씩 증가해 분당 6건으로 유지됐다. 이번 비교에서 CPU·메모리 오버헤드는 측정하지 않았다.

**최종 상태** — 개선 센서 구성과의 diff는 0이었다. Falco 2/2 Ready, 재시작 0건, Sidekick 0/0, HTTP 출력 비활성화를 확인했다. 애플리케이션 7/7, RabbitMQ 1/1, 모니터링 Pod 11/11 정상, Prometheus 29/29 UP, Loki Ready였다. 개선 센서를 유지했고 Discord 전송과 변경 전 구성으로의 전체 복구는 수행하지 않았다.

### Dev 메시 편입 후 확인 사항 (미검증)

Dev에서 `peakorder` Pod의 `istio-proxy`와 `istio-validation`이 어떤 규칙에 일치하고 반복 알림을 유발하는지는 이번 Local 시험에서 확인하지 않았다. [메시 편입 후 탐지 영향 확인 절차](README.md#dev-메시-편입-후-탐지-영향-확인)에 따라 Dev에서 별도로 검증한다.

## 12. #690 전달 방식 결정

이전 900초 측정에서 정상 RabbitMQ 초기화 경고 90건을 15개 요약으로 전달했지만 정상 상태에서도 매분 알림이 남았다. 두 Root 조건을 개선하고 WARNING 이상은 개별 전달한다. 집약 구현과 당시 증적은 저장소 밖에 보존한다. 이전 전달 시험 결과로 최종 구성의 전달 시간을 판정하지 않는다.


## 13. Falco Root UID와 Root 프로그램 실행 (#690, 2026-12-16)

**판정** — 기준 `1d9a542` 대비 의도한 규칙 차이를 격리 환경에서 확인했다. 실제 위험과 정상 초기화의 완전한 분리는 실패했다. 두 합성 반례의 미탐 위험을 수용하고 14절의 실행 예외까지 포함한 최종 두 규칙을 채택했다. 정상 운영 15분에 요약 15건이 남아 탐지 조건을 재검토했다. 전체 NOTICE 하향과 exec 단독 탐지는 실행 후의 UID 0 변경 경고를 잃는다.

### 기존 실측 자료의 필드 대조

`C:\M\projects\Peak_Order\evidence\690-uid-diag-20261216` 아래 두 자료에서 README의 추가 제외 조건을 사후 대조했다. 실제 이벤트를 새 센서에 재생한 결과가 아니다.

| 자료 | UID 요청 | 관측 root 초기화 | 추가 제외 조건 일치 |
|---|---:|---:|---:|
| Worker1 `uid690-7eda952324/recovered-loki/falco-6mxsn.jsonl` | 145 | 21 (정상 구간 12, 수동 3, 그 외 6) | 21/21 |
| Worker2 `uid690-ac7b719585/uid.jsonl` | 16 | 2 | 0/2 (다른 시험 Pod) |

런타임 159건과 Worker2의 일반 프로그램 2건을 구분했다. 같은 주 스레드의 후속 UID 하향 129건에서 999 또는 65532를 확인했다. 일반 프로그램 실행 뒤에는 같은 PID와 시작 시각이 유지돼도 실행 파일 정보가 바뀌었다. 수동 exec의 초기화도 같은 조건에 해당한다. 명령의 안전성을 판정하지 않는다. 기존 15분 90건은 확장 필드가 없어 일괄 재분류할 수 없다.

### 격리 합성 SCAP 비교

증적은 `C:\M\projects\Peak_Order\evidence\690-uid-rules-20261216`의 `replay.py`, SCAP, JSON, `matrix.json` 및 로드 결과다. 이전 로컬 자료에 의존한다. Falco 0.45.2, libs 0.26.1, Stable 5.2.0과 출력 재정의, `rule_matching: all`을 동일하게 사용했다. 컨테이너는 네트워크 없음, 읽기 전용, capability 전부 제거, 권한 상승 금지이며 호스트 proc·CRI를 연결하지 않았다.

- 원본 규칙 `-V` 양쪽 오류·경고 0. `-L` 기준 Stable 25 유지, 사용자 18→19, 전체 43→44, WARNING 19→20. 기존 규칙 중 Root UID State After Change만 판정식 변경. 공통 런타임 매크로 유지.
- SCAP은 신규 31개, #686 기존 5개, #690 기존 3개다. CRI가 없어 재생본에서만 `po_scope`를 PID 101~114로 대체하고 113·114로 Pod·컨테이너 불일치를 모사했다. UID NOTICE에 진단 필드 17개를 추가했다. 실제 Kubernetes 메타데이터 매칭은 미검증이다.
- 시각·규칙·소스·심각도별 중복 포함 비교에서 예상 차이 39/39 일치. 전체 매칭 127→126, UID 감사 47→47, 거부 4→4, Root UID 32→28, Root 실행 0→3. 합성 비공개 인자 표식 미노출. 아래 표는 UID 관련 WARNING만 표시한다.

| 사례 | 기존 | 후보 |
|---|---|---|
| 초기화 단독, 초기화 후 999 하향·실행·유지 | Root UID | 없음, 요청 NOTICE 유지 |
| 일반 프로그램 UID 100 실행 후 같은 PID에서 setuid(0), 후속 exec 없음 | Root UID | Root UID |
| setreuid·setresuid 성공 후 EUID 0 | Root UID | Root UID |
| root execve 또는 execveat 성공 | 없음 | Root 실행 |
| root 실행과 UID 0 호출 모두 발생 | Root UID | Root 실행과 Root UID |
| 비root 실행·실행 실패, 비root UID 유지·하향 | 없음 | 없음 |
| UID 호출 EPERM·EACCES / EINVAL | 거부 / 감사만 | 동일 |
| 다른 범위, inode·파일 시각 누락, 경로·부모·조상·단계·세션·레이어·capability 불일치 등 14개 | Root UID | Root UID |
| 이전 격리 대조 same-file-0, same-file-1000, other-file-1000 | Root UID | Root UID (부모 시각 등 조건 미충족) |
| same-observables-risk (초기 UID 1000, 나머지 신호 일치) | Root UID | **감사만 남음** |
| different-inode (inode만 88445로 교체) | Root UID | **감사만 남음** |

**잔여 위험** — 마지막 두 건은 실제 공격 재현이 아닌 합성 반례다. [libs 0.26.1 파서](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/parsers.cpp)의 성공 후 추적값은 호출 전 UID를 제공하지 않는다. exec에서는 EUID를 사용하지만 UID 호출의 EUID 유지값 -1 추적과 ruid/suid만 0인 경우의 한계는 남는다. 파일 시각은 mtime·ctime끼리, 시작 시각은 부모·자식끼리 비교한다. 양수 inode와 레이어는 파일 신원 보증이 아니다. 같은 신호로 실제 상승 후 추가 exec가 없으면 WARNING을 잃는다. 반대로 경로·계보·파일 속성이 바뀌면 정상 경고가 재발할 수 있다.

**배포 전 확인** — `render.ps1 -Check`, `prepare.ps1 -RulesRef 1d9a542`와 `-WorkingTree`의 로드 순서·HTTP 인자 차이 검사 통과. Local·Dev·Prod 오프라인 렌더 24개에서 백엔드 6개 UID 100, Frontend 101, RabbitMQ 999와 runAsNonRoot=true, allowPrivilegeEscalation=false를 확인했다. 당시 미검증이던 센서 전환과 정상 운영의 후속 결과는 15절에 기록했다. 기존 전달 결과를 후보에 승계하지 않는다.

## 14. RabbitMQ Root 실행 경고 재검증 (#690, 2026-12-16)

**기존 Local 자료** — `690-uid-normal-20261216`의 `smoke-20261216T054911Z`에서 90초간 Probe 성공 6+3회, Root UID 경고 0건, Root 실행 경고 9건이었다. 별도 과거 조회 `lookup-054911Z`에서는 Root 실행 경고 90건이었다. 두 구간은 겹치지 않으며 정식 900초 본 시험은 하지 않았다.

99건 모두 `rabbitmq-0/rabbitmq`의 execve, UID 0, `/runc`, 이름 `6`, PID=TID였다. 같은 컨테이너에서 1초 내 namespace 이벤트가 뒤따랐고, 경고와 PPID가 같은 runc 자식의 UID 0 설정 이후 같은 자식 PID에서 UID 999 설정을 관측했다. UID 이벤트의 부모 경로는 `/usr/local/sbin/runc`였다. 후속 이벤트는 분석 근거로만 사용한다.

두 Worker의 runc 바이너리 SHA-256은 `cd10ed79df34b18565ab59e0f877ce2533b33d76f5e8321fb3afb960cf139e48`로 동일하다. v1.4.3 [실행 명령 구성](https://github.com/opencontainers/runc/blob/bb14dabeb7185bb72c8c86735d090dcb20f36587/libcontainer/container_linux.go#L512-L601)과 [보호된 overlay 실행 파일](https://github.com/opencontainers/runc/blob/bb14dabeb7185bb72c8c86735d090dcb20f36587/libcontainer/exeseal/overlayfs_linux.go#L62-L105)에 따르면 기본 통신 FD 3개 뒤에 실행 파일을 넣으면 `/proc/self/fd/6`을 통해 `init`으로 재실행한다. 이 분기와 관측값은 부합하지만 원본에 실제 FD 경로·인자·해당 exec 시점 부모 경로 및 capability가 모두 담기지는 않았다.

**격리 검증** — `690-root-exec-20261216`의 `correlation.json`, `replay.py`, `matrix.json`과 변경 전후 YAML·SCAP·JSON 참조. 기준은 위 Local 센서의 사용자 규칙과 동일한 19개 원본이다. Falco 0.45.2, libs 0.26.1, Stable 5.2.0에서 양쪽 컴파일 성공, 44개 중 Root Process Execution만 변경했다. 13절과 같은 PID 기반 시험 범위 대체를 사용했다. 격리 단계에서는 실제 CRI와 운영 센서 적용을 검증하지 않았다.

| 합성 사례 | 변경 전 → 후보 |
|---|---|
| 초기화 신호 일치 1개 | WARNING → 해당 실행 경고 없음 |
| 부모·인자 누락/불일치, 다른 대상·경로·FD·capability, execveat 등 15개 | WARNING 유지 |
| 비root 및 실행 실패 2개 | 해당 경고 없음 유지 |
| 기존 Root 프로그램 실행, 실행 이후 UID 변경, 거부, 하향 등 12개 | 판정 동일 |
| 초기 UID 1000이고 exec에서 모든 신호가 일치하는 위험 모형 1개 | WARNING → **실행 경고 손실** |

실행 파일 신원을 증명할 수 없고, 별도 UID 호출이 없으면 동일 신호의 위험 모형에는 UID 감사도 보장되지 않는다. `proc.args`는 argv[0]을 뺀 인자열이며 조건에서만 사용한다. 경고 99건이 당시 후보에서 모두 제외될지는 미확인이었다. 후속 Local 결과는 15절을 참조한다. 기존 UID 조건, 감사·거부, 공통 매크로와 심각도는 변경하지 않았다.

## 15. #690 최종 Local 검수와 미검증 범위 (2026-12-16)

> 아래 900초·Discord 결과는 당시 44개 구성의 기록이다. 변경 후 기준은 [#709 최종 탐지 정책](#709-최종-탐지-정책)을 따른다.

12~14절은 각 시험 당시의 기록이다. 12월 16일 검수 기준은 `1d9a542`의 미커밋 작업 파일과 Local 규칙 체크섬 `1aee1b93…`이다. 이전 `485aa5fc…`(43개)와 `deadf2be…`(44개)를 구분한다. [현재 운영·복구 기준](README.md#root-uid-경고와-root-실행-탐지-690)을 따른다.

### 최신 90초 결과

`690-uid-normal-20261216/smoke-20261216T060906Z`의 [06:09:07.737, 06:10:37.737) UTC 원본 및 `recheck-060906Z-061551`을 사용했다. 종료된 센서의 과거 5분 rate 값까지 수집 대상으로 삼아 최초 집계가 실패했다. 기존 센서 이름·UID·Node·컨테이너 ID와 샘플 시각으로 구분하여 원본 재집계 통과. 측정은 반복하지 않았다.

| 항목 | 결과 |
|---|---|
| Probe | Readiness 6, Liveness 3 성공. 실패 증가 없음 |
| Falco stdout / Loki | 각각 79건. UID 요청 61, namespace 9, capability 9. 이벤트 차이 0 |
| WARNING 이상 | 두 Root 규칙 포함 전체 0건. 두 규칙의 Prometheus 시계열은 없었고, 발생한 NOTICE의 카운터 증가는 각각 61·9·9 |
| 센서 안정성 | 2개 UP 유지, 커널·출력 큐 drop 및 재시작 증가 0. 기존 서비스 정상 |
| 센서 CPU | 기존 5분 rate 4시점의 합계 평균 38.34, 최대 46.72 mCPU. 센서 나이 56.737·110.737초라 기동 영향이 있다. 카운터 경계 보간으로 추정한 90초 평균 합계는 57.51 mCPU |
| 센서 working set | 합계 평균 115.86, 동일 시점 합산 최대 116.32 MiB |

### 비교 기준과 판정

12월 15일 원본에는 쿼리 문자열이 없었다. 동일 기간 실제 Prometheus 재조회에서 2분 rate 4계열 × 31값은 원본과 전부 일치했고 5분은 달랐다. 이전 센서 2개 합계 평균/최대는 58.72/61.13 mCPU, 135.46/136.74 MiB다. 새 수집은 2분 rate로 맞추고 과거 자료는 저장된 쿼리의 창을 유지한다. 90초 값으로 CPU 감소를 주장하지 않는다. 기존 시점은 HTTP 및 전달 구성도 달랐다.

900초 시험은 30초 간격 31시점, 2분 선행 CPU 이력, 실제 원시 샘플 양끝과 45초 미만 간격, Node별 센서 연속성 및 전체 WARNING 이상 0건을 확인한다. 범위 밖 센서의 실제 중첩은 한정하지 않은 원시 CPU 조회로 별도 검사한다. Probe 성공은 예상 60·30에서 측정 경계 1회 차이까지, 주 스레드 UID 0·999 감사도 성공 합계와 각 1회 이내 차이까지 검사한다. 초과 차이, 누락·중복 및 카운터 부정합은 정상으로 판정하지 않는다. 운영 실패, 수집 실패 및 근거 부족은 각각 `GOAL_FAILED`, `COLLECTION_ERROR`, `INCOMPLETE`로 구분한다.

새 규칙은 두 전용 예외만 가지며 신규 Root 실행 예외 자체의 별도 NOTICE는 없다. 실행 인자는 조건에서만 사용한다. 두 합성 위험 반례는 여전히 유효하다. 비특권 가정이 다른 사이드카와 init 컨테이너도 Namespace 범위에 포함된다. Dev·Prod는 runc 및 Istio 차이와 정책·네트워크 영향을 별도 확인한다.

### 최종 소스 및 재집계 검증

- 개별 전달 Relay·테스트·Local 설정은 `1d9a542`와 일치한다. Windows 및 고정 Node 이미지에서 각각 9/9 통과했다. 센서와 Sidekick 렌더 검사가 통과했고 Local의 44개 규칙 구성과 HTTP 비활성본이 일치했다. 활성본은 HTTP 인자만 추가한다. 이 단계에서는 이전 Relay가 중지 상태였다. 이후 개별 전달 Sidekick을 적용한 결과는 아래에 기록했다.
- 측정 도구의 기존 회귀 40개와 추가 CLI 시험 13개가 통과했다. `raw-up.json` 누락은 INCOMPLETE/1에서 INCOMPLETE/2로, 수집 인스턴스만 다른 중복 및 Prometheus 양쪽 자료에만 10,000을 더한 경우는 PASS/0에서 INCOMPLETE/2로 바뀌었다.
- 동일 Node·Pod UID·컨테이너에서 Probe 유형과 결과별로 원시 및 평가 시계열이 유일해야 한다. 평가값은 해당 시각까지의 마지막 원시값과 대조한다. 직접 조회 구간 전후의 원시 카운터로 하한과 상한을 잡는다. 조회 중 scrape는 순서를 단정하지 않는다. 양끝 자료 부족, 역행 또는 45초 이상 공백은 근거 부족이다. 최신 Readiness 직접값 1582와 1588은 각각 1581~1583, 1587~1589에 있다.
- 보존한 90초 원본 두 건의 재집계에서 `054911Z`는 Root 실행 경고 9건으로 GOAL_FAILED/3, `060906Z`는 PASS/0이다. 모두 Readiness 6회, Liveness 3회다. 재측정하지 않았다.

### #690 최종 운영 실측

2026-12-16 Local에서 최종 44개 규칙으로 두 구간을 따로 검증했다. 아래 경로는 저장소 밖 `evidence/` 기준이며 시각은 UTC다.

#### 정상 대기 900초

`690-final-20261216/run-20261216T070733-994178Z`의 `measurement.json`, `assessment.json`, `event-counts.json`, `summary.json` 및 원시 로그·시계열을 대조했다. [07:07:36.174, 07:22:36.174) 동안 HTTP를 끄고 Sidekick은 0 Replica로 유지했다. 기존 서비스는 정상이고 센서 2개 모두 UP, 카운터 초기화 및 재시작은 없었다.

- Readiness 60회, Liveness 30회 성공. RabbitMQ 주 스레드의 UID 0·999 감사는 각각 90건이었다. 이들은 전체 UID 요청의 일부다.
- stdout과 Loki는 각 809건으로 이벤트 차이 0건이었다. UID 변경 요청 629건, setns 요청 90건, capability 변경 요청 90건이 모두 NOTICE였고 각 규칙의 Prometheus 증가량과 일치했다.
- 전체 WARNING 이상 0건. 두 Root 경고의 시계열은 생성되지 않았다. 0건 판정은 로그 대조에 근거한다. 기존 12월 15일 Root UID 경고는 90건이었다.

#### 두 센서의 자원 및 처리량

`690-20261215`의 [08:34:14.3501619, 08:49:14.3501619) 원본과 비교했다. 두 구간 모두 30초 간격 31시점이다. CPU는 2분 rate × 1,000, working set은 bytes ÷ 1,048,576이다. 합계 최대는 시점별 합산 후 최대값이다. Sidekick과 Relay는 제외했다. 표의 수치는 12월 15일 → 16일 순서다.

| 센서 | CPU 평균 / 최대 (mCPU) | working set 평균 / 최대 (MiB) | 커널 이벤트 증가량 | 최종 초당 이벤트 |
|---|---|---|---:|---:|
| Worker1 | 30.02 / 31.45 → 27.87 / 28.88 | 72.57 / 73.46 → 61.80 / 62.40 | 13,766,436 → 13,288,376 | 14,764.86 |
| Worker2 | 28.70 / 29.68 → 27.58 / 28.85 | 62.88 / 63.59 → 61.90 / 62.62 | 13,789,392 → 13,292,693 | 14,769.66 |
| 합계 | 58.72 / 61.13 → 55.45 / 57.73 | 135.46 / 136.74 → 123.69 / 124.83 | 27,555,828 → 26,581,069 | 29,534.52 |

두 측정에서 커널 드롭과 출력 큐 드롭 증가는 센서별로 모두 0건이었다. 이벤트 증가량은 평가 양끝의 카운터 차이이며 초당 값은 이를 900으로 나눴다. 최종 구간 내부의 커널 지표 scrape는 센서당 30개였다. 반올림 전 기준으로 평균 CPU는 3.27 mCPU, 평균 메모리는 11.76 MiB 감소했다. 커널 이벤트도 974,759건(3.54%) 적었고, 이전 측정에서는 HTTP와 전달 구성도 가동했다. 규칙 변경만의 효과를 분리할 수 없다.

#### HTTP 활성 상태의 개별 전달

`690-discord-po690-test-20d1f9367997`의 [07:47:29.4469410, 07:57:49.8375482) 구간이다. `discord.csv`의 고유 메시지 ID 6개에서 Snowflake 서버 생성 시각을 다시 계산했다. Falco JSON의 규칙명과 탐지 UTC로 각 1건에 대응했다. Relay 로그에는 개별 이벤트 ID가 없어 응답 순서만으로 연결하지 않았다.

| 탐지 UTC | 실행 | 심각도 | Discord 생성 UTC | 지연(ms) |
|---|---|---|---|---:|
| 07:52:43.829310989 | mount-product-f | WARNING | 07:52:44.419 | 589.69 |
| 07:52:43.925305604 | jq | WARNING | 07:52:45.199 | 1,273.69 |
| 07:52:44.123845844 | cp | WARNING | 07:52:46.165 | 2,041.15 |
| 07:55:02.636339069 | /runc | WARNING | 07:55:02.741 | 104.66 |
| 07:55:03.124201565 | chmod | ERROR | 07:55:03.783 | 658.80 |
| 07:55:03.125791945 | ls | WARNING | 07:55:04.669 | 1,543.21 |

- 시험 Pod의 격리 디렉터리 `/etc/pam.d`에서 UID 65532의 chmod 성공으로 Mode Set ERROR, ls의 EACCES(-13)로 Access Denied WARNING이 발생했다. 나머지 네 건은 Root Process Execution이다. **6/6 서버 생성 30초 이내**, 평균 1,035.20ms였다. 클라이언트 최초 표시 시각은 기록되지 않았다.
- 두 센서 stdout과 `loki-all.json`은 각각 585건으로 차이가 없었다. RabbitMQ 555건은 모두 NOTICE였고 두 Root 경고는 없었다. 구간 안의 600초 scrape 간 Readiness 40회, Liveness 20회 증가를 확인했다. 시험 Pod 30건 중 비TTY 셸 등 24건이 NOTICE였다.
- `prom-rules.json`에서 Root 실행은 최초 관측 3 → 4, Mode Set·Access Denied·Non-TTY Shell은 각각 최초 1이었다. RabbitMQ 센서의 07:47:51.201~07:57:21.201 구간에서 UID 요청 396, setns 57, capability 57 증가가 같은 시각의 로그와 일치했다.
- `prom-inputs.json`의 accepted는 07:47:35.269~07:57:35.269에 731 → 1,298로 567건 증가했다. 같은 구간의 stdout도 567건이다. 나머지 18건은 마지막 비교 scrape 이후 발생했다. `prom-outputs.json`의 webhook ok는 최초 3 → 6이었다. 처음 관측한 계열에 가상의 시작값 0을 넣지 않았다.
- `falcosidekick.log`의 HTTP 204와 `discord-relay.log`의 Discord HTTP 200은 각 6건이며 모두 첫 시도에 성공했다. NOTICE 579건에 대응하는 추가 전달은 확인되지 않았다. 채널 전체 이력은 별도로 확보하지 않았다.

#### 잔여 탐지 정확성 문제와 복구

- **생성 훅 3건 확인.** 두 Local Worker의 containerd 2.3.4가 참조하는 `/etc/containerd/cri-base.json`에 `createContainer` 훅 `/kind/bin/mount-product-files.sh`가 있다. 스크립트는 jq로 OCI bundle 경로를 읽고 cp로 kind 노드의 product 정보를 rootfs로 복사한다. `falco-pxkkx.log`에서 runc PID 12596 → mount-product-f(`/usr/bin/bash`, 12603) → jq(12604)·cp(12605)의 계보와 순서가 일치한다. 이후 12596은 UID 65532로 sleep을 실행했다. [runc의 훅 실행 위치](https://github.com/opencontainers/runc/blob/bb14dabeb7185bb72c8c86735d090dcb20f36587/libcontainer/rootfs_linux.go#L211-L224)는 rootfs 전환 전이다.
- **exec 초기화 1건 추정.** 수동 exec 직후 `/runc`(이름 `6`, PID 15754)와 runc CHILD(15757)의 부모 PID가 15736으로 같다. 이후 셸과 chmod·ls는 UID 65532였다. 14절의 runc 1.4.3 초기화와 부합하지만 FD 경로·인자·capability 전체는 없다. 시험 Pod는 RabbitMQ 전용 예외 밖이다. 네 건 모두 애플리케이션의 권한 상승을 입증하지 않는다.
- **운영 범위.** 백엔드 6개·Frontend·RabbitMQ의 실제 Local OCI 설정에도 같은 생성 훅이 있다. 12월 16일에는 서비스 재생성·장애 복구 중 빈도를 측정하지 않았다. 이후 관측은 아래 #709에 기록했다. Dev에서는 kind 훅 존재를 가정하지 않고 [런타임과 메시 검증 항목](README.md#dev-메시-편입-후-탐지-영향-확인)을 따른다. 추가 예외는 적용하지 않았다.
- **복구 확인.** `restored.txt`와 복구 당시 Local 조회에서 시험 Pod 삭제, Falco 2/2 Ready, Sidekick 0/0, HTTP 비활성 및 최종 규칙 체크섬 `1aee1b93…` 유지를 확인했다. 정상 대기 및 개별 전달의 검증 범위에 장시간 부하와 Dev·Prod 실측은 포함되지 않는다.

### #709 재발 검증

2026-12-21 재검토 기준은 `e01f028`이다. 아래 시각은 KST다. 기존 900초 및 Discord 6건의 결과는 각각의 시험 구간에만 적용한다.

- **RabbitMQ** — `709-uid-recurrence/post-restart-uid.jsonl`의 성공한 UID 0 요청 중 조부모 실행 경로가 null인 174건에는 Root UID 경고가 없었고 빈 문자열인 845건에는 모두 경고가 있었다. 빈 문자열은 필드가 존재하므로 `not proc.aexepath[2] exists`가 실패한다. 다른 조건의 동시 실패 여부는 미확인이다.
- **일반 exec** — `709-20261220T235235Z/A-exec`의 08:54:02.4869354~08:54:23.6620553에 Menu의 `/runc` 실행과 CHILD의 setuid(0)가 각각 WARNING이었다. 두 PID의 PPID는 26981로 같다. CHILD의 주 스레드 26994가 setuid(100)에 성공한 뒤 같은 PID로 셸이 실행됐고 명령 출력은 100이었다. RabbitMQ의 별도 Root UID 경고도 2건 있었다. stdout과 Loki는 33건씩 일치했다. Worker1의 08:53:57.635~08:54:27.635 scrape 사이에는 직전 Probe 10건을 포함해 관련 6개 규칙의 증가량과 로그가 43건씩 일치했다.
- **자동 재기동** — `709-menu-ready-20261221`의 08:14~08:40 장애·복구 로그에서 백엔드 6개에 귀속된 서로 다른 컨테이너 ID 47개에 대해 각각 CHILD의 Root UID 경고와 그 자식 mount-product-f 및 하위 jq·cp 실행 경고를 PID·PPID로 연결했다. 초기 센서 UP 공백이 있어 전체 기동 횟수의 분모로 쓰지 않는다. 08:37:39 Payment·Cooking의 Killing과 같은 초에 기존 컨테이너에서 각각 /runc → CHILD → UID 100 셸 순서도 관측했다. preStop과 부합하지만 호출 성공이나 정상 롤링 교체를 입증하지 않는다.
- **격리 검토** — Falco 0.45.2의 합성 SCAP에서 runc 초기화 유형과 FD 요청 경로를 조건으로 검사할 수 있었다. 같은 표식으로 호출 전 UID만 바꾼 경우 UID 이벤트에서 구분되지 않았다. 후속 프로그램의 환경 인자가 비어 있는 합성 exec에서 이전 초기화 유형이 남았다. [libs 0.26.1 파서](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/parsers.cpp)는 환경 인자가 비어 있지 않을 때 갱신한다. 실제 서비스의 표식 잔존 또는 공격 성공을 입증한 결과는 아니다. 이 값을 신뢰해 경고를 제외하지 않았다.

이 시점의 44개 구성은 정상 운영 경고 제거 목표를 충족하지 못했다. HTTP가 꺼진 A 시험에서는 Discord 전달을 평가하지 않았다.

### #709 최종 탐지 정책

**결정과 범위.** #690에서 별도로 경고하던 성공 후 UID 0 상태와 UID 0 프로그램 실행을 제거했다. `PeakOrder Root UID State After Change`, `PeakOrder Root Process Execution`, `po_rabbitmq_runc_setuid_init`, `po_rabbitmq_runc_init_exec`만 규칙 원본에서 삭제했다. Stable 출력 재정의, 공통 매크로와 나머지 규칙은 보존했다. 개별 전달과 수집 경로도 변경하지 않았다. 집약 시험은 과거 기록이다.

**원인과 선택 근거.** [runc 1.4.3의 초기화](https://github.com/opencontainers/runc/blob/v1.4.3/libcontainer/nsenter/nsexec.c#L1111-L1128) 중 UID 0 설정, [실행 준비](https://github.com/opencontainers/runc/blob/v1.4.3/libcontainer/container_linux.go#L480-L560) 및 kind 생성 훅까지 애플리케이션 컨테이너에 귀속됐다. [libs 0.26.1의 setuid 수집](https://github.com/falcosecurity/libs/blob/0.26.1/driver/modern_bpf/programs/tail_called/events/syscall_dispatched_events/setuid.bpf.c)은 결과와 요청 UID를 제공한다. 성공 후 추적 UID는 호출 전 UID를 알려 주지 않는다. 조상 부재 조건은 센서 상태에 따라 달라졌고 경로·FD·계보를 맞춘 합성 위험 사례도 예외와 일치했다. 워크로드별 예외를 늘리면 기동 환경마다 관리해야 하며 위험 사례까지 제외할 수 있다. 정상 복구 때마다 경고를 발송하면 실제 대응 대상의 식별과 개별 전달 대기열에 부담을 준다.

#### 공식 자료와 적용 범위

적용 버전은 Falco 0.45.2, libs 0.26.1, [Stable rules 5.2.0](https://github.com/falcosecurity/rules/blob/falco-rules-5.2.0/rules/falco_rules.yaml)이다. 아래 두 규칙은 **같은 5.2.0 태그의 다른 성숙도 파일에서 원문만 참조**했다. 둘 다 배포에 추가하지 않았다.

| 공식 규칙 | 조건·심각도와 정상 동작 처리 |
|---|---|
| [Non sudo setuid](https://github.com/falcosecurity/rules/blob/falco-rules-5.2.0/rules/falco-incubating_rules.yaml#L747-L798) | Incubating, NOTICE. 호스트 또는 사용자명이 식별되는 컨테이너에서 `setuid` 호출을 검사한다. 성공 여부나 대상 UID 0을 필수로 요구하지 않는다. 관측 사용자가 root/UID 0이면 제외하며 일부 계정의 자기 UID 설정, sudo·su 등 알려진 실행 파일, `runc:` 접두어와 기타 정상 조건을 제외한다. `setreuid`·`setresuid` 전반이나 성공한 권한 상승을 보장하지 않는다. |
| [Container Run as Root User](https://github.com/falcosecurity/rules/blob/falco-rules-5.2.0/rules/falco-sandbox_rules.yaml#L1592-L1615) | Sandbox, INFO, 기본 비활성. 컨테이너의 실행 이벤트 중 가상 PID 1이고 UID 0인 경우에 한정한다. 알려진 Root 실행 이미지 목록은 기본값이 비어 있다. 비특권 정책 환경에서 활성화를 고려하도록 안내하며 사용자 namespace 사용 시 한계를 명시한다. 일반 자식 실행과 실행 도중 UID 변경은 범위 밖이다. |

공식 규칙은 탐지 목적에 따라 범위와 심각도를 달리한 사례다. Falco가 이 프로젝트의 두 WARNING 삭제를 권고한 것은 아니다.

**예방 통제.** [Namespace](../platform/namespaces.yaml)의 `peakorder`는 Pod Security Admission Restricted v1.37을 enforce·warn·audit에 지정한다. [공식 PSA 설명](https://kubernetes.io/docs/concepts/security/pod-security-admission/)과 [Pod Security Standards](https://kubernetes.io/docs/concepts/security/pod-security-standards/)는 일반 참조다. v1.37.0 구현의 [non-root 검사](https://github.com/kubernetes/kubernetes/blob/v1.37.0/staging/src/k8s.io/pod-security-admission/policy/check_runAsNonRoot.go), [명시적 UID 0 제한](https://github.com/kubernetes/kubernetes/blob/v1.37.0/staging/src/k8s.io/pod-security-admission/policy/check_runAsUser.go), [권한 상승 제한](https://github.com/kubernetes/kubernetes/blob/v1.37.0/staging/src/k8s.io/pod-security-admission/policy/check_allowPrivilegeEscalation.go), [capability 제한](https://github.com/kubernetes/kubernetes/blob/v1.37.0/staging/src/k8s.io/pod-security-admission/policy/check_capabilities_restricted.go)을 구분해 참조했다. 적용되는 Linux Pod의 위반 사양은 생성 단계에서 거부된다. 사용자 namespace 등 버전별 예외를 고려해야 한다.

[백엔드](../apps/menu-service/base/deployment.yaml) 6개는 UID 100, [Frontend](../apps/web-frontend/base/deployment.yaml)는 101, [RabbitMQ](../platform/base/rabbitmq/rabbitmq.yaml)는 999로 선언했다. 모두 `runAsNonRoot: true`, `allowPrivilegeEscalation: false`, capabilities ALL 제거, RuntimeDefault seccomp, 읽기 전용 루트 파일시스템과 API 토큰 자동 마운트 해제를 사용한다. [Security Context 설명](https://kubernetes.io/docs/tasks/configure-pod-container/security-context/)의 `no_new_privs`는 exec를 통한 추가 권한 획득을 제한한다. 읽기 전용 루트와 토큰 설정은 프로젝트의 별도 통제다. 이 구성이 모든 UID 변경·커널 침해를 차단하거나 실제 Dev·Prod 적용을 보증하지 않는다.

**수용한 위험.** 실행 중 성공한 UID 0 변경은 UID 요청 NOTICE에 남지만 그 자체로 Discord 경고를 보내지 않는다. 별도 UID 호출도 다른 규칙 일치도 없는 Root 실행은 기록과 경고가 모두 없을 수 있다. EPERM·EACCES 거부 WARNING, capset 요청 NOTICE 및 성공 후 지정된 고위험 effective capability ERROR, 중요 파일 침해·의심 실행 탐지는 유지된다. 이들은 단독 권한 획득의 즉시 탐지를 완전히 대체하지 않는다. 제거된 두 규칙의 신규 매칭 지표도 사라지며 기존 Loki·Prometheus 이력은 그대로 둔다.

#### 변경 범위 정적 검사 및 격리 검증

- **정적 검사 통과.** Helm 4.3.1로 chart 9.2.2를 재생성하고 `render.ps1 -Check` 및 Falco 0.45.2 `-V`·`-L`로 확인했다. 활성 이름은 이전 44개에서 두 이름만 빠진 42개다. 원본의 삭제 범위 밖 내용은 동일하다. `prepare.ps1`로 작업본 17개와 과거 사용자 규칙 19개(`e01f028`)·18개(`1d9a542`)를 구분하고 HTTP 인자만 다른 센서 쌍, 로드 순서, ConfigMap 본문 및 개별 전달 Sidekick을 대조했다. [번들 식별과 원복](README.md#재현과-규칙-보존)을 따른다.
- **기존 합성 SCAP 9건 재생 통과.** 13~14절과 동일하게 Kubernetes 범위를 시험 PID로 대체했다. 기존 출력에서 두 규칙을 제외한 뒤 규칙명·심각도·출력 필드를 비교했다. `after-exec`, `dual-root`, `reuid`, `resuid`는 UID 감사만, `normal-lifecycle`은 감사 3건, `eper`·`eaccess`는 각각 감사와 거부 WARNING이 남았다. `exec-root`·`execveat-root`는 이벤트 0건으로 탐지 손실을 확인했다. capability 관련 코드는 동일하며 해당 동작 시험을 반복하지 않았다.
- **전달 검증 범위.** 기존 6건 중 Root 실행 4건은 새 정책의 기대 알림에서 제외한다. 나머지 민감 파일 WARNING·ERROR의 과거 개별 전달 기록은 변경 없는 경로의 근거다. 새 번들로 Discord 시험을 수행하지 않았으며 30초 내 전달을 새로 확인했다고 기록하지 않는다.

### #709 Local 42개 규칙 최종 검증

**2026-12-21 PASS.** 증적은 저장소 밖 `evidence/709-final42-20261221T003957Z/`에 보관했다. 15절의 44개 구성 900초 시험과 Discord 6건, A-exec 및 장애·복구 기록은 모두 변경 전 결과다.

#### 적용과 측정 범위

- `kind-peakorder-local`의 기존 설치본과 `e01f028`의 `restore44.yaml` 비교 결과는 diff 0이었다. `sensor42.yaml` 적용 시 규칙 ConfigMap과 DaemonSet의 규칙 체크섬이 변경됐다. 롤아웃은 09:41:13 KST에 완료됐고 적용 후 diff도 0이었다. 두 센서의 `checksum/rules`는 `02ca77e308b84396e094f577333ef215e33974701bd3f44f344cb083baf8e449`로 일치했다.
- 두 센서의 Falco 0.45.2 기동 로그에서 Stable → 출력 재정의 → 사용자 규칙 순서와 스키마 검사 성공을 확인했다. 적용 ConfigMap과 원본 일치, 오프라인 활성 목록 비교로 Stable 25개와 사용자 정의 17개를 확인했다. 실행 중인 Pod 안에서 규칙을 다시 열거하지 않았다.
- `window.json` 기준 UTC `[2026-12-21T00:41:53.149693200Z, 2026-12-21T00:43:23.149693200Z)`의 90초다. HTTP 비활성, Sidekick 0/0을 유지했다. 서비스 재배포, 장애 시험, Discord 재전송은 수행하지 않았다.

#### 감사 로그와 지표

| 규칙 (PeakOrder 접두어 생략) | 90초 stdout | 90초 Loki | Worker1 scrape 경계 카운터 | 같은 경계의 로그 |
|---|---:|---:|---:|---:|
| UID Change Request | 64 | 64 | 36 → 121 (+85) | 85 |
| Capability Change Request | 9 | 9 | 5 → 17 (+12) | 12 |
| User Or Mount Namespace Setns Request | 9 | 9 | 5 → 17 (+12) | 12 |
| 합계 | 82 | 82 | +109 | 109 |

- 82건 모두 NOTICE이며 전체 WARNING 이상 0건이다. `event-counts.json`에서 양쪽에만 있는 이벤트는 각각 0건이다. Kubelet 직접 조회의 RabbitMQ Readiness 성공은 347 → 353, Liveness 성공은 172 → 175였다. Prometheus의 전후 원시 샘플과 양립했으며 주 스레드 UID 0·999 설정 성공과 capset 감사도 각각 9건이었다.
- Worker1 `falco-wcmbq`의 실제 scrape 비교 범위는 09:41:31.216~09:43:31.216 KST다. 90초 밖의 27건을 포함해 109건이었다. `scrape-pairs.json`의 세 규칙 × 네 구간에서 각 증가량과 로그 수가 모두 일치했다. Worker2 `falco-rbfcs`의 09:41:41.167~09:43:41.167 KST에는 매칭 이벤트와 해당 시계열이 모두 없었다. 부재를 측정값 0으로 대입하지 않았다.
- 두 센서 모두 경계 포함 30초 간격 5개 샘플에서 UP 1, 커널·출력 큐 드롭 증가 0건이었다. 두 센서 Ready 2/2, 재시작 0건이며 백엔드 6개·Frontend·RabbitMQ의 Ready와 컨테이너 신원이 유지되고 재시작 증가가 없었다.

#### 집계 오류와 판정 한계

첫 집계에서 선행 조회에 포함된 이전 센서 `falco-kqwx4`의 09:40:52 KST 종료 요약 12줄을 JSON 이벤트로 처리하려다 `unparsed log record`로 중단됐다. `loki-all.json` 원본을 보존하고 이전 Pod 신원과 모든 해당 행의 측정 시작 전 시각을 확인해 `excluded-old.json`으로 분리했다. 신규 센서의 로그와 동일 시간대의 과거 Prometheus 샘플로 재집계했다. 재측정 없이 `assessment.json`의 판정은 PASS, 증거 누락과 목표 미충족은 모두 0건이었다.

이 결과는 정상 대기 90초에 한정한다. 생성·종료·exec를 다시 시험하지 않았으며, 이전 구성에서 실측한 개별 전달 지연을 신규 구성의 측정값으로 사용하지 않는다. 위에서 승인한 단독 Root 실행과 UID 0 설정의 독립 경고 공백은 남는다.
