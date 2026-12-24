# Cooking 서비스 배포

Cooking 서비스를 GHCR 이미지와 Argo CD에 연결하는 Kustomize 구성이다. 구조와 이미지 갱신·복구 절차는 [Payment 배포 구성](../payment-service/README.md)·[Auth 배포 구성](../auth-service/README.md)과 같다.

## 구조

- `base/`: Deployment 1개(복제본 1), ClusterIP Service 1개 (`cooking-service:8080`)
- `overlays/dev/`: 이미지 태그, HPA(#313), 관리자 API(#348)
- `overlays/prod/`: 이미지 태그, 관리자 API(#434). HPA는 prod 범위 밖(팀 결정 11/26)
- namespace `peakorder`, 라벨 `app: cooking-service`, `team: team02`
- 이미지: dev·prod 모두 `ghcr.io/ktcloud-cloudnative-2026/team02-5xx/cooking:sha-6219d6bf419ca733376c317fcbc4bbbd4d38ba5b` (#370 dev 검증 이미지, prod는 #434 — 11/30 CT-08 결과에 따라 최종 확정)

## 포트

Cooking의 로컬 기본 포트는 8084(`application.yml`)다. 클러스터에서는 `SERVER_PORT=8080`으로 바꿔 공통 Dockerfile·다른 서비스와 맞춘다. Order는 `http://cooking-service:8080`으로 호출한다(CI-02·CI-03, 장애 감지).

## 외부 노출

공개 경로는 `base/httproute.yaml`(#266)이 정한다. 고정 경로라 `Exact` + 메서드로 필요한 것만 연다.

| 경로 | 권한 | 노출 |
|---|---|---|
| `GET /api/v1/cooking/congestion` (CO-01), `POST /api/v1/cooking/estimates` (CO-02) | 전체(비회원 포함) | **공개**(#266). 다른 메서드는 Gateway에서 404 |
| `/api/v1/admin/cooking/**` (CO-03·04) | STORE_ADMIN | **dev·prod 연결**(각 overlay의 `admin-httproute.yaml`, `Exact` + GET — dev #348, prod #434). Gateway JWT 필수(`admin-securitypolicy.yaml`, #303 방식, issuer·audience는 환경별 Auth 값) — 토큰 없음·잘못된 토큰 401(Gateway), 역할 부족 403(서비스, #99·#288). base는 `COOKING_ADMIN_ENABLED=false`라 overlay가 켜지 않으면 경로 자체가 없다(404, #112) |
| `/internal/v1/cooking/**` (CI-02·03) | 호출자 Order | 연결하지 않음(클러스터 안에서만) |
| `/actuator/**` | — | 연결하지 않음(Prometheus는 클러스터 안에서 수집) |

## 필요한 Secret (값은 Git에 올리지 않는다)

| 환경 변수 | Secret | 키 | 비고 |
|---|---|---|---|
| `SPRING_DATASOURCE_URL` | `cooking-service-db` | `DB_URL` | t2-db의 Cooking DB JDBC URL (예: `jdbc:postgresql://<호스트>:5432/cooking_dev`) |
| `DB_USER` | `cooking-service-db` | `DB_USER` | `cooking_dev_user` / `cooking_prod_user` |
| `DB_PASSWORD` | `cooking-service-db` | `DB_PASSWORD` | |
| `RABBITMQ_USER` | `rabbitmq-secret` | `username` | 플랫폼 RabbitMQ와 같은 Secret |
| `RABBITMQ_PASSWORD` | `rabbitmq-secret` | `password` | |

- `cooking-service-db`는 각 클러스터의 `peakorder` namespace에 미리 만들어야 하며, 없으면 Pod가 시작하지 않는다. 키 이름은 Payment·Order의 `<서비스>-db` Secret과 같다.
- Cooking `application.yml`은 `DB_HOST`·`DB_PORT`·`DB_NAME`으로 URL을 조립하지만, 클러스터에서는 `SPRING_DATASOURCE_URL`이 이를 덮어쓴다(환경 변수가 `application.yml`보다 우선).

## 그 밖의 환경 변수

| 환경 변수 | 값 | 이유 |
|---|---|---|
| `SERVER_PORT` | `8080` | 위 "포트" |
| `RABBITMQ_HOST` / `RABBITMQ_PORT` | `rabbitmq` / `5672` | 플랫폼 Service 이름. 포트를 명시하고 `enableServiceLinks: false`로 자동 주입(`RABBITMQ_PORT=tcp://…`)을 막는다(#161) |
| `MENU_SERVICE_URL` | `http://menu-service:8080` | CO-02가 Menu MI-01을 호출 |
| `COOKING_ADMIN_ENABLED` | base `false`, dev·prod `true` | 관리자 API(CO-03·04) 켜기. Gateway JWT(#303 방식)와 서비스 STORE_ADMIN 검사(#288)가 모두 있어 overlay 패치(`admin-enabled-patch.yaml`, dev #348·prod #434)로 켠다. prod 관리자 API 허용은 팀 결정(11/26, #419) |
| `JAVA_TOOL_OPTIONS` | `-XX:MaxRAMPercentage=60.0` | 메모리 제한 안에서 힙 비율. Order(#158)와 같은 기준 |
| `LOGGING_STRUCTURED_FORMAT_CONSOLE` | `ecs` | 로그를 한 줄 JSON(ECS)으로 출력. K8s에서만 켜고 로컬은 텍스트 로그 유지(`docs/observability.md` 3-1, #189). `service.name`에 `cooking-service`가 자동으로 들어감 |
| `SPRING_DATASOURCE_HIKARI_MAXIMUM_POOL_SIZE` / `SPRING_DATASOURCE_HIKARI_MINIMUM_IDLE` | `4` / `1` | DB 연결 풀. t2-db 한 대에 DB 12개(max_connections 150, 서비스용 147)라 서비스마다 최대 4개, 한가할 때 1개만 유지(#186 예산: 6개 서비스 × 최대 3 Pod × 4 = 72, #222). 기본값은 Pod당 10개 |

## 자원

요청 CPU `100m`·메모리 `384Mi`, 제한 CPU `1`·메모리 `768Mi` (Order와 같은 기준). 실제 사용량을 본 뒤 조정한다.

## 검사(Probe)

Actuator의 Kubernetes Probe 경로를 쓴다.

- 시작: `/actuator/health/liveness` (5초 간격, 최대 2분 — Flyway 마이그레이션 시간 고려)
- 준비: `/actuator/health/readiness`
- 생존: `/actuator/health/liveness`

DB·RabbitMQ 상태는 Probe에 넣지 않는다. 잠깐 끊겨도 Pod가 재시작을 반복하지 않게 하기 위해서다.

## 종료

Pod가 내려갈 때(롤링 업데이트, 이후 HPA 축소) 진행 중인 요청이 끊기지 않게 하는 설정이다(이슈 #313, #186 하위, Order #294와 같은 방식).

- 앱: Spring Boot 4.1.2의 `server.shutdown` 기본값이 `GRACEFUL`이라 종료 신호를 받으면 새 연결을 거절하고 진행 중인 요청을 끝낸 뒤 종료한다(기본 대기 `spring.lifecycle.timeout-per-shutdown-phase` 30초). 별도 설정은 없다.
- `preStop`: `sleep 10`. Pod가 종료를 시작해도 Service·Gateway가 엔드포인트에서 이 Pod를 빼기까지 시간이 걸려, 그 사이 새 요청이 올 수 있다. 앱이 새 연결을 바로 거절하므로 종료 신호를 10초 늦춰 그 시간을 번다. 이미지가 `eclipse-temurin:21-jre-alpine`이라 `sleep`을 쓸 수 있다.
- `terminationGracePeriodSeconds: 50` = preStop 10초 + 앱 정상 종료 대기 30초 + 여유 10초. 이 시간이 지나면 강제 종료(SIGKILL)된다.
- 이 값을 바꾸면 Pod 템플릿이 바뀌어 Pod가 롤링 교체된다(dev는 이중화로 2개 이상, 자동 동기화). 여러 서비스를 동시에 롤링하지 않는다(DB 연결 예산, #186).
- Application(`deploy/argocd/services/` ApplicationSet이 만드는 `cooking-service-dev`)은 Deployment의 `/spec/replicas`를 비교에서 제외하고 `RespectIgnoreDifferences=true`로 Sync가 그 값을 되돌리지 않게 한다(Order #204와 같은 방식, 자동 동기화 설정은 그대로). 이 ApplicationSet은 Argo CD가 관리하지 않아 바꾸면 병합 SHA 기준으로 다시 적용해야 반영된다([Argo CD README 등록 절차](../../argocd/README.md#등록변경-dev)).

## 자동 확장(HPA, dev)

- `overlays/dev/hpa.yaml`의 HorizontalPodAutoscaler가 CPU 사용률 평균 70%(requests 100m 기준 약 70m)를 목표로 Pod를 1개에서 3개까지 조절한다(이슈 #313, #186 합의값). prod에는 없다.
- Pod 수는 HPA가 정하고, Application의 `ignoreDifferences`(`/spec/replicas`)와 `RespectIgnoreDifferences`가 Sync가 Pod 수를 바꾸지 않게 한다. base에는 `replicas`를 적지 않는다(#632). HPA가 없는 prod는 기본값 1개로 뜬다.
- 축소는 쿠버네티스 기본 안정화(5분)를 따른다. 줄어드는 Pod는 `preStop`과 정상 종료 설정으로 요청을 보호한다(위 "종료").
- 확대하면 Pod당 DB 연결이 최대 4개라 서비스당 최대 12개(3 × 4)이고, 롤링 중 임시 Pod를 포함한 전체 예산은 최대 96이다(일반 연결 97, #186). 여러 서비스를 동시에 롤링하지 않는다.
- 2 Pod 시험(2026-11-25, dev, 주문 3건): 조리 중 전표는 항상 1건 이하였고 각 전표는 한 번만 시작·완료됐다. 조리 중 Pod 하나를 지워도 전표가 끊기지 않고 예정 시각(200초)에 완료됐고, 대기 중 주문 취소는 `CANCELED`로 반영됐다. 완료 이벤트(CookingCompleted)는 모두 발행(`SENT`)되어 Order가 `COMPLETED`로 바꿨고, 중복 수신(`duplicate`)은 0이었다.
- 알려진 동작: Pod가 2개 이상이면 거의 동시에 결제된 주문의 대기열 등록(`queued_at`) 순서가 결제 순서와 수십 ms 단위로 바뀔 수 있다(시험에서 120ms 간격으로 결제된 두 주문이 48ms 역전). FIFO 기준은 Cooking 등록 시각이라 합의된 규칙 안이다.
- 확인: `kubectl -n peakorder get hpa cooking-service`로 현재 사용률(TARGETS)과 Pod 수를 본다. 사용률이 `<unknown>`이면 CPU 지표를 아직 읽지 못한 것이다. 원인은 Pod의 CPU requests 미설정, Pod가 아직 Ready가 아니거나 기동 직후 지표 수집 지연, metrics-server 이상 등일 수 있으므로 `kubectl -n peakorder describe hpa cooking-service`의 Conditions·Events와 `kubectl -n peakorder top pod`로 원인을 좁힌다. 부하 시험을 마쳤다(확대 1 → 3, 오류 0%, 축소 3 → 1). requests 100m·목표 70%는 시작값을 그대로 유지한다. 결과는 이슈 #186 댓글에 있다.

## 배포 전후 확인

- **V2 마이그레이션 조건**: V2 적용 전 `status = 'COOKING'` 전표가 1개 이하여야 한다. dev·prod Cooking DB는 새 DB라 V1~V3이 차례로 적용되므로 해당 없다.
- **Order보다 먼저 배포되면**: 조리가 끝나도 CookingCompleted를 받을 큐(`order.cooking-completed`, Order가 선언)가 없어 Outbox에 PENDING으로 쌓이고 1초마다 다시 발행을 시도한다. Order가 배포되면 자동으로 발행된다(로컬에서 같은 동작 확인).
- **Order보다 늦게 배포되면**: Order가 보낸 OrderConfirmed는 받을 큐(`cooking.order-confirmed`, Cooking이 선언)가 없어 되돌아오고, Order는 이를 SENT로 기록하지 않고 다시 발행한다(#52, Order 담당 확인). Cooking이 기동해 큐를 선언하면 다시 발행된 이벤트부터 전달된다. 따라서 두 서비스의 배포 순서와 관계없이 이벤트가 사라지지 않는다.
- **Order와의 관계**: Order는 Cooking 장애 감지(`/actuator/health`)로 신규 주문·결제를 막으므로, Order를 쓰려면 Cooking이 먼저 떠 있어야 한다.

## 로컬 확인

```bash
kubectl kustomize deploy/apps/cooking-service/overlays/dev
kubectl kustomize deploy/apps/cooking-service/overlays/prod
kubectl apply --dry-run=server -k deploy/apps/cooking-service/overlays/dev   # dev 클러스터에서
```

## 후속

- 공개 경로(CO-01·02) HTTPRoute는 Gateway 담당과 협의 후 별도 PR.
- prod 실제 배포, 복제본 수(HPA), 자원 조정은 팀 협의 후 정한다.
