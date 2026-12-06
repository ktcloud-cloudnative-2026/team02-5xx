# ERD

[← README](../../README.md)

공통 규칙은 [CLAUDE.md](../../CLAUDE.md#3-db-규칙)를 따른다. Auth·Menu·Inventory·Order·Payment·Cooking은 Dev 6개·Prod 6개 독립 DB를 갖고 다른 서비스 DB에 직접 접근하지 않는다. 서비스 간 ID는 FK 없이 저장하며 서비스 내부 FK와 구분한다.

## 현행 스키마와 적용 상태

[현행 ERD](notion-draft.md)는 main `b14b0fc91842d406fe1a684a06d706c948aa7e27`의 Flyway **15개**와 대조한 설명·도식이다. 실제 SQL·엔티티가 구현 기준이며 역사적 선택 표·미구현 기능은 별도 표시한다.

| 서비스    | Flyway | 주요 확인                                                           |
| --------- | ------ | ------------------------------------------------------------------- |
| Auth      | V1~V2  | 사용자·동의, Refresh 해시·세션·remember_me·활성 세션 부분 UNIQUE    |
| Menu      | V1     | 카테고리·메뉴·옵션·상태/비음수 제약                                 |
| Inventory | V1~V2  | 재고·예약·RESTORED·deleted_at·이력 표 존재와 기록 미구현            |
| Order     | V1~V6  | 임시 주문·확보·결제 독점·취소 후속·번호 카운터·관리자 검색 인덱스   |
| Payment   | V1     | 주문/키 UNIQUE·완료 환불 부분 UNIQUE·사유 기록 한계                 |
| Cooking   | V1~V3  | 전표·단일 조리 부분 UNIQUE·queued_at DB 시각·Outbox/Processed Event |

DB 구조 변경은 Flyway만 사용한다. Seed DML은 별도 승인된 데이터 작업으로, [Menu Prod Seed 안내](../../services/menu-service/scripts/prod/README.md)와 [실행/검증 기록](../integration-test/menu-frontend.md)을 따른다. 명세 작성·SQL 존재·마이그레이션 실제 적용·서비스 통합 PASS를 구분한다.

## Notion 설계 초안

- [원본 보존 및 현행 보완](notion-draft.md): 원본 링크·수정 이력·설계 이유와 실제 제약을 함께 관리한다.
- [옛 ERD 보관본](archive/notion-legacy.md): 과거 자료이며 현재 구현 기준이 아니다.
- Mermaid 원문·관련 DB 도구 링크는 보존한다. 새로운 DBML 원본·테이블·마이그레이션을 임의 생성하지 않는다.
- Notion 동기화는 [#121](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/121) 담당 완료 범위 확인이 남는다. Order OR-01~09·Flyway V1~V6·이벤트 및 외부 ERD 도식의 대조·반영 링크·미반영 목록이 확인 대상이다. 이번 Git 문서 수정은 Notion·DB를 변경하지 않는다.

[개발 변경 종합](../development-changes.md)과 [이벤트 계약](../events/notion-draft.md)을 함께 확인한다.
