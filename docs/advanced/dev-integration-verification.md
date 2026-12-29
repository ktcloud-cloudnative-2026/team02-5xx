# Dev 심화 프로젝트 통합 검증 결과 (#734)

2026-12-23~24 KST의 공동 시험 및 잔여 검증을 12-29에 취합했다. 기존 시험과 담당자별 기록을 재사용했으며, 이 문서 작성 중 새 장애 주입·부하·클러스터 변경은 하지 않았다. **종합 판정은 부분 충족**이다. 정상 업무 및 복구는 확인했으나 단일 Worker에서 전체 복제 수를 유지하지 못했고, 시험에서 직접 확인하지 못한 항목도 있다.

## 1. 시험 기준

- 공동 시험 기준 Git revision: `b76ad6c`. Dev Argo CD 24개 Synced/Healthy, 서비스 7개 각 2개, 백엔드 HPA min 2/max 3, CPU 목표 70%, Istio STRICT mTLS 및 인가 적용 상태.
- k6 2.4.0, `tests/k6/normal.js`. 메뉴 ID 9, 수량 1, 옵션 없음. 공통 부하: 메뉴 초당 5, 로그인 및 주문·결제 분당 6; Worker 복구·재분산 구간의 주문은 분당 2. ⑤도 17:11:17부터 주문을 분당 2건으로 낮췄다. ①은 [Gateway API 시험](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/734#issuecomment-7978987480)이며 브라우저 UI는 미시험이다.
- Descheduler는 기준선에서 활성 상태였으나 14:04:28에 중지했다. ④에서 재분산이 동작했고 ⑤ 직전 16:32:57에 다시 중지한 뒤 17:11:09에 재개했다. 장애 시험은 실제 노드 전원 차단이 아닌 kubelet 중지 또는 선택적 Eviction 방식이었다.
- 응답 수·업무 정합성은 이은제의 [공통 시험 종합 기록][own]과 정진혁의 [부하·장애][availability], [Eviction·재분산][eviction] 기록을 대조했다. p95·DB·메시는 [김민규 분석][mesh], 이미지 정책은 [이태훈 분석][kyverno] 기준이다.
- 서버 p95는 Actuator를 제외한 서비스별 HTTP 서버 지표의 시험 시작 30초 뒤~종료 30초 뒤 구간으로 계산했다. k6는 시험 PC부터 Cloudflare를 포함한 종단 측정이므로 서버 p95 및 메시 단독 오버헤드와 구분한다.

## 2. 공동 시험 결과

| 시험 | 구간(KST) | HTTP 요청 | 실패 | 최종 완료 주문 | 판정 |
| --- | --- | ---: | ---: | ---: | --- |
| ① 정상 업무 | 13:08~13:09 | 23 | 0 | 1 | PASS |
| ② 정상 부하·HPA | 14:17~14:22 | 3,096 | 0 | 31 | PASS(해당 부하에서 HPA 확장 없음) |
| ③ Order Pod 장애 | 14:36~14:46 | 6,186 | 0 | 61 | PASS |
| ③ Envoy 장애 | 15:10~15:20 | 6,185 | 0 | 61 | PASS |
| ④ Worker 장애·복구·재분산 | 15:45~16:27 | 25,743 | 3 | 139 | 부분 충족 |
| ⑤ 선택적 Eviction·PDB·재분산 | 17:00~17:25 | 14,731 | 0 | 90 | PASS(PDB dry-run 범위) |
| **합계** | | **55,964** | **3** | **383** | |

주문 1142~1524 총 383건이 최종 완료됐다. 결제 승인·재고 예약 확정·조리 완료와 Outbox SENT를 대조해 확인 범위에서 중복·누락이 없었다. 개별 경계 주문의 HTTP 요청 귀속과 독립 재고 원장이 없는 구간의 절대 재고 및 물리적 중복 차감은 미검증이다.

- Order Pod는 32초, Envoy는 11초 만에 Ready로 복구했다.
- ④에서는 W2 메모리 부족으로 백엔드 6개 및 대체 istiod가 Pending이었다. W1 복귀 후 약 3분 만에 서비스 7개와 Envoy가 양쪽 Worker에 하나씩 분산됐고 이후 Eviction 8회 연속 0건이었다. 장애 구간의 신규 주문 503 세 건은 RabbitMQ/조리 가용성 복구 시 발생했으며 US-13의 설계된 주문 차단과 부합한다. 개별 인과관계까지 독립 확인한 것은 아니다. 재분산 중 측정된 실패는 0건이다. 15:59:06~15:59:50은 k6 전환으로 부하가 없었고 15:59:50부터 주문을 분당 2건으로 낮췄다.
- ⑤의 PDB 거절은 dry-run으로 확인했다. Descheduler 재개 후 13분 29초에 최종 Order가 Ready였으며 이후 Eviction 3회 연속 0건. 17:31에 서비스 7개와 Envoy는 양쪽 Worker에 1개씩 분산됐고 Argo CD 24/24 정상 및 Descheduler 활성 상태였다. 당시 조리 대기 30건·진행 1건이 남았으며 마지막 주문은 17:46:07에 완료됐다.
- Menu HPA 2→3→2는 ⑤ 재분산 중 관측했다. 다른 서비스 및 최대 부하 수용력은 기존 별도 HPA 시험과 구분한다.

## 3. 성능·자원·DB

| 구간 | auth p95(ms) | menu | inventory | order | payment |
| --- | ---: | ---: | ---: | ---: | ---: |
| 12/8 개선 전 | 176 | 8 | 15 | 92 | 11 |
| ② 정상 부하 | 219 | 4.5 | 11.4 | 63 | 9.5 |
| ③ Pod 장애 | 187 | 3.2 | 9.4 | 82 | 10.4 |
| ③ Envoy 장애 | 201 | 2.8 | 11.0 | 73 | 11.3 |
| ④ 장애 | 182 | 4.5 | 13.2 | 83 | 11.6 |
| ④ 복구 | 193 | 3.4 | 12.0 | 83 | 12.9 |
| ⑤ Eviction | 201 | 5.5 | 14.9 | 111 | 16.4 |

Cooking은 HTTP 요청이 적어 대부분 p95를 산출하지 못했다. 기준선과 replica·메시·추적·실행 위치가 다르므로 메시 단독 성능 향상을 주장하지 않는다. 정상 부하의 Menu 앱 CPU 최대 76m, 기타 앱 20m 이하, 앱 메모리 315~430Mi, sidecar CPU 최대 6m 및 메모리 39~93Mi였다. 6개 앱 Pod 동시 기동 CPU는 약 3코어까지 관측했다. W2 단일 Worker에서 전체 복제 수 회복에 필요한 추가 메모리는 당시 실효 요청량 기준 약 1.7Gi로 추정했다.

DB 10초 샘플링에서 서비스용 연결 한도는 147(150 중 예약 3), 합계 최대 29(샘플러 2 포함)로 서비스 연결 최대 27이다. 서비스 DB별 최대 dev 3~5, prod 1~2. 구간별 전체 연결 수 최대는 ② 24, ③ Pod 27·Envoy 25, ④ 장애 29·복구 28, ⑤ 28이다. DB별 샘플링은 ③부터 시작했으므로 ①·②의 DB별 실측 및 풀 최대치 도달 시험은 미측정이다. Prod 동시 운영·최대 HPA·롤링 업데이트 연결 예산을 실측 최대치만으로 확정하지 않는다. 관련 문서 정정: #750.

## 4. 기술별 교차 영향

| 항목 | 판정 및 근거 |
| --- | --- |
| Prometheus·Loki·Alloy | 관측 가능한 구간 수집 연속성 및 복구 확인. ④ W1 kubelet scrape 및 Alertmanager 발견 공백, OTLP 재시도 기록. ⑤ 57개 타깃 표본 UP, 업무 로그 3,271행, Alloy 전송 45,620 span 및 Tempo 수신 증가. Grafana UI, 일부 Auth·Menu 로그, Envoy 직접 수집 및 무손실은 미검증. |
| Mesh·Tracing | 정상 트래픽 인가 403 증가 없음. Worker 장애 중 잔존 istiod 1개 및 대체 Pod sidecar 주입 확인. 일부 Pending은 메모리 부족으로 Ready까지 검증할 수 없었다. ④ Tempo 미관측 구간 존재. Tempo는 ③ 이후 liveness 실패 및 재시작 기록이 있고 원인·OOM 여부에 대한 독립 확정은 하지 않는다. 72시간 보관 실측 약 118MB(3일분)는 Dev 측정값이다. |
| Kyverno | 서명 검사 24건 모두 10초 이내, 거부·webhook 실패 0건. 시험 당시 정책 3개 Deny, 신규 Pod의 정책 거부 없음. 이전 Dev 위반 차단 검증을 재사용한다. migration Job 문제는 #742에서 보완했다. |
| Falco | 센서 및 Loki 대조: ② 279건, ③ Pod 584건·Envoy 540건, ⑤ 2,383건 일치. ⑤ 동일 관찰 구간 Sidekick 2,356건 일치. 확인 범위 WARNING 이상 및 syscall/출력 큐 Drop 0, 재시작 증가 0. RabbitMQ W1 감사 확인. W2 재배치는 발생하지 않아 W2 RabbitMQ 감사 대조 미검증. 개별 오탐 전수 판정과 Relay 최종 전달도 미검증. |
| 런타임 | 정상 부하 containerd 오류 0. ③~④ 관찰 구간 W1 68행·W2 19행, ⑤ W1 61행·W2 9행 및 CP NotFound 2행. 반복 행의 독립 장애 건수 환산 및 runc 변경과의 인과관계는 미확정. 증적 범위 신규 Pod 생성·시작 실패 없음. 일부 Pending·Probe 실패 별도 기록. |

Falco의 대표 탐지·Dev Discord 전달 자체는 #717에서 8/8, 최대 2.660초로 확인했다. 공동 시험에서 WARNING 이상 발화가 없었으므로 해당 구간의 Discord 실수신은 별도로 미검증이다. #726·#729에서 Dev 양쪽 Worker의 runc 1.4.5 실제 경로·해시를 검증했으며 W1 RabbitMQ 감사 48/48이 일치했다. W2 RabbitMQ 재배치 미발생은 #734 완료 기준에 명시된 조건부 미검증 사항으로 기록한다.

## 5. 12/24 잔여 시험

| 항목 | 판정 | 결과 및 범위 |
| --- | --- | --- |
| Auth DB 장애 | PASS(업무 복구); 경보·직접 탐지는 미검증 | DB 연결만 약 9분 43초 차단. 기존 토큰 성공 229건, 토큰 없는 요청 58건 401, JWKS 성공 55건. 로그인 실패 후 복구 200, Auth Pod 재시작 증가 없음. 측정 PC 미응답 8건은 원인 미확정. Prometheus 42개 타깃 유지, Hikari timeout 10건 및 Loki WARN 15·ERROR 10 확인. 로그인 실패에도 기존 가용성 경보는 발화하지 않았다. Discord 수신과 CP 런타임(journal 공백)은 미검증이다. Falco Drop·재시작 0, 장애 주입 명령 직접 대응 이벤트 미확인. |
| Timeout·Outlier Detection | PASS(시험 Pod 범위) | 실제 구성을 조회하고 Dev 임시 namespace에서 3초 Timeout 504 및 연속 5xx 후 제외·복귀 확인. 800건 중 시험 의도에 따른 500 15건, 연결 실패 0. 실제 업무 서비스에 장애를 주입하지 않았다. |
| 메시 롤백·복원 | PASS(Local 시험 Pod 범위) | 인가 dry-run → PERMISSIVE → 편입 해제 및 복원 순서 확인. 시험 Pod 교체 순간 일부 요청이 실패했다. 실제 7개 서비스 전체의 무중단 롤링과 Istio 제거는 미검증. #748에 절차 기록. |
| Trace 쿼리 민감정보 | 해결 | #732/#736의 Dev 적용 검증과 #761의 Prod OTLP 선행 구성으로 이관·반영. 공동 시험 당시 원본 Trace에는 민감정보가 포함될 수 있어 원문을 이 문서에 포함하지 않는다. |

Auth DB 장애 시험은 [실행 기록][auth] 및 [관측성·Falco 기록][authobs], 메시 시험은 [롤백 기록][rollback] 및 [Timeout·Outlier 기록][timeout]을 따른다.

## 6. 결론과 후속 관리

- 정상 업무 정합성, Pod·Envoy 복구 및 두 방향 재분산은 확인했다. Worker 장애 시 전체 복제 수 유지가 실패했으므로 무중단·완전 HA 합격으로 표현하지 않는다. 단일 복제 RabbitMQ 및 local-path에 묶인 관측성 구성요소의 노드 장애 한계가 남는다.
- 기존 Dev Falco·Kyverno 대표 검증 및 공동 시험 기록을 재사용한다. 발생하지 않은 W2 RabbitMQ 재배치, 실제 전원 장애, 실제 PDB drain 대기, 공동 시험 Discord 실수신, 모든 로그·Trace 무손실, 전체 최대 부하 및 DB 최대 연결 검증은 미검증 범위를 유지한다. 반복 containerd 오류 및 Tempo 재시작은 기존 관찰 사항이며 새 장애의 인과관계를 단정하지 않는다.
- Prod 자원·스토리지 및 배포/정책 판단은 #735, #739, #752와 연계한다. 위 Dev 수치만으로 Prod 추가 배포나 단일 Worker 장애 수용을 승인하지 않는다.
- 기존 원시 증적은 각 담당자의 보관 기록과 #734 댓글을 참조한다. 본 문서는 기존 결과의 취합이며 원시 로그 전수 재검증이나 새 클러스터 실측을 의미하지 않는다. 미충족 기준은 그대로 남겨 최종 이슈 종료 판단과 구분한다.

[own]: https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/734#issuecomment-8015235287
[availability]: https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/734#issuecomment-7984187695
[eviction]: https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/734#issuecomment-7985743318
[mesh]: https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/734#issuecomment-7986037890
[kyverno]: https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/734#issuecomment-8014670019
[auth]: https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/734#issuecomment-8017222515
[authobs]: https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/734#issuecomment-8017731022
[rollback]: https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/734#issuecomment-8016708627
[timeout]: https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/734#issuecomment-8019305508
