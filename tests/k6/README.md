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
- 결제까지 하므로 재고가 줄고 조리 대기열이 쌓인다. 필수 옵션이 없고 조리 시간이 짧은 메뉴를 고르고, 아래 절차로 재고를 확인한다.
- 클러스터 밖의 같은 PC·네트워크에서 실행한다.

## 재고 확인·보충

주문이 결제까지 되므로 실행할 때마다 재고가 줄어든다(10분이면 약 60건). 실행 전에 아래 스크립트로 주문 메뉴의 가용 재고를 확인하고, 100개 미만이면 보충한다. STORE_ADMIN 계정이 필요하며 `curl`, `python3`를 사용한다.

```bash
bash tests/k6/restock.sh
```

접속 주소·메뉴 ID·관리자 계정을 차례로 묻는다. 비밀번호는 화면에 보이지 않게 입력받는다. 목표 수량은 `TARGET`으로 바꿀 수 있다. 이 API는 현재 수량에 **더하는** 방식이며 dev 재고를 실제로 바꾼다.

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

## 장애 시험 조건 

- 실행 시간 10분(`DURATION=10m`), 장애는 **시작 2분 뒤**에 넣는다.
- 개선 전과 후에 같은 발생량·같은 시점을 쓴다.
- 요약의 `dropped_iterations`가 0이 아니면 부하가 설정만큼 나가지 않은 것이므로 함께 기록한다.
- 주문 요청은 표본이 적어, 장애 구간의 실패 수는 메뉴 조회를 주로 본다.

### 장애 시험 절차 (이중화, #544)

명령은 dev CP에서 실행한다. 노드 장애는 강사님 확인에 따라 VM은 끄지 않고 node만 내린다.

#### 공통 순서
1. `restock.sh`로 재고를 확인·보충한다. 장애 시험은 주문이 10분에 약 200건 나가므로 `TARGET`을 그만큼 잡는다.
2. `kubectl get hpa -n peakorder`로 모든 HPA의 REPLICAS가 1로 돌아왔는지 확인한다. 직전 부하로 늘어난 Pod가 남아 있으면 줄어들 때까지 기다린다.
3. 직전 기록: `kubectl get pods -n peakorder -o wide`, `kubectl get pods -n envoy-gateway-system -o wide`, `kubectl top pods -n peakorder`, `kubectl top nodes`, `kubectl get hpa -n peakorder`
4. k6를 10분으로 실행한다. 주문 표본을 늘리기 위해 주문은 분당 20건으로 하고, 개선 전후에 같은 값을 쓴다: `DURATION=10m ORDER_PER_MIN=20 k6 run --out csv=fault-<종류>.csv tests/k6/normal.js`
5. 시작 2분 뒤 `date`로 장애 직전 시각을 찍고 장애를 넣는다.
6. 끝나면 3번과 같은 명령으로 직후 기록을 남기고, 복구 후 Pod가 노드별로 몇 개인지 적는다.

#### 장애 종류
| 종류 | 대상 | 넣는 방법 | 되돌리기 |
|---|---|---|---|
| Pod 삭제 | order 또는 payment (부하 중에도 1개로 남는 서비스) | `kubectl delete pod -n peakorder <Pod 이름>` | 자동 재생성 |
| Worker 노드 | Envoy·MetalLB가 없는 worker | `kubectl drain <노드> --ignore-daemonsets --delete-emptydir-data` 또는 해당 노드에서 `sudo systemctl stop kubelet` | `kubectl uncordon <노드>` 또는 `sudo systemctl start kubelet` |
| Envoy Proxy | envoy-gateway-system의 proxy Pod | `kubectl delete pod -n envoy-gateway-system <Pod 이름>` | 자동 재생성 |
| CoreDNS | kube-system의 coredns Pod 1개 | `kubectl delete pod -n kube-system <Pod 이름>` | 자동 재생성 |
| MetalLB IP 노드 | IP를 광고하는 노드 | Worker 노드와 같은 방법 | Worker 노드와 같은 방법 |

#### 주의
- 장애 전에 Envoy Proxy 노드와 MetalLB 광고 노드를 먼저 기록한다. 두 개가 같은 노드에 있으면 결과가 섞이므로, Worker 노드 시험은 그 노드가 아닌 쪽으로 한다.
- menu는 부하 중 HPA로 3개까지 늘어나서 Pod 삭제 영향이 잘 안 보인다.
- CoreDNS는 Java가 DNS 결과를 잠시 캐시해서 실패가 늦게 보일 수 있으니 장애 후 3분 이상 본다.
- kubelet만 멈추면 그 노드의 컨테이너가 계속 살아 있을 수 있다. 어떤 방법을 썼는지 기록에 남긴다.
- 노드는 NotReady가 된 뒤 기본 약 5분이 지나야 Pod가 다른 노드로 옮겨진다. 10분 안에 보이도록 장애는 2분에 넣는다.
