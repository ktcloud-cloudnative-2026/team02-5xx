# Peak Order — 기획 대비 개발 변경사항 정리

> **최종 확인:** 2026-12-01 (KST), [Issue #193](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/193).
> **구현·명세·배포 설정 기준:** origin/main [`b14b0fc91842d406fe1a684a06d706c948aa7e27`](https://github.com/ktcloud-cloudnative-2026/team02-5xx/tree/b14b0fc91842d406fe1a684a06d706c948aa7e27).
> **독립 검토 시 원격 확인:** 2026-12-01 origin/main `c95feff5295453d2b441b8276d0df3fce9e8559c`(#490). 위 구현 기준 이후 루트 README만 변경됐으며 아래 19개 문서·코드·실행 설정·Flyway에는 추가 변경이 없다. 작업 브랜치 통합은 수행하지 않았다.
> **이전 확인 기준:** [`0c65ed0369acb9da0dc1e4cef7d7cff8223c4a59`](https://github.com/ktcloud-cloudnative-2026/team02-5xx/tree/0c65ed0369acb9da0dc1e4cef7d7cff8223c4a59), 2026-11-23.
> **최초 조사 스냅샷:** [`ca43852`](https://github.com/ktcloud-cloudnative-2026/team02-5xx/tree/ca43852c7f2a87eeebfa7b09896ec4f0a8f84e25). 최초 문서·당시 판단은 [PR #195](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/195)와 Git 이력에 보존한다.
> main 병합·이미지 게시·환경 배포·실제 시험 성공은 별도 근거로 판단한다.

## 0. 기준과 조사 범위

최초 기획은 11/13 전후 확정된 Notion 요구사항·API·ERD·설계 결정과 공통 규칙을 기준으로 한다. 초안의 제안·미정은 확정 기획과 구분한다. 원본 링크·수정 전후 표·승인 이력은 보존하며 Git 명세 보완을 Notion 동기화 완료로 간주하지 않는다.

| 분류           | 판단 기준                                                                |
| -------------- | ------------------------------------------------------------------------ |
| 기존 기획 유지 | 개발 전에 확정된 책임·정책 구현. 새로운 변경으로 중복 계산하지 않음      |
| 개발 중 변경   | 기존 계약의 의미·노출·운영 정책 변경. 이유·영향·합의 근거 기록           |
| 계약 구체화    | 기획의 미정 필드·오류·경계·저장·재시도를 구현 과정에서 상세화            |
| 명세 보완      | 기존 구현의 누락·오래된 상태·코드와의 불일치 수정                        |
| 상태           | main / 게시 / Dev·Prod 배포 / 직접 시험 / 재사용 / 승인 제외·미검증 구분 |

기존 기준부터 위 SHA까지 **125개 커밋·125개 병합 PR**을 대조했다. 전체 이력의 변경 경로는 **518개**, 최종 diff는 **517파일(추가 372·수정 145)**이다. 커밋 종류는 infra 81·docs 15·feat 24·fix 3·chore 2다. Git 직접 열거와 기간별 PR 대조로 파일·검색 상한에 따른 누락을 피했다. 중간에 추가·제거된 `AdminMenuGatewayTrust.java`도 #251→#360 정책 전환으로 반영했다. Controller·DTO·Service·호출자, Flyway·이벤트·배포 설정과 상세 명세를 대조했다.

## 1. 기존 확정 기획에서 유지한 사항

- 11/09의 3개 중심 구상→**6개 MSA(Auth·Menu·Order·Inventory·Payment·Cooking) + React**, 혼잡도의 Cooking 통합, 재고·모의 결제 분리는 개발 전 기획 변경이다.
- 독립 DB(Dev 6개·Prod 6개), 타 서비스 DB 직접 접근 금지·교차 DB FK 없음, Flyway·복수형 snake_case, 외부 `/api/v1`·내부 `/internal/v1`은 유지한다.
- 로그인 고객 본인 주문, CUSTOMER/STORE_ADMIN, 비회원 장바구니·프론트 저장, 서버 가격·재고 재검증, 실패 확정 후 새 임시 주문은 기존 정책이다.
- ON_SALE/PAUSED/HIDDEN·HIDDEN 논리 삭제, 메뉴·재고 독립 생성과 1:1 연결, Inventory의 품절 책임도 기존 설계다. `/status`는 Notion 수정 후 표에 이미 있다.
- 임시 orderId·확정 후 orderNo, 확보 TTL 기본 5분·시험 10초, 전체 확보·전체 취소, Cooking 최종 취소 판정, DB 등록 FIFO·동시 조리 최대 1건은 유지한다.
- 두 이벤트(OrderConfirmed·CookingCompleted), Transactional Outbox·Processed Event, Actions→GHCR→Git PR→Argo CD, Prometheus·Grafana·Loki·Alloy는 이미 결정된 구성이다.

## 2. 개발 중 변경·계약 구체화

### 2-1. API·업무·Frontend

| 일자·대상                | 최초 기획·기존 계약                                | 최종 구현·변경 이유                                                                                                                                                         | 영향·근거                                                                                                      | 반영·검증                                                      |
| ------------------------ | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 11/20~23 Auth            | JWT·로그인 유지·회원정보 변경, 전달·폐기 상세 미정 | RS256 Access 900초·메모리 보관, Refresh 쿠키·SHA-256 해시·회전·절대 만료(1/14일), 공개 JWKS. 비밀번호 변경·전체 Refresh 폐기 동일 트랜잭션. 기존 Access는 만료 전 유효 가능 | Auth·Gateway·Frontend. #164·#221, [현행 계약](api/auth-session-contract.md)                                    | main 반영, Dev HTTPS·세션·권한 #415, Prod 합의 범위 #414·#415  |
| 11/17~26 Menu            | 공개 조회·구매 검증·관리자 등록/수정/상태          | PAUSED 조회·HIDDEN 제외, 검색·정렬·오류 상세화. PATCH 생략/null·옵션 항목별 변경·ID 보존. 정보 수정 부모 행 잠금, 상태는 좁은 원자 UPDATE로 다른 필드 보존                  | Menu·Frontend·Order·Inventory. #105·#251·#360, [API 안내](api/README.md)                                       | main 반영, Dev CRUD·단일 Pod 경쟁·Prod 대표 조회/권한 #414     |
| 11/17~27 Order 결제·취소 | 임시 주문·확정·취소·중복 방지                      | `order-{orderId}` 키·60초 독점 토큰·결과 불명 재확인·날짜별 주문번호. 취소와 환불/복원 분리·재시도(상한 12회·수동 확인). 확보409는 OUT_OF_STOCK 유지·원인별 관측            | Order·Inventory·Payment·Cooking·화면. #46·#61·#135·#277, [상세](api/notion-draft.md#order-service)             | main 반영, Dev #411·#404. 상한은 단위 테스트 근거 재사용       |
| 11/19~25 관리자 주문     | OR-08·09 조회 요구                                 | 기간·주문번호·상태·manualReviewRequired·페이징, 31일 기본 기간, 환불/복원/수동 확인 상세. UI는 상태 변경·환불 재실행 미추가                                                 | Order·관리자. #170·#183·#279                                                                                   | main 반영, API #411·화면 #414. 과거 V6 명세 누락 #183으로 해결 |
| 11/19 Cooking 예상 시간  | CI-02 expectedWaitSec가 완료까지로 사용됨          | **조리 시작까지**로 CO-01/02와 통일·expectedReadySec 추가. Order 호환 변환 제거, 이상 응답은 cooking.lookup=UNAVAILABLE로 격리                                              | Cooking→Order→Frontend. #141·#154, [CO-02](api/cooking-co02.md)·[CI-02](api/notion-draft.md#cooking-service-1) | main 반영, Dev #411·#412·#414                                  |
| 11/19~27 Inventory       | 확보·확정·해제·복원·관리자 관리                    | DB 잠금·메뉴 ID 잠금 순서·orderId 멱등·만료 시각부터 확정 거절·RESTORED. IN-04 양수 입고, IN-06 논리 삭제·조회 제외. 종료 orderId는 기존 예약 반환                          | Inventory·Order·화면. #115·#143·#202·#232, [API](api/notion-draft.md#inventory-service)                        | main 반영, Dev 1/2 Pod·TTL·권한 #457, UI #414                  |
| 11/17~27 Payment         | 모의 결제·환불·멱등 요구                           | 주문/키 UNIQUE·완료 환불 부분 UNIQUE, DB APPROVED와 API SUCCESS 구분. 같은 키/환불 재호출은 기존 결과. Order는 PI-02 대신 같은 키로 확인                                    | Payment·Order·화면. #71, [계약](api/notion-draft.md#payment-service)                                           | main 반영, Dev #404·#411. reason 확장 #150 후속                |
| 11/23~27 고객 HTTP·계정  | 메뉴·Auth·장바구니·주문·폴링                       | AU/ME/CO/OR/IN HTTP 연결. 불명 결과 재조회 후 명시적 동일 주문 복구·실패 확정 후 새 주문 분리. 완료 시 해당 수량만 차감, 늦은 응답·계정·401/403·포커스 경계                 | Frontend·관련 서비스. #233·#240·#256·#258·#262·#267·#298·#331                                                  | main 반영, Dev 정상·실패·경계 #414, Auth 회귀 #415             |
| 11/24~25 관리자 통합     | 매장 관리자 화면·업무 API                          | 메뉴·주문·재고·대시보드·조리 화면을 STORE_ADMIN 레이아웃·실제 세션 request로 통합. 고객/관리자 경로·번들 분리                                                               | Frontend·4개 업무 서비스. #132·#279·#299·#306·#311·#340                                                        | main 반영, Dev #414. 혼잡 기준 변경·시스템 운영 UI 미구현 유지 |

### 2-2. 인증·이벤트·운영 정책

| 일자·대상                      | 기획·기존 상태 → 최종 구현                                                                                                                          | 이유·영향·근거                                                                                                                                                                                                 | 배포·검증 범위                                                                                 |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 11/23~27 신원·관리자 노출      | 임시 신원/차단→Gateway JWT·claimToHeaders·서비스 역할/소유권. 기본 비활성 유지·Dev/Prod 승인 overlay 활성화                                         | #112·#247·#265·#288·#303·#337·#349·#360·#399·#437·#438·#451·#474. 허용 내부 호출자·노드 사칭 위험 수용, mTLS·서비스 JWT 재검증 미도입                                                                          | Dev 토큰/위조 헤더401·관리자 접근403·타인 주문404, Prod 대표 경계 #414·#415                    |
| 11/16~30 이벤트·복구           | Outbox/멱등은 기획 유지. 큐/DLQ·confirm/return·재시도 분류·저장/ack 순서·문자열 길이 상세화                                                         | #52·#57·#78·#109·#113, [이벤트](events/notion-draft.md). FIFO는 결제/큐 순서가 아닌 queued_at·id                                                                                                               | Dev 양방향·중복·DLQ·복구 #411·#412. 장애 중 취소와 복구 직후 조리 경합 한계                    |
| 11/24~30 Gateway·NetworkPolicy | 공개 경로/메서드·Frontend 정적 경로 한정. Ingress 기본 차단+필요 호출, Egress 미차단. Prod 정책/브로커 GitOps                                       | #266·#283·#303·#317·#441·#445·#455. JWT Route는 remove 없이 claimToHeaders 덮어쓰기, 공개 Route는 remove                                                                                                       | Dev internal/actuator 비노출·업무 연결, Prod 합의 통신·읽기                                    |
| 11/13 기획→최종 Redis          | 설계 결정의 RabbitMQ·Redis 사용 확정, ERD의 혼잡도 캐시·만료 타이머 보조 → 실제 Redis 런타임 미사용·Cooking DB 직접 계산·Inventory DB 만료 스케줄러 | [원본 설계 결정](https://app.notion.com/p/40f2f07e947880e79b0bd511e54367a5)·[원본 ERD](https://app.notion.com/p/4102f07e947880fb87eac2ab3ffc68a2)와 코드의 차이. 대체 사유·명시적 설계 변경 합의 근거는 미확인 | 현재 구현 사실과 합의 확인을 구분. Redis 구현 완료로 표시하지 않음                             |
| 11/24~30 CI·GitOps             | 자동 배포 목표→게시→태그 PR→사람 승인/병합→Dev 자동 Sync. Prod **순차 수동 Sync**                                                                   | #282·#291·#308·#329·#334·#419, [CI](ci.md)·[GitOps](../deploy/argocd/README.md). PR 변경 서비스 이미지 빌드·main 전체 게시, 플랫폼 수동 Sync                                                                   | #415 순차 배포·Frontend Dev 롤백61초/복원2분50초·응답 실패0. #281 일부 실증/입력 판정 후속     |
| 11/24~30 자원·HPA·종료         | 초기 replicas2·서비스별 범위→Dev 백엔드 6개 min1/max3·CPU70%, Frontend 제외, Prod 1 Pod·HPA 제외                                                    | #186·#320·#332·#341·#353·#374·#388. Spring requests100m/384Mi·limits1/768Mi, Frontend25m/32Mi·250m/128Mi 초기값. Hikari4/1·preStop10초/종료유예50초·replicas 비교 제외                                         | #411·#415·#404·#414·#186 기존 결과. Menu HTTP Probe #407·#451, 강제 kubelet 실패 시험과 구분   |
| 11/24~30 관측성                | 스택 유지. 백엔드 6개+RabbitMQ 수집·ECS·업무 로그·DLQ/Outbox/가용 Pod 알림. Loki 제안7일→실제3일                                                    | #237·#250·#276·#310·#330·#346·#365·#397·#401·#425·#430·#460, [관측](observability.md)·[런북](runbook.md)                                                                                                       | #412 알림 1·5·7 발화/해제, #457 I-20 Loki. #351 화면/영상/JSON과 ConfigMap·외부 채널 후속 구분 |
| 11/27~30 Prod Seed·이미지      | Seed 요구→Menu 수동 승인 DML·검사/백업·검증 이미지 승격                                                                                             | #433·#451·#474·#478. Flyway DDL과 Seed DML 구분. 사용자 수동 COMMIT1회                                                                                                                                         | #414 RUN-02~04: 4카테고리/12메뉴/20옵션·재고 연결/조회·권한/가입. Prod 주문 E2E 미실시         |

## 3. 저장 계약과 기존 명세 보완

### 3-1. Flyway 15개 기준

기존 기준 이후 SQL 변경은 없다. 초기 설계 구현과 개발 중 확장·구체화를 구분한 최종 저장 계약이며 DB 변경 없이 명세를 맞췄다.

| 서비스 / Flyway  | 실제 스키마·제약                                                                                                                                                                                                                            | 이유·기획과의 관계                                                                                                                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Auth V1**      | `users`(email UNIQUE, `CUSTOMER`/`STORE_ADMIN`, 상태), `user_agreements`(사용자·약관 종류·버전 UNIQUE)                                                                                                                                      | 초안의 회원·동의 요구사항을 실제 제약으로 확정. **V1은 초기 설계의 구현**.                                                                                                                                                                 |
| **Auth V2**      | `refresh_tokens`: `user_id`, `session_id UUID`, `token_hash` UNIQUE, `expires_at`, `revoked`, `remember_me`; 활성 세션 유일 부분 인덱스                                                                                                     | 재발급 토큰 **해시 보관·회전·세션 폐기** 세부 구현을 위해 추가. [#164](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/164)                                                                                                    |
| **Menu V1**      | `categories`, `menus`, `menu_options`; `menus.status` 체크(`ON_SALE`, `PAUSED`, `HIDDEN`), `cook_time_sec`, 옵션 `extra_cook_time_sec`, `is_default`, `active`, 비음수 가격/시간 제약                                                       | 메뉴 상태와 옵션·조리시간 계약을 DB로 명확히 고정. **별도 V2 변경은 기준 `main`에 없음**. [#76](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/76)                                                                            |
| **Inventory V1** | `inventories.menu_id BIGINT UNIQUE NULL`, `stock_qty`, `reserved_qty`, `version`, `low_stock_threshold`; `inventory_reservations` / `_items` / `inventory_histories`; `reserved_qty <= stock_qty` 체크, `order_id` UNIQUE, 만료 검색 인덱스 | 재고를 메뉴와 독립 생성 후 1:1 연결, 동시 확보·만료·복원. 이력 테이블은 존재하지만 기록 코드는 미구현(#461). **초기 확정 설계의 구체화이며 PR #143은 DB 변경 없음**. [#70](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/70) |
| **Inventory V2** | `inventories.deleted_at TIMESTAMPTZ`                                                                                                                                                                                                        | IN-06 논리 삭제 시각 보존. [#202](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/202)은 기존 기준 이전에 병합됐으나 이전 문서에서 누락됐다.                                                                                   |
| **Order V1**     | `orders`, `order_items`, `order_item_options`, `order_status_histories`, `store_operations`, `outbox_events`, `processed_events`. `orders.order_no`는 NULL 허용/UNIQUE. `store_operations` 단일 행 및 초기 `false/false`.                   | 임시 `CREATED` 주문에서 주문번호를 주지 않는 정책, 상태 이력·메시지 멱등 기록 고정. [#28](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/28)                                                                                  |
| **Order V2**     | `orders.hold_id`, `hold_expires_at`                                                                                                                                                                                                         | Inventory의 임시 확보 ID/만료 시각 보존. [#29](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/29)                                                                                                                             |
| **Order V3**     | `payment_id`, `payment_requested_at`, `pay_lock_until`, `pay_lock_token`; `order_no_counters(order_date PK, last_seq)`                                                                                                                      | 결제 응답 유실·동시 결제 중복 처리, 날짜별 주문번호 발급을 위해 초기 ERD를 확장. [#46](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/46)                                                                                     |
| **Order V4**     | `cancel_requested_at`, `stock_restored_at`, `refunded_at`와 취소 후속 작업 부분 인덱스                                                                                                                                                      | Cooking 응답 불명 및 취소 뒤 환불·복원 실패를 **취소 상태와 분리해 재시도**. [#61](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/61)                                                                                         |
| **Order V5**     | `cancel_follow_up_attempts`, `cancel_follow_up_next_attempt_at`, `cancel_follow_up_manual_at`, `cancel_follow_up_manual_reason`; 수동 확인 인덱스                                                                                           | 무한 재시도 방지. 기본 상한 **12회** 이후 수동 확인 필요 표시·지표. [#135](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/135)                                                                                                |
| **Order V6**     | `idx_orders_ordered_at (ordered_at DESC, id DESC)`                                                                                                                                                                                          | 새 OR-08 관리자 기간 검색·최신순 조회 최적화. 일반 `CREATE INDEX`이므로 대량 데이터 prod 적용 시 쓰기 대기 위험 검토. [#170](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/170)                                              |
| **Payment V1**   | `payments.order_id UNIQUE`, `idempotency_key UNIQUE`; `payment_refunds` 및 **완료 환불 1건만 허용**하는 부분 UNIQUE 인덱스                                                                                                                  | 같은 주문의 중복 결제·중복 환불 방지. 초기 ERD 구현이며 별도 V2는 기준 `main`에 없음. [#71](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/71)                                                                                |
| **Cooking V1**   | `cooking_tickets`, `cooking_ticket_items`, `outbox_events`, `processed_events`, `congestion_thresholds`. `congestion_snapshots`는 선택 표로서 미생성.                                                                                       | Cooking 내 대기열·혼잡도 설정, 이벤트 처리 구조를 구현. [#42](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/42)                                                                                                              |
| **Cooking V2**   | `status='COOKING'` 행을 DB 전체에서 하나만 허용하는 **부분 UNIQUE 인덱스**                                                                                                                                                                  | 스케줄러 동시 실행과 관계없이 단일 매장 **동시 조리 1건**을 DB에서 최종 보장.                                                                                                                                                              |
| **Cooking V3**   | `cooking_tickets.queued_at DEFAULT clock_timestamp()`                                                                                                                                                                                       | 트랜잭션 시작 시각이 아니라 실제 INSERT 실행 시각으로 FIFO 등록 순서를 보정. [#109](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/109)                                                                                       |

[현행 ERD](erd/notion-draft.md)는 SQL 15개(Auth2·Menu1·Inventory2·Order6·Payment1·Cooking3)와 대조했다. Order V6 일반 CREATE INDEX는 대량 데이터에서 쓰기 대기를 고려한다. 신규 스키마·역마이그레이션·정산 기능을 이 문서로 승인하지 않는다.

### 3-2. 이번에 바로잡은 명세 누락·불일치

| 문서               | 보완 내용                                                                                                               |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| API                | Draft/미병합·실연동 미확인 갱신. 관리자 기본 차단/환경 활성화, Inventory 상세·Payment 한계, Gateway 비공통401·null 생략 |
| ERD Auth/Inventory | refresh_tokens.session_id·remember_me·세션 인덱스, inventories.deleted_at·RESTORED 보완. V2는 #202로 이미 존재          |
| ERD Cooking/이력   | Redis 캐시/타이머 제안과 현재 DB 처리 구분. congestion_snapshots 미생성, inventory_histories 기록 미구현                |
| 이벤트             | 실연동·DLQ 알림 미확인 갱신·Cooking 발행 설정. DTO 새 필드 없음                                                         |
| CI·배포·관측·런북  | Dev 7개 자동/Prod 수동 Sync, 최종 배포·실제 적용 순서, Gradle 캐시·Inventory ECS·알림 한계                              |

Notion 요구사항에는 재고 추가를 1 이상으로 한정한 내용도 있다. IN-04의 과거 “입고·차감”을 신규 감산 기능 삭제 결정으로 해석하지 않는다. 원본 수정 전 표·제안은 역사 자료다.

## 4. 최종 구현·배포·검증 상태

### 4-1. Git 설정과 실행·게시 근거

다음은 기준 SHA의 **Dev/Prod overlay 태그**다. main 자체를 이미지로 배포한 뜻이 아니다. 게시 digest·Pod·Argo 상태는 개인 테스트 실행 기록을 따른다. 이번 문서 작업에서 실환경을 재시험하지 않았다.

| 서비스         | Dev/Prod 고정 태그(공통)                     | 최종 근거                     |
| -------------- | -------------------------------------------- | ----------------------------- |
| Auth / Cooking | sha-6219d6bf419ca733376c317fcbc4bbbd4d38ba5b | #415 / #412 및 Prod 담당 보고 |
| Menu           | sha-46d1801215997aa767ab12fa53249acd06b710d1 | #414 RUN-02~05                |
| Order          | sha-7ba14a6f2b4dcb929cfdccfbd360556f6741d8c3 | #411·#414·#415                |
| Inventory      | sha-b4ea1375459fd7dd534d8acb5f51d507dfbbe410 | #457 I-20·#414                |
| Payment        | sha-aebac79b88052341a85d11fca0b51997c9512aef | #404                          |
| Frontend       | sha-a989671a419cf02ec8d806fbc7cd277261aacfb9 | #414 RUN-01/03/05·#415 CT-09  |

### 4-2. 병합된 개인 통합 테스트

| PR·문서                                                            | 최종 결과와 한계                                                                                                                             |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [#411 Order·HPA](integration-test/order-hpa.md)                    | 주문·취소·동시성·응답 유실·복원/환불·HPA. 상한12회는 단위 테스트, 타 서비스 최신 이미지 전수 재시험 등 미실시 범위 보존                      |
| [#412 Cooking·RabbitMQ·관측성](integration-test/cooking-mq-obs.md) | 22/22 PASS·양방향·중복·DLQ·장애·알림. M-04 갈음·R-01 알림 재사용, 장애 중 취소 경합                                                          |
| [#414 Menu·Frontend](integration-test/menu-frontend.md)            | RUN-20261130-05 개인 23/23·R-01 PASS, Prod 합의 검증. M-02 추가 다중 Pod 쓰기·J-04 동시 UI/큐/Outbox 제외, 동일 입력 자동화/공동 근거 재사용 |
| [#457 Inventory](integration-test/inventory-ct03.md)               | I-01~20 PASS(I-05 종료 예약 관찰·I-17 이력 미기록 포함). Loki API 확인, Grafana UI·Order 통합 추적 성공으로 확대하지 않음                    |
| [#404 Payment·클러스터](integration-test/payment-cluster.md)       | 결제·환불·중복·실패·배포·통신·회귀. Prod 실제 결제 없음. DB 연결 직접 실측 여부 구분                                                         |
| [#415 Auth·CI/CD·GitOps](integration-test/auth-cicd.md)            | CT-02·CT-09·R-01 PASS, 12/1 Dev 주문172 결제→완료 대조. D-03 결정에 따른 NOT RUN, Prod 주문 E2E 미실시                                       |

과거 BLOCKED/NOT RUN과 이후 해소 기록을 소급 변경하지 않는다. 개인 항목·공동 CT·재사용 자동화 수를 중복 합산하지 않는다. Frontend F-04의 “실패 후 새 주문”을 동일 주문 결제 응답 유실 재시도 성공으로 바꾸지 않는다.

### 4-3. CT-10 최종 운영 마감

[12/1 최종 보고](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/193#issuecomment-7302543482) 및 사용자 확인 기준:

- 개인 통합 테스트·최종 회귀 완료, 개인 테스트 PR 6개 모두 main 병합.
- Prod 합의 범위 운영 검증 완료. 조회·인증/권한·Seed·배포/통신과 실제 주문 E2E는 별개다.
- **2026-12-01 14:28 KST 김민규 담당자 보고**로 Dev 영업·접수 false/false 복원 완료.
- 복원 전후 CANCELED 33·COMPLETED 104·CREATED 17·FAILED 19 및 재고 예약 상태 불변. 진행 중 주문·보류 중 예약 없음.
- 잔존 CREATED는 미결제 과거 행이다. “진행 중 주문 없음”을 “CREATED 행 0”으로 해석하지 않는다.
- **Prod 실제 주문·결제·조리 E2E 미검증, Prod HPA·모니터링 미적용** 유지.

### 4-4. DB 연결 예산: 계산과 실측

[#186 최종 마감](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/186#issuecomment-7302549686): 서비스 한도=max_connections150−관리자 예약3=147.

- **계산:** Dev6서비스×(최대3+롤링 임시1+종료 중1)Pod×풀4=120, Prod6×1×4=24, **144 < 147**. 정상 사용량·동시 최악 상황의 측정값이 아니다.
- **실측:** 11/26 평소 Dev 전체8, Menu3 Pod 최대12·2 Pod8, Auth 확대 시6, Payment3 Pod9 이하(psql 자기 연결 포함). 시각·집계 조건이 달라 합산하지 않는다.
- 동시 확대/롤링·종료 중 연결은 미실측. Prod도 HPA 최대3이면 동일 가정 합계240으로 한도를 넘는다. 추가 쓰기 부하·축소 중 요청 손실·성능 SLO 달성은 미검증이다.

## 5. 미구현·잔여 위험·후속 개선

| 대상                                                                                              | 12/1 상태·처리                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth AU-07·08                                                                                     | 비밀번호 재설정 미구현. AU-05·06 완료와 구분                                                                                                                                                                                    |
| Redis·Cooking 관리                                                                                | Inventory DB 만료·Cooking DB 계산. Redis 런타임·혼잡 기준 변경 API/UI·congestion_snapshots 저장 미구현                                                                                                                          |
| [#150](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/150)                         | Open. reason CUSTOMER_CANCEL, 사유 전달·호출 변경 후속. 제안 enum은 미구현                                                                                                                                                      |
| [#461](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/461)                         | Open. inventory_histories는 V1 표만 존재·기록/조회 코드 없음. 발표 전 제외 합의                                                                                                                                                 |
| [#186](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/186)                         | **Closed**. Dev HPA·선행 보호 완료. LimitRange·ResourceQuota·PDB·topologySpreadConstraints·Prod HPA·추가 쓰기 부하 후속                                                                                                         |
| [#281](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/281#issuecomment-7302526747) | Open·CI/CD 담당 확인 요청. 자동 PR/CI/Sync 사례와 변경 없음·이전 브랜치 삭제 실증 구분. Seed SQL/README로 반복된 #486~488, 런타임 입력 판정·불필요 PR 방지 후속·검증 태그 유지                                                  |
| [#351](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/351#issuecomment-7302858570) | Open. 담당 보고: Grafana 5 Row·20패널, 영상·JSON·쿼리·시험 구간 대조. ConfigMap Git 관리/Sync·성공 수치·외부 채널·일부 업무 지표 후속                                                                                           |
| [#121](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/121#issuecomment-7302530155) | Open. 조회한 Notion ERD에 Order hold_id·pay_lock_token·후속 재시도 컬럼·번호 카운터·V6 인덱스 미반영 확인. OR-01~09·V1~V6·이벤트 전체 동기화 완료 기록/링크와 외부 ERD 도식은 담당 확인 필요. 원본 일부 갱신과 전체 완료를 구분 |
| DB 시각 저장                                                                                      | #415 R-01 KST와 Order·Payment·Cooking DB 표시 9시간 차이. **원인 미확인**, 저장 방식/타임존을 원인으로 확정·일괄 보정하지 않음                                                                                                  |
| 장애·관측                                                                                         | RabbitMQ 중단도 Cooking health 실패로 신규 주문/결제 차단. 복구 후 취소 재확인 전 조리 시작 가능. Gauge NaN·사라진 up·초기 Counter·보관 기간 한계                                                                               |

## 6. 원본·상세 명세·관리 절차

- 최초 기획: [요구사항](https://app.notion.com/p/40f2f07e9478807e9247f4aa28eb3348), [API](https://app.notion.com/p/4102f07e9478802f91a4da2ae18ab56f), [ERD](https://app.notion.com/p/4102f07e947880fb87eac2ab3ffc68a2), [설계 결정](https://app.notion.com/p/40f2f07e947880e79b0bd511e54367a5), [아키텍처](https://app.notion.com/p/40f2f07e9478800e9985d80e19ebe7d2), [인프라](https://app.notion.com/p/4152f07e9478808c96a9e1c69482a5b7).
- 독립 검토의 원본 대조: 요구사항·설계 결정은 11/13 기록을 유지한다. Notion API는 11/27 일부 CO-02·CI-02 보완을 확인했지만 Order 상세·복구 등은 오래된 설명이 남아 있다. Notion ERD(11/13)에는 Auth session_id/remember_me·Inventory deleted_at/RESTORED와 Order 확장 저장 계약이 없다. 외부 dbdiagram 도식의 최신 일치 여부는 담당 확인 대상이다. 원본은 수정하지 않았으며 #121의 Order 담당 완료 보고를 대신하지 않는다.
- 현행 Git: [API 안내](api/README.md)·[종합](api/notion-draft.md)·[ERD](erd/notion-draft.md)·[이벤트](events/notion-draft.md), [배포](../deploy/README.md)·[공통 규칙](../CLAUDE.md).
- 구현 기준은 Controller/DTO/Service·양쪽 호출 계약·Flyway15개·이벤트·매니페스트다. 실환경은 개인 테스트와 담당자 최종 보고를 따른다.
- 후속 계약 PR은 이 문서와 상세 명세를 함께 갱신하고 소유/영향 서비스 리뷰를 유지한다.
- #193 저장소 문서 작성·정적 대조와 Notion 동기화(#121)·Open 후속 확인·문서 검토/병합은 구분한다. 문서 작성만으로 Issue를 닫지 않는다.

### 변경 항목 기록 양식

| 일자       | 분류·대상                  | 최초 기획/기존 계약 | 최종 구현 | 이유·영향   | Issue/PR | main·게시 | Dev·Prod 배포/검증                |
| ---------- | -------------------------- | ------------------- | --------- | ----------- | -------- | --------- | --------------------------------- |
| YYYY-MM-DD | 유지/변경/구체화/명세 보완 | 기존 내용           | 새 계약   | 영향 서비스 | #번호    | 각각 확인 | 직접/재사용/승인 제외·미검증 구분 |
