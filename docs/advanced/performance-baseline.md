# 성능 기준선 기록 (dev) — #517·#523·#546

추적·이중화·메시 적용 전 상태. 내부 IP·계정·비밀번호·토큰은 적지 않는다.

## 1. 구성 기록

| 항목 | 측정 직전 | 측정 직후 |
|---|---|---|
| 일시 | 2026-12-08 16:32:16 KST | 16:37:19 KST |
| main 커밋 | 2fc8163 | dde9cb1 (#541, Local 파일만 변경) |
| 서비스 이미지 태그 | 아래 표 | 변화 없음 |
| Pod 수·배치 노드 | 서비스별 1개 (HPA 6개 모두 1, min 1 / max 3) | menu 3, cooking 2 (축소 전) |
| Envoy Proxy Pod 노드 | w1 | w1 |
| MetalLB IP 광고 노드 | w1 | w1 |
| Envoy Gateway 컨트롤러 노드 | w2 | w2 |
| 재시작 횟수 (앱 / proxy / controller) | 0 / 10 / 25 | 0 / 10 / 25 (측정 전부터의 값) |
| #518(securityContext) 반영 여부 | 반영 | 동일 |
| #528(RabbitMQ·Redis 권한 제한) dev 적용 | 적용 (RabbitMQ `runAsUser` 999) | 동일 |

| 서비스 | 이미지 태그 (sha 앞 7자리) |
|---|---|
| auth | 6219d6b |
| menu | 844abbe |
| inventory | 844abbe |
| order | 7ba14a6 |
| payment | aebac79 |
| cooking | 6219d6b |
| web | a989671 |

## 2. 실행 조건

| 항목 | 값 |
|---|---|
| 스크립트 커밋 | 590b1b9 (`tests/k6/normal.js`) |
| k6 버전 | v2.4.0 (Docker, linux/arm64) |
| 실행 위치 (PC·네트워크) | 클러스터 밖 개인 VM → dev 공개 도메인(Cloudflare 경유) |
| 시간 | 5m |
| dropped_iterations | 없음 |
| 메뉴 조회 / 로그인 / 주문 | 초당 5 / 분당 6 / 분당 6 |
| 주문 메뉴 ID | 9 (아이스 아메리카노) |
| 시작 전 재고 | 100 |

## 3. 요청 결과

| 요청 | 건수 | p50 | p95 | p99 | 오류율 |
|---|---|---|---|---|---|
| menu-list | 1500 | 301ms | 337ms | 696ms | 0% |
| menu-detail | 1500 | 298ms | 327ms | 407ms | 0% |
| login | 31 | 425ms | 745ms | (908ms) | 0% |
| order-create | 31 | 367ms | 921ms | (1.18s) | 0% |
| order-pay | 31 | 384ms | 425ms | (956ms) | 0% |

전체 3,093건, 처리량 10.25 req/s, 실패 0, 확인 3,092건 모두 통과, `dropped_iterations` 없음.
로그인·주문은 표본이 31건(로그인은 시작 전 1회 포함)이라 괄호 안 p99는 참고하지 않는다.

### 서버 처리 시간 (Prometheus, 같은 5분)

`http_server_requests`(`/actuator` 제외), 16:32:30~16:37:30 KST, 서비스별(내부 API 포함).

| 서비스 | p50 | p95 |
|---|---|---|
| auth | 58ms | 176ms |
| menu | 4ms | 8ms |
| inventory | 9ms | 15ms |
| order | 51ms | 92ms |
| payment | 8ms | 11ms |
| cooking | 해당 없음 | 해당 없음 |

cooking은 이 구간에 `/actuator` 외 HTTP 요청이 없어 값이 없다. 히스토그램 구간에서 보간한 추정값이다.
적용 전후 비교는 이 값을 기준으로 하고, k6 값은 사용자 체감(인터넷 구간 포함)과 오류율 확인에 쓴다.

## 4. 자원

부하 전은 16:31 KST `kubectl top` 값, 부하 중은 16:35:12 KST Prometheus 값(CPU는 직전 2분 평균, 메모리는 working set)이다. 조회 방식이 달라 두 열의 작은 차이는 비교하지 않는다. 부하 중은 해당 서비스 Pod의 합계다.

| 대상 | 부하 전 CPU / 메모리 | 부하 중 CPU / 메모리 (합계) | 부하 중 Pod 수 |
|---|---|---|---|
| auth | 2m / 348Mi | 12m / 369Mi | 1 |
| menu | 2m / 272Mi | 189m / 859Mi | 3 |
| inventory | 3m / 289Mi | 7m / 294Mi | 1 |
| order | 8m / 333Mi | 17m / 346Mi | 1 |
| payment | 4m / 281Mi | 3m / 289Mi | 1 |
| cooking | 3m / 353Mi | 148m / 687Mi | 2 |
| web | 1m / 4Mi | 0m / 5Mi | 1 |
| rabbitmq-0 | 80m / 110Mi | 106m / 219Mi | 1 |
| redis-0 | 6m / 3Mi | 5m / 3Mi | 1 |

부하 중 Pod별 CPU: menu 33m(기존)·62m·94m, cooking 14m(기존)·134m(신규). 신규 Pod의 값에는 기동 직후 구간이 일부 섞여 있을 수 있다.

| 노드 | 부하 전 | 부하 중 (16:35:12) | 직후 (16:38:09) |
|---|---|---|---|
| cp | 183m(9%) / 2875Mi(76%) | 245m(12%) / 2883Mi(76%) | 193m(9%) / 2721Mi(72%) |
| w1 | 233m(5%) / 3633Mi(46%) | 369m(9%) / 4632Mi(59%) | 298m(7%) / 4567Mi(58%) |
| w2 | 122m(3%) / 4342Mi(55%) | 191m(4%) / 4422Mi(56%) | 133m(3%) / 4405Mi(56%) |

**HPA:** menu 1 → 3(부하 중 CPU 43%/70%), cooking 1 → 2(21%/70%), 나머지 1 유지. 새 Pod는 시작 후 35~50초에 생겼다(menu 2개 약 16:32:51, cooking 1개 약 16:33:06).
새 Pod 3개가 모두 w1에 배치돼(기존 menu·cooking은 w2) w1 메모리가 약 1GB 늘었다.

## 5. 특이 사항

- 메뉴 목록 1분 단위 p50: 310 → 304 → 300 → 299 → 299ms. 첫 1분만 p95가 조금 높다(371ms, 이후 319~350ms).
- 요청 시간 약 300ms에는 인터넷 왕복이 크게 포함된다. 측정 후 확인한 응답 헤더의 Cloudflare 경유 지점은 SEA였다. 수 ms 수준의 적용 전후 차이는 이 값만으로 구분하기 어려우므로, 같은 시간대의 서버 지표(`http_server_requests`)를 함께 비교한다.
- 측정 중 menu·cooking이 늘었으므로, 적용 후 비교 측정도 서비스별 1개에서 시작하고 HPA 변화를 함께 기록한다.

## 6. 장애 시험 (이중화, #544)

| 장애 종류 | 대상 | 방법 | 장애 시각 | 실패 요청 수 | 실패가 이어진 시간 | 새 Pod Ready까지 | 장애 구간 p95 / p99 | 복구 후 노드별 Pod 수 |
|---|---|---|---|---|---|---|---|---|
| Pod 삭제 | order-service Pod 1개 | `kubectl delete pod` | 14:10:12 | 0 (279건 중) | 0초 | 약 26초 | 316 / 444ms | 변화 없음 (백엔드 6개 w1, HPA로 늘었던 order 2번째 Pod는 w2에 있다가 1개로 복귀) |
| 노드 장애 (w1) | t2-dev-w1 | `systemctl stop kubelet` (12분) | 15:19:26 (NotReady 15:20:16, eviction 15:25:27) | 223 (2416건 중) | 전체 약 1분, 주문 생성 약 4분 | 백엔드 41~51초 (eviction 뒤) | 316 / 541ms | w1: RabbitMQ·Redis / w2: 백엔드 6개(menu는 HPA로 3개)·web-frontend |
| Envoy Proxy | Envoy Proxy Pod 1개 | `kubectl delete pod` | 14:28:26 | 6 (104건 중) | 약 6초 (14:28:32~37) | 약 11초 | 5.97s / 6.95s (최대 7.04s) | Envoy Proxy w1 → w2, MetalLB 외부 IP 노드도 w1 → w2. 앱 배치는 변화 없음 |
| CoreDNS | CoreDNS Pod 1개 (2개 중) | `kubectl delete pod` | 14:47:45 | 0 (51건 중) | 0초 | 약 4초 | 314 / 564ms (참고값) | CoreDNS cp 2개 → cp 1개·w2 1개 |

- 부하: dev, k6 v2.4.0, 메뉴 조회 초당 5건, 로그인·주문·결제 각 분당 6건, 10분(노드 장애는 12분). 장애 구간은 장애 시각부터 새 Pod Ready까지(노드 장애는 eviction부터 주문 허용까지).
- 12/8 기준선(1~5절)과 직접 비교하지 않는다. 시험 전 부하 쪽 VM CPU를 4→8로 바꿨고, 12/9 아침 클러스터 재시작으로 Pod 배치가 다르다.
- 시험 전 배치: 백엔드 6개·RabbitMQ·Redis 모두 w1, Envoy Proxy 1개(w1), CoreDNS 2개 모두 cp.
- p95는 메뉴 조회가 요청의 98%라 장애가 잘 드러나지 않는다. 실패 요청 수와 실패가 이어진 시간을 중심으로 본다.
- Pod 삭제: k6 시작 22초 뒤(14:08:28) HPA가 order를 이미 2개로 늘린 상태였다. 단일 replica 결과가 아니다.
- Envoy: 장애 구간은 14:28:26~14:28:38이다. k6 시각은 요청이 끝난 시각 기준이라, 14:28:31 무렵 시작해 복구 직후 끝난 느린 응답(4.9~7초)이 14:28:38에 몰려 있다.
- CoreDNS: 구간 4초·표본 51건이라 참고값이다.
- 노드 장애: NotReady 뒤 5분 동안은 w1의 옛 Pod로 요청이 계속 가서 실패가 없었고, 503은 eviction 뒤(15:25:29)부터 났다. RabbitMQ·Redis는 StatefulSet + local-path라 다른 노드로 못 옮겨 가 Terminating으로 멈췄고, kubelet 재시작(15:29:40) 뒤 w1에서 다시 떴다(Redis 15:29:53, RabbitMQ 15:30:09). 그동안 order가 Cooking 상태 점검 3회 실패로 신규 주문·결제를 차단했다(15:26:24~15:30:12). 결제 안 된 주문 1건(CREATED, 재고 hold는 만료로 복원)이 남았고 중복·고아 주문은 없다.
