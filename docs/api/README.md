# API 명세

[← 기술 스택](../tech-stack.md) · [README](../../README.md)

확정 규칙은 [CLAUDE.md](../../CLAUDE.md#2-api-규칙)를 따른다. 외부 /api/v1·내부 /internal/v1, camelCase, 일반 JSON 업무 응답 success/data/message 및 실패 errorCode를 유지한다. 실제 null 필드 생략은 서비스 직렬화와 상세 계약을 따른다. 204는 본문 없음, JWKS는 표준 JWK Set, Gateway JWT401은 Envoy 기본 응답이라는 예외를 구분한다.

## 현행 계약과 검증 참조

최종 대조: 2026-12-01, main `b14b0fc91842d406fe1a684a06d706c948aa7e27`. 코드의 Controller·DTO·Service와 양쪽 호출자가 구현 기준이며, 아래 문서는 그 계약과 검증 근거를 연결한다.

| 영역                            | 현행 명세                                                                                                                                                             |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth                            | [가입 설계](auth-registration-design.md)·[인증·세션](auth-session-contract.md)·[AU-05·06과 설계 이력](auth-profile-password-proposal.md)                              |
| Menu 고객·내부                  | [ME-01·02](menu-me01-me02.md)·[MI-01](menu-mi01.md)·[MI-02](menu-mi02.md)                                                                                             |
| Menu 관리자                     | [ME-03·04](menu-me03-me04-draft.md)·[ME-05](menu-me05-draft.md)·[ME-06](menu-me06-draft.md)·[ME-07](menu-me07-draft.md)·[신뢰/활성화](menu-admin-auth-integration.md) |
| Order·Inventory·Payment·Cooking | [종합 API](notion-draft.md)·[Cooking CO-02](cooking-co02.md), 각 서비스 Controller·DTO·README                                                                         |
| RabbitMQ                        | [별도 이벤트 명세](../events/notion-draft.md). HTTP API 문서와 분리                                                                                                   |
| 변경·최종 상태                  | [개발 변경사항](../development-changes.md)·[개인 통합 테스트 6문서](../development-changes.md#4-2-병합된-개인-통합-테스트)                                            |

서비스별 springdoc-openapi/Swagger는 구현 명세이며 외부 Gateway 노출 완료를 뜻하지 않는다. API·이벤트 계약 변경은 소유·영향 서비스 담당 사전 합의와 필수 리뷰를 유지한다. 이 문서 최신화는 새 계약·기능 변경이 아니다.

## Notion 설계 초안

- [API 원본 보존 및 현행 보완](notion-draft.md): 원본 URL·수정 시각·화면 요구·수정 전후 표·논의 이력을 보존한다. Menu 수정 전 표·미구현 AU-07·08을 현행 API로 읽지 않는다.
- [이벤트 원본·계약](../events/notion-draft.md): 기존 이벤트 합의·최종 구현/검증을 분리한다.
- Notion 원본 동기화는 [#121](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/121) 담당 확인이 남는다. 미확인 범위는 Order OR-01~09·Flyway V1~V6·이벤트 및 외부 ERD 도식의 일치 여부·반영 링크·미반영 목록이다. Git 수정이 원본 반영을 뜻하지 않는다.

## 역사적 자료와 예시

[example-service.yaml](example-service.yaml)은 형식 설명용이며 실제 계약이 아니다. 이름에 draft/proposal/plan이 남은 문서는 상단 현행 계약/참조를 먼저 읽고, 접힌 원문·날짜별 검증은 당시 상태로 해석한다. [Menu 사전 검토](menu-admin-gateway-trust-review-280.md)와 [로컬 PostgreSQL 검증](menu-admin-postgresql-validation.md)의 당시 제약은 현재 실환경 검증과 구분한다.

## Auth 구현 계약

[Auth 인증 연동 계약 및 최종 검증](auth-session-contract.md)은 실제 API·토큰·환경·세션 한계와 미구현 복구 기능을 구분한다.
