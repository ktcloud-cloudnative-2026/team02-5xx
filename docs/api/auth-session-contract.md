# Auth 인증 연동 계약 및 검증 현황

> Issue #112 · 최종 기준 main `b14b0fc91842d406fe1a684a06d706c948aa7e27` · 확인일 2026-12-01. 최초 11/23 및 #355 당시 검증 이력은 Git·관련 PR에 보존한다.
> 기존 Auth 담당 결정과 실제 구현을 정리한 문서다. Gateway·다른 서비스의 계약을 새로 정하거나 기존 API/ERD 원문을 변경하지 않는다.

- [Auth 담당 결정안](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/112#issuecomment-7002438953)
- [프론트 필드·흐름 호환 확인](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/112#issuecomment-7002604932)
- [구현 PR #164](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/164) · [실제 dev 배포 PR #181](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/181)
- [원본 API 초안](notion-draft.md) · [Auth 실행 설정](../../services/auth-service/README.md)

## 현재 완료 범위

| 구분      | 최종 결과·근거                                                                                                                                      |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 구현      | AU-01~06·09·10·공개 JWKS main 반영(#164·#221), AU-07·08 미구현                                                                                      |
| CI·로컬   | 당시 로컬24개·CI PostgreSQL23개 결과는 해당 PR/환경 근거다. 이번 문서 작업에서 제품 시험을 반복하지 않음                                            |
| Dev       | Auth 이미지6219d6b, Hikari4/1·HPA1~3/CPU70%·종료 보호. #415에서 실제 HTTPS 가입·로그인·닉네임·비밀번호·세션 회전·폐기·역할/고객 격리·최종 회귀 확인 |
| Gateway   | 보호 Route JWT·claimToHeaders와 서비스 역할 검사 적용. Dev 잘못된/만료 토큰·위조 신원 헤더401, CUSTOMER 관리자403                                   |
| 회원가입  | Dev/Prod 모두 팀 결정의 시연용 약관 demo-v1 사용. 실제 약관·공개 운영 적합성 확정과 구분                                                            |
| Prod      | #419 수동 Sync 구성, #415 P-01 배포·JWKS·무토큰 경계, #414 RUN-04 승인된 CUSTOMER 가입·로그인·권한 확인                                             |
| 검증 한계 | Prod 주문·결제·조리 E2E 미검증. Auth Pod 재생성 중 로그인 유지 D-03은 11/30 결정으로 NOT RUN. 탭 간 즉시 로그아웃 동기화 없음                       |

[Auth 통합 테스트 #415](../integration-test/auth-cicd.md)와 [Frontend #414](../integration-test/menu-frontend.md)의 직접 실행·재사용·제외 범위를 유지한다. CT-10 최종 완료는 [종합 기록](../development-changes.md#4-3-ct-10-최종-운영-마감)을 따른다.

## Auth API

일반 성공은 `success/data/message`, 실패는 `success/data/message/errorCode`를 사용한다. 실패 `data`는 null이다. 204에는 응답 본문이 없다.

| API                                       | 요청                                                              | 정상 결과                                         |
| ----------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| AU-01 POST /api/v1/auth/login             | JSON email·password 필수, rememberMe 선택(Boolean, 생략 시 false) | 200: accessToken·tokenType·expiresIn·user         |
| AU-02 GET /api/v1/auth/me                 | Authorization: Bearer Access Token                                | 200: id·email·nickname·role, nickname은 null 가능 |
| AU-05 PATCH /api/v1/auth/me               | Bearer Access Token, JSON nickname 필수(공백만 불가, 최대 50자)   | 200: AU-02와 같은 id·email·nickname·role          |
| AU-06 PATCH /api/v1/auth/me/password      | Bearer Access Token, JSON currentPassword·newPassword             | 204: 해당 회원의 모든 활성 Refresh 폐기·쿠키 삭제 |
| AU-03 POST /api/v1/auth/register          | JSON email·password·agreements                                    | 201: id·email                                     |
| AU-04 GET /api/v1/auth/email-availability | query email                                                       | 200: email·available                              |
| AU-09 POST /api/v1/auth/refresh           | Refresh 쿠키, 본문 없음, Access 불필요                            | 200: AU-01과 동일한 data 및 회전된 Refresh 쿠키   |
| AU-10 POST /api/v1/auth/logout            | 현재 세션 Refresh 쿠키, 본문 없음                                 | 204: 현재 세션 Refresh 폐기·쿠키 삭제             |
| GET /api/v1/auth/jwks                     | 인증 토큰 불필요                                                  | 200: 표준 JWK Set, 업무 응답 봉투 예외            |

AU-01·09의 `data` 구조:

```text
{
  accessToken: string,
  tokenType: "Bearer",
  expiresIn: 900,
  user: { id: number, email: string, role: "CUSTOMER" | "STORE_ADMIN" }
}
```

비밀번호·Refresh 원문·해시·개인키를 JSON 응답에 포함하지 않는다. AU-02·05·06은 Auth가 JWT와 현재 계정 상태를 직접 확인하며 임의 신원 헤더만 신뢰하지 않는다.

AU-06의 현재 비밀번호 불일치는 400 `CURRENT_PASSWORD_MISMATCH`다. 비밀번호 저장과 전체 Refresh 폐기는 한 트랜잭션이며, 이미 발급된 Access는 남은 만료시간 동안 유효할 수 있으므로 즉시 전체 로그아웃으로 안내하지 않는다. 세부 설계는 [회원정보·비밀번호 변경 제안](auth-profile-password-proposal.md)을 따른다.

AU-03의 agreements는 TERMS·PRIVACY 각각의 type/version/agreed다. 실제 AUTH_TERMS_VERSION·AUTH_PRIVACY_VERSION과 일치하고 둘 다 동의해야 한다. 프론트의 비밀번호 확인·보기는 서버 필드가 아니다. 기존 이메일 정규화와 Argon2id 저장을 유지한다. 자세한 가입 규칙은 [기존 가입 설계](auth-registration-design.md)를 따른다.

## 토큰·오류·브라우저 처리

- Access는 RS256 JWT, 수명 900초이며 프론트 메모리에 보관한다. sub는 회원 ID 문자열, role은 CUSTOMER 또는 STORE_ADMIN이다. iss/aud/iat/exp 및 서명을 검증한다.
- Refresh는 난수 토큰으로 Auth DB에 해시만 저장한다. rememberMe=false이면 서버 만료 1일·브라우저 세션 쿠키, true이면 서버 만료 14일·지속 쿠키다. 회전해도 로그인 때 정한 절대 만료를 연장하지 않는다.
- 현재 서버 쿠키: peakorderRefreshToken, HttpOnly·Secure·SameSite=Strict, Path=/api/v1/auth, Domain 생략. Dev 실제 브라우저 자동 재발급·쿠키/Origin 경계는 #415 A-03·06에서 확인했다. Prod는 #414 승인 범위로 한정한다.
- 로그인·재발급·로그아웃은 허용 Origin 또는 Origin이 없을 때 Referer의 출처를 확인한다. 둘 다 없거나 불일치·중복이면 403 FORBIDDEN이다. AUTH_ALLOWED_ORIGINS는 이 검사용이며 CORS 응답을 자동 허용하지 않는다.
- 잘못된 로그인, 무효 Access, 유효하지 않은 Refresh는 현재 401 UNAUTHORIZED다. Refresh 실패는 Set-Cookie를 보내지 않는다. REFRESH_REUSED 등 세부 코드는 구현·확정된 계약으로 제시하지 않는다.
- 현재 구현은 엄격한 Refresh 회전이다. 사용된 Refresh 재사용 시 401 및 같은 로그인 세션의 활성 Refresh 폐기. 다른 로그인 세션은 유지한다. 정상 다중 탭 경쟁·응답 유실도 재로그인이 필요할 수 있다. 이를 새 정책으로 추가하는 것이 아니라 이미 배포된 동작과 한계로 기록한다.
- 프론트는 같은 탭의 Refresh 요청을 하나로 모으고 탭 간 회전도 조정해야 한다. 구체적인 브라우저 구현은 프론트 담당 범위다. Refresh 401에서 반복 갱신하지 않고, 403에서는 Refresh를 호출하지 않는다.
- 로그아웃은 현재 세션만 대상이다. 허용 출처 검사 후 쿠키 누락·반복 로그아웃도 204로 처리한다. 이미 발급된 Access를 즉시 전역 무효화하지 않는다.

## 환경별 발급자·연결 정보

| 항목              | Dev                                               | Prod                                       |
| ----------------- | ------------------------------------------------- | ------------------------------------------ |
| 사용자 HTTPS 주소 | https://peakorder-dev.jpexstudio.com              | https://peakorder.jpexstudio.com           |
| JWT issuer        | http://10.10.22.100                               | https://peakorder.jpexstudio.com           |
| JWT audience      | peakorder-api-dev                                 | peakorder-api-prod                         |
| remoteJWKS        | Auth 내부 Service의 /api/v1/auth/jwks             | Auth 내부 Service의 /api/v1/auth/jwks      |
| Auth overlay 태그 | sha-6219d6bf419ca733376c317fcbc4bbbd4d38ba5b      | 동일 검증 태그                             |
| 허용 Origin 근거  | #415: Dev 도메인 추가 후 검증, 기존 loopback 허용 | Prod runtime Secret·#414 승인된 HTTPS 경계 |

issuer는 발급자 식별자이므로 사용자 HTTPS 주소와 같다고 추정하지 않는다. Origin 전체 목록·키/Secret 값은 문서로 복사하지 않고 실행 설정·담당 기록을 따른다. [Prod Secret 계약](../../deploy/argocd/README.md#prod-secret-계약-이름키만-값은-git-밖)을 참조한다. JWKS 조회200·서명 검증·브라우저 쿠키·주문 E2E는 각각 별도 근거다.

## Gateway 신원 전달 계약 (#112 확정)

Gateway 담당의 [결정 기록](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/112#issuecomment-7094381845)과 Auth의 [확인](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/112#issuecomment-7095075470)으로 확정한 값이다. 실제 Dev Gateway·역할 시험은 #415, Prod 대표 경계는 #414에서 확인했다.

| 헤더          | 값                                        |
| ------------- | ----------------------------------------- |
| `X-User-Id`   | JWT `sub` 그대로 (회원 ID 숫자의 문자열)  |
| `X-User-Role` | JWT `role` 그대로 (CUSTOMER, STORE_ADMIN) |

- 공개 Route는 클라이언트 신원 헤더를 제거한다. JWT 보호 Route는 remove 필터가 주입 헤더도 지우던 실제 문제로 이를 두지 않고 claimToHeaders가 검증된 sub/role로 덮어쓴다(#112·#360). 외부의 임의 헤더만으로 통과하지 않는다.
- 서비스는 값을 변환·추측하지 않는다. 숫자가 아닌 ID나 두 값 외의 역할은 형식 오류다.

| 응답 | 책임    | 조건                                          |
| ---- | ------- | --------------------------------------------- |
| 401  | Gateway | 토큰 없음·만료·서명/issuer/audience 검증 실패 |
| 401  | 서비스  | 신원 헤더 누락·형식 오류 (Gateway 우회 방어)  |
| 403  | 서비스  | 역할 부족                                     |
| 404  | 서비스  | 본인 자원 아님                                |

- Gateway 401 본문은 Envoy 기본 응답이며 공통 JSON이 아니다. 공통 응답 형식의 임시 예외로 두고, 프론트는 상태코드 401만으로 재발급·로그인 흐름을 처리한다. 공통 JSON화는 후속 구현 항목이다.
- Auth의 JWT 비요구 경로: `POST /login`, `POST /register`, `GET /email-availability`, `GET /jwks`, `POST /refresh`, `POST /logout`. refresh·logout은 Access 없이 Refresh 쿠키로만 호출된다.
- `/me`, `/me/password`는 Auth가 Bearer 토큰을 직접 검증하므로 Gateway 보호 경로 여부와 관계없이 동작이 같다.
- 남는 신뢰 경계(허용된 Pod의 헤더 위조, hostNetwork 등)는 NetworkPolicy 기본 차단, Git PR → Argo CD 배포, Dev/Prod 관리자 전용 Gateway JWT 경로와 서비스 STORE_ADMIN 검사, `/internal/v1/**` 비노출을 전제로 수용한다(#280에서 관리자 API 공개에도 같은 전제를 적용).

## 후속·알려진 한계

- 기본 auth.session.enabled=false와 실제 Dev/Prod 세션 활성화는 구분한다. Auth는 /me·/me/password에서 JWT·현재 계정 상태를 직접 검증한다.
- 사용된 Refresh 재사용은 같은 세션을 폐기하므로 정상 다중 탭 경쟁·회전 응답 유실도 재로그인이 필요할 수 있다. 같은 탭 single-flight와 즉시 탭 간 로그아웃 통지는 별개다.
- 로그아웃은 현재 세션 Refresh만, 비밀번호 변경은 본인 전체 Refresh를 폐기한다. 이미 발급된 Access 즉시 전역 무효화는 구현하지 않았다.
- 실제 약관·공개 운영 조건, Gateway401 공통 JSON화, AU-07·08 복구는 후속이다. demo-v1 적용을 실제 약관 확정으로 기록하지 않는다.
- #415 R-01 DB 표시9시간 차이는 원인 미확인이다. 세션·DB 타임존 원인을 이 문서에서 확정하지 않는다.

## Auth 원본 명세 대비 잔여 기능

AU-05 회원정보 수정과 AU-06 비밀번호 변경은 #221로 main에 병합됐고 dev에 반영됐다(#249). AU-07·08 비밀번호 재설정은 아직 구현되지 않았다. 본인 확인·재설정 전달 방식은 별도 구현 범위에서 구체화한다. 현재 문서 작업으로 새 메일 발송 도구나 API 정책을 추가하지 않는다.

따라서 Auth dev 서버 배포 완료와 Auth 전체 명세 완료는 구분한다. #112는 위 계약 결정으로 종료하고, 완료된 Dev Gateway·브라우저 검증은 #415·#414에 연결하고 위 제외·후속 기능과 구분한다.
