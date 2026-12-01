# ERD — Notion 원본 보존 및 Flyway 구현 기준

> 기존 Notion 초안의 구조를 유지하며 확인된 최신 합의를 반영합니다. 확정 설계와 구현 상태는 구분하며, 미확정 사항은 구현 기준으로 삼지 않습니다.

- 원본: [ERD 초안](https://app.notion.com/p/4102f07e947880fb87eac2ab3ffc68a2)
- 원본 최종 수정: 2026-11-13T03:41:37.090Z (UTC)
- 가져온 날짜: 2026-11-13 (Asia/Seoul)
- 공통 확정 규칙: [CLAUDE.md](../../CLAUDE.md)
- 최종 대조: 2026-12-01, main `b14b0fc91842d406fe1a684a06d706c948aa7e27`의 Flyway 15개. Auth V1~2·Menu V1·Inventory V1~2·Order V1~6·Payment V1·Cooking V1~3. 이전 기준 이후 SQL 변경 없음. Notion 동기화는 #121 별도.
- Order 도식 갱신: 2026-11-18. Order Flyway V1~V3(PR #28·#29·#46)에 맞춰 3-4 도식·설명을 고쳤습니다. Notion 원본의 같은 부분도 맞춰 수정해야 합니다.
- 구현 기준(작성 당시, 2026-11-13): main `4fbbb66`에는 관련 업무 API·Flyway·이벤트 처리가 아직 없었습니다.
- 이전 확인 기준: 2026-11-20 main `b57c266`. 과거 구현·승인 근거와 수정 기록을 보존하며 현재 스키마는 아래 최종 대조를 따른다.

---

[dbdiagram.io](https://dbdiagram.io/e/6aed7a52f1d298b573866ae1/6aed7a757ded3580fac8723e)로 이동 내용은 볼수 있지만 추후에 수정이 불가능해서 임의대로 수정가능한 걸루 다시 만들었습니다.

> 아래 두 문장은 Notion 원본의 당시 편집 절차를 보존한 기록이며 현재 Git 작업 지시가 아닙니다. 현행 스키마는 위 SHA의 Flyway와 대조하며 Git 수정은 브랜치 → PR을 따릅니다.
>
> **초안입니다. 누구나 이 페이지를 직접 고쳐도 됩니다.**
>
> 확정되면 원본(DBML)을 GitHub `docs/erd.dbml`로 올리고, 그 뒤 수정은 PR로 합니다.

> 보관용 옛 ERD는 [과거 자료](archive/notion-legacy.md)로 분리했습니다. 현재 구현 기준으로 사용하지 않습니다.

---

## 1. ERD가 뭔가요?

ERD(Entity Relationship Diagram)는 **DB에 어떤 표를 만들고, 표끼리 어떻게 이어지는지** 그린 설계도입니다.

| ERD 용어     | 쉽게 말하면                          | 예시                         |
| ------------ | ------------------------------------ | ---------------------------- |
| 테이블(표)   | 엑셀 시트 한 장                      | `orders` = 주문 시트         |
| 컬럼         | 시트의 열(칸 제목)                   | `order_no`, `status`         |
| 행           | 시트의 한 줄 = 데이터 1건            | 주문 1건                     |
| 관계(연결선) | 시트끼리 "이 줄은 저 줄과 관련 있음" | 주문 1건에 주문 항목 여러 개 |

## 2. 그림 읽는 법

| 표시                         | 뜻                                                               |
| ---------------------------- | ---------------------------------------------------------------- |
| PK (Primary Key)             | 한 줄을 구분하는 번호. 주민번호처럼 겹치지 않음                  |
| FK (Foreign Key)             | 다른 표의 PK를 가리키는 칸. DB가 "없는 번호는 못 넣게" 막아 줌   |
| UK (Unique Key)              | 표 안에서 같은 값이 두 번 들어갈 수 없는 칸                      |
| 실선                         | 같은 서비스 DB 안의 진짜 연결(FK 있음)                           |
| 점선                         | 다른 서비스 표의 ID만 적어 둔 것(FK 없음, 필요하면 API로 물어봄) |
| 선 끝이 새발(여러 갈래) 모양 | "여러 개" 쪽. 예: 주문 1건 ↔ 주문 항목 여러 개                   |
| 선 끝이 동그라미 + 막대      | "없거나 1개" 쪽. 예: 주문 1건 ↔ 결제 0\~1건                      |

**왜 서비스 간에는 FK가 없나요?** 서비스마다 DB가 따로라서 DB끼리는 FK를 걸 수 없고, 걸면 서비스가 DB 단위로 묶여 MSA로 나눈 의미가 사라집니다. 그래서 다른 서비스의 ID는 숫자만 저장하고, 정합성은 API 호출과 RabbitMQ 이벤트로 맞춥니다.

---

## 3. ERD

표가 많아서 한 장에 다 넣으면 글자가 너무 작아져서, 전체 지도 1장 + 서비스별 상세 6장 + 이벤트용 표 1장으로 나눴습니다. 코드 블록 위 보기 방식을 미리 보기로 바꾸면 그림이 보이고, 표를 고치려면 해당 블록의 코드를 직접 수정하면 됩니다.

> 11/13 확정 규칙: 서비스별 독립 DB dev 6개·prod 6개, 테이블명은 복수형 snake\_case, 변경은 Flyway로 관리합니다. 아래 최신 ERD의 테이블명을 이 규칙에 맞춰 통일했습니다. DB의 실제 환경별 접속 이름은 배포 설정에서 관리합니다.

### 3-1. 전체 지도 — 서비스 간 연결만

서비스(DB)마다 대표 표만 골라 서로 어떻게 이어지는지 보여 줍니다. 서비스 사이의 연결은 모두 점선(ID 참조, FK 없음)이고, 같은 DB 안의 실선은 주문 ↔ 주문 항목 한 곳만 그렸습니다. 칸은 각 서비스 상세(3-2\~3-7)에 있습니다. (이벤트용 표 `outbox_events`, `processed_events`는 3-8에)

```mermaid
erDiagram
    USERS ||..o{ ORDERS : "user_id"
    MENUS ||..o{ ORDER_ITEMS : "menu_id (스냅샷)"
    MENUS |o..o| INVENTORIES : "menu_id (NULL 허용, UNIQUE)"
    ORDERS ||..o| PAYMENTS : "order_id (UNIQUE)"
    ORDERS ||..o| COOKING_TICKETS : "order_id"
    ORDERS ||..o| INVENTORY_RESERVATIONS : "임시 order_id"
    ORDERS ||--|{ ORDER_ITEMS : "order_id"

    USERS {
        bigint id PK "auth_db"
    }
    MENUS {
        bigint id PK "menu_db"
    }
    ORDERS {
        bigint id PK "order_db"
    }
    ORDER_ITEMS {
        bigint id PK "order_db"
    }
    PAYMENTS {
        bigint id PK "payment_db"
    }
    COOKING_TICKETS {
        bigint id PK "cooking_db"
    }
    INVENTORIES {
        bigint id PK "inventory_db"
    }
    INVENTORY_RESERVATIONS {
        bigint id PK "inventory_db"
    }
```

### 3-2. 회원 (auth\_svc)

회원가입(이메일=아이디 중복 확인, 이용약관·개인정보 동의), 로그인 상태 유지, 마이페이지(닉네임), JWT role(CUSTOMER · STORE\_ADMIN). Access Token과 Refresh Token을 쓰며, 재발급(POST /api/v1/auth/refresh)과 로그아웃(POST /api/v1/auth/logout)을 지원합니다.

```mermaid
erDiagram
    users ||--o{ refresh_tokens : "로그인 유지"
    users ||--o{ user_agreements : "약관 동의"

    users {
        bigint id PK "회원 ID"
        varchar email UK "이메일 (로그인 아이디)"
        varchar password_hash "비밀번호 해시"
        varchar nickname "닉네임"
        varchar name "이름 (아이디 찾기용, 선택)"
        varchar phone "전화번호 (아이디 찾기용, 선택)"
        varchar role "CUSTOMER, STORE_ADMIN"
        varchar status "ACTIVE SUSPENDED WITHDRAWN"
        timestamptz created_at "만든 시각"
        timestamptz updated_at "고친 시각"
    }

    refresh_tokens {
        bigint id PK "토큰 ID"
        bigint user_id FK "회원 ID"
        uuid session_id "로그인 세션 ID"
        boolean remember_me "로그인 유지 선택"
        varchar token_hash UK "토큰 해시 (원문 저장 안 함)"
        timestamptz expires_at "만료 시각"
        boolean revoked "폐기 여부"
        timestamptz created_at "만든 시각"
    }

    user_agreements {
        bigint id PK "동의 ID"
        bigint user_id FK "회원 ID"
        varchar type "TERMS PRIVACY"
        varchar version "약관 버전"
        boolean agreed "동의 여부"
        timestamptz agreed_at "동의 시각"
    }
```

### 3-3. 메뉴 (menu\_svc)

메뉴 검색, 이미지, 상세 모달의 옵션(단품/세트)·수량, 판매 상태, 대기·조리시간 계산에 쓸 조리시간. 품절 여부는 Menu DB에 저장하지 않고 Frontend·Order가 Inventory API로 확인합니다. 메뉴·품절 이벤트는 구현 범위에서 제외합니다. 메뉴의 `status는 ON_SALE(판매) · PAUSED(일시 중지) · HIDDEN(비공개·논리 삭제) 세 가지이며,` 삭제 기능은 HIDDEN 상태 변경으로 처리합니다.

```mermaid
erDiagram
    categories ||--o{ menus : "분류"
    menus ||--o{ menu_options : "옵션 (단품/세트)"

    categories {
        bigint id PK "분류 ID"
        varchar name "분류 이름"
        int sort_order "정렬 순서"
    }

    menus {
        bigint id PK "메뉴 ID"
        bigint category_id FK "분류 ID"
        varchar name "메뉴 이름 (검색 대상)"
        text description "설명"
        varchar image_url "이미지 주소"
        int base_price "기본 가격(원)"
        int cook_time_sec "1개 조리 시간(초)"
        varchar status "ON_SALE 판매 PAUSED 일시중지 HIDDEN 비공개"
        timestamptz created_at "만든 시각"
        timestamptz updated_at "고친 시각"
    }

    menu_options {
        bigint id PK "옵션 ID"
        bigint menu_id FK "메뉴 ID"
        varchar name "옵션 이름 (단품, 세트)"
        int extra_price "추가 금액(원)"
        int extra_cook_time_sec "추가 조리 시간(초)"
        boolean is_default "기본 선택 여부"
        boolean active "판매 여부"
    }


```

### 3-4. 주문 (order\_svc) — 핵심 흐름

주문하기를 누르면 `orders`와 `order_items`이 만들어지고(CREATED), 재고 확보 → 결제 → 조리 등록 순서로 상태가 바뀝니다. 장바구니(`cart` 계열)는 프론트엔드(React localStorage)에서만 관리하므로 이 ERD에서 제거했고, 주문 시 서버가 메뉴·옵션·가격·재고를 다시 검증합니다. 결제 전에 임시 주문을 먼저 만들어 orderId를 발급하고, 메뉴 검증·재고 확보 후 모의 결제를 거쳐 결제와 재고 확정이 성공하면 고객 표시용 order\_no를 발급합니다. 확정되지 않은 임시 주문은 DB에 남기되 실제 주문 목록에서는 제외하고, 결제 실패 후 재시도하면 새 임시 주문을 만듭니다(별도 checkout 표 없음). store\_operations은 매장 영업·주문 접수 상태(OR-06, OR-07)를 저장합니다.<br>

**재고 확보·결제 정보와 주문번호 발급 (2026-11-18 Order 구현 반영)**

주문은 결제 전에 Inventory에서 재고를 임시 확보하므로, 그 확보 ID와 만료 시각을 `orders.hold_id`·`hold_expires_at`에 보관해 결제 후 재고 확정에 씁니다. 결제 성공 시 Payment의 결제 ID를 `orders.payment_id`에 보관해 환불할 때 씁니다. 결제를 요청하기 직전에는 `orders.payment_requested_at`을 기록해, 응답을 받지 못했을 때 결제가 이미 됐을 수 있는 주문임을 구분합니다(재고 확보가 만료됐다는 이유만으로 주문을 종료하지 않기 위해서입니다). 같은 주문을 동시에 결제 처리하지 않도록, 처리 시작 때 `orders.pay_lock_until`을 조건부 UPDATE로 잡습니다(한 요청만 성공, 60초 뒤 자동 해제). 두 서비스의 ID는 다른 DB 소속이라 FK 없이 저장합니다. 주문번호(`order_no`)는 `yyMMdd-0001` 형식으로 날짜별 순번을 `order_no_counters`에서 올려 발급하며, 한 날짜의 마지막 순번 한 줄만 보관합니다. 조리 시간은 Order DB에 저장하지 않고, 결제 직전에 Menu에서 받아 `OrderConfirmed` 이벤트로 Cooking에 전달합니다. `store_operations`는 단일 매장이라 `id = 1` 한 행만 허용하며(CHECK), 초기값은 영업 종료·주문 미접수입니다.<br>

**조리 완료 상태 연동**

Cooking Service에서 조리가 완료되면 `CookingCompleted` 이벤트를 통해 Order Service에 완료 사실을 전달합니다. Order Service는 이벤트의 `orderId`로 해당 주문을 확인하고, `orders.status`를 `COMPLETED`로 변경하며 완료 시각을 `completed_at`에 기록합니다. 상태 변경 이력은 `order_status_histories`에 저장하고, `processed_events`를 활용하여 이벤트 중복 처리를 방지합니다.

```mermaid
erDiagram
    orders ||--|{ order_items : "주문 항목"
    order_items ||--o{ order_item_options : "선택 옵션"
    orders ||--o{ order_status_histories : "상태 이력"

    orders {
        bigint id PK "주문 ID"
        varchar order_no UK "주문번호 (화면 표시, 결제·재고 확정 후 발급 / 임시 주문은 NULL)"
        bigint user_id "회원 ID (FK 없음)"
        varchar status "CREATED(임시 주문) PAID WAITING COOKING COMPLETED CANCELED FAILED"
        int total_amount "총 금액(원)"
        int expected_wait_sec "주문 시점 예상 대기 시간(초)"
        bigint hold_id "Inventory 임시 확보 ID (FK 없음)"
        timestamptz hold_expires_at "재고 임시 확보 만료 시각"
        bigint payment_id "Payment 결제 ID (FK 없음)"
        timestamptz payment_requested_at "결제를 처음 요청한 시각 (있으면 결제가 됐을 수 있음)"
        timestamptz pay_lock_until "결제 처리 독점 만료 시각 (동시 결제 방지)"
        uuid pay_lock_token "독점을 잡은 요청의 토큰 (이어받은 독점을 이전 요청이 건드리지 못하게 함)"
        timestamptz cancel_requested_at "확정 주문의 취소를 Cooking에 요청한 시각 (응답을 모르면 스케줄러가 CI-03 재확인)"
        timestamptz stock_restored_at "취소 후 재고 복원(Inventory II-04) 완료 시각"
        timestamptz refunded_at "취소 후 환불(Payment PI-03) 완료 시각"
        int cancel_follow_up_attempts "취소 후속 처리 실패 횟수 (기본 0, 상한 12회에 닿으면 수동 확인 필요)"
        timestamptz cancel_follow_up_next_attempt_at "다음 자동 재시도 시각 (실패마다 간격을 늘림)"
        timestamptz cancel_follow_up_manual_at "수동 확인 필요로 표시한 시각 (있으면 스케줄러 대상 제외)"
        varchar cancel_follow_up_manual_reason "수동 확인 필요 이유 (RETRY_LIMIT_EXCEEDED, RESTORE_NOT_APPLICABLE, REFUND_NOT_REFUNDABLE 등)"
        varchar cancel_reason "취소 사유"
        varchar fail_reason "실패 사유 (결제 실패, 재고 부족 등 / 실제 주문 목록에서는 제외)"
        timestamptz ordered_at "주문 시각"
        timestamptz paid_at "결제 시각"
        timestamptz canceled_at "취소 시각"
        timestamptz completed_at "완료 시각"
        timestamptz updated_at "고친 시각"
    }

    order_items {
        bigint id PK "주문 항목 ID"
        bigint order_id FK "주문 ID"
        bigint menu_id "메뉴 ID (FK 없음)"
        varchar menu_name "메뉴 이름 (복사)"
        int unit_price "단가 (복사)"
        int quantity "수량"
        int line_amount "항목 금액"
    }

    order_item_options {
        bigint id PK "주문 옵션 ID"
        bigint order_item_id FK "주문 항목 ID"
        bigint option_id "옵션 ID (FK 없음)"
        varchar option_name "옵션 이름 (복사)"
        int extra_price "추가 금액 (복사)"
    }

    order_status_histories {
        bigint id PK "이력 ID"
        bigint order_id FK "주문 ID"
        varchar from_status "이전 상태"
        varchar to_status "바뀐 상태"
        varchar reason "사유"
        timestamptz changed_at "바뀐 시각"
    }

    store_operations {
        bigint id PK "매장 운영 ID (단일 매장이라 1만 허용, CHECK)"
        boolean is_open "영업 여부 (초기값 false)"
        boolean accepting_orders "주문 접수 여부 (초기값 false)"
        timestamptz updated_at "고친 시각"
    }

    order_no_counters {
        date order_date PK "주문 날짜"
        int last_seq "그날 마지막으로 발급한 순번 (0보다 큼)"
    }
```

주문 표의 제약·인덱스(Flyway V1~V6 기준): `orders.status`는 위 7개 값만 허용하고(CHECK), `outbox_events.status`는 PENDING·SENT만 허용합니다(CHECK). 금액·수량은 0 이상(수량은 1 이상)이어야 합니다. 도식에 없는 인덱스로 `orders (user_id, ordered_at DESC)`, `orders (status)`, 항목·옵션·상태 이력의 주문 FK 열, 미발송 outbox용 부분 인덱스(`status = 'PENDING'`)를 두었습니다. V4·V5에서는 취소 후속 처리 대상을 찾는 인덱스(`idx_orders_cancel_requested`, `idx_orders_cancel_follow_up`, `idx_orders_cancel_follow_up_manual`)를 추가했습니다. V6(PR #170)에서 `orders (ordered_at DESC, id DESC)` 인덱스(`idx_orders_ordered_at`)를 추가했습니다. 사용자 조건 없이 기간으로 거르고 최신순으로 보는 관리자 주문 목록(OR-08)용이며, 기존 `orders (user_id, ordered_at DESC)`로는 대신할 수 없습니다. 일반 `CREATE INDEX`라 생성 중 `orders` 쓰기가 대기할 수 있어, 주문 데이터가 쌓인 환경에 적용하기 전에 건수와 적용 시점을 DB 담당과 확인합니다.

### 3-5. 결제 (payment\_svc)

모의 결제 요청·결과, 취소·환불. 밖에 열리지 않고 order만 호출합니다. 주문당 결제 기록은 최대 1건이라 order\_id에 UNIQUE를 둡니다. 같은 요청이 두 번 와도 한 번만 처리되도록 `idempotency_key`를 둡니다.

```mermaid
erDiagram
    payments ||--o{ payment_refunds : "환불"

    payments {
        bigint id PK "결제 ID"
        bigint order_id UK "주문 ID (FK 없음, 주문당 결제 1건)"
        varchar idempotency_key UK "중복 결제 방지 키"
        int amount "결제 금액(원)"
        varchar method "결제 수단 (MOCK_CARD 등)"
        varchar status "REQUESTED APPROVED FAILED CANCELED REFUNDED"
        varchar mock_tx_id "모의 승인번호"
        varchar fail_reason "실패 사유"
        timestamptz requested_at "요청 시각"
        timestamptz approved_at "승인 시각"
        timestamptz canceled_at "취소 시각"
    }

    payment_refunds {
        bigint id PK "환불 ID"
        bigint payment_id FK "결제 ID"
        int amount "환불 금액(원)"
        varchar reason "환불 사유 (조리 대기 중 고객 취소 등)"
        varchar status "REQUESTED COMPLETED FAILED"
        timestamptz requested_at "요청 시각"
        timestamptz completed_at "완료 시각"
    }
```

### 3-6. 조리 (cooking\_svc)

홈 화면의 현재 혼잡도·대기 주문수·예상 대기 시간은 `cooking_tickets`를 DB에서 직접 조회·계산합니다. Redis 캐시는 사용하지 않습니다. `congestion_snapshots`은 원본의 이력용 선택 표이며 **Flyway에 없고 실제 미생성**입니다. 아래 도식에는 역사적 제안으로 함께 표시합니다. 조리 대기열은 RabbitMQ OrderConfirmed 이벤트로 등록하고 조리가 끝나면 CookingCompleted 이벤트로 Order에 알리며, 조리 순서(FIFO)는 Cooking DB에 실제 등록된 순서를 기준으로 합니다.

**대기열 등록 및 조리 완료 처리**

Cooking Service는 `OrderConfirmed` 이벤트를 수신하면 `cooking_tickets`과 `cooking_ticket_items`을 생성하고, 상태를 `WAITING`으로 설정합니다. 이때 `queued_at`에 실제 등록 시각을 기록하며, `order_id`의 UNIQUE 제약과 `processed_events`를 통해 중복 등록을 방지합니다.

조리가 시작되면 상태를 `COOKING`으로 변경하고 `started_at`을 기록합니다. 조리 완료 시에는 상태를 `DONE`으로 변경하고 `completed_at`을 기록한 뒤, `CookingCompleted` 이벤트를 발행합니다.

```mermaid
erDiagram
    cooking_tickets ||--|{ cooking_ticket_items : "조리 항목"

    cooking_tickets {
        bigint id PK "조리 전표 ID"
        bigint order_id UK "주문 ID (FK 없음)"
        varchar order_no "주문번호 (복사, 화면 표시)"
        varchar status "WAITING COOKING DONE CANCELED"
        int estimated_cook_sec "예상 조리 시간 합(초)"
        timestamptz queued_at "Cooking DB 실제 등록 시각 (FIFO 순서 기준)"
        timestamptz started_at "조리 시작 시각"
        timestamptz completed_at "조리 완료 시각"
        timestamptz canceled_at "취소 시각"
    }

    cooking_ticket_items {
        bigint id PK "조리 항목 ID"
        bigint ticket_id FK "조리 전표 ID"
        bigint menu_id "메뉴 ID (FK 없음)"
        varchar menu_name "메뉴 이름 (복사)"
        varchar option_summary "옵션 요약 (예: 세트)"
        int quantity "수량"
        int cook_time_sec "1개 조리 시간 (복사)"
    }

    congestion_snapshots {
        bigint id PK "기록 ID"
        int waiting_count "대기 주문수"
        int cooking_count "조리 중 주문수"
        int expected_wait_sec "예상 대기 시간(초)"
        varchar level "NORMAL/CROWDED"
        timestamptz captured_at "기록 시각"
    }

    congestion_thresholds {
    bigint id PK
    int busy_wait_sec        "이 값 이상이면 혼잡 (예상 대기 시간, 초)"
    timestamptz updated_at   "고친 시각"
}
```

### 3-7. 재고 (inventory\_svc)

재고 임시확보(기본 5분·테스트 10초, STOCK\_HOLD\_TTL) → 확정(차감) → 해제/복원. 품절 여부는 Inventory가 판단하고 Frontend·Order가 API로 조회합니다. 품절·재입고 이벤트는 구현 범위에서 제외합니다. 임시 확보·확정·해제에는 임시 orderId를 쓰고, menu\_id는 NULL 허용·UNIQUE로 두어 관리자가 메뉴와 명시적으로 연결합니다. 재고·확보 상태와 expires\_at은 DB에 저장합니다. 현재 Redis 런타임 사용은 없으며 DB 기준 스케줄러(기본 5초 간격)가 만료 처리합니다.

```mermaid
erDiagram
    inventories ||--o{ inventory_histories : "변동 이력"
    inventory_reservations ||--|{ inventory_reservation_items : "확보 항목"

    inventories {
        bigint id PK "재고 ID"
        bigint menu_id UK "메뉴 ID (FK 없음, NULL 허용, 관리자가 연결)"
        int stock_qty "실제 재고"
        int reserved_qty "임시 확보 수량 합"
        int low_stock_threshold "재고 부족 기준"
        bigint version "예약된 버전 컬럼, 실제 비관적 잠금"
        timestamptz deleted_at "V2 논리 삭제 시각, NULL이면 활성"
        timestamptz updated_at "고친 시각"
    }

    inventory_reservations {
        bigint id PK "임시 확보 ID"
        bigint order_id UK "임시 주문 ID (FK 없음)"
        varchar status "RESERVED CONFIRMED RELEASED EXPIRED RESTORED"
        timestamptz expires_at "만료 시각 (생성 후 5분)"
        timestamptz created_at "만든 시각"
        timestamptz updated_at "고친 시각"
    }

    inventory_reservation_items {
        bigint id PK "확보 항목 ID"
        bigint reservation_id FK "임시 확보 ID"
        bigint menu_id "메뉴 ID (FK 없음)"
        int quantity "수량"
    }

    inventory_histories {
        bigint id PK "이력 ID"
        bigint inventory_id FK "재고 ID"
        bigint order_id "주문 ID (FK 없음, 입고·조정이면 비움)"
        varchar type "RESERVE CONFIRM RELEASE RESTORE RESTOCK ADJUST"
        int quantity "변동 수량"
        int before_qty "변동 전"
        int after_qty "변동 후"
        timestamptz created_at "기록 시각"
    }
```

### 3-8. 이벤트용 표 (Order·Cooking 공통)

<details>
<summary>수정 전</summary>

메시지가 중복으로 와도 한 번만 처리하기 위한 표입니다. RabbitMQ는 OrderConfirmed(Order → Cooking, 조리 대기열 등록)와 CookingCompleted(Cooking → Order, 주문 완료 반영) 두 이벤트에만 씁니다. 메뉴 변경·품절 이벤트는 현재 구현하지 않으며, Order DB와 Cooking DB가 각각 `outbox_events와` `processed_events`를 자기 DB에 둡니다.

</details>

이벤트를 잃어버리거나 두 번 처리하지 않기 위한 표입니다. RabbitMQ는 OrderConfirmed(Order → Cooking, 조리 대기열 등록)와 CookingCompleted(Cooking → Order, 주문 완료 반영) 두 이벤트에만 씁니다. 메뉴 변경·품절 이벤트는 현재 구현하지 않으며, Order DB와 Cooking DB가 각각 `outbox_events`와 `processed_events`를 자기 DB에 둡니다.

- `outbox_events` (유실 방지): 보내는 쪽은 업무 데이터와 이벤트를 같은 트랜잭션으로 저장한 뒤 RabbitMQ로 발행합니다.
- `processed_events` (중복 방지): 받는 쪽은 한 트랜잭션 안에서 ① `processed_events`에 eventId 저장 → ② 업무 처리(전표 생성 / 주문 완료) → ③ 커밋 후 RabbitMQ에 ack 순서로 처리합니다. ①에서 이미 있는 eventId면 업무 처리 없이 ack만 합니다.
- 두 번째 안전장치: `cooking_tickets.order_id` UNIQUE로 같은 주문의 전표가 두 번 생기지 않습니다.

```mermaid
erDiagram
    outbox_events {
        bigint id PK "이벤트 ID"
        uuid event_id UK "이벤트 식별자 (UUID, 중복 방지)"
        varchar event_type "OrderConfirmed CookingCompleted"
        jsonb payload "내용 (주문 식별자, 항목 스냅샷, 조리 시간·완료 시각 등)"
        varchar status "PENDING SENT"
        timestamptz created_at "만든 시각"
        timestamptz sent_at "보낸 시각"
    }

    processed_events {
        uuid event_id PK "이벤트 ID (UUID)"
        timestamptz processed_at "처리 시각"
    }
```

## 4. 왜 이렇게 설계했나요?

### 전체 원칙

| 설계                                             | 이유                                                                                       |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| 서비스마다 독립 DB를 둠(dev 6개·prod 6개)        | MSA 원칙: 각 서비스는 **자기 데이터만** 갖고, 다른 서비스 DB는 직접 읽거나 고치지 않습니다 |
| 서비스끼리는 FK 없이 **ID만 저장** (그림의 점선) | DB가 다르면 FK를 걸 수 없습니다. 필요한 정보는 API나 이벤트로 주고받습니다                 |
| 매장 범위                                        | 현재 단일 매장. 모든 테이블에 store\_id를 일괄 추가하지 않음                               |
| 관리자 기능                                      | 별도 admin 서비스 없이 업무 소유 서비스의 관리자 API로 제공. 시스템 관측은 Grafana 사용    |

### 주문과 재고의 책임 분리

| 설계                                                                                    | 이유                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inventories`에 `stock_qty`(실제 재고)와 `reserved_qty`(결제 중 잡아 둔 수량)를 따로 둠 | 남은 재고 = `stock_qty - reserved_qty`. 결제 진입 시 `reserved_qty`를 올리고, 결제 성공 시 둘 다 내리고, 만료되면 `reserved_qty`만 내립니다. 둘 다 0 미만이 될 수 없게(CHECK) 해서 **초과 판매를 막습니다**                                                                                                                                                                                                    |
| `inventory_reservations `(결제 전 재고 확보)                                            | 임시 주문의 orderId로 재고를 먼저 잡아 두고(RESERVED), 결제·재고 확정 시 CONFIRMED, 실패하거나 expires\_at이 지나면 RELEASED·EXPIRED로 돌려주기 위해서입니다                                                                                                                                                                                                                                                   |
| `idempotency_key` (UK)                                                                  | 결제 버튼을 두 번 눌러도 결제·차감이 **한 번만** 되게 합니다                                                                                                                                                                                                                                                                                                                                                   |
| `임시 Order 먼저 생성 (별도 checkout 표 없음)`                                          | 결제 전에 orderId를 발급하고 메뉴 검증·재고 확보 후 결제합니다. 확정되지 않은 임시 주문은 남기되 주문 목록에서 제외하고, 실패 확정 후 재시도는 새 임시 주문, 결과 불명은 동일 주문으로 복구합니다                                                                                                                                                                                                              |
| 주문 항목의 스냅샷                                                                      | 메뉴 이름·가격은 주문 시점 값을 복사해 둡니다(메뉴가 바뀌어도 지난 주문이 변하지 않도록). 조리 시간은 Order DB에 저장하지 않습니다. 결제 직전에 Menu(MI-01)에서 받아 `OrderConfirmed` 이벤트에 담아 Cooking에 전달합니다(2026-11-18 Order 담당 결정)                                                                                                                                                           |
| `hold_id`·`hold_expires_at`·`payment_id`·`payment_requested_at` (orders)                | 결제 후 재고를 확정(Inventory)하고 필요하면 환불(Payment)하려면 두 서비스의 ID가 필요합니다. 다른 서비스 DB의 ID라 FK 없이 저장하고, 확보 만료 시각으로 결제 가능 여부를 먼저 확인합니다. 결제 요청 시각은 결제 결과를 모른 채 재시도할 때 "결제가 됐을 수 있음"을 알기 위한 표시입니다. `pay_lock_until`은 같은 주문을 두 요청이 동시에 처리해 한쪽은 확정하고 다른 쪽은 환불하는 모순을 막는 처리 독점입니다 |
| `order_no_counters`                                                                     | 주문번호 `yyMMdd-0001`을 날짜별로 순서대로 발급하기 위한 표입니다. 날짜(PK)마다 마지막 순번 한 줄만 두고, 발급할 때 올려서 같은 번호가 두 번 나오지 않게 합니다                                                                                                                                                                                                                                                |
| 주문 표의 CHECK·인덱스                                                                  | 상태값 오타나 잘못된 금액이 저장되지 않게 CHECK를 두었고, 내 주문 목록(`user_id`, `ordered_at` 내림차순)·상태별 조회·미발송 이벤트 조회가 느려지지 않도록 인덱스를 추가했습니다                                                                                                                                                                                                                                |
| `order_no (UK)`                                                                         | 고객·관리자 화면에 같은 주문번호가 두 번 나오지 않게 합니다. 결제·재고 확정 후에만 발급하고, 임시 주문은 NULL입니다                                                                                                                                                                                                                                                                                            |
| `store_operations`                                                                      | 관리자가 OR-06·OR-07로 조회·변경하는 영업(is\_open)·주문 접수(accepting\_orders) 상태입니다. Cooking 장애에 따른 주문 차단은 이 설정과 별개로 적용합니다                                                                                                                                                                                                                                                       |

### 이벤트를 안전하게 주고받기

| 설계                               | 이유                                                                                                                                                                                                                                                       |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `outbox_events` (보낼 이벤트)      | "주문 저장”과 “이벤트 보내기”를 같은 DB 저장으로 묶습니다. 저장은 됐는데 이벤트가 안 나가는 일을 막는 방법(아웃박스 패턴)입니다. event\_id(UUID, UNIQUE)로 이벤트를 구분하며 OrderConfirmed·CookingCompleted에 씁니다. Order DB와 Cooking DB에 각각 둡니다 |
| `processed_events` (처리한 이벤트) | 같은 이벤트가 두 번 도착해도 한 번만 처리하도록 받은 이벤트 ID(UUID, PK)를 적어 둡니다. Order DB와 Cooking DB에 각각 둡니다                                                                                                                                |

### 조리 (cooking\_svc)

| 설계                                                                    | 이유                                                                                                                                               |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cooking DB에 실제 등록된 순서 = FIFO 순서                               | 먼저 등록된 주문부터 조리합니다                                                                                                                    |
| 매장마다 `COOKING` 상태는 최대 1건                                      | 확정 업무 규칙입니다. 현재 Cooking PR의 V1에는 이를 강제하는 부분 UNIQUE 제약이 없고 자동 조리 진행도 후속 작업이므로 DB 보장 완료로 보지 않습니다 |
| 전표 행 잠금                                                            | CI-03 최신 합의·PR #62는 version 컬럼 대신 PESSIMISTIC_WRITE로 상태를 재확인합니다. 자동 조리 시작도 같은 잠금 방식에 참여해야 합니다              |
| 조리 상태와 시각(`queued_at`, `started_at`, `completed_at`)을 DB에 저장 | 파드가 재시작돼도 조리 상태가 사라지지 않습니다                                                                                                    |

### 혼잡도(Cooking 소속) · 회원(Auth)

| 설계                                      | 이유                                                                                                                              |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `congestion_thresholds`                   | 매장 관리자가 정하는 NORMAL/CROWDED 2단계 혼잡도 기준값                                                                           |
| `congestion_snapshots`                    | 원본의 이력 저장 제안이며 현재 미생성·미기록입니다                                                                                |
| `users.role 2종 (CUSTOMER · STORE_ADMIN)` | 고객과 매장 관리자를 한 표에서 관리하고, 역할로 권한을 나눕니다. 시스템 운영자는 Auth 권한으로 관리하지 않고 Grafana로 분리합니다 |
| `password_hash`                           | 비밀번호는 원문이 아니라 해시로만 저장합니다                                                                                      |
| 소셜 로그인                               | 범위·추가 테이블은 추후 검토. 현재 구현 기준은 위 Auth ERD                                                                        |

### 최신 계약과 Flyway 비교 (2026-12-01, 이전 11/17~20 확인 포함)

아래는 기존 설계와 병합된 Flyway의 비교이며 위 도식은 현행 컬럼을 보완했습니다. 선택 표·원본의 과거 결정은 별도 표시합니다. SQL 존재·환경 적용·기능 실증은 구분하며 Flyway 파일은 수정하지 않았습니다.

| 대상                             | 확인된 설계·동시성 정책                                                                      | 병합 구현과 최종 대조                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Order 확보 정보                  | orderId로 확보하고 holdId로 확정·해제                                                        | [PR #29](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/29)의 V2(2026-11-18 main 병합)에 orders.hold_id, hold_expires_at 추가. **도식에 반영함(2026-11-18).** Inventory의 확정·해제 요청·응답은 2026-11-16 담당자(남규리)와 합의                                                                                                                                                                                                                                                               |
| Order 결제·주문번호              | 결제·재고 확정 후 orderNo 발급                                                               | [PR #46](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/46)의 V3(main 병합, 2026-11-18)에 orders.payment_id·payment_requested_at·pay_lock_until·pay_lock_token와 order_no_counters(order_date PK, last_seq > 0) 추가. **도식에 반영함(2026-11-18).** 취소 후속 처리용 컬럼(`cancel_requested_at`·`stock_restored_at`·`refunded_at`, V4)은 아래 "Order 취소 후속 처리" 행을 참고                                                                                                                |
| Order 취소 후속 처리             | 취소 확정 후 재고 복원·환불, 중복 처리 방지                                                  | [PR #61](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/61)의 V4(main 병합, 2026-11-19)에 orders.cancel_requested_at·stock_restored_at·refunded_at와, 취소 후속 처리가 남은 주문·응답을 모른 취소 요청을 찾는 부분 인덱스 2개 추가. **도식에 반영함(2026-11-19).** 복원·환불이 끝나지 않은 주문은 두 시각 중 NULL인 단계가 재시도 대상                                                                                                                                                         |
| Order 취소 후속 처리 재시도 상한 | 영구 실패·장기 장애 시 무한 재시도 방지, 수동 확인 표시                                      | [PR #135](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/135)의 V5(main 병합, 2026-11-19)에 orders.cancel_follow_up_attempts(NOT NULL, 기본 0)·cancel_follow_up_next_attempt_at·cancel_follow_up_manual_at·cancel_follow_up_manual_reason와, 수동 확인 주문을 세고 찾는 부분 인덱스 추가. **도식에 반영함(2026-11-19).** NULL 허용·기본값 컬럼 추가라 기존 데이터에 영향이 없고(Inventory·DB 담당 남규리 확인), 수동 확인 주문 수는 지표 `order_cancel_follow_up_manual_required`로 노출됩니다 |
| Order 관리자 주문 조회           | 기간 검색·최신순 목록(OR-08)                                                                 | [PR #170](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/170)의 V6(main 병합, 2026-11-20)에 인덱스 `idx_orders_ordered_at (ordered_at DESC, id DESC)` 하나만 추가. 컬럼·제약·데이터 변경이 없어 **도식 변경 없음**(인덱스는 도식에 표시하지 않고 3-4 설명에 적음). DB 담당(남규리)이 정렬 조건과 컬럼·방향 일치를 확인했고, dev DB(`order_dev`)에는 2026-11-20에 적용했습니다. 일반 `CREATE INDEX`의 쓰기 대기 가능성 때문에 prod 적용 전 건수·시점 확인이 필요합니다                          |
| Order 상태                       | CREATED, PAID, WAITING, COOKING, COMPLETED, CANCELED, FAILED                                 | Order PR의 CHECK와 enum은 도식과 일치. 현재 이벤트 처리는 PAID→COMPLETED이며 WAITING·COOKING 반영 방식은 미확정                                                                                                                                                                                                                                                                                                                                                                                             |
| Cooking 상태·관계                | WAITING→COOKING→DONE, WAITING→CANCELED. order_id UNIQUE, 전표-항목 FK                        | [PR #62](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/62)의 V1에 상태 CHECK, quantity > 0, cook_time_sec·estimated_cook_sec >= 0, (status, queued_at, id) INDEX 존재. CI-03은 행 잠금으로 취소 경합 제어                                                                                                                                                                                                                                                                                     |
| Cooking 혼잡도                   | congestion_thresholds로 기준값 관리                                                          | V1에는 id, busy_wait_sec(>0), updated_at 존재. 도식의 선택 이력 표 congestion_snapshots는 PR에서 제외. 확정된 필수 표 누락으로 간주하지 않음                                                                                                                                                                                                                                                                                                                                                                |
| Inventory                        | inventories.menu_id NULL 허용·UNIQUE, 확보 상태 RESERVED/CONFIRMED/RELEASED/EXPIRED/RESTORED | **main 병합(PR #70 초기 구성, PR #115 내부 API II-01~04·만료 스케줄러):** [PR #70](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/70)의 V1에서 아래 네 테이블·주요 제약을 확인. RESTORED는 V1 실제 값이며 위 도식에 보완. 마이그레이션 존재가 Order와 함께 띄운 실제 연동 확인을 의미하지 않음(Dev 연동은 #411·#457에서 확인)                                                                                                                                                                  |
| 이벤트 이력                      | 업무 변경·Outbox 저장, processed_events.event_id UUID PK로 중복 방지                         | Order·Cooking PR에 event_id UNIQUE Outbox와 Processed Event 존재. 수신은 이력 삽입과 업무 반영을 같은 트랜잭션에서 처리. [이벤트 계약](../events/notion-draft.md) 참조                                                                                                                                                                                                                                                                                                                                      |

#### Inventory V1 확인 — PR #70

확인 대상: [V1__create_inventory_tables.sql, `df7ba02`](https://github.com/ktcloud-cloudnative-2026/team02-5xx/blob/df7ba02024d6df8d7a716adbddf602a904619c61/services/inventory-service/src/main/resources/db/migration/V1__create_inventory_tables.sql). **main 병합(PR #70)** 이며, 당시 DB 적용은 미확인이었습니다. 현재 Dev 동작은 [CT-03](../integration-test/inventory-ct03.md), Prod 합의 범위는 [Menu·Frontend](../integration-test/menu-frontend.md)를 따릅니다.

| 테이블                      | V1의 주요 제약조건·인덱스                                                                                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| inventories                 | id PK, menu_id NULL 허용·UNIQUE. stock_qty·reserved_qty·low_stock_threshold >= 0, reserved_qty <= stock_qty CHECK. version NOT NULL DEFAULT 0은 컬럼 정의이며 낙관적 잠금 구현 완료를 뜻하지 않음 |
| inventory_reservations      | id PK, order_id NOT NULL UNIQUE. status CHECK: RESERVED/CONFIRMED/RELEASED/EXPIRED/**RESTORED**. expires_at NOT NULL, (status, expires_at) INDEX                                                  |
| inventory_reservation_items | id PK, reservation_id → inventory_reservations.id FK, quantity > 0 CHECK, (reservation_id, menu_id) UNIQUE                                                                                        |
| inventory_histories         | id PK, inventory_id → inventories.id FK, type CHECK: RESERVE/CONFIRM/RELEASE/RESTORE/RESTOCK/ADJUST, (inventory_id, created_at) INDEX                                                             |

다른 서비스의 menu_id·order_id에는 FK를 만들지 않습니다. RESTORED는 V1 실제 상태이며 위 도식에 반영했습니다. V2 nullable deleted_at·삭제 시 연결 해제/조회 제외도 함께 확인합니다. Dev 정상·중복 복원은 [CT-03](../integration-test/inventory-ct03.md)에 PASS로 기록됐습니다.

출처: [Notion ERD](https://app.notion.com/p/4102f07e947880fb87eac2ab3ffc68a2), 위 PR의 Flyway·엔티티·서비스 코드. 원본 제안과 실제 스키마·기능 동작은 구분합니다. 문서 보완은 새로운 DB/서비스 계약 변경이 아닙니다.

### 최종 스키마 보완 및 기능 한계

| 대상                    | 실제 제약·기본값·인덱스·기능                                                                                                                                                                                                                               |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth V1                 | users.email UNIQUE·역할/상태 CHECK. user_agreements(user_id,type,version) UNIQUE·type CHECK, 사용자 소유 표 users FK                                                                                                                                       |
| Auth V2                 | token_hash VARCHAR(64) UNIQUE·소문자 SHA-256 CHECK, expires_at>created_at. (user_id,session_id) INDEX·session_id의 revoked=false 부분 UNIQUE. session_id·remember_me NOT NULL                                                                              |
| Menu V1                 | categories→menus→menu_options 내부 FK·category_id/menu_id 인덱스. 가격·시간 비음수 CHECK·status CHECK. is_default=false·active=true. 이름 유일·단일 기본 옵션 제약 없음                                                                                    |
| Inventory V1·V2         | 재고 비음수·reserved_qty<=stock_qty·threshold 비음수 CHECK·nullable menu_id UNIQUE. 예약 order_id UNIQUE·5개 상태 CHECK·(status,expires_at) INDEX. 항목 (reservation_id,menu_id) UNIQUE·quantity>0. V2 deleted_at 추가. 실제 동시성은 행 잠금·메뉴 ID 순서 |
| Inventory 이력          | inventory_histories 표·FK·type CHECK·(inventory_id,created_at) INDEX 존재. **기록 코드·조회 API 없음**, CT-03 I-17에서 0행·#461 후속. ECS 상태 로그는 DB 감사 이력이 아님                                                                                  |
| Cooking V1~3            | 전표 order_id UNIQUE·status/비음수 CHECK·(status,queued_at,id) INDEX. V2 COOKING 1행 부분 UNIQUE. V3 queued_at DEFAULT clock_timestamp(). busy_wait_sec>0 CHECK, 기준 변경 API/UI 없음                                                                     |
| Payment V1              | payments.order_id/idempotency_key UNIQUE·금액>0/상태 CHECK, payment_refunds.payment_id FK·금액>0/상태 CHECK·payment_id의 COMPLETED 부분 UNIQUE. reason은 현재 CUSTOMER_CANCEL(#150)                                                                        |
| Order V1~6              | 3-4 도식·V1~V6 설명 참조. nullable order_no UNIQUE·pay_lock_token·후속 재시도 컬럼/부분 INDEX·날짜별 카운터·관리자 V6 INDEX                                                                                                                                |
| Order·Cooking 이벤트 표 | 각 DB outbox_events.event_id UNIQUE·payload JSONB·PENDING/SENT CHECK·created_at의 PENDING 부분 INDEX, processed_events.event_id UUID PK. 같은 이름의 별도 소유 표                                                                                          |
| 상태·시각               | Order WAITING/COOKING enum 존재가 실제 중간 상태 저장을 뜻하지 않음. 화면은 CI-02 별도 조회. SQL 시각형 TIMESTAMPTZ, #415 R-01의 DB 표시9시간 차이 원인 미확인                                                                                             |

12/1 Notion 원본 재조회에서 Auth session_id/remember_me·Inventory deleted_at/RESTORED·Order hold_id/pay_lock_token/취소 후속 컬럼/번호 카운터/V6 인덱스가 반영되지 않은 것을 확인했다. 원본의 Redis 캐시·타이머 보조 설명도 현행 DB 기반 구현과 다르며 대체 합의 근거는 미확인이다. #121은 Order API·ERD·이벤트 및 외부 도식의 담당 완료 범위·링크 확인 대상이며 다른 서비스의 원본 동기화 완료를 뜻하지 않는다.

15개 SQL 대조이며 SQL 실행·마이그레이션 작성·DB 변경은 하지 않는다. 선택 표·미구현 기능을 물리 스키마에서 삭제하지 않는다. Notion 원본과 과거 수정 기록은 보존하며 #121 완료는 별도 확인한다.

## 5. 함께 정할 것

- [x] 확보 유효시간: 기본 5분·테스트 10초, ConfigMap STOCK\_HOLD\_TTL(11/12 확정)
- [ ] 관리자 작업 기록(SHOULD 4: 누가 언제 접수 중지·재고 수정을 했는지)을 남길 표가 아직 없음
- [ ] 소셜 로그인을 MUST로 할지 (외부 앱 등록 필요)
- [ ] 화면 예시의 인기 메뉴·선호도는 이 ERD에 없음. 넣을지 뺄지

## 6. 고치는 방법

아래는 Notion 원본의 역사적 절차입니다. 현재 Git 문서 수정은 브랜치 → PR이며 DBML 등록 완료를 뜻하지 않습니다.

- **지금(초안)**: 이 페이지의 코드 블록을 직접 수정하고, 바꾼 이유를 아래에 한 줄 남겨 주세요
- **확정 후**: 원본 DBML을 GitHub `docs/erd.dbml`로 올리고, 그다음부터는 브랜치 → PR로 수정합니다

### 수정 기록

| 날짜       | 누가             | 무엇을                                                                                                                                                                                                                                                                          | 왜                                                                                         |
| ---------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 2026-11-12 | 김민규           | 장바구니 3표 제거, 임시 Order(order\_no NULL 허용)·store\_operation 추가, Menu status ON\_SALE/PAUSED/HIDDEN, role CUSTOMER/STORE\_ADMIN, payment.order\_id UK, inventory.menu\_id NULL 허용·UK, outbox/processed\_event UUID(event\_id)                                        | 11/11 팀 회의록 결정사항 반영                                                              |
| 2026-11-12 | 김민규           | 3-6 조리<br>congestion\_threshold 테이블 추가<br>congestion\_snapshot 테이블 수정                                                                                                                                                                                               | 혼잡도 계산 시 기준값 추가를 위해                                                          |
| 2026-11-12 | 남규리           | 3-8 설명 보완 (outbox·processed 역할, 중복 처리 순서)                                                                                                                                                                                                                           | 11/11 회의 결정 반영, 이벤트 중복 처리 방지                                                |
| 2026-11-12 | 이태훈           | 3-4, 3-6 설명 보완<br>(대기열 등록 및 조리 완료 상태 연동)<br>                                                                                                                                                                                                                  | 11/12 팀 회의록 반영<br>주문 확정 후 대기열 등록 및 조리 완료 후 주문상태 반영 절차 명확화 |
| 2026-11-18 | 김민규           | 3-4 주문: `orders`에 `hold_id`·`hold_expires_at`·`payment_id` 추가, `order_no_counters` 표 추가, `store_operations` 단일 행(id=1)·초기값 설명, CHECK·인덱스 설명, OR-07/08을 OR-06/07로 정정<br>4항: 조리 시간 저장 문장 정리(Order는 저장하지 않음)와 위 항목의 설계 이유 추가 | Order 서비스 Flyway V1~V3 구현(PR #28·#29·#46)과 ERD를 맞추기 위해                         |
| 2026-11-19 | 김민규           | 3-4 주문: `orders`에 `cancel_requested_at`·`stock_restored_at`·`refunded_at`(V4) 추가, "최신 계약과 Flyway 비교" 표와 구현 기준(main `df38c7f`) 갱신                                                                                                                            | Order 취소 API(PR #61)와 V4가 main에 병합되어 도식·설명을 맞춤                             |
| 2026-11-19 | 김민규           | 3-4 주문: `orders`에 취소 후속 처리 재시도 컬럼 4개(`cancel_follow_up_attempts`·`cancel_follow_up_next_attempt_at`·`cancel_follow_up_manual_at`·`cancel_follow_up_manual_reason`, V5) 추가, "최신 계약과 Flyway 비교" 표와 구현 기준(main `6167671`) 갱신                       | 재시도 상한 구현(PR #135)이 main에 병합되어 도식·설명을 맞춤                               |
| 2026-11-20 | 김민규           | 3-4 주문: V6 인덱스(`idx_orders_ordered_at`) 설명, "최신 계약과 Flyway 비교" 표와 구현 기준(main `b57c266`) 갱신                                                                                                                                                                | 관리자 주문 조회(PR #170)가 main에 병합되어 문서를 맞춤                                    |
| 2026-12-01 | #193 문서 최신화 | Auth V2·Inventory V2/RESTORED·15개 SQL 제약·Redis/이력 한계·검증 참조 보완                                                                                                                                                                                                      | 기존 코드·명세 정합성, DB 변경 없음                                                        |

## 이벤트 저장·중복 방지 흐름

```mermaid
sequenceDiagram
  participant S as 발신 서비스
  participant SD as 발신 DB
  participant Q as RabbitMQ
  participant T as 수신 서비스
  participant TD as 수신 DB
  S->>SD: 업무 데이터·Outbox를 같은 트랜잭션에 저장
  S->>Q: Outbox 이벤트 발행
  Q->>T: 이벤트 전달
  T->>TD: eventId 처리 이력 확인·저장
  alt 처음 처리하는 이벤트
    T->>TD: 같은 트랜잭션에서 업무 반영·커밋
    T-->>Q: 커밋 후 ack
  else 이미 처리한 이벤트
    T-->>Q: 업무 재처리 없이 ack
  end
```

OrderConfirmed의 발신자는 Order·수신자는 Cooking이며, CookingCompleted는 반대 방향입니다. outbox\_events와 processed\_events는 두 서비스가 각각 자기 DB에 둡니다. 최신 합의된 발행 확인·수신 재시도·DLQ 계약은 [이벤트 명세](../events/notion-draft.md)를 따릅니다. Outbox 영구 실패 복구·DLQ 재처리 등 아직 합의되지 않은 운영 절차는 미확정으로 유지합니다.
