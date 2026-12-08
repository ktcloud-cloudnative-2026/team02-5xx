# 성능 기준선 기록 (dev) — #517·#523

추적·이중화·메시 적용 전 상태. 내부 IP·계정·비밀번호·토큰은 적지 않는다.

## 1. 구성 기록

| 항목 | 측정 직전 | 측정 직후 |
|---|---|---|
| 일시 | | |
| main 커밋 | | |
| 서비스 이미지 태그 | 아래 표 | 변화 여부: |
| Pod 수·배치 노드 | | |
| Envoy Proxy Pod 노드 | | |
| MetalLB IP 광고 노드 | | |
| Envoy Gateway 컨트롤러 노드 | | |
| 재시작 횟수 (앱 / proxy / controller) | | |
| #518(securityContext) 반영 여부 | | |

| 서비스 | 이미지 태그 (sha 앞 7자리) |
|---|---|
| auth | |
| menu | |
| inventory | |
| order | |
| payment | |
| cooking | |
| web | |

## 2. 실행 조건

| 항목 | 값 |
|---|---|
| 스크립트 커밋 | |
| k6 버전 | |
| 실행 위치 (PC·네트워크) | |
| 시간 | 5m |
| dropped_iterations | |
| 메뉴 조회 / 로그인 / 주문 | 초당 5 / 분당 6 / 분당 6 |
| 주문 메뉴 ID | |
| 시작 전 재고 | |

## 3. 요청 결과

| 요청 | 건수 | p50 | p95 | p99 | 오류율 |
|---|---|---|---|---|---|
| menu-list | | | | | |
| menu-detail | | | | | |
| login | | | | | |
| order-create | | | | | |
| order-pay | | | | | |

전체 처리량(req/s):

주문 요청은 표본이 약 30건이라 p99는 참고하지 않는다.

## 4. 자원

| 대상 | 부하 전 CPU / 메모리 | 부하 중 CPU / 메모리 |
|---|---|---|
| auth | | |
| menu | | |
| inventory | | |
| order | | |
| payment | | |
| cooking | | |
| web | | |
| 노드 cp | | |
| 노드 w1 | | |
| 노드 w2 | | |

HPA로 Pod 수가 늘었는지:

## 5. 특이 사항
