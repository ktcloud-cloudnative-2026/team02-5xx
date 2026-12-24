# dev·prod 환경 기준안 (검토, #676)

팀장 요청(2026-12-11): **구성·정책은 dev와 prod를 같게 두고, dev는 자원만 줄이는 방향 검토.**
기준: main `edfcc00`의 Git 렌더 비교, 문서·PR 기록, dev 실측(2026-12-15, 읽기 전용 조회). 이 문서의 원칙·방법·순서는 모두 **제안**이며 팀장 확인 전이다.

## 1. 원칙 (제안)

| 구분 | 내용 |
| --- | --- |
| 같아야 하는 것 | 매니페스트 구성(Deployment·Service·HPA·이중화·메시), 정책(Kyverno·RBAC·NetworkPolicy·메시 인가·PSA), Argo CD 관리 대상, 이미지(dev에서 검증한 같은 digest) |
| 달라도 되는 것 | 환경 값(JWT issuer·audience, DB 주소, 도메인), **자원 수치**(requests·limits, HPA 최대 개수, 관측성 보존 기간·저장소), 운영 방식(dev 자동 Sync·prod 수동 Sync, dev 자동 Sync 일시 중지 #674) |
| prod 대기 | dev에서 먼저 검증하고 prod 반영 일정(팀장)에 맞춰 올리는 것. "차이"가 아니라 대기 목록으로 관리한다 |

## 2. 지금 dev와 prod의 차이

| # | 항목 | dev | prod | 분류 | 제안 |
| --- | --- | --- | --- | --- | --- |
| 1 | HPA (백엔드 6개) | 있음, 2~3개(#642 이후 최소 2) | Git에 추가(#739, 최소 2·최대 2), prod 반영 전. metrics-server는 Git에만 있고 prod에 미설치(#511, 12-14 `kubectl top` 불가) | 구성 차이 | prod에도 HPA. 최대 개수만 환경별로 허용(DB 연결 수 때문에 prod는 2, 아래 결정). **선행 조건: metrics-server-prod 먼저 Sync**. 메시 편입(#643·#648)이 dev HPA를 앱 컨테이너 기준(`ContainerResource`)으로 바꾸므로, prod에 HPA와 메시를 넣을 때 이 기준도 함께 맞춘다 |
| 2 | 이중화 (#642, 병합) | 2개(HPA 최소 2) | 지금 1개. Git에는 2개와 노드 분산 추가(#739), prod 반영 전 | prod 대기 | prod도 2개. prod 반영 일정에 |
| 3 | 분산 추적 전송 설정 | 켬 | 없음 | 구성 차이 | prod 추적 반영 때 함께 |
| 4 | Istio·메시 정책 | 있음 | 없음 | prod 대기 | prod 반영 일정 |
| 5 | 모니터링·로깅·추적 Argo 앱 | 있음 | 없음 | prod 대기 | prod 반영 일정 |
| 6 | Kyverno·RBAC | Git 양쪽, dev만 반영 | 미반영 | prod 대기 | prod 반영 일정 |
| 7 | rabbitmq·network-policies·metrics-server 관리 | Argo CD Application(#711) | Argo CD Application | 같음(dev 등록 후) | #711 병합 후 dev 등록 |
| 8 | AppProject 허용 범위 | prod와 같음(#711) | | 같음(dev 등록 후) | 7번과 함께 등록 |
| 9 | JWT issuer·audience | 환경 값 | 환경 값 | 달라도 됨 | 유지 |
| 10 | Sync 방식·일시 중지 | 자동, 일시 중지 가능 | 수동 | 달라도 됨(운영) | 유지 |
| 11 | CPU·메모리 requests·limits | 같음 | 같음 | 자원 | **dev 축소 대상** |

플랫폼 매니페스트(kyverno-policies·metrics-server·network-policies·rabbitmq·rbac)는 dev·prod 렌더 차이 0줄이다.

**prod HPA·이중화의 선행 조건 — DB 연결 수(kiwoom2002 리뷰)**: dev·prod가 PostgreSQL 1대를 같이 쓴다(`max_connections` 150, 일반 연결 147, Pod당 최대 4개). prod에도 HPA(최대 3)를 넣으면 백엔드 6개 × 3 × 4 × 2환경 = 144개로 한도에 닿고, 배포 중(새 Pod와 이전 Pod가 함께 있을 때)에는 넘는다. prod HPA·이중화 전에 연결 수 한도·Pod당 연결 수를 먼저 정한다.

**12-16 확인(읽기 전용)**: 연결 풀은 백엔드 6개 모두 dev·prod 같은 값이다(최대 4, 최소 유휴 1, 렌더 확인). 서비스 Deployment는 배포 전략을 따로 두지 않아 배포 중 서비스마다 Pod가 1개 더 생긴다(기본 maxSurge 25%, 올림). dev Prometheus의 Hikari 지표로 실제 연결을 봤다.

| 항목 | 값 |
| --- | --- |
| dev 지금 연결 수 (Pod 12개) | 13 |
| dev 최근 7일 최대 (5분 간격) | 43 |
| dev 최근 7일 사용 중 연결 최대 (5분 간격, 순간 최대는 놓쳤을 수 있음) | 1 |

| 경우 | dev + prod 최대 연결 | 한도 147 |
| --- | --- | --- |
| 지금 (dev HPA 2~3개, prod 1개) | 72 + 24 = 96 | 여유 |
| prod도 HPA, 평상시 (Pod 2개씩) | 48 + 48 = 96 | 여유 |
| 두 환경 모두 HPA 최대 (Pod 3개씩) | 72 + 72 = 144 | 한도에 닿음 |
| 위 상태에서 두 환경이 함께 배포 중 (서비스마다 +1) | 96 + 96 = 192 | 넘음 |

**결정(2026-12-24, DB 담당 kiwoom2002와 협의, #739)**: 아래 첫 번째 안으로 한다. prod HPA는 최소 2, 최대 2다.

- dev가 최대(72)일 때 prod 평상시 120, prod 배포 중 144로 한도 147 안이다. 최대 3이면 prod 배포 중 168로 넘는다.
- 144면 3개만 남는다. prod 배포 중에는 DB 작업(백업·점검 접속)과 dev 배포를 하지 않는다.
- 자동 확장이 필요해지면 prod Pod당 연결 최대를 3으로 줄인다. 최대 3에서도 prod 배포 중 144(72 + 72)다. prod 실측 뒤 다시 정한다.

검토한 안


- prod HPA 최대를 2로 둔다: 이중화는 dev와 같고, 두 환경 최대 72 + 48 = 120(배포 중 168, 함께 배포할 때만 넘음). 이 경우 prod HPA 최소(dev와 같은 2)와 최대가 같아, prod는 자동 확장하지 않고 2개로 고정된다.
- Pod당 연결 최대를 4에서 3으로 줄인다(dev·prod 공통): 두 환경 최대 108, 함께 배포 중 144. 자동 확장은 dev와 같이 유지된다. 사용 중 연결이 최대 1(5분 간격 표본)이라 영향은 작을 것으로 보지만, prod 부하에서는 재지 않았다.
- DB `max_connections`를 올린다: DB 서버는 강사님 서버에서 팀별로 할당받은 자원이라, 올릴 수 있는지 강사님께 문의해야 한다.

DB 서버의 실제 `max_connections`는 150(관리자 예약 3, 서비스용 147)이다(2026-12-23 DB 담당 조회). 같은 날 #734 통합 검증에서 10초 간격으로 잰 dev·prod 서비스 연결 합계 최대는 27이었다(dev 서비스 Pod 2개씩, prod 1개씩, 평소 부하). DB별로는 dev 3~5, prod 1~2였다(`pg_stat_activity` 기준).

- 27은 서비스 연결만 센 값이다. 전체 연결 최대는 29였고(④ 장애 시험, 새 Pod가 함께 시작한 시점), 그중 2개는 측정용 `postgres` 세션이라 뺐다.
- 합계는 10초 간격 표본이고, DB별 값은 ③ 시험부터만 쟀다. 10초 사이의 순간 급증은 놓칠 수 있다.
- 27은 평소 부하에서 관찰한 값이다. 최대 연결을 받을 수 있다는 보장이 아니다. 풀 최대로 계산한 값(위 dev·prod 합계, 롤링 중 값)으로 판단한다.

확인하지 못한 것(별도 산정 조건으로 남긴다): dev·prod를 함께 롤링 배포할 때의 실제 연결 수, Flyway·관리 접속처럼 Hikari 밖의 연결이 몰리는 경우, 부하가 높을 때 prod 서비스의 연결 수(prod에는 Prometheus가 없다).

## 3. 노드 용량과 dev 실측 (잠정)

| | worker 2대 각각 | 비고 |
| --- | --- | --- |
| dev | 4 vCPU, 할당 가능 메모리 약 7,774Mi | 2026-12-15 조회 |
| prod | 4 vCPU, 할당 가능 메모리 약 15,826Mi | 2026-12-16 조회(읽기 전용). 11-26 사전 점검 기록은 약 15.45GiB |

dev 실측(2026-12-15, 이중화·메시 반영 전, Kyverno는 #618 반영 전):

| 항목 | t2-dev-w1 | t2-dev-w2 | 합계 |
| --- | --- | --- | --- |
| 메모리 실사용(`kubectl top nodes`) | 2,784Mi | 5,796Mi | 8,580Mi |
| 메모리 requests | 2,322Mi | 4,864Mi | 7,186Mi |
| 메모리 limits | 4,160Mi | 8,042Mi(103%) | |
| CPU requests | 1,065m | 1,460m | 2,525m |

- namespace별 실사용(모든 노드, Mi): kube-system 2,562, peakorder 2,508, monitoring 1,875, argocd 1,024, calico-system 827, istio-system 290, tigera-operator 251, kyverno 218, metallb-system 172, envoy-gateway-system 148.
- argocd·calico 등은 requests가 없어 requests 합계(7,186Mi)가 실사용보다 작다.
- 백엔드 앱 컨테이너 실사용은 280~360Mi로 requests(384Mi)에 이미 가깝다. kiwoom2002 12-14 오후 조회(부하 없음, 1회)도 백엔드 299~384Mi, worker 실사용 합 약 9.3GiB였다.

앞으로 늘어날 메모리 requests(리뷰 어림값): #618 Kyverno 이중화 +448Mi, 이중화(#642) 약 +2,336Mi, 메시 sidecar 약 +896Mi(istiod·istio-cni는 위 실측에 이미 들어 있음), Envoy Proxy 1개 추가(#650) 약 +544Mi(Local Pod requests 기준, dev 값 미확인), Envoy Gateway 메시 편입 +128Mi.

**판단(잠정)**

- dev는 **지금도** worker 두 대의 실사용 합계(8,580Mi~약 9.3GiB)가 worker 1대의 할당 가능 메모리(7,774Mi)보다 크다. 이중화·메시를 올리면 차이가 더 커진다. 따라서 dev에서 "worker 1대가 꺼져도 전부 수용"은 requests 조정만으로는 만들 수 없다.
- CPU도 빠듯하다. #618·이중화·메시·Envoy Proxy(#650)를 더하면 worker 1대 장애 시 CPU requests가 약 3.8코어/4코어, HPA 최대면 4코어를 넘는다(kiwoom2002 계산). prod worker도 4 vCPU라 CPU는 prod도 같은 제약이 있다.
- prod가 worker 1대로 버틸 수 있는지는 **메모리** requests 기준의 어림값으로만 가능해 보인다. DaemonSet 중복, control plane 배치, CPU·Pod 수, affinity·taint, 스토리지 제약을 반영하지 않았다. **prod 노드별 스케줄링과 부하 검증을 완료 조건으로 둔다.**

**prod 용량 확인(2026-12-16, 읽기 전용 `kubectl describe nodes`)**

| | t2-prod-w1 | t2-prod-w2 |
| --- | --- | --- |
| 할당 가능 | 4 vCPU, 15,826Mi | 4 vCPU, 15,826Mi |
| 지금 requests (CPU / 메모리) | 535m / 1,984Mi | 400m / 1,408Mi |

- prod에는 아직 메시·모니터링·Kyverno·이중화가 없어 거의 비어 있다(`peakorder` Pod 8개). metrics-server가 없어 실사용은 보지 못했다.
- 참고: 12-18 조회 때 dev w1의 할당 가능 자원이 6 vCPU, 15,825Mi로 늘어 있었다(w2는 4 vCPU, 7,774Mi 그대로). 위 dev 판단(worker 1대 7,774Mi)은 그 전 기준이고, 늘어난 경위는 확인하지 않았다.
- dev worker 2대 requests 합계(2026-12-18 11:39, 읽기 전용)는 CPU 4,060m(w1 1,975m, w2 2,085m), 메모리 11,154Mi(w1 4,984Mi, w2 6,170Mi)다. 이중화·모니터링·Kyverno와 메시(백엔드 6개 모두 편입, sidecar 포함)가 들어 있고, HPA는 모두 최소인 2개였다. dev 구성을 prod에 그대로 올리면 prod requests도 이와 비슷하다고 보고 계산했다.
- 12-16에 쓴 값(CPU 3,360m, 메모리 10,258Mi)은 메시에 order만 편입됐을 때라 작았다(kiwoom2002 리뷰). 아래 표는 12-18 값으로 고쳤다.
- worker 1대 장애 줄은 멈춘 노드의 DaemonSet Pod가 옮겨 가지 않으므로 노드당 DaemonSet requests(CPU 130m, 메모리 402Mi: istio-cni, Alloy, node-exporter)를 한 번 뺐다.

| 상황 | CPU requests | 메모리 requests |
| --- | --- | --- |
| prod worker 2대 | 4.06 / 8코어 (51%) | 11,154 / 31,652Mi (35%) |
| prod worker 1대 장애 | 3.93 / 4코어 (98%) | 10,752 / 15,826Mi (68%) |

- 메모리는 prod worker 1대만 남아도 들어간다. dev의 메모리 부족(위 판단)은 prod에는 없다.
- CPU는 worker 2대일 때는 여유가 있지만, worker 1대 장애 때는 98%로 여유가 거의 없고 HPA 확장이 겹치면 4코어를 넘는다. 위 어림값(약 3.8코어, kiwoom2002 계산)과도 맞는다. dev와 같은 제약이다.
- 그래서 메모리는 dev 구성을 맞추는 데 걸림돌이 아니고, CPU는 worker 1대 장애 때를 따로 확인해야 한다. 남은 선행 조건은 2절의 DB 연결 수와 이 CPU 여유다. 위 계산은 requests 합계 기준이라, prod 노드별 스케줄링과 부하 검증은 그대로 완료 조건이다.

## 4. dev 자원 방안 (비교, 잠정)

requests를 낮추는 것은 노드에 미리 잡아 두는 양만 줄이고 실제 사용량은 줄이지 않는다. 부하 중 메모리가 모자라면 requests보다 많이 쓰는 Pod부터 쫓겨난다(eviction). 그래서 아래 방안을 dev 부하 중 실측 후 비교한다.

| 방안 | 내용 | 장점 | 한계 |
| --- | --- | --- | --- |
| A. requests 조정 | dev에만 component로 메모리 requests를 실측에 맞춤 | Git 변경만으로 가능 | 앱 requests가 이미 실사용에 가까워 줄일 여지가 작다. 장애 수용을 보장하지 않는다 |
| B. dev 부가 구성 축소 | 관측성 스택 보존 기간·저장소·replica, sidecar requests(유휴 실측 약 25Mi, 지금 64Mi) 등을 dev에서 줄임 | 실사용 자체가 줄어든다 | 관측·메시 시험 결과가 prod와 달라질 수 있다 |
| C. dev VM 증설 | dev worker 메모리를 prod와 같게(약 16GB) | 구성·자원 모두 prod와 같아져 시험 결과를 그대로 쓸 수 있다 | 인프라 비용·작업 일정 |

- CPU requests와 limits는 유지하는 것을 잠정안으로 둔다. HPA는 메시 편입 후 앱 컨테이너 CPU requests 대비 사용률(70%)로 동작하므로, 앱 컨테이너 CPU requests를 바꾸면 dev와 prod의 확장 시점이 달라진다. sidecar CPU requests(dev 50m)는 HPA와 무관해 실측으로 조정할 수 있다.
- 어느 방안이든 dev에서 장애 수용은 실제 worker 1대 정지 시험으로 확인한다.

## 5. 팀장 확인이 필요한 것 (제안 상태)

1. 1번 원칙(같아야 하는 것 / 달라도 되는 것)이 맞는지
2. 이중화(#642): prod도 2개로 맞추는 것(prod 반영 일정에). 공유 PostgreSQL 연결 수는 2절 "결정"대로 prod HPA 최대 2로 한다(#739). prod worker 1대 장애 때 CPU 여유(3절 "prod 용량 확인", 98%)도 함께 본다
3. dev 자원 방안: A(requests 조정)·B(부가 구성 축소)·C(VM 증설) 중 무엇을 비교·선택할지. 실측으로는 A만으로 부족하다
4. 이중화(#642)·메시(#648) dev 반영과 자원 방안의 순서. 그대로 올리면 worker 1대 장애 시험에서 일부 Pod가 Pending·eviction될 수 있다

## 6. 합의 후 작업 순서

1. dev의 rabbitmq·network-policies·metrics-server를 Argo CD Application으로 맞춤(2번 표 7·8번, #711). Local → PR → dev
2. 이중화 반영 후 dev 부하 중 실측(노드별 실사용·Pending 여부) → 4절 방안 비교 결과를 팀장에게 보고 → 선택한 방안을 Local → PR → dev
3. 2번 표 1~6번은 prod 반영 대기 목록으로 팀장에게 넘긴다
