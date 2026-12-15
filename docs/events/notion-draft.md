# RabbitMQ 이벤트 계약 — Notion 원본 보존

> 기존 Notion 초안의 구조를 유지하며 확인된 최신 합의를 반영합니다. 확정 설계와 구현 상태는 구분하며, 미확정 사항은 구현 기준으로 삼지 않습니다.

- 원본: [API 명세 초안](https://app.notion.com/p/4102f07e9478802f91a4da2ae18ab56f)
- 가져온 원본 스냅샷의 수정 시각: 2026-11-16T03:27:49.697Z (UTC)
- 독립 검토 원본 재조회: 2026-12-01, Notion API의 현재 수정 시각은 2026-11-27T03:22:49.970Z이다. 일부 API 보완과 이벤트 세부 재시도/복구 계약의 전체 동기화 완료는 구분한다.
- 가져온 날짜: 2026-11-13 (Asia/Seoul)
- 공통 확정 규칙: [CLAUDE.md](../../CLAUDE.md)
- 최종 대조: 2026-12-01, main `b14b0fc91842d406fe1a684a06d706c948aa7e27`의 Order/Cooking DTO·발행·수신·재시도·Outbox. 원본/PR 합의 보존, 새 이벤트·필드 없음.
- Notion 동기화: #121의 Order OR-01~09·Flyway V1~V6·이벤트 및 외부 ERD 도식 대조에 대한 담당 완료 기록·반영 링크·미반영 목록은 미확인이다. 이번 Git 수정으로 원본 동기화를 완료 처리하지 않는다.
- 구현 기준(작성 당시, 2026-11-13): main `4fbbb66`에는 관련 업무 API·Flyway·이벤트 처리가 아직 없었습니다.
- 이전 확인 기준: 2026-11-19 main `b4724aa`. 당시 미연동 상태와 현재 Dev 검증 결과를 구분한다.

---

> HTTP API와 구분해 관리합니다. 아래 상세는 2026-11-16 Order·Cooking 담당자 합의를 명시한 PR #52·#57을 기준으로 최신화했습니다. Order #52, Cooking #57·#78은 main에 병합됐습니다. 계약과 양방향 구현은 main에 있으며 Dev 전달·멱등·복구는 [Order #411](../integration-test/order-hpa.md)·[Cooking #412](../integration-test/cooking-mq-obs.md)에서 확인했습니다. Prod 주문 E2E는 미검증입니다.

| ID    | 이벤트명         | 발신자  | 수신자  | 기능                           |
| ----- | ---------------- | ------- | ------- | ------------------------------ |
| EV-01 | OrderConfirmed   | Order   | Cooking | 확정 주문을 조리 대기열에 등록 |
| EV-02 | CookingCompleted | Cooking | Order   | 조리 완료를 주문 상태에 반영   |

관련 HTTP API와 처리 규칙은 [API 초안](../api/notion-draft.md), 이벤트 저장·중복 방지 흐름은 [ERD 초안](../erd/notion-draft.md)을 함께 확인합니다.

## 확정된 브로커 계약

근거: [Order PR #52의 합의 표](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/52), [Cooking PR #57](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/57), [Notion 최신 API](https://app.notion.com/p/4102f07e9478802f91a4da2ae18ab56f). **확정, Order #52·Cooking #57 main 병합**이며 배포 환경의 큐 생성·실제 연동 확인 완료를 뜻하지 않습니다.

| 구분                      | 이름·속성                                                                                                      |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 업무 Exchange             | peakorder.events — topic, durable, autoDelete=false                                                            |
| DLX                       | peakorder.dlx — direct, durable, autoDelete=false                                                              |
| EV-01 Routing Key / Queue | order.confirmed / cooking.order-confirmed (Cooking 선언)                                                       |
| EV-01 DLQ                 | cooking.order-confirmed.dlq                                                                                    |
| EV-02 Routing Key / Queue | cooking.completed / order.cooking-completed (Order 선언)                                                       |
| EV-02 DLQ                 | order.cooking-completed.dlq                                                                                    |
| 큐·DLQ                    | 모두 durable. 업무 큐에 x-dead-letter-exchange=peakorder.dlx, x-dead-letter-routing-key=업무 큐 이름           |
| DLQ 바인딩                | DLX에 업무 큐 이름을 Routing Key로 사용해 해당 .dlq를 바인딩                                                   |
| 메시지                    | persistent, JSON·camelCase·UTF-8, messageId=본문 eventId(UUID), eventType 헤더=OrderConfirmed/CookingCompleted |
| 추적 헤더 | `traceparent`(W3C, #617). 추적용이며 업무 처리에는 쓰지 않는다. 없어도 수신은 동작한다. 본문은 바꾸지 않는다 |

Exchange는 양 서비스가 같은 이름·속성으로 선언합니다. 각 서비스는 자기 수신 큐·DLQ를 선언합니다. 현재 양쪽 RabbitEventPublisher는 eventType 헤더도 넣지만 Listener의 업무 처리는 본문 DTO를 기준으로 합니다. 별도 스키마 버전·requestId 전달 계약은 구현하지 않았으며 새 필드를 만들지 않습니다.

## EV-01 OrderConfirmed

- Publisher: Order. Payment 결제·Inventory 확보 확정의 HTTP 성공 후, **Order DB의** PAID 변경·orderNo 발급·상태 이력·Outbox PENDING 저장을 같은 로컬 트랜잭션으로 처리합니다. 외부 결제·재고 호출까지 원자적인 분산 트랜잭션은 아니며 결과 불명·후속 실패는 [Order 복구 계약](../api/notion-draft.md#order-service)을 따릅니다.
- Consumer: Cooking. 조리 전표와 항목을 WAITING으로 생성합니다.
- 확정 메시지 필드와 형태(값은 예시):

```json
{
  "eventId": "00000000-0000-4000-8000-000000000001",
  "orderId": 1,
  "orderNo": "261117-0001",
  "userId": 7,
  "confirmedAt": "2026-11-17T12:00:00+09:00",
  "items": [
    {
      "menuId": 10,
      "menuName": "메뉴 예시",
      "quantity": 2,
      "cookTimeSec": 120,
      "options": [
        { "optionId": 11, "optionName": "옵션 예시", "extraCookTimeSec": 30 }
      ]
    }
  ]
}
```

Cooking 저장 규칙은 `cook_time_sec = cookTimeSec + Σ options.extraCookTimeSec`(1개 기준), `option_summary = optionName을 ", "로 연결`(옵션 없으면 NULL), `estimated_cook_sec = Σ(cook_time_sec × quantity)`입니다. queued_at은 confirmedAt이 아니라 **Cooking DB 등록 시각**입니다. 현재 PR은 FIFO를 queued_at, id 순으로 조회합니다. menu_name(100자)·option_summary(255자)는 표시용 복사 값이라 컬럼 길이를 넘으면 문자 단위로 잘라 저장하고 경고 로그를 남깁니다. 결제가 끝난 주문이 길이 초과로 DLQ에 가지 않게 하기 위해서입니다([#111](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/111)). Order는 생성 단계에서 옵션 이름 합 255자 초과를 거절합니다(#46).

수신 트랜잭션은 ① processed_events에 eventId 삽입(중복이면 업무 처리 없이 종료) → ② 전표·항목 생성 → ③ 커밋 후 ack입니다. cooking_tickets.order_id UNIQUE가 두 번째 중복 방지 장치입니다. Cooking PR은 다른 eventId로 같은 orderId가 다시 오면 경고 후 무시합니다.

**소비 순서(Cooking Pod 2개 이상)**: Cooking의 FIFO 기준은 Cooking DB 등록 순서(`queued_at`)다([API 명세](../api/notion-draft.md) Cooking 처리 규칙). Cooking Pod가 2개 이상이면(HPA, #332) 큐의 메시지를 여러 소비자가 나눠 받으므로, 같은 Outbox 발행 주기에 거의 동시에 들어온 OrderConfirmed의 등록 순서가 **큐에 들어온 순서와** 수십 ms 단위로 바뀔 수 있다(11/25 2 Pod 시험: 120ms 먼저 결제한 주문이 48ms 늦게 등록, #313). 기준에 맞는 동작이며 유지한다(#332 리뷰).

- **결제 순서는 이 이벤트만으로 보장되지 않는다.** Order는 결제 뒤 재고 확정까지 끝난 주문 확정 트랜잭션에서 Outbox를 저장하므로(위 Publisher), 먼저 결제한 주문도 재고 확정이 늦으면 큐에 **나중에** 들어갈 수 있다. 큐를 단일 활성 소비자로 다시 만들면 **큐에 들어온 순서**까지만 지킨다. 결제 순서까지 보장하려면 Order 쪽 순서 보장이 함께 필요하며 별도 합의 대상이다.

**DTO 확인:** [Order 발행 DTO `cfe5a88`](https://github.com/ktcloud-cloudnative-2026/team02-5xx/blob/cfe5a884d7d9b7133f0f99f1094d0000593f51fd/services/order-service/src/main/java/com/peakorder/order/messaging/OrderConfirmedEvent.java)의 Option은 `optionId`, `optionName`, `extraCookTimeSec`를 선언하며, 이벤트 생성 시 주문 옵션의 이름을 전달합니다. [Cooking 수신 DTO `16eb587`](https://github.com/ktcloud-cloudnative-2026/team02-5xx/blob/16eb58742a003bda9029f664020519691f00d996/services/cooking-service/src/main/java/com/peakorder/cooking/messaging/OrderConfirmedEvent.java)에도 같은 필드가 존재합니다. optionName 누락에 따른 DTO 불일치는 없습니다. 이는 당시 DTO 대조 근거입니다. 현재도 양쪽 필드는 일치하며 main 포함·Dev 전달은 위 기준과 #411·#412를 따릅니다.

## EV-02 CookingCompleted

- Publisher: Cooking. 조리 완료(DONE·completed_at)와 Outbox 저장 후 발행합니다. CANCELED 전표에는 발행하지 않습니다.
- Consumer: Order. processed_events 기록·주문 COMPLETED 변경·완료 시각·상태 이력을 같은 트랜잭션에서 처리합니다.

```json
{
  "eventId": "00000000-0000-4000-8000-000000000002",
  "orderId": 1,
  "completedAt": "2026-11-17T12:05:00+09:00"
}
```

completedAt은 ISO 8601(+09:00)입니다. Order PR은 PAID·WAITING·COOKING인 주문을 완료 처리하고, 이미 처리한 eventId는 무시합니다. 취소·미확정 주문 등 처리 불가능한 상태는 아래 재시도 분류를 따릅니다.

**구현 상태:** Cooking의 자동 조리 시작·완료 스케줄러와 CookingCompleted 발행기는 [Cooking PR #78](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/78)로 main에 병합됐습니다. 양방향 Dev 연동은 #411·#412에서 검증됐습니다. 현재 Order는 중간 조리 상태를 이벤트로 저장하지 않으며 OR-04가 CI-02를 조회합니다. enum 존재를 중간 상태 전이 완료로 해석하지 않습니다.

## 발행·재시도·DLQ

| 상황                                                                       | 합의 및 확인된 PR 처리                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 발행 성공 판정                                                             | publisher confirm을 받고 라우팅 실패 반환이 없는 경우에만 Outbox SENT                                                                                                                                                                                                            |
| 브로커 장애·확인 타임아웃·라우팅할 큐 없음                                 | PENDING 유지 후 재발행. 최소 한 번 전달이므로 수신자 멱등 처리 필수                                                                                                                                                                                                              |
| 일시적 수신 오류                                                           | 최초 포함 최대 3회, 1초·2초 간격. 소진 시 reject(requeue=false)로 DLQ                                                                                                                                                                                                            |
| JSON 형식 오류·필수값 누락·잘못된 값·존재하지 않는 주문·처리 불가능한 상태 | 재시도 없이 DLQ. PR의 ListenerRetryPolicy는 Jackson/변환·IllegalArgumentException·IllegalStateException 계열을 분류하며, 존재하지 않는 주문(`orderId`에 해당하는 주문 없음)은 재시도해도 결과가 같아 IllegalArgumentException으로 바로 DLQ로 보냄(Cooking 리뷰 반영, 2026-11-18) |
| 정상·중복 수신                                                             | 업무 트랜잭션 완료 후 ack. 처리 실패의 중복 방지 기록도 같은 트랜잭션에서 롤백                                                                                                                                                                                                   |
| DLQ 감시                                                                   | 합의: 메시지 수 > 0이 1분 지속하면 Grafana 알림. Dev #237 ServiceMonitor/PrometheusRule 반영, #412 M-05·O-02에서 발화/해제 확인. 외부 알림 채널 없음                                                                                                                             |

Order·Cooking 모두 기본 주기 1초·배치 50개·confirm 대기 5초입니다. DB pending 행 잠금으로 처리하며 중복 발행 가능성 때문에 수신 멱등이 필요합니다. 원인 분류·메시지 조회는 [런북 DLQ](../runbook.md#dlq)·[Outbox](../runbook.md#outbox)를 따릅니다. 일반 자동 재주입·새 eventId·영구 실패 복구 API는 구현하지 않았습니다.

## 최종 검증·운영 한계 (2026-12-01)

- **Dev:** #412 CT-06 양방향·같은/다른 eventId 중복·FIFO, CT-08 오류 메시지 DLQ·알림 1, 가용 Pod 0·알림 7, Cooking Outbox PENDING→복구→같은 eventId Order 반영·알림 5 발화/해제. Order Outbox 방향은 #411 O-07로 구분한다.
- **재사용:** #412 M-04는 #313 2 Pod·#411·M-02로 갈음, R-01 알림은 CT-08 결과 재사용. #414 개인 J-04 추가 UI/큐/Outbox 동시 시험 제외를 공동 CT-08 미실시로 해석하지 않는다.
- **경계:** Cooking 중단 탐지 전 확정 주문은 큐/Outbox에 남을 수 있고 탐지 뒤 새 주문·결제는 차단된다. RabbitMQ 중단도 Cooking health 실패로 같은 차단을 유발한다.
- **취소:** 장애 중 취소503은 완료가 아니다. Order 재확인보다 복구 직후 조리 시작이 빠르면 거절될 수 있다(#412 F-03). 취소 의도 우선 전달·복구 즉시 재확인은 후속 검토다.
- **최종 상태:** CT-10 완료·개인 문서 병합·Dev false/false 복원은 [종합 기록](../development-changes.md#4-3-ct-10-최종-운영-마감)을 따른다. Prod 주문·결제·조리 E2E 미검증·Prod 모니터링 미적용을 유지한다.
