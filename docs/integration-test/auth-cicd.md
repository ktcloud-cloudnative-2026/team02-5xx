# Auth·CI/CD·GitOps 통합 테스트 — 이태훈

- 담당: Auth Service, CI/CD(GitHub Actions·GHCR), Argo CD·GitOps 배포, Auth 운영(HPA·관측성)
- 공동 테스트 주관: CT-02 인증·세션·권한·고객 간 정보 격리, CT-09 순차 배포·롤링 업데이트·롤백
- 상태 값: NOT RUN / IN PROGRESS / PASS / FAIL / BLOCKED / RETEST
- 이 문서는 테스트를 진행하면서 계속 갱신한다. 비밀번호·토큰·Secret 값은 기록하지 않는다(비밀번호는 `Read-Host -AsSecureString`으로만 입력).

## 테스트 환경

| 항목 | 값 |
|---|---|
| 환경 | dev (Gateway `10.10.22.100`, dev 도메인 `https://peakorder-dev.jpexstudio.com`, 서비스별 DB) |
| Auth 이미지 | `sha-6219d6bf419ca733376c317fcbc4bbbd4d38ba5b` (11/26 #369) |
| Auth 설정 | Access 900초(RS256), Refresh 쿠키 `peakorderRefreshToken`(HttpOnly·Secure·SameSite=Strict·Path=/api/v1/auth), Hikari 4/1, HPA min 1·max 3·CPU 70%, 시연용 약관 버전 `demo-v1`(dev만, #268) |
| 테스트 계정 | admin-demo(STORE_ADMIN), customer-demo(CUSTOMER) (#379, 비밀번호는 기록하지 않음). 비밀번호 변경·로그아웃 시험은 공용 계정이 아닌 별도 가입 계정으로 한다 |
| 공유 설정 변경 | 11/26 Auth 허용 Origin에 dev 도메인 추가(Secret `auth-service-runtime`의 `allowed-origins`, 값은 Git 밖) 후 Auth 재시작. Discord 공유 |
| 배포 기준 (11/26) | dev Application 7개 Synced/Healthy. auth·cooking·order·web-frontend `6219d6b`, menu `46d1801`, inventory `d0bba3d`, payment `5675838` |

## 1. Auth Service

| ID | 내용 | 상태 | 실제 결과 | 근거 | 일시 |
|---|---|---|---|---|---|
| A-01 | 회원가입·이메일 중복 확인·약관 동의(정상·누락·중복) | PASS | 정상 가입 2건(admin-demo id 4, customer-demo id 5, 약관 `demo-v1`) 201. 실패 경우(계정 생성 없음): 중복 이메일 409 `EMAIL_ALREADY_EXISTS`, 약관 누락 400 `REQUIRED_AGREEMENT_MISSING`, 약관 버전 틀림 400 `INVALID_AGREEMENT_VERSION`, 비밀번호 11자 400 `INVALID_REQUEST`. 이메일 중복 확인: 사용 중 `available=false`, 새 주소 `true`. 모두 Auth 등록 설계 문서의 오류 코드와 일치 | dev 도메인 경유 curl, #379 | 11/26 |
| A-02 | 로그인·내 정보 조회·닉네임 변경 | PASS | dev 도메인 경유 로그인 성공, 응답의 권한(CUSTOMER·STORE_ADMIN) 일치. 두 계정 모두 `GET /api/v1/auth/me` 200. 닉네임 변경(customer-demo): 변경 전 null, 공백만 400, 51자 400, `고객데모` 200 후 재조회 일치(공용 계정이라 의미 있는 값으로 유지) | 로그인·내 정보·`PATCH /api/v1/auth/me` 응답(토큰 값은 기록하지 않음) | 11/26 |
| A-03 | Access 만료 후 자동 재발급, 새로고침 시 로그인 유지(Refresh 쿠키) | PASS | dev 도메인 브라우저에서 로그인 후 15분 이상(Access 900초 만료) 지나 화면을 사용해도 로그인 유지 — Refresh 쿠키로 자동 재발급됨 | 이태훈 브라우저 직접 확인(#287) | 11/27 |
| A-04 | 로그아웃·비밀번호 변경 시 세션 폐기(다른 브라우저 포함) | PASS | 같은 계정으로 세션 A·B·C 로그인. A 로그아웃 204 → A의 Refresh 재사용 401, B Refresh 200(다른 세션 유지). B로 비밀번호 변경 204 → B·C Refresh 모두 401(전체 폐기), 옛 비밀번호 로그인 401, 새 비밀번호 200. 참고: 변경 전 Access는 만료(900초) 전까지 `/me` 200 — 계약 문서의 알려진 동작 | 전용 시험 계정 `it-session-1127101726@peakorder.test`(무작위 비밀번호, 기록 안 함), dev 도메인 경유 curl | 11/27 |
| A-05 | Refresh 재사용 탐지·동시 재발급(한 번만 성공)·세션 전체 폐기 | PASS | R1으로 재발급 200(R2 받음) → 이미 쓴 R1 재사용 401 → 같은 세션의 R2도 401(세션 폐기), 다른 세션 E Refresh 200(유지). 같은 Refresh로 동시 재발급 2회 → 200 하나·401 하나 | 같은 시험 계정, dev 도메인 경유 curl(쿠키 값은 기록하지 않음) | 11/27 |
| A-06 | Origin 검사(dev 도메인·로컬 허용, 그 외 403), 쿠키 속성 | PASS | 로그인: 허용 안 된 Origin 403 `FORBIDDEN`, Origin·Referer 없음 403, dev 도메인 Origin은 검사 통과(없는 계정 401). 재발급: 허용 안 된 Origin 403. 로그인 응답 쿠키 `peakorderRefreshToken`: `Path=/api/v1/auth; Secure; HttpOnly; SameSite=Strict`(CUSTOMER·STORE_ADMIN 모두) | dev 도메인 경유 curl·PowerShell(쿠키 값은 기록하지 않음) | 11/26 |

## 2. 인증 연동 (Gateway·서비스)

| ID | 내용 | 상태 | 실제 결과 | 근거 | 일시 |
|---|---|---|---|---|---|
| G-01 | Gateway JWT 검증: 토큰 없음·만료·위조 토큰 401 | PASS | 토큰 없음 401, 위조 서명 토큰 401, 형식이 깨진 토큰 401 — Order 고객·Order·Menu·Inventory·Cooking 관리자 경로 모두(Gateway 응답, `/api/v1/auth/me`는 Auth 401). 만료 토큰: 17:13 발급 Access를 18분 뒤 사용 → `/api/v1/orders`·`/api/v1/admin/menus` 401(Gateway), `/api/v1/auth/me` 401 `UNAUTHORIZED`(Auth) | dev 도메인 경유 curl·PowerShell(토큰은 메모리 변수로만 쓰고 삭제), #394·#399 댓글 | 11/26 |
| G-02 | 위조 `X-User-Id`·`X-User-Role` 헤더 차단 | PASS | 토큰 없이 `X-User-Id: 4`·`X-User-Role: STORE_ADMIN`만 보내면 401 — Order 고객(`/api/v1/orders`)·Order·Menu·Inventory·Cooking(overview·queue) 관리자 경로 모두. 외부에서 `/internal/**`·`/actuator/**`는 404 | dev 도메인 경유 curl, #394·#399 댓글, #411 O-06 | 11/26 |
| G-03 | 고객 토큰의 사용자 정보가 Order·Payment에 올바르게 전달, 고객 간 정보 격리 | PASS(Order) | 시험 고객 A·B가 각자 주문(메뉴 4, 1개) 201. 본인 상세 200, **A→B·B→A 상세 404 `ORDER_NOT_FOUND`**, A가 B 주문 취소 시도 404(B 주문은 CREATED 그대로). 취소 후 목록: A는 A 주문만, B는 B 주문만(각 1건). 목록은 설계상 CREATED·FAILED 제외(README OR-03). 시험 주문 34~38 모두 취소, 재고 46 → 44 → 46 원복. Payment 쪽 사용자 전달은 결제를 만들지 않아 CT-04·CT-05(정진혁·김민규)에서 확인 | 전용 시험 계정 `it-g03-*-1127*@peakorder.test`(무작위 비밀번호, 기록 안 함), dev 도메인 경유 curl | 11/27 |
| G-04 | 관리자 API 권한: 고객 403, 관리자 200 | PASS | CUSTOMER 403, STORE_ADMIN 200 — Menu(`/api/v1/admin/menus`)·Order(`/api/v1/admin/store/operations`)·Inventory(`/api/v1/admin/inventory/items`)·Cooking(`/api/v1/admin/cooking/overview`, `/queue`) 모두 | dev 도메인 경유 PowerShell(비밀번호는 `Read-Host`로만 입력), #394·#399 댓글 | 11/26 |
| G-05 | 프론트 401 처리(재발급 후 재시도, 실패 시 로그인 화면) | PASS | Access 만료 뒤 요청이 재발급 후 재시도되어 화면이 계속 동작함(A-03과 같은 확인). 한 탭에서 로그아웃하면 다른 탭은 로그인 표시가 남아 있다가 새로고침하면 로그아웃됨(Refresh 쿠키가 지워져 재발급 실패, 이은제 11/27 같은 결과 확인). 탭 간 즉시 동기화는 없음. 11/30: 한 탭 로그아웃 뒤 다른 탭을 새로고침 없이 약 20분 두고 결제를 시도하자 메인 화면으로 돌아가고 상단에 "로그인" 버튼이 표시됨(로그아웃 상태). 이 앱은 별도 로그인 페이지 없이 메인 화면 위 로그인 창을 쓰므로 기준 충족. 같은 시간대 dev 주문 생성·변경 0건(Order DB 조회) | 이태훈 dev 도메인 브라우저 직접 확인, order_dev 조회 | 11/27, 11/30 |

## 3. CI/CD

| ID | 내용 | 상태 | 실제 결과 | 근거 | 일시 |
|---|---|---|---|---|---|
| C-01 | PR 검사(빌드·테스트·포맷·이미지 빌드) 및 CI Final 판정 | PASS | PR마다 Service readiness → Java service CI(`spotlessCheck`·`test`·`build`)·React service CI(`format:check`·`build`) → Image build → CI Final 순으로 판정. 최근 #407·#429·#415 모두 CI Final pass. main에서는 Image build and GHCR·Dev image tag PR이 추가로 실행 | `.github/workflows/pr-ci.yml`, `.github/ci/run-services.mjs`, PR checks | 11/27 |
| C-02 | main 병합 → GHCR 이미지 게시 → dev 태그 PR 자동 생성 | PASS(관찰) | 병합마다 GHCR 이미지 게시 후 자동 태그 PR 생성 확인(#364, #390·#391·#394). 한계: main 병합마다 열린 자동 PR을 새 PR로 대체함(배포 파일만 바꾼 병합 포함) — 후속 개선 대상 | Actions 실행 기록, 자동 PR | 11/26 |
| C-03 | 결함 수정 시 수정 PR → CI → 태그 PR → dev 반영 재배포 경로와 소요 시간 | PASS | Payment 변경(#397) 반영으로 측정: main 병합(07:27:58Z, #420 포함) → main CI·GHCR 이미지 11분(07:39:03Z) → 자동 태그 PR #427 생성(07:38:56Z) → 리뷰·병합 10분(07:48:45Z) → Argo CD 자동 Sync·새 Pod 기동 3분(07:51:42Z). 합계 약 24분(사람 리뷰 10분 포함). 한계: 이미지 빌드가 Maven Central 429로 실패할 수 있음(11/26 3회) → 실패한 최신 main 실행만 재실행 | Actions 실행 45775517061, #427, Pod 시작 시각 | 11/26 측정 |

## 4. Argo CD·GitOps

| ID | 내용 | 상태 | 실제 결과 | 근거 | 일시 |
|---|---|---|---|---|---|
| D-01 | dev Application 7개 Synced/Healthy, 배포 이미지와 main 일치 | PASS | 7개 모두 Synced/Healthy, 각 Deployment 이미지가 main의 dev overlay 태그와 일치(테스트 환경 표 참고) | `kubectl get applications`, `get deploy` | 11/26 |
| D-02 | HPA 확대·축소 시 Argo CD가 Pod 수를 되돌리지 않음(ignoreDifferences) | PASS(관찰, CT-07 재사용) | 설정: dev 서비스 Application 6개 모두 Deployment `/spec/replicas` `ignoreDifferences` + `RespectIgnoreDifferences=true`(11/30 dev 읽기 확인, #345 등). 관찰: CT-07 부하 시험에서 여섯 서비스 모두 HPA로 1 → 3 확대 후 약 5분 안정화 뒤 HPA가 3 → 1 축소(Order 11/27 재확인: 3 → 2 11:44, → 1 11:47), 그 동안 Application Synced/Healthy(H-01·H-03). 한계: 3 Pod 상태에서 새 태그 Sync가 일어나는 경우는 따로 관찰하지 않음(설정으로 보장) | #411 `order-hpa.md` H-01·H-03, #186 댓글(11/25), dev Application 설정 | 11/25~27 관찰, 11/30 설정 확인 |
| D-03 | Auth Pod 재시작·재생성 중 로그인 유지, Probe·정상 종료 | NOT RUN | 시험 안 함(11/30 결정). 서명 키는 Secret(`auth-service-jwt`)에서 읽으므로 Pod 재생성 후에도 기존 토큰 유효. 11/26 허용 Origin 변경 재시작에서 새 Pod Ready·재시작 0 확인. 무중단 배포는 CT-09(D-04)로 확인. Auth Pod 1개라 재시작 중 짧은 로그인 불가 가능성은 미확인 | dev overlay `session-patch.yaml`(키 Secret 마운트), 11/26 재시작 기록 | 11/30 |
| D-04 | 태그 PR 되돌리기로 이전 이미지 복구(롤백)와 소요 시간 | PASS | web-frontend dev로 시험. 롤백(#469, `a989671`→`6219d6b`): 병합 10:33:04 → Argo CD 자동 Sync 10:34:04 → 새 Pod Ready 10:34:05(61초). 복원(#475, `6219d6b`→`a989671`): 병합 11:07:19 → Sync 11:10:07 → Ready 11:10:09(2분 50초). 둘 다 Synced/Healthy·재시작 0. 시험 내내(10:32~11:10, 2,275초) dev 사이트 1초 간격 확인 200 1,626건·실패 0건. 반영 시간 차이는 Argo CD의 Git 확인 주기 때문 | #468·#469·#475, Pod 생성·Ready 시각, Argo CD operationState | 11/30 |
| D-05 | Auth 지표(`/actuator/prometheus`)·ECS 로그·알림 | PASS | ServiceMonitor `auth-service`(#401) 적용 확인. Prometheus: `up{job="auth-service"}`=1, HTTP 요청 지표 수집, `hikaricp_connections_max`=4, Auth 관련 알림 없음. 로그는 ECS JSON 한 줄 형식(`service.name=auth-service`). Loki 조회는 모니터링 담당 확인 범위 | Prometheus API(dev, API 서버 프록시), `kubectl logs` | 11/27 |

## 5. 서비스 간 공동 검증

| ID | 내용 | 상태 | 실제 결과 | 근거 | 일시 |
|---|---|---|---|---|---|
| J-01 | 로그인 → 메뉴 → 주문 → 결제 → 조리 완료 전체 흐름의 사용자 연결 | PASS(CT-01 재사용) | CT-01(이은제 주관) Frontend 정본 PASS: 실제 화면 정상 주문 2건(주문 32·33)과 11/27 후속 4개 서비스 DB 대조·Loki 기록으로 같은 orderId의 로그인 사용자 → 주문 → 결제 → 조리 완료 연결 확인. 이후 web-frontend 이미지가 바뀌어(`a989671`) 새 화면의 로그인 → 주문은 R-01에서 다시 확인 | #414 `menu-frontend.md` CT-01 행(HEAD `86bc8da`, 미병합) | 11/27 |
| J-02 | 여러 Pod일 때 로그인·재발급·주문 동작 및 DB 연결 수(Pod당 4) | PASS(CT-07 재사용) | Auth 2 Pod(11/25): 두 Pod JWKS 일치(같은 kid), Pod A 토큰을 Pod B가 검증, 같은 refresh 쿠키를 두 Pod에 동시에 보내면 200 한 개·401 한 개(재사용 감지, 설계된 동작). Auth 로그인 부하: 419건 전부 200, 1 → 3 확대 때 `auth_dev` 연결 6(3 Pod × 최대 4 이내). 주문: Order 2 Pod 동시 결제·취소 각 1건만 처리(H-02, 11/27). DB 연결 Pod당 최대 4: Menu 3 Pod 최대 12, Payment 3 Pod 8 이하. 한계: Auth 2 Pod 상태의 Pod별 DB 연결 수는 따로 세지 않음 | #186 댓글(11/25 김민규), #411 `order-hpa.md` H-02·DB 연결 예산 | 11/25~27 |
| J-03 | 동시 배포 금지 상태에서의 순차 재배포 | PASS | 묶음 태그 PR(#364)을 서비스별 PR로 나눠 web-frontend(#368) → auth(#369) → cooking(#370) → order(#371) 순서로 하나씩 병합, 각각 Synced/Healthy·새 Pod Ready·재시작 0 확인 후 다음 진행 | #368~#371 댓글, #186 | 11/26 |

## 6. 공동 테스트 (주관)

| ID | 내용 | 상태 | 비고 |
|---|---|---|---|
| CT-02 | 인증·세션·권한·고객 간 정보 격리 | PASS | 11/26 완료: 가입·닉네임·Origin·쿠키 속성(A-01·A-02·A-06), 잘못된·만료 토큰(G-01), 위조 헤더 차단(G-02), 관리자 권한 5개 서비스 경로(G-04). 11/27 완료: 세션 폐기·재사용 탐지(A-04·A-05), 고객 간 격리(G-03, Order 범위), 만료 후 자동 재발급(A-03), 다른 탭 로그아웃 후 새로고침 시 로그아웃. 11/30 완료: 새로고침 없이 Access 만료 후 다음 요청에서 로그아웃 상태로 전환(G-05). 결함 없음. 참고: 탭 간 즉시 로그아웃 동기화는 없음. A·G 항목 결과를 모은다. 공유 환경을 바꾸지 않아 다른 테스트와 병행 가능. 고객 간 격리는 고객 계정 2개로 서로의 주문 조회가 막히는지 확인(김민규 O-03과 근거 공유). 관리자 권한은 각 서비스 담당과 결과 확인 |
| CT-09 | 순차 배포·롤링 업데이트·롤백 | PASS | 순차 재배포: J-03(11/26). 롤링 업데이트·롤백·복원: 11/30 10:30~11:10 팀 채팅 공지 후 web-frontend dev 한 서비스만 Git PR → Argo CD로 진행(`kubectl` 직접 변경 없음, #186). 롤백 61초·복원 2분 50초(병합 → 새 Pod Ready), 롤링 중 사이트 응답 실패 0건, 끝난 뒤 원래 태그 `a989671` 확인(D-04). 결함 없음. 범위: dev web-frontend 1개 서비스(prod는 수동 Sync라 시험하지 않음) |

## 7. prod 확인

| ID | 내용 | 상태 | 실제 결과 | 근거 | 일시 |
|---|---|---|---|---|---|
| P-01 | prod 배포 준비 상태(Argo CD 설치·Secret·SecurityPolicy) 점검 | PASS | **11/30 완료**: Application 9개(서비스 7개·RabbitMQ·NetworkPolicy) 모두 Synced/Healthy. 순차 수동 Sync — NetworkPolicy 09:58(README 순서상 마지막이었으나 먼저 적용, 직후 JWKS 200·주문 401·재시작 0·RabbitMQ 연결 확인), Order 11:14, Menu 11:15, Inventory 11:32(`b4ea137`, #474), web-frontend 13:51(`6219d6b`→`a989671`, #478, 새 Pod Ready·재시작 0). 13:50경 공개 주소 읽기 확인: 메인 200, JWKS 200, 메뉴 조회 200, 토큰 없이 주문·관리자 주문 401. Auth Pod Ready·재시작 0(`6219d6b`). prod DB: 메뉴 12개·재고 10개, 서비스별 DB 연결 각 1개. **미검증 범위: prod에서 실제 로그인 → 주문 → 결제 → 조리 완료 E2E는 하지 않음**(prod는 읽기 전용 원칙, 조회 200·토큰 없이 401만 확인). 주문 흐름 재검증 R-01은 dev 결과이며 prod 결과로 보지 않음. 이전 기록: 11/26 prod 시연 확정. Argo CD v3.6.1 설치(강사 예외 승인), AppProject·Application 7개 등록(#419, 수동 동기화). 11/27 prod Secret 8개 생성(Auth 3개, 서비스별 DB 5개 — 6개 DB 계정 실제 로그인 확인, 값은 기록 안 함). Auth prod 동기화: Synced/Healthy, Flyway V1·V2 적용, `https://peakorder.jpexstudio.com`에서 JWKS 200·로그인 Origin 검사(prod 401·dev 403)·회원가입 켜짐 확인. 당시 남은 항목(`rabbitmq-secret`·prod SecurityPolicy, 서비스별 prod 태그 PR, 순차 동기화)은 11/30까지 모두 반영 | `kubectl` (prod), Argo CD Application 상태·operationState, 공개 주소 curl, t2-db 조회(읽기 전용) | 11/27, 11/30 |

## 8. 최종 회귀 테스트

| ID | 내용 | 상태 | 실제 결과 | 근거 | 일시 |
|---|---|---|---|---|---|
| R-01 | 결함 수정·재배포 후 로그인·권한·주문 핵심 흐름 재검증 | PASS | **시험 일시: 2026-12-01 10:04~10:13 KST(한국 시각), dev 환경.** 이 칸의 시각은 모두 KST이며 서버 시계(`date -u` 01:04~01:13 UTC)로 확인. 참고: Order·Payment·Cooking DB에는 같은 시각이 9시간 이른 값(`2026-12-01 01:08:27+09` 등)으로 저장되어 있어 KST로 바로 읽으면 안 됨(서비스 시각 저장 방식 문제로 보이며 원인은 확인하지 않음). dev 최신 배포(web-frontend `a989671`, Auth `6219d6b`, 앱 9개 Synced/Healthy·재시작 0)에서 확인. 읽기(10:04경): 메인·JWKS·메뉴 200, 토큰 없이 주문 조회·생성·관리자 주문·관리자 메뉴 401, 잘못된 토큰으로 주문·관리자 주문 401. 사용자 흐름(이태훈, 시크릿 창): 새 화면에서 고객 로그인 → 메뉴 담기 → 주문·모의 결제 → 로그아웃 후 상단 "로그인" 버튼 표시. 같은 주문(172, `261201-0001`, 9,000원)을 DB에서 대조: Order `PAID`(10:08:28) → Payment `APPROVED`(10:08:28) → Cooking 전표 `COOKING`(10:08:29, 예상 240초) → Cooking `DONE`·Order `COMPLETED`(10:12:30). 고객 토큰의 관리자 API 403은 Auth 변경이 없어 CT-02 결과 재사용 | 화면 확인(이태훈), order_dev·payment_dev·cooking_dev 조회(읽기 전용), Argo CD·Pod 상태 | 12/1 |

## 관련 이슈·PR

- #186 (동시 롤링 제한), #268 (약관 버전), #287 (브라우저 검증), #379 (시연 계정)
- #364, #368~#371 (서비스별 순차 태그 반영)
- #390·#391·#394 (Menu 태그 반영·관리자 권한 확인), #398·#399 (Order 관리자 API)
- #401 (ServiceMonitor)
- #413 (이 문서)
- #468·#469·#475 (CT-09 롤백·복원)
