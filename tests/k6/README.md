# k6 성능·장애 시험 스크립트

개선(분산 추적·워크로드 이중화·Service Mesh) 적용 전후를 같은 조건으로 비교한다. 결과는 [docs/advanced/performance-baseline.md](../../docs/advanced/performance-baseline.md)에 기록한다.

## normal.js — 평상시 시나리오

| 요청 | 기본 발생량 | 환경 변수 |
| --- | --- | --- |
| 메뉴 목록 + 상세 | 초당 5회 | `MENU_RPS` |
| 로그인 | 분당 6회 | `LOGIN_PER_MIN` |
| 주문 생성 → 결제 | 분당 6회 | `ORDER_PER_MIN` |

## 실행 전 확인

- dev에서만 실행하고, 시작 전에 팀에 알린다. 측정 중에는 배포하지 않는다.
- 영업·주문 접수가 켜져 있어야 한다.
- 결제까지 하므로 재고가 줄고 조리 대기열이 쌓인다. 필수 옵션이 없고 조리 시간이 짧은 메뉴를 고르고, 재고를 미리 채운다.
- 클러스터 밖의 같은 PC·네트워크에서 실행한다.

## 실행

주소·계정·비밀번호는 파일이나 명령에 직접 적지 않는다. 아래처럼 입력받는다(bash·zsh). 한 줄씩 실행하고 값을 입력한다.

```bash
printf 'BASE_URL: '; read -r BASE_URL; export BASE_URL
```

```bash
printf 'EMAIL: '; read -r EMAIL; export EMAIL
```

```bash
printf 'PASSWORD: '; read -rs PASSWORD; export PASSWORD; echo
```

```bash
printf 'MENU_ID: '; read -r MENU_ID; export MENU_ID
```

평상시 측정(5분):

```bash
k6 run --out csv=normal.csv tests/k6/normal.js
```

로그인에 허용된 Origin이 접속 주소와 다르면 `ORIGIN`도 지정한다. 끝나면 `unset PASSWORD`.

CSV에는 요청별 시각이 남아 구간별로 나눠 볼 수 있다. 결과 파일은 커밋하지 않는다.

## 장애 시험 조건 (시나리오는 이중화 작업에서 추가)

- 실행 시간 10분(`DURATION=10m`), 장애는 **시작 2분 뒤**에 넣는다.
- 개선 전과 후에 같은 발생량·같은 시점을 쓴다.
- 요약의 `dropped_iterations`가 0이 아니면 부하가 설정만큼 나가지 않은 것이므로 함께 기록한다.
- 주문 요청은 표본이 적어, 장애 구간의 실패 수는 메뉴 조회를 주로 본다.
