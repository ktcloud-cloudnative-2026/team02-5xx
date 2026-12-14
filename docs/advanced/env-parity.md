# dev·prod 환경 기준안 (검토, #676)

팀장 요청(2026-12-11): **구성·정책은 dev와 prod를 같게 두고, dev는 자원만 줄이는 방향 검토.**
기준: main `edfcc00`의 Git 렌더 비교와 문서·PR 기록. dev SSH가 응답하지 않아(2026-12-14) dev 실측은 하지 못했다.

## 1. 원칙 (제안)

| 구분 | 내용 |
| --- | --- |
| 같아야 하는 것 | 매니페스트 구성(Deployment·Service·HPA·이중화·메시), 정책(Kyverno·RBAC·NetworkPolicy·메시 인가·PSA), Argo CD 관리 대상, 이미지(dev에서 검증한 같은 digest) |
| 달라도 되는 것 | 환경 값(JWT issuer·audience, DB 주소, 도메인), **자원 수치**(requests·limits, HPA 최대 개수, 관측성 보존 기간·저장소), 운영 방식(dev 자동 Sync·prod 수동 Sync, dev 자동 Sync 일시 중지 #674) |
| prod 대기 | dev에서 먼저 검증하고 prod 반영 일정(팀장)에 맞춰 올리는 것. "차이"가 아니라 대기 목록으로 관리한다 |

## 2. 지금 dev와 prod의 차이

| # | 항목 | dev | prod | 분류 | 제안 |
| --- | --- | --- | --- | --- | --- |
| 1 | HPA (백엔드 6개) | 있음, 1~3개 | 없음(metrics-server는 Git 준비, #511) | 구성 차이 | prod에도 HPA. 최대 개수만 환경별로 허용 |
| 2 | 이중화 (#642, 열림) | 2개 | 1개(HPA가 없어 기본값) | 구성 차이(예정) | prod도 2개. prod 반영 일정에 |
| 3 | 분산 추적 전송 설정 | 켬 | 없음 | 구성 차이 | prod 추적 반영 때 함께 |
| 4 | Istio·메시 정책 | 있음 | 없음 | prod 대기 | prod 반영 일정 |
| 5 | 모니터링·로깅·추적 Argo 앱 | 있음 | 없음 | prod 대기 | prod 반영 일정 |
| 6 | Kyverno·RBAC | Git 양쪽, dev만 반영 | 미반영 | prod 대기 | prod 반영 일정 |
| 7 | rabbitmq·network-policies·metrics-server 관리 | `kubectl`로 직접 적용 | Argo CD Application | **관리 방식 차이** | dev도 Argo CD Application으로(바로 가능) |
| 8 | AppProject 허용 범위 | 7번 때문에 다름 | | 관리 방식 차이 | 7번과 함께 맞춤 |
| 9 | JWT issuer·audience | 환경 값 | 환경 값 | 달라도 됨 | 유지 |
| 10 | Sync 방식·일시 중지 | 자동, 일시 중지 가능 | 수동 | 달라도 됨(운영) | 유지 |
| 11 | CPU·메모리 requests·limits | 같음 | 같음 | 자원 | **dev 축소 대상** |

플랫폼 매니페스트(kyverno-policies·metrics-server·network-policies·rabbitmq·rbac)는 dev·prod 렌더 차이 0줄이다.

## 3. 왜 dev 자원을 줄여야 하나 (노드 용량)

| | worker 2대 각각 | worker 1대가 꺼지면 남는 메모리 |
| --- | --- | --- |
| dev | 4 vCPU, 할당 가능 메모리 약 7,770Mi | 약 7,770Mi |
| prod | 4 vCPU, 할당 가능 메모리 약 15.45GiB | 약 15,800Mi |

dev 메모리 요청 합계(리뷰 어림값, DaemonSet 포함):

| 시점 | 합계 |
| --- | --- |
| 12-10 | 6,226Mi |
| #618 Kyverno 이중화 후 | 약 6,670Mi |
| + 이중화 #642 (백엔드 6개·web 2개씩) | 약 9,000Mi |
| + 메시 sidecar·istiod·cni | 약 10,600Mi |

같은 구성을 다 올리면 prod는 worker 1대로 버틸 수 있지만(15,800Mi 안), dev는 넘는다(7,770Mi). 계획서의 "Worker Node 한 대가 중단된 상황에서 잔여 노드의 워크로드 수용"을 dev에서 시험하려면 dev 요청을 줄여야 한다.

## 4. dev 자원 축소 방법 (제안)

- base는 prod 크기로 둔다. dev overlay에 Kustomize component 하나(예: `deploy/components/dev-resources`)를 붙여 **메모리 requests만** 낮춘다.
- **CPU requests는 바꾸지 않는다.** HPA가 CPU requests 대비 사용률(70%)로 동작해서, 바꾸면 dev와 prod의 확장 시점이 달라진다.
- **limits는 바꾸지 않는다.** Pod가 실제로 쓸 수 있는 양은 같고, 노드에 미리 잡아 두는 양만 줄어든다. 부하 시험 수치에 주는 영향이 작다.
- 값은 dev 실측(평상시·부하 시험 최대 사용량)에 여유를 더해 정한다. 실측 전에는 정하지 않는다.
- 대상 후보: 백엔드 6개(지금 384Mi), 메시 sidecar, Kyverno, 관측성 스택(보존 기간·저장소 포함).
- 위험: requests보다 많이 쓰는 Pod는 노드 메모리가 부족할 때 먼저 쫓겨난다. 그래서 실측값보다 낮추지 않는다.

## 5. 팀장 확인이 필요한 것

1. 1번 원칙(같아야 하는 것 / 달라도 되는 것)이 맞는지
2. 이중화(#642): prod도 2개로 맞추는 것(prod 반영 일정에)
3. dev 축소 범위: 메모리 requests만(CPU·limits 유지)
4. 이중화(#642)·메시(#648) dev 반영과 dev 자원 축소의 순서. 축소 없이 둘 다 올리면 worker 1대 장애 시험에서 일부 Pod가 Pending이 된다

## 6. 합의 후 작업 순서

1. dev의 rabbitmq·network-policies·metrics-server를 Argo CD Application으로 맞춤(2번 표 7·8번). Local → PR → dev
2. dev 실측(SSH 복구 후) → dev-resources component. Local → PR → dev. 이중화·메시 dev 반영과 시간을 맞춘다
3. 2번 표 1~6번은 prod 반영 대기 목록으로 팀장에게 넘긴다
