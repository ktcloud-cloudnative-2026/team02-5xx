# 0002. 분산 추적: Spring Boot 기본 계측 + Tempo

- 날짜: 2026-12-08
- 상태: 제안
- 관련: #517(상위), #537(이 결정), 심화 프로젝트 계획서 세부 구현 4번

## 배경

로그와 지표만으로는 주문 1건이 Gateway → 백엔드 → RabbitMQ → Cooking을 거치는 흐름을 이어 볼 수 없다. 계측 방식, 전파 형식, Outbox처럼 요청이 끝난 뒤 발행되는 구간의 연결 방법, 잡음 제거와 설정 기본값을 정해야 한다.

## 결정

1. **계측:** `org.springframework.boot:spring-boot-starter-opentelemetry`를 백엔드 6개에 추가한다(버전은 Spring Boot 4.1.2가 관리). **라이브러리 추가이므로 이 ADR 승인을 의존성 승인으로 한다.**
2. **전파:** W3C `traceparent`. Gateway·HTTP·RabbitMQ 헤더에 같은 형식을 쓴다.
3. **수집:** 앱·Gateway → 기존 Alloy(OTLP) → Tempo(`monitoring`, 단일 Pod, 72시간 보관).
4. **HTTP:** 직접 만드는 RestClient(Order·Inventory·Cooking)에 `.observationRegistry(...)`를 연결한다. 기존 timeout은 유지한다.
5. **RabbitMQ:** `spring.rabbitmq.template.observation-enabled`와 `spring.rabbitmq.listener.simple.observation-enabled`를 켠다.
6. **Outbox:** `outbox_events`에 NULL 허용 `trace_parent` 컬럼을 추가한다(Flyway: 현재 기준 Order V7, Cooking V4). 저장할 때 현재 `traceparent`를 담고, 발행할 때 복원한 span 안에서 publish한다. 메시지 본문과 발행 순서·잠금·재시도·confirm 대기는 바꾸지 않는다.
7. **조리 완료:** 타이머가 몇 분 뒤 일으키므로 별도 Trace로 두고 `order.id` 속성으로 함께 찾는다.
8. **잡음 제거:** `SpanExportingPredicate`로 `/actuator` span과 지정한 주기 작업 span을 내보내지 않는다. Observation은 끄지 않는다.
9. **샘플링:** 초기 검증은 100%(parent-based). prod 값은 실측 후 정한다.
10. **켜고 끄기:** `base`는 꺼짐(`management.tracing.export.enabled=false`), 켜는 설정은 `deploy/components/tracing` component로 overlay에서 참조한다.
    - component의 패치 대상은 백엔드 6개 Deployment로 한정한다(web-frontend 제외).
    - dev·prod overlay만 참조하고 Local은 기본 꺼짐을 유지한다.
    - OTLP 주소는 dev·prod가 같으므로 component에 둔다. prod 샘플링 값이 달라질 때만 prod overlay에서 덮어쓴다.
11. **Istio:** 1차에는 sidecar 자체 span을 설정하지 않는다(#510).

### 공통 설정 값

| 속성 | 값 | 이유 |
| --- | --- | --- |
| `management.tracing.export.enabled` | `false`(base) | 확인 후 환경별로 켬 |
| `management.tracing.sampling.probability` | `1.0` | 기본값 0.1 |
| `management.otlp.metrics.export.enabled` | `false` | 끄지 않으면 지표를 OTLP로도 보냄 |
| `management.logging.export.enabled` | `false` | 로그는 기존 Alloy → Loki 경로 유지 |
| `management.opentelemetry.tracing.export.otlp.endpoint` | Alloy `/v1/traces` | component에서 지정 |
| `management.opentelemetry.tracing.export.otlp.connect-timeout` | `1s` | 수집기 장애 때 종료 지연 방지 |
| `management.opentelemetry.tracing.export.otlp.timeout` | `2s` | 위와 같음 |
| `management.opentelemetry.tracing.export.timeout` | `3s` | 위와 같음 |

## 이유와 버린 대안

| 대안 | 버린 이유 |
|---|---|
| OpenTelemetry Java Agent | Dockerfile·CI 변경과 검사 대상 증가, 기동 시간 증가(HPA·startupProbe 영향), Boot 4 호환을 따로 확인해야 함. DB 쿼리 span은 포기한다 |
| B3 전파 | Gateway·메시와 섞이면 중복 span이 생김. W3C 하나로 통일 |
| 앱 → Tempo 직접 전송 | 저장소·필터를 바꿀 때 앱 재배포가 필요 |
| `ObservationPredicate`로 잡음 제거 | 기존 Prometheus 지표까지 사라짐 |
| 메시지 본문에 trace 정보 추가 | 이벤트 계약(본문)이 바뀜. 헤더만 쓴다 |
| 조리 완료를 주문 Trace에 연결 | 수 분짜리 Trace가 되고, 조리 전표 테이블까지 바꿔야 함 |

## 확인한 것 (2026-12-08, 로컬)

Spring Boot 4.1.2 시험 앱과 RabbitMQ 4.3.7, order-service 복사본 기준.

| 항목 | 결과 |
| --- | --- |
| 의존성 추가 | order-service 컴파일, 기존 테스트 321개 통과. jar 약 7.7MB 증가 |
| Trivy 0.77.0(jar 검사) | 수정 가능한 CRITICAL 0. 늘어난 항목은 MEDIUM 1건(`opentelemetry-api`, CVE-2026-118259, 수정 1.67.0) |
| RestClient | `RestClient.builder()`만 쓰면 `traceparent`가 나가지 않고, `observationRegistry`를 붙이면 나감 |
| Outbox | 복원하지 않으면 다른 Trace, 복원하면 HTTP → outbox publish → send → receive가 한 Trace |
| 소비 재시도 | 같은 Trace 유지. 소비 span은 1개라 시도 횟수는 로그로 확인 |
| 스위치 끔 | 전송과 전파가 모두 멈춤. 오류 없이 발행·소비 |
| 로그 | ECS 필드 `traceId`, `spanId`. 스위치를 끈 상태의 `traceId`는 서비스 간에 이어지지 않음 |
| 잡음 거르기 | `/actuator`·지정 작업 span 제외, 관련 지표 수치는 동일 |
| 수집기 중단(요청 2만 건) | 오류·지연 증가 없음. 종료 시간은 기본값 10.4초, 위 timeout 적용 시 2.9~4.7초 |

## 영향

- 서비스 간 API 경로·응답 형식은 그대로이고 `traceparent` 헤더만 추가된다. RabbitMQ 메시지에도 헤더가 추가되므로 구현 PR에서 `docs/events/notion-draft.md`에 반영한다. Notion 원본은 담당자가 따로 맞춘다.
- DB: Order·Cooking `outbox_events`에 NULL 허용 컬럼 추가(필수 리뷰). 롤링 업데이트·롤백 중 옛 Pod와 함께 동작한다.
- 로그에 `traceId`·`spanId`가 추가된다. Loki 라벨은 늘리지 않는다.
- Alloy에 OTLP 수신용 Service가 필요하다(#323 결정 변경). Alloy 메모리 한도 상향이 필요하다.
- Tempo 설치로 자원이 늘어난다(추정: request 256Mi, limit 512Mi부터). 실측 후 갱신한다.
- Payment 로그를 ECS 형식으로 바꾼다.
- Order처럼 종료 유예가 빠듯한 서비스를 위해 위 timeout을 공통으로 둔다.

## 확인하지 못한 것

- 실제 `trace_parent` 컬럼과 Flyway, Order·Cooking을 따로 띄운 전파
- 브로커 중단 후 재발행, DLQ 메시지의 헤더 유지
- 실제 서비스의 주기 작업 span 이름
- 나머지 5개 서비스의 빌드·테스트, 서비스 이미지 전체의 Trivy 검사(구현 PR의 CI에서 자동 확인. 의존성 버전은 따로 올리지 않고 Boot 관리 버전을 유지한다)
- Gateway tracing, sidecar를 거친 `traceparent` 전달
- dev에서의 자원·지연 오버헤드
