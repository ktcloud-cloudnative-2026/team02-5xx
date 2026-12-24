# 런북

[← README](../README.md)

> 최종 문서 대조: 2026-12-01, main `b14b0fc91842d406fe1a684a06d706c948aa7e27`.
> 실제 장애 시험·복구 결과는 [Order](integration-test/order-hpa.md)·[Cooking·관측성](integration-test/cooking-mq-obs.md)·[Inventory](integration-test/inventory-ct03.md)·[Auth/GitOps](integration-test/auth-cicd.md)를 따른다.
> 아래 명령은 운영 절차이며 이번 문서 작업에서 실행하지 않았다. CT-10 종료 후 공유 Dev 쓰기·장애 시험을 반복하지 않는다.

## 공통 확인 순서

알림이 울리거나 서비스가 이상할 때 이 순서로 본다. dev 명령은 `t2-dev-cp`에 SSH로 접속해 그 노드의 `kubectl`로 실행한다. **prod에는 직접 아무것도 바꾸지 않는다**(CLAUDE.md 8절).

```bash
# 0. 어디에 접속했는지 먼저 (dev 노드는 10.10.22.11~13)
hostname && kubectl config current-context && kubectl get nodes -o wide

# 1. Pod 상태: STATUS·RESTARTS·AGE
kubectl -n peakorder get pods -o wide

# 2. 이상한 Pod의 Events (맨 아래가 최근)
kubectl -n peakorder describe pod <파드> | tail -25

# 3. 로그: 최근 경고·오류 / 직전에 죽은 컨테이너 로그 (서비스 로그 형식에 맞는 줄을 쓴다)
kubectl -n peakorder logs deploy/<서비스> --since=15m | grep -E '"(log\.)?level"[[:space:]]*:[[:space:]]*"(WARN|ERROR)"' | tail -20   # ECS JSON 로그
kubectl -n peakorder logs deploy/<서비스> --since=15m | grep -E ' (WARN|ERROR) ' | tail -20          # 텍스트 로그
kubectl -n peakorder logs <파드> --previous | tail -50

# 4. 최근 배포: Argo CD 상태와 반영된 Git 커밋
kubectl get application -n argocd
kubectl get application <서비스>-dev -n argocd -o jsonpath='{.status.sync.status} {.status.health.status} {.status.sync.revision}{"\n"}'
git log --oneline -5 origin/main -- deploy/apps/<서비스>   # 내 PC 저장소에서

# 5. 의존 대상
kubectl -n peakorder exec rabbitmq-0 -- rabbitmqctl ping
kubectl -n peakorder exec rabbitmq-0 -- rabbitmqctl list_queues name messages consumers
```

- **지난 로그는 Loki에서 본다.** `kubectl logs`는 지금 있는 Pod(와 `--previous`로 직전 컨테이너 하나)만 보여 준다. 이미 교체·삭제된 Pod의 로그나 몇 시간 전 로그는 Grafana Explore → 데이터 소스 **Loki**에서 찾는다(접속 방법: `deploy/platform/logging/README.md` "확인").
  ```logql
  {namespace="peakorder", app="<서비스>"} | json | log_level=~"WARN|ERROR"   # ECS JSON 로그
  {namespace="peakorder", app="<서비스>"} |~ " (WARN|ERROR) "               # 텍스트 로그
  ```
  안 보이면 시간 범위를 넓힌다(로그는 원래 찍힌 시각 기준).
- **로그 형식은 서비스마다 다르다.** K8s ECS JSON: Auth·Cooking·Menu·Order·Inventory(#460)·Payment(#631, Sync 전 환경은 텍스트). ECS의 중첩 log.level과 점으로 표기한 log.level은 도구/출력에 따라 구분하고 위 grep은 두 표기를 허용한다. Loki에서는 json 파싱 후 log_level을 사용한다. Inventory I-20은 실제 상태 전이·Loki 수집을 확인했으며 DB 이력 테이블 기록은 아니다.
- 시각은 **UTC**라 한국 시간은 +9시간이다(ECS의 `@timestamp`).
- `consumers`가 0인 업무 큐는 받는 서비스가 연결돼 있지 않다는 뜻이다(메시지가 쌓인다).
- DB 접속 문제는 아래 [PostgreSQL](#postgresql-t2-db) 절의 "접속이 안 될 때"를 본다.
- Secret은 `-o yaml`로 출력하지 않는다. 결과를 채팅·이슈에 붙일 때 비밀값이 섞이지 않았는지 확인한다.

| 본 것                                      | 다음                                  |
| ------------------------------------------ | ------------------------------------- |
| `CrashLoopBackOff`, RESTARTS가 계속 늘어남 | [CrashLoopBackOff](#crashloopbackoff) |
| `*.dlq` 큐의 `messages`가 0보다 큼         | [DLQ](#dlq)                           |
| 로그에 `이벤트 발행 실패`가 반복           | [Outbox](#outbox)                     |
| 최근 배포 직후부터 이상                    | 아래 각 절의 "되돌리기"               |

## 장애별 대응

`docs/observability.md` 4-2절 알림의 대응 문서다. 알림 규칙의 링크가 깨지지 않도록 **절 제목을 바꾸지 않는다**.

| 알림 (4-2절)                        | 절                                    |
| ----------------------------------- | ------------------------------------- |
| 1 DLQ 메시지                        | [DLQ](#dlq)                           |
| 2 `up == 0`, 3 5xx 비율, 7 Pod 없음 | [공통 확인 순서](#공통-확인-순서)     |
| 4 재시작 반복                       | [CrashLoopBackOff](#crashloopbackoff) |
| 5 Outbox 대기                       | [Outbox](#outbox)                     |

### CrashLoopBackOff

컨테이너가 시작하자마자 죽고, Kubernetes가 간격을 늘려 가며 다시 띄우는 상태다.

```bash
kubectl -n peakorder get pods
kubectl -n peakorder get pod <파드> -o jsonpath='{.status.containerStatuses[0].lastState.terminated.reason} {.status.containerStatuses[0].lastState.terminated.exitCode}{"\n"}'
kubectl -n peakorder logs <파드> --previous | tail -50
kubectl -n peakorder describe pod <파드> | tail -25
```

| 보이는 것                                                 | 흔한 원인                                              | 조치                                                                                                             |
| --------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `OOMKilled`, 종료 코드 137                                | 메모리 제한(limits) 초과                               | 자원 값 또는 `JAVA_TOOL_OPTIONS`(`-XX:MaxRAMPercentage`)을 고치는 PR                                             |
| 로그에 `password authentication failed`, `fe_sendauth`    | DB Secret 값·키 문제                                   | Secret 키 확인(`kubectl -n peakorder get secret <서비스>-db` → DATA 수), [PostgreSQL](#postgresql-t2-db) 접속 표 |
| `RABBITMQ_PORT`에 `tcp://…`가 들어가 숫자 변환 오류       | Service 이름 `rabbitmq`로 자동 주입된 환경 변수와 충돌 | Deployment에 `enableServiceLinks: false` + `RABBITMQ_PORT: "5672"` (#161)                                        |
| Flyway `Validate failed`, `checksum mismatch`             | 이미 적용된 마이그레이션 파일이 바뀜                   | 적용된 `V*.sql`은 고치지 않고 새 버전 파일로 바꾼다. DB 담당과 확인                                              |
| Events에 `Startup probe failed`가 반복                    | 기동이 제한 시간 안에 끝나지 않음(Cooking은 최대 2분)  | 로그에서 멈춘 지점(DB·RabbitMQ 연결 등) 확인                                                                     |
| 상태가 `CreateContainerConfigError` (CrashLoopBackOff 전) | 참조한 Secret이나 키가 없음                            | `kubectl -n peakorder get secret <이름>`으로 존재·DATA 수 확인                                                   |
| 상태가 `ImagePullBackOff`                                 | 이미지 태그 오타, GHCR 접근                            | overlay의 이미지 태그·GHCR 게시 확인                                                                             |

- 배포 교체 중 **이전 Pod**가 `Terminating` 뒤 `Error`로 보이는 것은 종료 신호로 내려가며 0이 아닌 코드로 끝난 것으로, 새 Pod가 `1/1`이면 장애가 아니다(#190에서 확인).

**되돌리기**: 원인이 최근 배포라면 **Git에서 되돌리는 PR**(이전 이미지 태그·설정으로)을 올려 병합하고 Argo CD에서 Sync한다. `kubectl edit`·`apply`로 직접 고치지 않는다(Git과 달라지고 다음 Sync에서 덮어써진다). dev에서 급히 Argo CD 화면의 이전 버전 Sync(History and Rollback)가 필요하면 Argo CD 담당과 먼저 상의한다.

### DLQ

처리하지 못한 이벤트가 DLQ(Dead Letter Queue)에 들어갔다. 받는 쪽이 메시지를 거절하면 RabbitMQ가 DLX(`peakorder.dlx`)를 거쳐 `<업무 큐>.dlq`로 옮긴다.

| DLQ                           | 무엇이 실패했나                                                         | 담당    |
| ----------------------------- | ----------------------------------------------------------------------- | ------- |
| `cooking.order-confirmed.dlq` | Cooking이 OrderConfirmed(EV-01)를 처리하지 못함 → 조리 전표가 안 생김   | Cooking |
| `order.cooking-completed.dlq` | Order가 CookingCompleted(EV-02)를 처리하지 못함 → 주문이 완료로 안 바뀜 | Order   |

**언제 DLQ로 가나** ([이벤트 명세](events/notion-draft.md) "발행·재시도·DLQ")

- 형식 오류·필수값 누락·잘못된 값·존재하지 않는 주문·처리할 수 없는 상태: 재시도 없이 바로
- DB 연결 같은 일시적 오류: 첫 시도 포함 3번(1초·2초 간격) 실패한 뒤

**확인**

```bash
kubectl -n peakorder exec rabbitmq-0 -- rabbitmqctl list_queues name messages consumers | grep -E 'dlq'
kubectl -n peakorder logs deploy/<받는 서비스> --since=30m | grep -E '"(log\.)?level"[[:space:]]*:[[:space:]]*"(WARN|ERROR)"' | tail -20   # ECS JSON 로그(Cooking·Order)
kubectl -n peakorder logs deploy/<받는 서비스> --since=30m | grep -E ' (WARN|ERROR) ' | tail -20          # 텍스트 로그(그 외)
```

**메시지 내용 확인** — 확인할 것은 본문의 `eventId`·`orderId`와 헤더 `x-death`(거절 이유·원래 큐·횟수·시각)다.

RabbitMQ Pod 안의 `rabbitmqadmin`(v2)을 쓴다. 계정은 Pod 안 환경 변수로 넘겨 **비밀번호를 출력하거나 셸 기록에 남기지 않는다.**

```bash
RA='RABBITMQADMIN_USERNAME="$RABBITMQ_DEFAULT_USER" RABBITMQADMIN_PASSWORD="$RABBITMQ_DEFAULT_PASS" rabbitmqadmin'
kubectl -n peakorder exec rabbitmq-0 -- sh -c "$RA queues list"     # 큐별 메시지 수·소비자 수
Q=cooking.order-confirmed.dlq     # 알림의 queue 라벨에 맞춘다: cooking.order-confirmed.dlq 또는 order.cooking-completed.dlq
kubectl -n peakorder exec rabbitmq-0 -- sh -c "$RA get messages --queue $Q --count 5 --ack-mode ack_requeue_true"
```

- 어느 DLQ인지는 알림 `RabbitMQDeadLetterQueueNotEmpty`의 `queue` 라벨이나 위 `queues list`의 메시지 수로 정한다(위 표: Cooking 실패 / Order 실패).
- ⚠️ **`get messages`는 반드시 `--ack-mode ack_requeue_true`로 실행한다.** 기본값(`ack_requeue_false`)은 꺼낸 메시지를 **큐에서 지운다.** 지운 DLQ 메시지는 되돌릴 수 없다.
- 출력 열: `payload`(본문 — `eventId`·`orderId`), `properties`(헤더 — `x-death`), `redelivered`, `exchange`, `routing_key`, `message_count`(꺼낸 뒤 남은 수). `ack_requeue_true`로 본 메시지는 큐에 다시 들어가며 `redelivered`가 `true`로 바뀌거나 순서가 바뀔 수 있다(DLQ에서는 문제없다).
- 명령 형식은 2026-11-25 dev에서 빈 DLQ로 확인했다(#336). **메시지가 있을 때 `x-death`가 `properties`에 어떻게 보이는지는 아직 확인하지 않았다.**
- 위 로그(받는 서비스의 WARN·ERROR)로도 실패한 `eventId`·`orderId`와 이유를 찾을 수 있다.

**관리 화면(15672)**: 계정은 `rabbitmq-secret`의 `username`(dev는 `peakorder`, `administrator` 권한)이다. Secret 값은 **base64를 풀어서** 입력한다(`kubectl -n peakorder get secret rabbitmq-secret -o jsonpath='{.data.username}' | base64 -d`; 비밀번호도 같은 방법으로 보되 채팅·이슈에 붙이지 않는다). 2026-11-23의 `Not authorized`는 계정·권한 문제가 아니었다 — 같은 계정으로 관리 API(`rabbitmqadmin show overview`) 로그인이 되는 것을 2026-11-25에 확인했다(#336). 화면은 port-forward로만 보고, 공용 cp에서 이미 쓰이는 포트(3000·18082 등)와 겹치지 않는 번호를 쓴다.

| 원인                                    | 조치                                                     |
| --------------------------------------- | -------------------------------------------------------- |
| 보낸 쪽 형식·값 오류(필수값 누락 등)    | 보낸 서비스 담당에게 `eventId`·본문을 공유하고 코드 수정 |
| 존재하지 않는 주문, 처리할 수 없는 상태 | Order 담당과 주문 상태 확인                              |
| 일시적 오류(재시도 소진)                | 원인(DB·네트워크)을 먼저 해결                            |

**재처리는 아직 정하지 않았다(미정).** 팀 합의 전에는 DLQ 메시지를 지우거나(purge) 업무 큐에 다시 넣지 않는다([이벤트 명세](events/notion-draft.md): 임의로 재주입하거나 새 `eventId`로 바꾸지 않음). 이슈를 만들어 `eventId`·`orderId`·`x-death`·원인을 기록하고 담당자와 처리 방법을 정한다.

- 참고: 받는 쪽은 `eventId`로 중복을 막는다(`processed_events`, Cooking은 `cooking_tickets.order_id` UNIQUE도). 같은 메시지가 다시 들어와도 두 번 처리되지 않지만, 재주입 방법과 주체는 합의 후 이 절에 추가한다.
- 업무 큐의 dead-letter 설정(`x-dead-letter-*`)은 큐를 처음 만들 때 정해진다. 바꾸려면 큐를 지우고 다시 만들어야 하므로 큐 설정을 임의로 바꾸지 않는다.

### Outbox

서비스는 보낼 이벤트를 먼저 DB의 `outbox_events`에 `PENDING`으로 저장하고, 1초마다 RabbitMQ로 발행한 뒤 `SENT`로 바꾼다(Cooking·Order 같은 구조, #52). `PENDING`이 쌓이면 발행이 막힌 것이다.

- 발행에 실패하면 **그 relay가 잠근 배치 안에서** 뒤의 이벤트 발행을 중단하고 PENDING으로 남긴다. 두 서비스 모두 FOR UPDATE SKIP LOCKED를 사용하므로 다른 Pod는 잠기지 않은 행을 발행할 수 있다. 전체 Pod를 통틀어 하나의 실패가 모든 후속 발행을 막거나 전역 순서를 보장하는 구조는 아니다.
- 성공 판정은 브로커 확인(publisher confirm)을 받고, 라우팅할 큐가 없어 되돌아오지(return) 않았을 때만이다.

**확인**

```bash
kubectl -n peakorder logs deploy/<서비스> --since=15m | grep -A3 '이벤트 발행 실패' | tail -20

# t2-db에서 (읽기만)
sudo -u postgres psql -d cooking_dev -c "SELECT event_type, count(*), min(created_at) FROM outbox_events WHERE status = 'PENDING' GROUP BY event_type;"
# Order는 -d order_dev
```

원인 메시지(아래 표)가 찍히는 위치는 로그 형식에 따라 다르다. 그래서 위 명령은 `-A3`으로 다음 줄까지 본다.

- Cooking: `이벤트 발행 실패 …` 같은 줄 끝에 원인 메시지가 붙는다.
- ECS JSON 로그에서 예외를 함께 남기는 경우(Order, #271): 같은 줄의 `error.message`(원인)·`error.type`·`error.stack_trace` 필드에 들어간다(로컬 근거와 Dev #412의 실제 조회 결과를 구분해 확인했다).
- 텍스트 로그(ECS 적용 전 서비스): 원인이 다음 줄의 예외 메시지에 있다.

| 로그 메시지 (Cooking·Order 같음)                          | 원인                                                       | 조치                                                                                                                             |
| --------------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `라우팅할 큐가 없어 메시지가 반환되었습니다(바인딩 필요)` | 받는 쪽 큐가 아직 없음(받는 서비스가 안 떴거나 큐 선언 전) | 받는 서비스 Pod와 `list_queues`로 큐 확인. 큐가 생기면 자동으로 발행된다. 받는 서비스가 나중에 배포되는 동안은 정상(#162 README) |
| `발행 확인을 받지 못했습니다`, 연결 오류                  | RabbitMQ 연결 문제                                         | `rabbitmq-0` 상태·`rabbitmqctl ping`, 5672 허용(NetworkPolicy #166)                                                              |
| `브로커가 메시지를 거부했습니다`                          | 브로커가 거부(nack)                                        | `kubectl -n peakorder logs rabbitmq-0`                                                                                           |

- 원인을 해결하면 다음 주기(1초)에 자동으로 발행된다.
- **`status`를 직접 `SENT`로 바꾸거나 행을 지우지 않는다.** 이벤트가 사라져 주문이 완료되지 않거나 전표가 생기지 않는다.
- 알림 5번 지표(`cooking_outbox_pending` 등)는 아직 구현 전이다. 그 전까지는 위 SQL과 로그로 확인한다.

### Tracing

분산 추적 수집 경로는 `백엔드 → Alloy(DaemonSet) → Tempo → Grafana`이고 모두 `monitoring` namespace에 있다. 이 경로가 끊겨도 **업무 요청은 정상 처리**된다. 그동안의 Trace는 유실될 수 있다.

| 알림 | 뜻 | 먼저 볼 것 |
| --- | --- | --- |
| `TempoDown` | Tempo가 응답하지 않음 | `tempo-0` 상태·Events, PVC, 노드 |
| `AlloyDown` | Alloy가 없거나 일부 노드에서 준비 안 됨(로그 수집도 영향) | DaemonSet `alloy`, 해당 노드 |
| `TraceExportStuck` | Alloy 대기열이 비지 않고 전송도 없는 상태가 2분 넘게 이어짐 | Tempo 상태, Alloy 로그의 전송 오류 |
| `TraceSpansDropped` | 최근 10분 안에 버렸거나 받지 않은 span이 있음 | Alloy 로그, Alloy 메모리(memory_limiter) |

```bash
kubectl -n monitoring get pods -o wide | grep -E 'alloy|tempo'
kubectl -n monitoring describe pod tempo-0 | tail -20
kubectl -n monitoring logs ds/alloy -c alloy --since=15m | grep -iE 'error|drop|refus' | tail -20
kubectl -n monitoring logs tempo-0 --since=15m | grep -iE 'level=(warn|error)' | tail -20
```

- 원인을 해결하면 `TempoDown`·`AlloyDown`·`TraceExportStuck`은 저절로 해제된다. `TraceSpansDropped`는 마지막 실패 후 약 10분 뒤 해제된다.
- 버려진 Trace는 되살릴 수 없다. 같은 시간의 흐름은 Loki 로그로 확인한다.
- Alloy·Tempo를 설치하지 않은 환경에서는 `AlloyDown`·`TempoDown`이 울린 상태로 남는다.
- Alloy는 Tempo로 보내기 전에 span의 URL 속성(`http.url`·`url.full` 등)에서 쿼리 문자열을 지우고, 다른 속성의 `email=` 값은 `REDACTED`로 가린다(#732). Trace에서 쿼리 값이 보이지 않는 것은 정상이다.
- 처리 오류가 나면 그 span은 Tempo로 가지 않고 버려진다(`error_mode = "propagate"`, 개인정보를 남기기보다 Trace 유실을 택함). 오류가 난 span과 같은 요청으로 함께 받은 span 묶음 전체가 거부될 수 있다. 이때 `otelcol_receiver_refused_spans_total`이 늘어 `TraceSpansDropped`가 울린다. 위 Alloy 로그 명령에서 `transform`·`ottl`이 들어간 오류를 확인한다.
- 적용 전에 저장된 Trace는 소급해서 지워지지 않고 Tempo 보관 기간(72시간)이 지나면 만료된다. 만료 전까지 Trace 속성 화면을 캡처·공유하지 않는다. 실제 사용자 개인정보가 들어간 것이 확인되면 담당자와 Tempo 데이터 삭제 여부를 판단한다.

#### 쿼리 문자열 제거 확인(#732)

가짜 값과 직접 정한 Trace ID로 요청한 뒤 Tempo에서 그 Trace 전체를 받아, Trace가 저장됐는지 먼저 보고 가짜 값이 남은 위치를 센다. 결과에는 가짜 값만 나온다.

```bash
read -r -p 'dev 주소(https://...): ' BASE        # 주소는 기록·공유하지 않는다
T1=$(openssl rand -hex 16)
H1="traceparent: 00-$T1-$(openssl rand -hex 8)-01"
curl -s -o /dev/null -w '%{http_code}\n' -H "$H1" "$BASE/api/v1/auth/email-availability?email=scrub1224a%40example.com"
# 30초 뒤
kubectl -n monitoring port-forward svc/tempo 3200:3200 >/dev/null 2>&1 &
sleep 3
curl -s -H 'Accept: application/json' localhost:3200/api/traces/$T1 > t1.json; wc -c t1.json
grep -o '"service.name","value":{"stringValue":"[^"]*"' t1.json | sort | uniq -c   # peakorder-gateway·auth-service가 있어야 함
grep -o scrub1224 t1.json | wc -l                                                    # 0이어야 함
kill %1; rm -f t1.json
```

- Trace가 비어 있으면(`wc -c`가 0) 판정하지 않는다. 조금 기다렸다가 다시 받는다.
- 0이 아니면 제거 실패다. 같은 파일에서 `grep -o '"key":"[^"]*","value":{"stringValue":"[^"]*scrub1224[^"]*"'`로 위치를 확인하고, 원인을 고치기 전까지 이 변경을 prod로 넘기지 않는다. 제거가 동작하지 않는 상태로 운영할 수 없으면 Git revert PR로 되돌리는 것이 아니라(되돌리면 쿼리가 다시 저장됨) Gateway·백엔드의 Trace 전송을 끄는 쪽을 담당자와 정한다.

## PostgreSQL (t2-db)

### 구성

| 항목      | 값                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 서버      | t2-db `10.10.22.10` (Ubuntu 24.04, 강사 제공 VM)                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 버전      | PostgreSQL 16 (Ubuntu 기본 패키지)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 포트      | 5432                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| DB        | `서비스_환경` 12개 (예: `inventory_dev`, `inventory_prod`)                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 계정      | `서비스_환경_user` 12개 (예: `inventory_dev_user`). 계정마다 자기 DB만 접속 가능                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 접속 허용 | dev DB는 dev 노드(.11~.13)에서만, prod DB는 prod 노드(.21~.23)에서만 (`pg_hba.conf`)                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 비밀번호  | 문서·Git·채팅에 기록하지 않음. 서비스는 Secret `<서비스>-service-db`의 `DB_URL`·`DB_USER`·`DB_PASSWORD` 키로 받음(Order·Payment·Cooking과 같은 형식. Menu는 `menu-service-db`에 `MENU_DB_*` 키를 쓰는 예외). dev Secret은 비밀번호를 관리하는 DB 담당이 `peakorder` 네임스페이스에 직접 만들고, 이슈에는 이름·키 존재만 남김(#112, 2026-11-23 합의). Prod Secret은 #419·#415에 승인된 생성/동기화 담당·검증 기록이 있고 [GitOps Secret 계약](../deploy/argocd/README.md#prod-secret-계약-이름키만-값은-git-밖)을 따른다 |
| 백업      | 매일 18:30 `pg_dump`(VM 가동 중, 12/24 #765에서 03:00→18:30), `/var/backups/postgresql/peakorder`, 7일 보관                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 최대 연결 | max_connections 150(서비스용 147, 관리자 예약 3). 2026-11-26 100→150 (#186), 설정은 postgresql.auto.conf                                                                                                                                                                                                                                                                                                                                                                                                                |

서비스: auth, menu, inventory, order, payment, cooking

### 설치 기록 (2026-11-13, 남규리)

```bash
# 1. 설치
sudo apt update
sudo apt install -y postgresql

# 2. 계정·DB 12개 (비밀번호는 \password로 따로 입력)
for s in auth menu inventory order payment cooking; do
  for e in dev prod; do
    sudo -u postgres psql -v ON_ERROR_STOP=1 \
      -c "CREATE ROLE ${s}_${e}_user WITH LOGIN;" \
      -c "CREATE DATABASE ${s}_${e} OWNER ${s}_${e}_user;" \
      -c "REVOKE CONNECT ON DATABASE ${s}_${e} FROM PUBLIC;"
  done
done

# 3. 바깥 주소에서 접속 받기 (재시작 필요)
sudo -u postgres psql -c "ALTER SYSTEM SET listen_addresses = 'localhost,10.10.22.10';"

# 4. 출입 명단: /etc/postgresql/16/main/pg_hba.conf 끝에 추가 (원본은 pg_hba.conf.bak)
# host  <dev DB 6개>   all  10.10.22.11/32 ~ .13/32  scram-sha-256
# host  <prod DB 6개>  all  10.10.22.21/32 ~ .23/32  scram-sha-256
sudo systemctl restart postgresql
```

- dev 파드 → dev DB: 비밀번호 요청까지 도달 확인
- dev 파드 → prod DB: `no pg_hba.conf entry`로 차단 확인 (DB가 본 주소는 노드 IP)
- prod 노드 → 5432 포트 연결 확인 (prod에는 시험용 파드를 만들지 않음)

**설정 점검 기록 (2026-11-23)**

- `pg_hba.conf`는 원본(`pg_hba.conf.bak`) 대비 위 dev·prod 허용 줄만 추가됨.
- `listen_addresses = 'localhost,10.10.22.10'`은 `ALTER SYSTEM`으로 `/var/lib/postgresql/16/main/postgresql.auto.conf`에 저장되며 실제 적용값 동일.
- `postgresql.conf`는 설치 시점 그대로. 세 파일 모두 11/13 이후 수정 없음.

### Secret 만들기 (dev)

Menu를 제외한 Auth·Inventory·Order·Payment·Cooking 공통 절차입니다. `<서비스>`만 바꿔 씁니다. Menu는 키 이름이 달라 아래 'Menu' 절차를 따릅니다.

```bash
hostname                                   # dev인지 확인. prod면 멈춘다
kubectl -n peakorder get secret --show-labels | grep service-db   # 같은 이름이 있으면 덮어쓰지 않는다
set +o xtrace   # 명령 추적이 켜져 있으면 끈다(비밀번호가 출력되지 않게)
read -s -p "<서비스>_dev_user 비밀번호: " DBPW; echo               # 화면·기록에 남지 않게 입력
kubectl -n peakorder create secret generic <서비스>-service-db \
  --from-literal=DB_URL=jdbc:postgresql://10.10.22.10:5432/<서비스>_dev \
  --from-literal=DB_USER=<서비스>_dev_user \
  --from-file=DB_PASSWORD=<(printf '%s' "$DBPW")
unset DBPW
kubectl -n peakorder label secret <서비스>-service-db app=<서비스>-service team=team02
kubectl -n peakorder describe secret <서비스>-service-db           # 키 3개와 크기만 확인(값은 안 보임)
```

- 금지: `kubectl get secret -o yaml` 결과를 공유하지 않는다(base64는 암호화가 아님).
- 비밀번호는 `--from-file`과 프로세스 치환으로 넘겨 kubectl 명령 인수(프로세스 목록)에 남지 않게 한다. `printf`는 셸 내장 명령이라 별도 프로세스 인수가 생기지 않는다.
- 연결 풀: #186 기준으로 서비스 Deployment에 `SPRING_DATASOURCE_HIKARI_MAXIMUM_POOL_SIZE=4`, `SPRING_DATASOURCE_HIKARI_MINIMUM_IDLE=1`을 권장합니다(t2-db 한 대에 DB 12개, `max_connections` 150 — #186 연결 예산).

현황 (2026-11-26)

| Secret                                                         | 상태                              |
| -------------------------------------------------------------- | --------------------------------- |
| `order-service-db`, `payment-service-db`, `cooking-service-db` | 기존                              |
| `auth-service-db`, `inventory-service-db`                      | 11/23 DB 담당 생성                |
| `menu-service-db`                                              | Menu 배포 때 생성(키 `MENU_DB_*`) |

#### Menu (`menu-service-db`, 키 이름이 다름)

```bash
set +o xtrace
read -s -p "menu_dev_user 비밀번호: " DBPW; echo
kubectl -n peakorder create secret generic menu-service-db \
  --from-literal=MENU_DB_URL=jdbc:postgresql://10.10.22.10:5432/menu_dev \
  --from-literal=MENU_DB_USERNAME=menu_dev_user \
  --from-file=MENU_DB_PASSWORD=<(printf '%s' "$DBPW")
unset DBPW
kubectl -n peakorder label secret menu-service-db app=menu-service team=team02
kubectl -n peakorder describe secret menu-service-db
```

키는 `deploy/apps/menu-service/README.md`의 Secret 표를 따른다. 실제로 만들기 전에 Menu 담당과 키 이름을 확인한다.

### 접속이 안 될 때

| 오류                                | 뜻                         | 확인할 것                                                                  |
| ----------------------------------- | -------------------------- | -------------------------------------------------------------------------- |
| `no pg_hba.conf entry for host`     | 출입 명단에 없는 주소나 DB | dev 클러스터에서 prod DB에 접속하지 않았는지, DB 이름이 맞는지             |
| `fe_sendauth: no password supplied` | 비밀번호가 전달되지 않음   | Deployment가 Secret의 `DB_PASSWORD`를 읽는지                               |
| `password authentication failed`    | 비밀번호가 틀림            | Secret 값, 계정 이름                                                       |
| `Connection refused` / 시간 초과    | DB가 꺼졌거나 문이 닫힘    | t2-db에서 `sudo systemctl status postgresql`, `sudo ss -tlnp \| grep 5432` |

파드 안에서 비밀번호를 직접 입력하지 않습니다. `kubectl run -it` 세션은 컨테이너 로그에 남을 수 있습니다.

### 백업 확인과 복원

```bash
# 가장 최근 백업 결과 (그날 날짜의 OK 12줄이면 정상)
sudo tail -n 12 /var/backups/postgresql/peakorder/backup.log

# 시험용 DB에 되살려 보기 (진짜 DB는 건드리지 않음)
cd /tmp
sudo -u postgres psql -Atc "select datname from pg_database where datname='restore_test'"   # 아무것도 안 나와야 함. 나오면 멈추고 확인
sudo -u postgres createdb restore_test
sudo -u postgres pg_restore --no-owner --exit-on-error -d restore_test /var/backups/postgresql/peakorder/<DB>_<날짜>.dump; echo "종료 코드 $?"
sudo -u postgres psql -d restore_test -c "\dt"
sudo -u postgres dropdb restore_test
```

- 복원 시험이 데이터까지 읽을 수 있는지 보는 확인이다. `pg_restore --list`는 덤프 목차만 읽으므로 파일이 잘리지 않았는지 보는 빠른 확인일 뿐, 데이터 전체 검증은 아니다.

- 스크립트: `/usr/local/bin/pg-backup-peakorder.sh`
- 예약: `/etc/cron.d/pg-backup-peakorder` (매일 18:30 KST, postgres 계정). 1회에 DB 12개 약 1초(12/24 실측)
- **VM이 꺼져 있으면 실행되지 않습니다.** t2-db는 매일 19:00~09:02에 꺼지므로 03:00 예약은 12/03 이후 한 번도 돌지 않았습니다(#739에서 발견, #765에서 변경). 예약 시간을 바꿀 때는 VM 가동 시간 안인지 `last -x reboot shutdown`으로 확인합니다.
- 보존: 스크립트 마지막 줄 `find "$DIR" -name '*.dump' -mtime +7 -delete`가 지웁니다. GNU find는 수정 후 경과 시간을 24시간 단위로 내림해 7보다 큰 것을 고르므로 **실제로는 8일(192시간) 이상 지난 덤프**가 지워집니다. 이름 조건이 `*.dump`뿐이라 **수동 백업(`*_manual-*.dump`)도 같은 기준으로 지워집니다.** 개수가 아니라 날짜 기준이라, 오래 쉬고 처음 실행되면 그날 덤프만 남습니다. 지우면 안 되는 덤프는 실행 전에 다른 폴더로 복사합니다(12/24 이전 덤프 104개는 `/var/backups/postgresql/peakorder-keep-20261224`에 보존, 같은 폴더의 `SHA256SUMS`로 `sha256sum -c` 확인).
- 수동 백업은 스크립트를 실행하지 말고 `pg_dump`를 직접 씁니다(스크립트를 돌리면 위 삭제도 함께 실행됨). 이름은 자동 백업과 겹치지 않게 `<DB>_manual-<날짜-시각>.dump`로 합니다. 오래 남겨야 하는 수동 백업은 8일이 지나기 전에 보존 폴더로 옮깁니다.

```bash
D=/var/backups/postgresql/peakorder; TS=$(date +%Y%m%d-%H%M)
sudo -u postgres pg_dump -Fc -d order_prod -f $D/order_prod_manual-$TS.dump
sudo -u postgres pg_restore --list $D/order_prod_manual-$TS.dump > /dev/null && echo OK   # 목차 읽기(빠른 확인). 데이터 확인은 위 복원 시험
```

- 백업 파일은 t2-db에만 있으므로 VM 자체가 고장 나면 함께 사라집니다.

**시험 기록**

| 날짜             | 내용                                                                                                                                    |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-17       | 백업 파일 12개 생성만 확인                                                                                                              |
| 2026-11-23 09:28 | `order_dev_2026-11-23.dump`(03:00 백업)를 `restore_test`에 `pg_restore --no-owner` → 오류 없이 표 9개 복원 확인 → `dropdb restore_test` |
| 2026-12-24 15:46 | prod 6개 수동 백업, `order_prod`·`cooking_prod`를 `restore_test`에 복원 → 종료 코드 0, 표 9·6(원본과 같음), Flyway V6·V3 → 삭제 (#739) |
| 2026-12-24 16:42 | 예약 변경 시험(임시로 16:42 예약): cron 실행 기록, OK 12줄, 덤프 12개 `pg_restore --list` 통과, `order_prod` 복원 표 9개, 7일 지난 덤프 삭제 확인(보존 사본 104개 유지) → 18:30으로 변경 (#765). 덤프 확인은 `pg_restore --list`(목차)와 `order_prod` 복원 1건. 정규 18:30 실행은 다음 가동일에 확인 |
| 2026-12-24 17:00 | 보존 사본 104개 `SHA256SUMS` 생성·`sha256sum -c` 통과, 104개 `pg_restore --list` 통과. 원본과 체크섬 대조는 원본이 남은 수동 백업 6개만 가능(일치). 나머지 98개는 16:42 실행에서 원본이 지워져 개수 대조만 함 (#765) |

### 비밀번호 바꾸기

```bash
sudo -u postgres psql -c "\password <계정>"
```

바꾼 뒤 해당 서비스의 Secret도 함께 바꿔야 합니다.

### 설정 변경·재시작 (max_connections 등)

재시작이 필요한 설정을 바꾸면 모든 서비스의 DB 연결이 몇 초 끊깁니다. 팀에 시간을 공지하고, 시험이 없는 시간에 합니다.

```bash
sudo -u postgres psql -c "show max_connections;"                  # 1. 현재 값 확인
sudo cp /var/lib/postgresql/16/main/postgresql.auto.conf \
  /var/backups/postgresql/postgresql.auto.conf.$(date +%Y%m%d)      # 2. 날짜 붙여 백업
sudo -u postgres psql -c "ALTER SYSTEM SET max_connections = 150;" # 3. 변경
sudo systemctl restart postgresql && sudo systemctl is-active postgresql   # 4. 재시작
sudo -u postgres psql -c "show max_connections;"                  # 5. 적용값 확인
# 6. 1~2분 뒤 dev DB 6개가 다시 연결됐는지, 메모리 여유 확인
sudo -u postgres psql -c "select datname, count(*) from pg_stat_activity where datname like '%\_dev' group by datname;"
free -h
```

- 되돌리기: `ALTER SYSTEM RESET <설정>;` 후 재시작합니다.
- 주의: Swap이 없습니다(메모리 3.8GiB). 연결 수를 크게 늘리지 않습니다.
- `pg_hba.conf` 변경은 재시작이 아니라 `sudo systemctl reload postgresql`로 반영합니다.

**변경 기록**

| 날짜             | 내용                                                                                                 |
| ---------------- | ---------------------------------------------------------------------------------------------------- |
| 2026-11-26 09:31 | `max_connections` 100→150 적용(남규리), 백업 `/var/backups/postgresql/postgresql.auto.conf.20261126` |

## CT-10 종료 후 운영 기준 (2026-12-01)

- [최종 보고](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/193#issuecomment-7302543482): 개인 통합/회귀·Prod 합의 범위 검증·개인 PR 6개 병합 완료. 12/1 14:28 KST 담당자 보고로 Dev 영업/접수 false/false 복원, 전후 주문 건수·예약 상태 불변·진행 중 주문/보류 예약 없음.
- Prod 실제 주문·결제·조리 E2E 미검증, Prod HPA·모니터링 미적용이다. Dev 명령을 Prod 변경 승인으로 해석하지 않는다. Prod 서비스 변경은 Git PR→검토/병합→순차 수동 Sync를 유지한다.
- 롤백은 Git 태그 되돌림 PR을 사용한다. #415 CT-09의 Frontend Dev 롤백61초·복원2분50초는 Prod/DB 역마이그레이션 실증이 아니다.
- max_connections150·서비스용147, Hikari4/1. 보수적 Dev120+Prod24=144는 계산이며 동시 최악 연결 실측이 아니다. [#186 종료 범위](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/186#issuecomment-7302549686)와 추가 쓰기 부하 제외를 유지한다.
- ECS @timestamp UTC와 DB 표시 시각을 구분한다. #415 R-01은 실제 KST와 일부 DB 값9시간 차이를 관찰했으며 **원인 미확인**이다. 타임존/서버 시계 원인을 단정하거나 업무 시각·데이터를 일괄 보정하지 않는다.
- Loki 보관3일 이후의 과거 로그는 사라질 수 있다. 영상·캡처·기존 검증 기록을 연결하고 현재 조회0을 당시 시험 실패로 바꾸지 않는다. 외부 알림 채널은 미구현이며 Alerts 화면 확인과 통지 성공을 구분한다.
- inventory_histories 미기록(#461), 환불 reason 고정(#150), 장애 중 취소 경합·RabbitMQ/Cooking health 결합은 알려진 한계다. 일반 DLQ 자동 재주입·수동 확인 주문 재처리 API는 추가하지 않는다.
