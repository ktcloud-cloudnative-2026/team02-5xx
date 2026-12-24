# 관측 설계

[← README](../README.md)

> 모든 서비스가 같은 이름·형식·기준으로 지표와 로그를 내보내기 위한 공통 규칙입니다(#138).
>
> 항목마다 **합의됨**(근거 PR·이슈 있음) / **제안**(이 문서로 합의 요청) / **미정**(플랫폼 설치 후 또는 팀 결정 후 확정)을 표시합니다.
> 최종 대조: 2026-12-01 main `b14b0fc91842d406fe1a684a06d706c948aa7e27`. Dev 수집·알림·로그 실증은 [#412](integration-test/cooking-mq-obs.md)·[#457](integration-test/inventory-ct03.md), 대시보드는 [#351 담당자 최종 보고](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/351#issuecomment-7302858570)를 따른다. Prod 모니터링은 미적용이다.

## 1. 공통 지표 (모든 서비스) — 골든 시그널: 트래픽 · 에러 · 지연 · 포화

### 1-0. 서비스 이름 규칙

- Java 서비스는 `<이름>-service`로 통일한다. (예: `cooking-service`) 프론트엔드는 `web-frontend`, 공통 인프라는 컴포넌트 이름(예: `rabbitmq`)을 쓴다.
- 같은 값을 `spring.application.name`, K8s `app` 라벨, 컨테이너 이름에 쓴다.
  → Prometheus(`application`), K8s 지표(`container`), Loki(`app`)에서 같은 이름으로 찾을 수 있다.
- 현재 6개 Java 서비스의 `spring.application.name`과 기존 매니페스트(`auth-service`, `web-frontend`)는 모두 이 규칙을 따른다.

### 1-1. 지표

| 신호   | 지표              | Prometheus 쿼리                                                                                                                                                                                    | 출처                           | 상태                           |
| ------ | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------ |
| 트래픽 | 초당 요청 수      | `sum by (application) (rate(http_server_requests_seconds_count{uri!~"/actuator.*"}[5m]))`                                                                                                          | 앱 (Actuator)                  | Dev 수집 #412·패널 #351        |
| 에러   | 5xx 비율          | `sum by (application) (rate(http_server_requests_seconds_count{status=~"5..", uri!~"/actuator.*"}[5m])) / sum by (application) (rate(http_server_requests_seconds_count{uri!~"/actuator.*"}[5m]))` | 앱                             | Dev 수집 #412·패널 #351        |
| 지연   | p95 응답 시간     | `histogram_quantile(0.95, sum by (application, le) (rate(http_server_requests_seconds_bucket{uri!~"/actuator.*"}[5m])))`                                                                           | 앱 (6개 서비스 histogram 반영) | Dev 패널·쿼리 #351 보고        |
| 포화   | DB 커넥션 사용률  | `max by (application) (hikaricp_connections_active / hikaricp_connections_max)`                                                                                                                    | 앱                             | Dev 수집 #412·패널 #351        |
| 포화   | CPU 사용량 (코어) | `max by (container) (rate(container_cpu_usage_seconds_total{namespace="peakorder", container!=""}[5m]))`                                                                                           | K8s (cAdvisor)                 | Dev 플랫폼 수집·패널 #351 보고 |
| 포화   | 메모리 사용량     | `max by (container) (container_memory_working_set_bytes{namespace="peakorder", container!=""})`                                                                                                    | K8s (cAdvisor)                 | Dev 플랫폼 수집·패널 #351 보고 |
| 포화   | 재시작 수 (15분)  | `increase(kube_pod_container_status_restarts_total{namespace="peakorder"}[15m])`                                                                                                                   | K8s (kube-state-metrics)       | Dev 플랫폼 수집·패널 #351 보고 |

- CPU·메모리는 서비스(`container`)별로 가장 많이 쓰는 Pod를 본다. Pod 하나하나는 대시보드에서 `by (pod)`로 펼쳐 본다.
- **대시보드에만 두는 지표** (알림 기준 아님): JVM 힙 `jvm_memory_used_bytes{area="heap"}`, GC 시간 `jvm_gc_pause_seconds`(메모리 누수·GC 원인을 찾을 때), DB 연결 대기 요청 수 `hikaricp_connections_pending`(사용률이 100%가 되기 전에 막힘을 먼저 본다).

대시보드: #351 담당자 보고의 Dev Grafana “피크오더 운영 (#351 초안)” 5개 Row·20패널. 패널별 쿼리·영상/JSON·시험 구간 대조는 아래 최종 범위를 따른다. Git ConfigMap 관리는 후속이다.

### 1-2. 모든 Java 서비스 공통 설정

**필요한 의존성** — 설정만으로는 `/actuator/prometheus`가 열리지 않는다. 아래 두 줄이 있어야 한다(Cooking·Order와 같은 선언).

```gradle
implementation 'org.springframework.boot:spring-boot-starter-actuator'    // health, metrics
runtimeOnly 'io.micrometer:micrometer-registry-prometheus'                // /actuator/prometheus
```

| 서비스             | actuator         | micrometer-registry-prometheus |
| ------------------ | ---------------- | ------------------------------ |
| auth, menu         | 있음 (#325·#365) | 있음 (#325·#365)               |
| inventory, payment | 있음             | 있음 (#194·#352)               |
| order, cooking     | 있음             | 있음                           |

- 2026-12-01 코드 기준 6개 백엔드 모두 Actuator·Prometheus 의존성·application 라벨·HTTP histogram 설정이 있다. ServiceMonitor 6개와 RabbitMQ 수집은 #401 포함 Dev 반영·#412 O-01/O-05 확인. 의존성 존재와 실제 수집은 각각 검증한다.
- 메시를 켠 Pod(`sidecar.istio.io/inject: "true"`, #510)는 ServiceMonitor(8080)에서 빠지고 PodMonitor `peakorder-mesh`가 15020(`/stats/prometheus`)에서 수집한다(#589). 15020은 Istio가 앱 지표와 Envoy 지표를 합쳐 내보내는 포트이고, `job`은 Pod의 `app` 라벨(서비스 이름)이라 기존 쿼리·알림은 그대로다. 앱 지표가 합쳐지려면 Pod에 `prometheus.io/scrape`·`port`(8080)·`path`(`/actuator/prometheus`) 어노테이션이 있어야 하며, 메시 편입 component가 붙인다. NetworkPolicy `allow-monitoring-mesh-metrics`가 monitoring → 15020을 연다. 메시가 없는 환경(Local)과 메시 전 서비스는 지금처럼 8080에서 수집한다.

`application.yml`을 쓰는 서비스:

```yaml
spring:
  application:
    name: <서비스>-service # 예: cooking-service — 지표·로그의 서비스 이름
management:
  endpoints:
    web:
      exposure:
        include: health,info,prometheus
  metrics:
    tags:
      application: ${spring.application.name} # 모든 지표에 서비스 이름 라벨
    distribution:
      percentiles-histogram:
        http.server.requests: true # p95를 Pod 여러 개 합쳐 계산하기 위해
```

`application.properties`를 쓰는 서비스(auth, menu):

```properties
spring.application.name=<서비스>-service
management.endpoints.web.exposure.include=health,info,prometheus
management.metrics.tags.application=${spring.application.name}
management.metrics.distribution.percentiles-histogram.http.server.requests=true
```

- 위 속성 이름은 Spring Boot 4.1.2(`spring-boot-micrometer-metrics`)에서 확인했다.

**적용 확인** — 서비스를 띄운 뒤 아래 결과에 `application="<서비스>-service"`가 붙어 있고, `_bucket` 줄이 보여야 한다.

```bash
curl -s localhost:<포트>/actuator/prometheus | grep -E "http_server_requests_seconds_(count|bucket)" | head
```

### 1-3. 규칙

- 에러율은 **5xx만** 센다. 4xx는 사용자 입력·업무 거절(예: 409)이라 서비스 장애가 아니다. 업무 거절 급증은 2절 업무 지표로 본다.
- `/actuator/**` 요청은 제외한다. Prometheus 수집·K8s probe 요청이 트래픽과 지연을 왜곡하기 때문이다.
- 집계 구간은 5분(`[5m]`)을 기본으로 한다.
- **Counter 지표는 반드시 `rate()`나 `increase()`로 감싼다.** Counter는 누적값이라 그대로 그리면 계속 오르는 선만 나온다. (`*_total`, `*_count`, `*_sum`, `*_bucket`)
- K8s 지표는 `container!=""`로 거른다. cAdvisor가 Pod 합계 줄을 따로 내보내서, 빼지 않으면 두 번 더해진다.
- DB 커넥션·CPU·메모리처럼 **Pod마다 따로 있는 자원은 `max`로** 본다. `sum`으로 합치면 한 Pod만 꽉 찬 상황이 가려진다.
- histogram을 켜면 `uri × method × status` 조합마다 버킷이 생겨 지표 수가 늘어난다. 많아지면 `management.metrics.distribution.maximum-expected-value.http.server.requests`로 버킷 상한을 줄인다.
- **DB 연결 예산:** 6개 서비스 Hikari4/1, max_connections150·서비스용147. #186 최종 가정은 Dev120+Prod24=144이며 동시 최악 상황의 실측이 아니다. Menu3 Pod12·Auth 확대6·Payment9 이하 등 실측은 [종합 표](development-changes.md#4-4-db-연결-예산-계산과-실측)로 구분한다. DB 서버 전체 자동 감시·postgres_exporter는 후속이다.

## 2. 업무 지표 (서비스별)

> 근거: [성공 기준](plan.md#5-성공-기준-숫자로)이 아직 비어 있어, 각 서비스 요구사항과 이벤트 계약(#52)에서 가져온다. 성공 기준이 정해지면 다시 맞춘다.

### 2-1. 규칙

- 이름은 서비스 이름으로 시작한다. 코드(Micrometer)에서는 `cooking.tickets`처럼 점으로 짓고, Prometheus에서는 `cooking_tickets`로 보인다(Counter는 `_total`이 붙는다).
- 상태처럼 값이 몇 개로 정해진 것만 라벨로 쓴다. `orderId`·`userId`처럼 값이 계속 늘어나는 것은 라벨로 쓰지 않는다.
- "지금 몇 개"는 Gauge, "몇 번 일어났나"는 Counter(`rate`·`increase`로 본다).
- DB를 세는 Gauge는 scrape마다 쿼리가 나가므로 **인덱스를 타는 쿼리**로 만든다. Pod마다 같은 DB를 세므로 알림·대시보드에서는 **`max`**로 본다.
- 사용자에게 보이는 값(예: 혼잡도)은 **API와 같은 계산을 재사용**해, 화면과 대시보드 값이 다르지 않게 한다.

### 2-2. 지표

| 서비스                            | 지표 (Prometheus)                                                                               | 종류             | 무엇을 보나                                                                                                                                           | 상태                                  |
| --------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Cooking                           | `cooking_tickets{status="waiting"\|"cooking"}`                                                  | Gauge            | 지금 주방이 얼마나 밀렸나                                                                                                                             | 구현 (#250)                           |
| Cooking                           | `cooking_expected_wait_seconds`                                                                 | Gauge            | 지금 주문하면 조리 시작까지 예상 대기(CO-01과 같은 값)                                                                                                | 구현 (#250)                           |
| Cooking                           | `cooking_tickets_started_total`, `cooking_tickets_completed_total`                              | Counter          | 처리 속도가 주문 속도를 따라가나                                                                                                                      | 구현 (#250)                           |
| Cooking                           | `cooking_tickets_canceled_total`                                                                | Counter          | 취소가 갑자기 늘었나 (Order 취소 흐름 이상 신호, CI-03)                                                                                               | 구현 (#250)                           |
| Cooking                           | `cooking_order_confirmed_received_total{result="created"\|"duplicate"}`                         | Counter          | OrderConfirmed(EV-01)가 끊기지 않고 들어오나. `duplicate` 증가는 재발행 신호                                                                          | 구현 (#250)                           |
| Cooking                           | `cooking_outbox_pending`                                                                        | Gauge            | CookingCompleted(EV-02) 발행이 막혔나 (정상이면 1초 안에 0, 계속 남아 있으면 이상 — 4-2 5번)                                                          | 구현 (#250)                           |
| Cooking                           | 위치                                                                                            | —                | Counter는 `service/CookingMetrics`(커밋 후 증가), Gauge는 `config/CookingMetricsConfig`(`MeterBinder`). 수집은 ServiceMonitor `cooking-service`(#278) | 구현 (#250)                           |
| Order                             | `order_cancel_follow_up_manual_required`                                                        | Gauge            | 사람이 확인해야 하는 취소 주문 수                                                                                                                     | 구현 (#135)                           |
| Order                             | `order_outbox_pending`                                                                          | Gauge            | OrderConfirmed(EV-01) 발행이 막혔나 (정상이면 1초 안에 0 — 4-2 5번)                                                                                   | 구현 (#272)                           |
| RabbitMQ                          | `rabbitmq_detailed_queue_messages{queue=~".+\\.dlq"}`                                           | Gauge (RabbitMQ) | 처리 못 한 이벤트가 있나                                                                                                                              | 합의됨 (#52)                          |
| Order                             | `order_inventory_hold_rejected_total{reason="insufficient_stock"/"stock_not_linked"/"unknown"}` | Counter          | 고객409는 유지하면서 원인별 거절을 관측                                                                                                               | 구현 (#277)                           |
| Auth · Menu · Inventory · Payment | 공통 HTTP/JVM/Hikari 지표                                                                       | 기존 지표        | 별도 업무 Counter 구현과 구분                                                                                                                         | 공통 수집 확인, 업무 지표 추가는 후속 |

## 3. 로그 형식 (모든 서비스 같게)

### 3-1. 형식: Spring Boot 내장 ECS JSON — 현재 적용과 한계

- 로그는 표준 출력(stdout)에 **한 줄에 JSON 하나**로 쓴다. 파일에 쓰지 않는다(Alloy가 수집).
- 현재 K8s Auth·Cooking·Menu·Order·Inventory·Payment는 Spring Boot 내장 **ECS**를 사용한다(#325·#190·#392·#274·#460·#631). 매니페스트 설정과 환경별 반영 여부는 구분한다.
- **K8s에서만 켠다.** 로컬 개발은 사람이 읽기 쉬운 기존 텍스트 로그를 그대로 쓴다. 그래서 `application.yml`이 아니라 배포 매니페스트(base Deployment)의 환경 변수로 넣는다.
  ```yaml
  env:
    - name: LOGGING_STRUCTURED_FORMAT_CONSOLE
      value: ecs
  ```
- 로컬에서 확인하려면 `LOGGING_STRUCTURED_FORMAT_CONSOLE=ecs ./gradlew bootRun`.

실제 Cooking 로그(2026-11-19 로컬 확인):

```json
{
  "@timestamp": "2026-11-19T06:22:51.793Z",
  "log": {
    "level": "INFO",
    "logger": "com.peakorder.cooking.service.OrderConfirmedService"
  },
  "process": {
    "pid": 83015,
    "thread": {
      "name": "org.springframework.amqp.rabbit.RabbitListenerEndpointContainer#0-1"
    }
  },
  "service": { "name": "cooking-service", "node": {} },
  "message": "조리 대기열에 등록했습니다 orderId=990001 orderNo=261119-9001 estimatedCookSec=5 queuedAt=2026-11-19T06:22:51.781Z",
  "ecs": { "version": "8.11" }
}
```

**필드 대응** (템플릿 이름 → ECS → Loki에서 `| json` 후 이름)

| 의미    | 템플릿       | ECS 필드                            | Loki                                | 비고                                                                    |
| ------- | ------------ | ----------------------------------- | ----------------------------------- | ----------------------------------------------------------------------- |
| 시각    | `time`       | `@timestamp`                        | — (로그 시각으로 쓰임)              | **UTC**(`Z`). Grafana가 보는 사람 시간대(KST)로 바꿔 보여 준다          |
| 레벨    | `level`      | `log.level`                         | `log_level`                         | 대문자 `INFO`·`WARN`·`ERROR`                                            |
| 서비스  | `service`    | `service.name`                      | `service_name`                      | `spring.application.name`이 자동으로 들어간다(1-0)                      |
| 요청 ID | `request_id` | (MDC `requestId`)                   | `requestId`                         | 다른 키와 같은 camelCase로 바꿈(5-2). 5절 구현 후 실제 위치 확인 — 미정 |
| 내용    | `message`    | `message`                           | `message`                           |                                                                         |
| 위치    | —            | `log.logger`, `process.thread.name` | `log_logger`, `process_thread_name` | 어느 클래스·스레드에서 남겼는지                                         |

- Logstash 형식과 비교해 ECS를 고른 이유: 서비스 이름이 설정 없이 들어가고(Logstash 형식에는 없음), 시각이 UTC로 통일되며(Logstash 형식은 `@timestamp`만 +09:00이라 메시지 안 시각과 섞임), 공개 표준이라 필드 이름을 팀이 따로 정할 필요가 없다.

### 3-2. 메시지 쓰는 법 — 제안

- **문장 + `key=value`** 로 쓴다. 예: `조리를 시작했습니다 orderId=990001 orderNo=261119-9001`
- 주문을 따라가는 키는 서비스 공통으로 **API·이벤트와 같은 이름**을 쓴다: `orderId`, `orderNo`, `paymentId`, `eventId`
- Loki에서는 문자열로 찾는다: `{app="cooking-service"} |= "orderId=990001"`
- 키를 JSON 필드로 따로 빼는 방식(SLF4J `addKeyValue`)은 모든 서비스 코드를 바꿔야 해서 이번 범위 밖이다.

### 3-3. 레벨 기준 — 제안

| 레벨  | 언제                                                                            | 예                                                                                  |
| ----- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| ERROR | **사람이 조치해야 할 때**. 요청·이벤트 처리가 실패했고 자동으로 복구되지 않는다 | 이벤트를 DLQ로 보냄, 취소 후속 처리 수동 확인 전환(#135)                            |
| WARN  | 비정상이지만 처리했다(자동 복구·무시)                                           | 중복 이벤트 무시, 표시용 이름이 길어 잘라 저장(#113), 외부 호출 실패 후 재시도 예정 |
| INFO  | 업무 흐름의 주요 지점                                                           | 전표 등록, 조리 시작·완료, 주문 확정, 결제 완료                                     |
| DEBUG | 개발용. 운영에서는 끈다                                                         | 요청 본문 상세                                                                      |

- 요청 하나에 INFO를 여러 줄 남기지 않는다. 부하 테스트·피크 때 로그 양이 급증한다.
- 같은 문제를 단계마다 ERROR로 반복하지 않는다. "사람이 조치해야 하는 순간"에 한 번만 남긴다.

### 3-4. 남기면 안 되는 것 (CLAUDE.md 9절)

- 비밀번호, API 토큰, JWT·`Authorization` 헤더, DB·RabbitMQ 접속 비밀값
- 개인정보: 이름, 전화번호, 주소, 이메일
- 숫자 식별자(`orderId`, `userId`, `paymentId`)는 남겨도 된다. 추적에 필요하다.
- 요청·응답 본문을 통째로 남기지 않는다(개인정보가 섞일 수 있다).

### 3-5. 요청 ID가 없는 로그

- RabbitMQ 리스너·스케줄러 로그는 HTTP 요청이 아니라 요청 ID가 없다. 이때는 `orderId`·`eventId`로 이어 본다. 전달 규칙은 5절.

### 3-6. 로그 ↔ Trace 이동 (#631)

Grafana 데이터 소스 설정(`deploy/platform/monitoring/values.yaml`)으로 연결한다. Loki 라벨은 늘리지 않는다.

| 방향 | 방법 |
| --- | --- |
| 로그 → Trace | Explore(Loki)에서 로그 한 줄을 펼치고 `traceId` 옆의 **Trace 보기** |
| Trace → 로그 | Explore(Tempo)에서 span을 펼치고 **Logs for this span**. `namespace="peakorder"` 로그에서 같은 `traceId`를 앞뒤 5분 범위로 찾는다 |

- 상태 점검·주기 작업의 span은 내보내지 않으므로, 스케줄러 로그의 `traceId`는 Tempo에 없다. Cooking의 "조리를 시작했습니다"·"조리를 완료했습니다" 로그가 여기에 해당한다. 조리 완료 Trace(`cooking.complete`)는 `order.id`로 찾고, 그 Trace의 로그에는 Order의 "조리 완료 반영"이 나온다.
- 추적 전송이 꺼진 환경에서도 로그에는 `traceId`가 남지만 Trace는 조회되지 않는다.
- monitoring은 수동 Sync라 병합만으로는 반영되지 않는다.

## 4. 알림 기준

### 4-1. 원칙 — 제안

- **증상에 건다.** 사용자·업무에 영향이 있는 것(에러, 처리 못 한 이벤트)만 알림으로 하고, CPU·메모리 같은 원인은 대시보드에서 본다.
- 모든 알림에 **지속 시간(`for`) 또는 집계 구간**(예: `increase(…[15m])`)을 둔다. 순간적으로 튀는 값에는 울리지 않는다.
- 모든 알림에 **런북 링크**를 단다. 대응 방법이 없는 알림은 만들지 않는다.
- 심각도는 두 단계: **critical**(지금 사용자에게 영향, 바로 확인) / **warning**(처리가 쌓이는 중, 업무 시간 안에 확인).
- DB를 세는 지표는 Pod마다 같은 값이므로 `max`로 본다(2-1).
- **값이 없음(No data)과 수집 실패는 다르다.** `up == 0`(2번)은 Prometheus가 이미 찾은 대상의 수집 실패만 잡는다. Pod가 모두 사라지거나 배포가 잘못돼 대상 자체가 없어지면 `up` 시계열도 없어져 결과가 비고, 알림이 울리지 않는다. Deployment 대상 누락은 7번으로 보완하며 #412 O-02에서 확인했다. RabbitMQ처럼 별도 StatefulSet이 사라진 경우나 대시보드 up 집계 누락은 자동 감지를 보장하지 않는다. Grafana No data 자동 처리는 후속이다. 참고: [Grafana: Handle missing data](https://grafana.com/docs/grafana/latest/alerting/guides/missing-data/)
- 업무 지표 알림(5·6번)의 No data는 정상으로 둔다. 서비스가 없어서 값이 없는 경우는 2·7번이 잡는다. DB 조회 실패로 값이 NaN이 되는 경우는 4-2 아래 **감시 한계** 참고.

### 4-2. 알림 목록

| #   | 조건                                                                                                                                                            | 지속                        | 심각도   | 무엇을 알리나                                                          | 상태                                                                                                                                                                           | 대응 문서                                                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | -------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| 1   | `max by (queue) (rabbitmq_detailed_queue_messages{queue=~".+\\.dlq"}) > 0`                                                                                      | 1분                         | warning  | 처리 못 한 이벤트가 DLQ에 들어감                                       | **구현 #237·Dev 발화/해제 #412**                                                                                                                                               | [runbook `DLQ`](runbook.md#dlq)                           |
| 2   | `up{namespace="peakorder"} == 0`                                                                                                                                | 1분                         | critical | 서비스가 죽었거나 지표를 가져오지 못함                                 | **구현 (#339)** — 규칙 `PeakorderTargetDown`(`deploy/platform/monitoring/values.yaml`, `service-health` 그룹). `namespace="peakorder"` 라벨 확인(11/25)                        | [runbook 공통 확인 순서](runbook.md#공통-확인-순서)       |
| 3   | 5xx 비율(1-1) > 5%                                                                                                                                              | 5분                         | critical | 서비스가 요청을 처리하지 못함                                          | 제안 — 기준값은 성공 기준(plan.md 5절)이 정해지면 조정                                                                                                                         | [runbook 공통 확인 순서](runbook.md#공통-확인-순서)       |
| 4   | `increase(kube_pod_container_status_restarts_total{namespace="peakorder"}[15m]) >= 3`                                                                           | — (15분 집계 구간이 대신함) | warning  | 재시작 반복(메모리 초과·기동 실패)                                     | **구현 (#339)** — 규칙 `PeakorderContainerRestartingRepeatedly`(`service-health` 그룹)                                                                                         | [runbook `CrashLoopBackOff`](runbook.md#crashloopbackoff) |
| 5   | `max(cooking_outbox_pending) > 0`, `max(order_outbox_pending) > 0` (서비스별 규칙)                                                                              | 5분                         | warning  | 이벤트 발행이 막힘(정상이면 1초 안에 비워짐)                           | **구현 (#289)** — 규칙 `CookingOutboxPending`·`OrderOutboxPending`(`deploy/platform/monitoring/values.yaml`). Order ServiceMonitor #310 적용·수집 확인, Cooking 발화/해제 #412 | [runbook `Outbox`](runbook.md#outbox)                     |
| 6   | `max(order_cancel_follow_up_manual_required) > 0`                                                                                                               | 1분                         | warning  | 사람이 확인해야 하는 취소 주문이 있음                                  | **구현 (#309)** — 규칙 `OrderCancelFollowUpManualRequired`(`deploy/platform/monitoring/values.yaml`, `outbox-pending` 그룹)                                                    | `services/order-service/README.md` 수동 확인 운영 방법    |
| 7   | `kube_deployment_status_replicas_available{namespace="peakorder"} == 0 and on (namespace, deployment) kube_deployment_spec_replicas{namespace="peakorder"} > 0` | 1분                         | critical | 서비스 Pod가 하나도 없음(수집 대상 자체가 사라짐 — 2번이 못 잡는 경우) | **구현 (#339)** — 규칙 `PeakorderDeploymentNoAvailablePods`(`service-health` 그룹). kube-state-metrics 방식, 일부러 0개로 줄인 Deployment는 제외                               | [runbook 공통 확인 순서](runbook.md#공통-확인-순서)       |
| 8 | `absent(up{job="tempo"} == 1)` | 5분 | warning | Trace를 저장·조회할 수 없음 | **구현 (#666)** — `tracing-pipeline` 그룹 | [runbook `Tracing`](runbook.md#tracing) |
| 9 | `absent(up{job="monitoring/alloy"} == 1)` 또는 Alloy DaemonSet 미준비 Pod > 0 | 5분 | warning | 로그·Trace 수집 중단 | **구현 (#666)** — `tracing-pipeline` 그룹 | [runbook `Tracing`](runbook.md#tracing) |
| 10 | `otelcol_exporter_queue_size{data_type="traces"} > 0`이고 최근 1분간 전송 0 | 2분 | warning | Alloy가 Trace를 Tempo로 보내지 못함 | **구현 (#666)** — `tracing-pipeline` 그룹 | [runbook `Tracing`](runbook.md#tracing) |
| 11 | 최근 10분 안에 전송 실패·대기열 거절·수신 거절 span 발생 | — | warning | Trace 일부가 버려짐 | **구현 (#666)** — `tracing-pipeline` 그룹 | [runbook `Tracing`](runbook.md#tracing) |

- 알림 전달: 위 규칙(라벨 `team: team02`)은 Alertmanager가 Discord 채널로 보낸다(#630, `deploy/platform/monitoring/README.md` "알림 채널"). Prod는 미적용이다.
- p95 응답 시간은 기준값(SLO)이 정해지기 전까지 **대시보드에서만** 본다.
- **감시 한계 (미정 — 후속 플랫폼 작업)**: DB를 세는 Gauge(5·6번)는 DB 조회가 실패하면 값이 NaN이 되어 `> 0` 조건이 성립하지 않는다(Micrometer가 값 함수 예외를 삼킴, #146 리뷰에서 재현). 업무 요청이 없으면 5xx(3번)도 생기지 않고, 앱과 수집이 살아 있으면 2·7번도 울리지 않는다. **지금 규칙으로는 이 경우의 자동 감지를 보장하지 않는다.**
  - 후속 후보: ① 지표 값이 NaN인지 검사하는 규칙(PromQL `x != x`) ② DB 연결 실패 지표(`hikaricp_connections_timeout_total` 증가) 알림 ③ "요청 없음 + DB 장애" 시나리오 검증

**RabbitMQ 큐별 지표 (1번)** — 2026-11-19 로컬 RabbitMQ 4.3.7에서 확인

- `rabbitmq_prometheus` 플러그인(포트 15692)은 공식 이미지에서 켜져 있다.
- 큐 이름(`queue`) 라벨이 붙은 줄은 `/metrics/per-object`와 `/metrics/detailed?family=queue_coarse_metrics`에서 나온다. 필요한 묶음만 가져오는 **`/metrics/detailed?family=queue_coarse_metrics`** 를 Dev ServiceMonitor로 수집한다(#237·#412).
  ```
  rabbitmq_detailed_queue_messages{vhost="/",queue="cooking.order-confirmed.dlq"} 0
  ```
- DLQ는 `cooking.order-confirmed.dlq`(Cooking 선언), `order.cooking-completed.dlq`(Order 선언) 두 개다(#52).

### 4-3. 받는 곳 — 외부 수신 채널 미구현

현재 Prometheus 규칙·Alerts 화면에서 상태와 발화/해제를 확인한다. Alertmanager 외부 수신 채널·Grafana contact point 전송은 설정/검증 완료가 아니다(#351 최종 보고). critical·warning의 통지 채널·라우팅은 후속 합의 대상이다.

## 5. 코드에 넣을 것 (서비스 담당 체크리스트)

### 5-1. 지표·로그

- [x] 의존성 `spring-boot-starter-actuator`, `micrometer-registry-prometheus` (6개 백엔드 적용)
- [x] `/actuator/prometheus` 노출 (1-2). **Gateway에는 열지 않는다.**
  - 외부 HTTPRoute는 **실제로 공개할 업무 경로만 하나씩** 연결한다. `/api/v1/**` 같은 넓은 범위로 열지 않는다.
  - 관리자 경로는 승인된 JWT SecurityPolicy·서비스 역할 검사와 함께 operation별 연결한다. internal·actuator는 외부에 연결하지 않는다.
  - 공개 경로 목록은 Gateway 담당이 관리한다.
- [x] 공통 라벨 `application`, HTTP histogram 설정 (1-2)
- [x] 전체 서비스 ECS: 백엔드 6개 적용(Payment는 #631). 배포 매니페스트에 `LOGGING_STRUCTURED_FORMAT_CONSOLE=ecs` (3-1)
- [ ] 서비스별 업무 지표 전체: Cooking·Order 구현 범위는 2절, 나머지 추가는 후속

### 5-2. 요청 ID — 1단계(HTTP) 제안

| 항목         | 규칙                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------- |
| 헤더 이름    | `X-Request-Id` (Gateway에서 생성 가능한지 확인 필요 — #138 결정 요청 3)                                 |
| 만드는 곳    | Gateway가 만들어 붙인다. 헤더 없이 들어온 요청(내부 호출·테스트)은 처음 받은 서비스가 UUID로 만든다     |
| 받은 값 검사 | 영문·숫자·`-`만, 64자 이하. 아니면 버리고 새로 만든다(줄바꿈 등으로 가짜 로그 줄을 만드는 것 방지)      |
| 로그         | MDC 키 **`requestId`** → JSON 로그에 필드로 찍힌다. 다른 로그 키(`orderId`, `eventId`)와 같은 camelCase |
| 전달         | 다른 서비스 HTTP 호출 시 같은 헤더를 붙인다(RestClient 인터셉터)                                        |
| 응답         | 응답 헤더 `X-Request-Id`로 돌려준다(사용자·프론트가 문의할 때 쓸 수 있음)                               |
| 정리         | 요청이 끝나면 `finally`에서 MDC를 지운다. 지우지 않으면 같은 스레드를 쓰는 다음 요청에 이전 값이 남는다 |

- Cooking에 먼저 적용하고, 그 PR을 다른 서비스의 예시로 쓴다(필터 1개 + 인터셉터 1개).

### 5-3. 요청 ID가 없는 처리

- RabbitMQ 리스너·스케줄러는 HTTP 요청이 아니다. 로그에 `orderId`·`eventId`를 남겨 이어 본다(3-5).
- **이벤트에 요청 ID 싣기는 2단계(후속)** 로 미룬다 — **합의됨** (Order 김민규 님 동의, #146 리뷰). Outbox는 발행 스레드가 따로라 저장 시점에 요청 ID를 함께 저장해야 하고, 이는 DB(마이그레이션) 또는 이벤트 계약 변경이라 Order·Cooking 합의가 필요하다(#138 결정 요청 4).

## 6. 최종 검증과 남은 관측 범위 (2026-12-01)

- #412: 백엔드 6개+RabbitMQ 수집, 공통 histogram/application, 주문별 Order·Cooking·Payment 추적·삭제 Pod 로그, 시험 표본 민감정보 검색. #457 I-20: 신규 Inventory 상태 로그·Loki API orderId/holdId 조회. 서로의 직접 시험·재사용 범위를 합쳐 새 실행으로 집계하지 않는다.
- #412 CT-08에서 알림 1(DLQ)·5(Cooking Outbox)·7(가용 Pod 0)의 발화/해제를 확인했다. 나머지 규칙을 모두 고의 발화 시험했다고 표시하지 않는다. 5xx 알림3은 성공 기준 미정으로 여전히 제안이다.
- #351 담당 보고: Grafana 화면 대시보드 5개 Row·20패널, 패널 쿼리와 CT-06/08·HPA 구간 대조, S1~S4 영상·대본·JSON 링크. 첨부 파일 자체는 이번 문서 작업에서 재실행·검증하지 않았다. **JSON ConfigMap Git 관리·monitoring-dev Sync·성공 수치·외부 통지 채널은 후속**, #351은 Open이다.
- Loki는 single binary·replication1·보관72h(3일)이며 w2 배치·노드 로컬 저장의 한계가 있다. Prometheus7일과 혼동하지 않는다. 시험 당시 로그가 보관 기간을 지났다면 기존 영상/캡처·보고를 근거로 사용한다.
- ECS orderId·eventId는 현재 message에 포함한 키 문자열인 경우가 있다. `| json`만으로 모든 업무 키가 독립 라벨/MDC 필드로 만들어지는 것은 아니다. `requestId` 전파는 5-2/5-3의 후속 제안이다. `traceId` 전파는 2026-12 분산 추적(7절)으로 반영했다.
- Gauge DB 조회 실패 NaN·사라진 up 시계열·드문 오류 첫 Counter 증가 누락·성능 기준 미정·Payment 업무 Counter 미구현을 보존한다. Prod 모니터링·외부 알림·모든 장애 자동 감지 완료로 확대하지 않는다.

## 7. 분산 추적 (#517, 2026-12-11 기준)

설계 결정은 [ADR 0002](adr/0002-distributed-tracing.md), 저장소 구성은 [Tempo README](../deploy/platform/tracing/README.md)를 따른다.

### 7-1. 구성

- 백엔드 6개 → Alloy(OTLP) → Tempo → Grafana. 전파 형식은 W3C `traceparent`다.
- 전송은 기본 꺼짐이고 overlay가 `deploy/components/tracing`을 참조하면 켜진다. dev는 켜져 있고, prod는 백엔드 6개 overlay에 참조를 추가했다(#766, 서비스 Sync 때 반영). Local은 꺼짐이다.
- 샘플링은 검증용 100%다(6개 서비스 애플리케이션 설정). prod도 같은 값으로 시작하고, 실측 후 정한다.

### 7-2. 어디까지 보이나

| 구간 | 상태 |
| --- | --- |
| 서비스 간 HTTP (order → menu·payment·inventory) | 한 Trace |
| 결제 → Outbox → RabbitMQ → Cooking 접수 | 한 Trace. Outbox에 `traceparent`를 저장했다가 발행할 때 복원한다 |
| 조리 완료 → Order 반영 | 타이머가 일으키므로 새 Trace(`cooking.complete`, `order.id`) |
| 상태 점검·주기 작업 | 내보내지 않음 |
| Gateway, 브라우저, DB 쿼리, 함수 단위 | 없음. 필요한 함수는 span을 직접 추가한다 |

로그와 오가는 방법은 3-6을 본다.

### 7-3. 확인한 것

| 항목 | 환경 | 결과 |
| --- | --- | --- |
| 결제 Trace, 로그 ↔ Trace 양방향 | dev | 서비스 5개가 한 Trace, 두 방향 이동 |
| 요청이 없을 때 주기 작업 Trace | dev | 최근 1시간 `actuator`·`task` 이름 0건 |
| RabbitMQ 중단 중 결제 후 복구 | Local | 결제 200, 복구 후 발행·Cooking 접수가 원래 Trace에 이어짐 |
| 지연 주입(재고 테이블 2.5초 잠금) | Local | 전체 2,570ms 중 inventory 호출 2,369ms로 확인 |
| 오류 주입(inventory 중지) | Local | order의 inventory 호출 span이 ERROR |
| Alloy·Tempo 중지 상태의 주문·결제 25건 | Local | 실패 0, p95 주문 137ms·결제 142ms(복구 후 136ms·131ms) |
| 수집 경로 알림 4개(#666, 12/14): Tempo 중지·복구, Alloy 중지, 시험 span | Local | `TempoDown`·`TraceExportStuck`·`TraceSpansDropped` 발화와 해제, `AlloyDown` 발화·해제 |
| 수집 경로 감시 적용(#666, 12/14) | dev | Alloy 2개·Tempo 1개 UP, 적용 직후 추적 알림 0건. Prometheus 메모리 593Mi → 580Mi(각 1회 조회, 증가 확인 못 함). 시험 알림 `TraceAlertTest`(warning)가 Discord에 도착 |

Local 확인은 추적 전송을 임시로 켠 상태에서 했고, 확인한 뒤 다시 껐다(Local 기본은 꺼짐).

### 7-4. 알아둘 점

- 수집 경로의 상태는 알림 4-2의 8~11번이 본다(#666). 대응은 [runbook `Tracing`](runbook.md#tracing)을 따른다.
- Alloy·Tempo가 내려가면 그동안의 Trace는 유실되고 앱 로그에 `Failed to export spans` ERROR가 남는다.
- RabbitMQ가 멈추면 발행 재시도마다 `outbox.publish` 오류 span이 쌓인다(주문 1건, 약 100초에 60개 이상).
- Cooking의 "조리를 시작·완료했습니다" 로그의 `traceId`는 Tempo에 없다(스케줄러 로그).

### 7-5. 확인하지 않은 것

- Gateway tracing, prod 적용
- 높은 부하의 지연·CPU·메모리, 디스크, 장시간 수집기 중단. 평상시 부하의 켬/끔 비교는 [성능 기준선](advanced/performance-baseline.md)에 있다(각 1회, 차이 확인 못 함).
