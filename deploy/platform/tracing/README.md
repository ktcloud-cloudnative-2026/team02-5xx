# 분산 추적 저장소 (Tempo, dev·prod)

#552, [ADR 0002](../../../docs/adr/0002-distributed-tracing.md). 이 단계는 저장소와 조회 화면만 만든다. Trace는 Alloy 수신(#563)과 앱 계측(#580)이 반영돼야 들어온다. dev는 백엔드 6개 overlay가 `deploy/components/tracing`을 참조해 전송을 켠다(#610). Local은 꺼짐이다. prod는 #761에서 저장소(Tempo)와 Alloy 수신 경로만 만들고, 서비스 전송(overlay의 component 참조)은 서비스 Sync 일정에 맞춰 따로 켠다. dev에서 끄려면 overlay의 component 참조를 지운다.

## 파일

| 파일 | 내용 |
| --- | --- |
| `tempo-values.yaml` | Tempo Helm values |
| `deploy/argocd/dev/tracing.yaml` | Argo CD Application `tracing-dev` (수동 Sync, AppProject `monitoring-dev`) |
| `deploy/argocd/prod/tracing.yaml` | Argo CD Application `tracing-prod` (수동 Sync, AppProject `monitoring-prod`, #761) |
| `deploy/platform/prod/logging/alloy-values.yaml` | prod Alloy. #761부터 덮어쓰지 않고 공통 설정(로그·Falco·Trace 경로)을 그대로 쓴다 |
| `deploy/platform/prod/tracing/tempo-ingress.yaml` | prod Tempo 접근 제한 NetworkPolicy(#761, `tracing-prod`의 Git source) |
| `deploy/platform/prod/logging/alloy-ingress.yaml` | prod Alloy OTLP·지표 수신 제한 NetworkPolicy(#761, `logging-prod`) |
| `deploy/platform/prod/monitoring/values.yaml` | prod 모니터링. #761부터 Tempo 수집·Alloy Trace 지표·Tempo 데이터 소스는 공통 값을 쓰고, Trace 알림 3개를 prod 알림 목록에 둔다 |
| `deploy/platform/monitoring/values.yaml` | Grafana 데이터 소스 `Tempo` |

## 구성

| 항목 | 값 |
| --- | --- |
| 차트 / 이미지 | `grafana-community/tempo` 3.2.1 / `grafana/tempo:3.1.1` |
| 형태 | StatefulSet 1개, `local-path` PVC 5Gi |
| 보관 | 72시간 |
| 수신 | OTLP gRPC 4317, HTTP 4318 (`tempo.monitoring.svc.cluster.local`) |
| 조회 | 3200 (Grafana만 사용, 외부 노출 없음) |
| 자원 | request 100m / 256Mi, limit 메모리 512Mi (dev 부하 없는 실측 118Mi, 조정 없음. 부하 중 값은 미확인) |

- 인증 없이 클러스터 안에서만 접근한다.
- 앱은 OTLP만 쓴다. Jaeger 수신(14250·14268·6831·6832)은 차트 기본값대로 함께 열린다. 차트 3.2.1은 `jaeger`를 null로 지우면 렌더가 실패한다. 클러스터 내부 전용이다.
- `local-path`라 Pod가 노드에 묶인다. 그 노드를 내리면 Trace 저장·조회가 중단된다. 업무 요청에는 영향이 없다.

## 적용 (dev, 병합 후)

이중화 장애 시험 일정과 맞춰 진행한다. `t2-dev-cp`에서 실행하며 `monitoring` namespace에만 만든다.

1. 노드 메모리 여유 확인: `kubectl top nodes`
2. 최신 `main`의 `deploy/argocd/dev/tracing.yaml`을 server dry-run 후 적용한다.
3. 상태가 `OutOfSync`인지, 만들 리소스가 ConfigMap·Service 2개·ServiceAccount·StatefulSet뿐인지 확인한다.
4. `tracing-dev`를 `ServerSideApply=true`로 Sync한다.
5. Tempo Pod가 Ready가 된 뒤, `monitoring-dev`에서 `monitoring-kube-prometheus-grafana-datasource` ConfigMap만 선택 Sync한다.
6. Grafana Explore에서 `Tempo` 데이터 소스 연결을 확인하고 자원을 기록한다.

## 적용 (prod, #761, 병합 후)

병합만으로는 prod가 바뀌지 않는다(세 Application 모두 수동 Sync). 실제 반영은 **Sync마다 별도 승인과 시작 공지** 뒤에 `t2-prod-cp`에서 하고, 결과는 #761에 남긴다. 순서는 `tracing-prod` → `monitoring-prod` → `logging-prod`이고, 앞 단계가 확인되지 않으면 다음으로 가지 않는다.

### 바뀌는 것 (#761 렌더 비교, 로컬 `helm template`)

| Application | 바뀌는 리소스 | Pod 영향 |
| --- | --- | --- |
| `tracing-prod`(새로 등록) | NetworkPolicy `tempo-ingress`(wave -1), Tempo ConfigMap, Service 2(`tempo`, `tempo-headless`), ServiceAccount, StatefulSet(PVC `storage-tempo-0` 5Gi, local-path) | Tempo 1개 생성. local-path라 처음 배치된 Worker에 묶인다 |
| `monitoring-prod`(kube-prometheus-stack 93.2.2) | 새 ServiceMonitor `tempo`, PodMonitor `alloy`(Trace 지표 keep 추가), PrometheusRule `tracing-pipeline`(TempoDown·TraceExportStuck·TraceSpansDropped 추가, prod AlloyDown 유지), ConfigMap `monitoring-kube-prometheus-grafana-datasource`(Loki traceId 링크, Tempo 추가) | 없음(데이터 소스는 sidecar가 다시 읽음). 그 밖의 리소스·Alertmanager `[PROD]` 수신자는 그대로 |
| `logging-prod`(Alloy 1.15.0) | NetworkPolicy `alloy-ingress`(새로, wave -1), Alloy ConfigMap(Trace 경로 추가, 로그·Falco 수집부는 그대로), DaemonSet 컨테이너 포트 4317·4318, Service `alloy-otlp`(새로) | Alloy 2개 교체 |

- Alloy 렌더는 지금 prod 대비 지워지는 줄 0이고, 새 렌더는 dev 공통 렌더와 같다. Loki·`loki-ingress`는 바뀌지 않는다.
- 서비스는 아직 Trace를 보내지 않는다(서비스 overlay의 tracing component는 별도 PR). 이 절차 뒤에도 업무 Pod는 바뀌지 않는다.

### 접근 제한

Loki(`loki-ingress`)와 같은 기준으로 Tempo와 Alloy 수신을 막는다.

| 대상 | 허용 | 막는 것 |
| --- | --- | --- |
| Tempo | Alloy → 4317, Grafana·Prometheus → 3200, Tempo 자신 → 9095·7946 | 앱 등이 Tempo로 직접 보내 Alloy 쿼리 제거(#732)를 건너뛰는 경로, Jaeger·Zipkin·OTLP HTTP 수신 포트 전부 |
| Alloy | `peakorder` namespace → 4317·4318, Prometheus → 12345 | 그 밖의 namespace·Pod에서 OTLP로 보내는 것 |

- Gateway(Envoy) Trace는 #761 범위 밖이다. 켤 때 `alloy-ingress`에 Gateway namespace를 추가한다.
- 남는 위험: `peakorder`의 Pod는 Alloy로 임의 span을 보낼 수 있다(쿼리 제거는 거친다). Tempo 직접 차단은 이 절차에서 정책 적용까지만 확인하고, 실제 앱 Pod에서 Tempo 4317이 막히는지는 서비스 tracing을 켜는 단계에서 확인한다(미검증).
- dev에는 같은 정책이 없다. dev·prod 정책 일원화는 #757과 같은 방식으로 따로 다룬다.

### 0) 준비 (`t2-prod-cp`, 읽기만)

```bash
hostname
grep MemAvailable /proc/meminfo
kubectl top nodes
kubectl get nodes -o wide
kubectl -n monitoring get pods -o wide
kubectl -n monitoring get pods -l app.kubernetes.io/name=prometheus
kubectl -n monitoring get pods -l app.kubernetes.io/name=grafana,app.kubernetes.io/instance=monitoring
kubectl get storageclass
kubectl get pods -n falco 2>&1 | head -5
kubectl -n monitoring get cm alloy -o jsonpath='{.data.config\.alloy}' > ~/alloy-config-before-761.txt
wc -l ~/alloy-config-before-761.txt
```

- **Control Plane `MemAvailable`이 800Mi(819200 kB) 이상**이어야 한다(#735 중단 기준, 최근 927Mi). `kubectl top`은 참고만 한다. 이 값은 **각 Sync 직전과 Sync 중간(진행 화면을 보는 동안 한 번)에 다시 잰다.**
- Worker 두 대의 메모리 여유가 Tempo 요청(100m / 256Mi)보다 충분하고, local-path StorageClass가 있는지 본다.
- Prometheus·Grafana Pod가 위 라벨로 각각 1개 이상 나와야 한다. 안 나오면 정책 selector가 맞지 않으므로 **시작하지 않는다.**
- Falco가 설치돼 있는지(Pod 유무)를 기록한다. 3)의 Falco 로그 판정에 쓴다.
- 받은 Alloy 설정은 되돌릴 때 비교용이다(비밀값 없음).

**Loki 기준 값** (Grafana Explore, Loki). 지금보다 30분 전부터 20분 전까지 10분 구간 `W`를 정하고 시각을 적어 둔다. 3) 뒤에 같은 구간을 다시 세어 중복 수집을 본다.

```
sum(count_over_time({namespace="peakorder"}[10m]))
```
(Explore 시간 범위를 `W`의 끝 시각으로, Query type Instant로 실행한다.)

### 1) tracing-prod 등록과 Sync

```bash
SHA='<승인·병합된 전체 커밋 SHA>'
RAW="https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team02-5xx/${SHA}/deploy/argocd/prod"
kubectl apply --dry-run=server -f "${RAW}/tracing.yaml"
kubectl apply -f "${RAW}/tracing.yaml"
```

Argo CD `tracing-prod` Diff가 위 표의 새 리소스 6개뿐인지 본다. Sync 창에서 차트 `3.2.1`, Git source revision에 승인 SHA를 넣고 Sync한다(Prune 없음).

```bash
kubectl -n monitoring rollout status statefulset/tempo --timeout=5m
kubectl -n monitoring get pod tempo-0 -o wide
kubectl -n monitoring get pvc storage-tempo-0
kubectl -n monitoring get networkpolicy tempo-ingress
grep MemAvailable /proc/meminfo
```

- Tempo가 놓인 Worker를 기록한다(local-path라 이후 이 노드에 묶임).

### 2) monitoring-prod Sync

Argo CD `monitoring-prod` Diff가 위 표의 4개(ServiceMonitor `tempo` 새로, PodMonitor `alloy`, PrometheusRule `tracing-pipeline`, 데이터 소스 ConfigMap)뿐인지 본다. 다른 리소스가 보이면 중단한다. 차트 `93.2.2`, Git source revision 승인 SHA로 Sync한다(Prune 없음).

- Prometheus Targets에서 `tempo` UP, 기존 수집 대상 수가 줄지 않음(#735 기준 29/29 + tempo).
- Grafana Connections에서 `Tempo` 데이터 소스 Test 성공, `Loki` Test 성공.
- Alerts에서 `TempoDown`이 firing이 아님. `AlloyDown`도 firing이 아님.
- Grafana·Prometheus Pod 재시작 없음, `MemAvailable` 재확인.

### 3) logging-prod Sync

Argo CD `logging-prod` Diff가 위 표의 4개(NetworkPolicy `alloy-ingress` 새로, Alloy ConfigMap, DaemonSet, Service `alloy-otlp` 새로)뿐이고 Loki·`loki-ingress`·Loki PVC가 바뀌지 않는지 본다. Sync 시각 `T0`를 적고 승인 SHA로 Sync한다(Prune 없음).

```bash
kubectl -n monitoring rollout status daemonset/alloy --timeout=5m
kubectl -n monitoring get pods -l app.kubernetes.io/name=alloy -o wide
kubectl -n monitoring logs ds/alloy -c alloy --since=10m | grep -c 'level=error'
kubectl -n monitoring top pods -l app.kubernetes.io/name=alloy
grep MemAvailable /proc/meminfo
```

**로그 연속성 판정.** Alloy의 읽은 위치(positions)는 Pod의 emptyDir에 있어 **Pod가 바뀌면 사라진다.** 새 Pod는 노드에 남아 있는 로그 파일을 처음부터 다시 읽으므로 **중복 수집**이 생길 수 있고, 교체 사이에 파일이 회전·삭제되면 **누락**도 생길 수 있다. 그래서 Worker마다 원본과 Loki를 대조한다.

1. 누락: Worker마다 `peakorder` Pod 하나씩 고른다. `T0` 5분 전부터 10분 구간의 원본 줄 수와 Loki 줄 수를 비교한다.

```bash
P1='<w1의 peakorder Pod 이름>'
T='<T0 5분 전, 예: 2026-12-26T05:00:00Z>'
kubectl -n peakorder logs "$P1" --since-time="$T" | wc -l
```

   Loki(Explore, 끝 시각을 `T`+10분, Instant): `sum(count_over_time({namespace="peakorder",pod="<P1>"}[10m]))`. Loki 값이 원본보다 작으면 누락, 크면 중복이다. w2의 Pod로 반복한다(`kubectl logs`는 구간 끝을 자르지 못하므로 확인 시각을 `T`+10분 직후로 맞춘다).
2. 중복: 0)에서 센 구간 `W`를 같은 쿼리로 다시 센다. 값이 늘었으면 다시 읽은 로그가 중복 저장된 것이다. 늘어난 양을 기록한다(판정은 운영 영향 기준으로 은제 님과 정한다).
3. 전송 실패: Alloy Pod마다 지표를 직접 읽는다.

```bash
A1='<alloy Pod 이름>'
kubectl -n monitoring port-forward pod/"$A1" 12345:12345 >/dev/null 2>&1 &
sleep 3
curl -s localhost:12345/metrics | grep -E '^loki_write_(dropped_entries|sent_entries)_total|^otelcol_receiver_refused_spans'
kill %1
```

   `loki_write_dropped_entries_total`이 0이 아니면 이유(`reason` 라벨)를 기록한다. 두 번째 Alloy Pod로 반복한다.
4. Falco: 0)에서 Falco가 설치돼 있었으면 `sum(count_over_time({namespace="falco"}[10m]))`가 Sync 전처럼 나오는지 본다. 설치 전이면 이 항목은 "해당 없음"으로 적는다.

### 4) Trace 경로와 쿼리 제거 확인

시험 Pod를 만들지 않고 port-forward로 가짜 span 두 개를 보낸다. 하나는 쿼리가 없는 정상 span(그대로 남아야 함), 하나는 쿼리·이메일을 URL 속성·span 이름·다른 속성에 넣은 span(지워져야 함)이다. 붙여넣기 줄바꿈 문제를 피하려고 heredoc을 쓰지 않는다.

```bash
kubectl -n monitoring port-forward svc/alloy-otlp 4318:4318 >/dev/null 2>&1 &
kubectl -n monitoring port-forward svc/tempo 3200:3200 >/dev/null 2>&1 &
sleep 3
T=$(openssl rand -hex 16); N=$(date +%s)000000000; M='scrub761@example.invalid'
kv() { printf '{"key":"%s","value":{"stringValue":"%s"}}' "$1" "$2"; }
A1=$(kv http.url "http://x/check?email=$M"); A2=$(kv url.full "http://x/check?email=$M")
A3=$(kv url.query "email=$M"); A4=$(kv note "email=$M"); A5=$(kv http.url "http://x/ok")
SP1='{"traceId":"'$T'","spanId":"0000000000000001","name":"GET /check?email='$M'","kind":2,"startTimeUnixNano":"'$N'","endTimeUnixNano":"'$N'","attributes":['$A1','$A2','$A3','$A4']}'
SP2='{"traceId":"'$T'","spanId":"0000000000000002","name":"GET /ok","kind":2,"startTimeUnixNano":"'$N'","endTimeUnixNano":"'$N'","attributes":['$A5']}'
R=$(kv service.name prod-761-check)
printf '%s' '{"resourceSpans":[{"resource":{"attributes":['"$R"']},"scopeSpans":[{"spans":['"$SP1"','"$SP2"']}]}]}' > span.json
curl -s -o /dev/null -w '%{http_code}\n' -H 'Content-Type: application/json' --data @span.json localhost:4318/v1/traces
sleep 15
curl -s -H 'Accept: application/json' localhost:3200/api/traces/$T > t.json
grep -c prod-761-check t.json; grep -o 'scrub761' t.json | wc -l; grep -o 'http://x/ok' t.json | wc -l
grep -o '"name":"GET /check[^"]*"' t.json; grep -o 'email=[^"&]*' t.json | sort -u
kill %1 %2
```

- 전송 200, `prod-761-check` 1 이상, **`scrub761` 0개**, 정상 span의 `http://x/ok` 1개, span 이름은 `GET /check`, `email=` 뒤는 `REDACTED`뿐이어야 한다.
- 가짜 span은 72시간 뒤 지워진다.
- 실제 앱·Gateway Trace의 쿼리 제거 회귀(#732 표식 방식)는 각 Trace를 켜는 단계에서 다시 확인한다.

### 중단 조건

- 어느 확인에서든 Control Plane `MemAvailable` 800Mi 미만
- Diff가 위 표와 다름, Tempo가 5분 안에 Ready가 아님, Prometheus 수집 대상 감소, `TempoDown`·`AlloyDown` firing
- Alloy Pod가 Ready가 아님, 오류 로그 증가, Loki 누락 확인, `loki_write_dropped_entries_total` 증가
- 1)·2)에서 멈추면 다음 단계로 가지 않는다. 3)에서 문제가 나면 아래 되돌리기의 Alloy부터 한다.

### 되돌리기 (prod, 역순)

차트 버전은 그대로 두고 **Git values source의 revision만** 이전 SHA로 지정해 Sync한다. 이전 SHA는 #761 병합 직전 main 커밋이다.

1. `logging-prod`: Git source revision을 이전 SHA로 Sync한다. 0)에서 받은 Alloy 설정과 같은지 비교한다. 새로 생긴 Service `alloy-otlp`와 NetworkPolicy `alloy-ingress`는 Prune 없이는 남는다. `kubectl -n monitoring get svc alloy-otlp; kubectl -n monitoring get networkpolicy alloy-ingress`로 확인하고, 두 리소스만 Prune하는 것은 따로 승인받는다. Loki·`loki-ingress`·Loki PVC는 건드리지 않는다.
2. `monitoring-prod`: Git source revision을 이전 SHA로 Sync한다. ServiceMonitor `tempo`는 Prune 대상이다(따로 승인). 데이터 소스에서 Tempo가 빠지고 알림 규칙이 이전으로 돌아왔는지 본다.
3. `tracing-prod`: Argo CD에서 Delete(Foreground)한다. Tempo와 `tempo-ingress`가 지워진다. PVC `storage-tempo-0`는 StatefulSet 보존 정책상 남는다. Trace 데이터를 지우려면 PVC 삭제를 따로 승인받는다.
4. Git은 #761 되돌림 PR로 main을 맞춘다.

## 되돌리기 (dev)

`tracing-dev` Application을 삭제하면 Tempo가 제거된다(PVC는 남는다). 데이터 소스는 values 변경을 revert한 뒤 위 5번처럼 Sync한다.

## dev에서 확인한 것 (2026-12-10)

백엔드 6개의 추적 전송을 켠 뒤(#610) 확인했다.

- 앱 → Alloy(OTLP) → Tempo → Grafana 조회가 이어진다. 결제 요청 1건이 order·menu·payment·inventory를 잇는 Trace 하나로 조회됐다.
- RabbitMQ·Outbox를 거치는 구간(cooking)은 이 확인에 포함되지 않는다(#617).
- Alloy 로그의 최근 30분에 `level=error`·`refused`·`dropp`가 포함된 줄은 0건이었다.

| 대상 | 메모리 (`kubectl top`, 부하 없음, 1회) |
| --- | --- |
| `tempo-0` | 118Mi (CPU 4m) |
| Alloy 2개 | 54Mi, 63Mi |
| 백엔드 6개 합 | 켜기 전 1,850Mi → 켠 뒤 1,894Mi |

- 잴 때 백엔드 Pod는 서비스별 1개였다. Pod 수가 다르면 합계를 그대로 비교하지 않는다.
- 합계 차이 44Mi는 1회 측정끼리의 값이라 추적 전송 비용으로 보지 않는다. 몇 분 뒤 다시 잰 합계는 1,937Mi로, 측정 사이에도 43Mi가 달랐다.

## 확인한 것 (2026-12-08, 로컬 Docker)

차트 템플릿을 보고 손으로 만든 같은 내용의 설정으로 `grafana/tempo:3.1.1`을 실행했다(UID 10001, 읽기 전용 루트 파일 시스템, capability 제거, 메모리 512Mi).

- 기동 후 `/ready` 정상
- OTLP/HTTP 시험 Trace와 Spring Boot 4.1.2 시험 앱의 Trace 저장·조회
- 컨테이너 재시작 후에도 조회·검색 가능
- 메모리 약 20~28MiB (부하가 거의 없는 상태라 dev 값으로 보지 않는다)

- `helm template`(tempo 3.2.1 + 이 values)과 server dry-run은 리뷰에서 dev 컨트롤 플레인으로 확인(#554, `jaeger: null` 제거 조건)

확인하지 못한 것: 실제 부하에서의 자원·디스크 사용량, dev의 72시간 보관 삭제와 Pod 재시작 후 조회.
