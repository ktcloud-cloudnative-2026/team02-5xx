# 분산 추적 저장소 (Tempo, dev·prod)

#552, [ADR 0002](../../../docs/adr/0002-distributed-tracing.md). 이 단계는 저장소와 조회 화면만 만든다. Trace는 Alloy 수신(#563)과 앱 계측(#580)이 반영돼야 들어온다. dev는 백엔드 6개 overlay가 `deploy/components/tracing`을 참조해 전송을 켠다(#610). Local은 꺼짐이다. prod는 #761에서 저장소(Tempo)와 Alloy 수신 경로를 만들었고, 백엔드 6개 overlay의 component 참조는 #766에서 추가해 서비스 Sync(#739) 때 함께 반영한다. 끄려면 overlay의 component 참조를 지운다.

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
| `check/log-compare.py`, `check/scrub-check.py`, `check/test_checks.py` | prod 적용 확인 스크립트(#761): 원본·Loki 로그 대조, Trace 쿼리 제거 구조 확인과 그 시험(클러스터 없이 `python3 test_checks.py -v`). 표준 라이브러리만 사용. 종료 코드 0 정상, 1 불일치·FAIL, 2 판정 불가 |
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

- Control Plane 증설 검토(이태훈 12/24): Tempo는 Worker에서 돌고 CRD가 없어 증설 전에도 진행할 수 있다. 단, **각 Sync 직전 800Mi 기준을 다시 확인**한다(Kyverno·Istio는 증설 뒤).
- 문서·PR 승인, 실제 prod 설치 승인, #761 종료는 각각 별개다. #761은 아래 확인 결과를 남긴 뒤 수동으로 닫는다.

### 바뀌는 것 (#761 렌더 비교, 로컬 `helm template`)

| Application | 바뀌는 리소스 | Pod 영향 |
| --- | --- | --- |
| `tracing-prod`(새로 등록) | NetworkPolicy `tempo-ingress`(wave -1), Tempo ConfigMap, Service 2(`tempo`, `tempo-headless`), ServiceAccount, StatefulSet(PVC `storage-tempo-0` 5Gi, local-path) | Tempo 1개 생성. local-path라 처음 배치된 Worker에 묶인다 |
| `monitoring-prod`(kube-prometheus-stack 93.2.2) | 새 ServiceMonitor `tempo`, PodMonitor `alloy`(Trace 지표 keep 추가), PrometheusRule `tracing-pipeline`(TempoDown·TraceExportStuck·TraceSpansDropped 추가, prod AlloyDown 유지), ConfigMap `monitoring-kube-prometheus-grafana-datasource`(Loki traceId 링크, Tempo 추가) | 없음(데이터 소스는 sidecar가 다시 읽음). 그 밖의 리소스·Alertmanager `[PROD]` 수신자는 그대로 |
| `logging-prod`(Alloy 1.15.0) | NetworkPolicy `alloy-ingress`(새로, wave -1), Alloy ConfigMap(Trace 경로 추가, 로그·Falco 수집부는 그대로), DaemonSet 컨테이너 포트 4317·4318, Service `alloy-otlp`(새로) | Alloy 2개 교체 |

- Alloy 렌더는 지금 prod 대비 지워지는 줄 0이고, 새 렌더는 dev 공통 렌더와 같다. Loki·`loki-ingress`는 바뀌지 않는다.
- 이 절차로는 서비스가 Trace를 보내지 않는다(서비스 전송은 아래 "서비스 전송 켜기 (prod, #766)"). 이 절차 뒤에도 업무 Pod는 바뀌지 않는다.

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

**Pod 기준 기록.** Sync 뒤 무엇이 교체됐는지 UID·재시작 수로 비교한다(Alloy만 바뀌고 Loki·Grafana·Prometheus·Alertmanager는 그대로여야 한다).

```bash
C='NAME:.metadata.name,UID:.metadata.uid,NODE:.spec.nodeName,RESTARTS:.status.containerStatuses[*].restartCount'
kubectl -n monitoring get pods -o custom-columns="$C" | tee ~/761-pods-before.txt
```

**되돌리기용 이전 revision 기록.** 앱마다 마지막으로 Sync한 revision(소스 순서대로 차트 버전, Git SHA)을 남긴다. 되돌릴 때 이 값의 Git SHA를 쓴다.

```bash
J='{.metadata.name} {.status.operationState.syncResult.revisions}{"\n"}'
for A in monitoring-prod logging-prod; do kubectl -n argocd get application $A -o jsonpath="$J"; done | tee ~/761-revisions-before.txt
```

**확인 스크립트 내려받기**(승인 SHA로 고정, 표준 라이브러리만 사용):

```bash
SHA='<승인·병합된 전체 커밋 SHA>'
CK="https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team02-5xx/${SHA}/deploy/platform/tracing/check"
mkdir -p ~/761 && cd ~/761
curl -fsSLO "$CK/log-compare.py" && curl -fsSLO "$CK/scrub-check.py" && curl -fsSLO "$CK/test_checks.py"
python3 test_checks.py 2>&1 | tail -3
```

- **Control Plane `MemAvailable`이 800Mi(819200 kB) 이상**이어야 한다(#735 중단 기준, 최근 927Mi). `kubectl top`은 참고만 한다. 이 값은 **각 Sync 직전과 Sync 중간(진행 화면을 보는 동안 한 번)에 다시 잰다.**
- Worker 두 대의 메모리 여유가 Tempo 요청(100m / 256Mi)보다 충분하고, local-path StorageClass가 있는지 본다.
- Prometheus·Grafana Pod가 위 라벨로 각각 1개 이상 나와야 한다. 안 나오면 정책 selector가 맞지 않으므로 **시작하지 않는다.**
- Falco가 설치돼 있는지(Pod 유무)를 기록한다. 3)의 Falco 로그 판정에 쓴다.
- 받은 Alloy 설정은 되돌릴 때 비교용이다(비밀값 없음).

**중복 확인용 기준 구간 `W`.** 지금보다 30분 전부터 20분 전까지 10분을 `W`로 정한다(예: `2026-12-26T04:30:00Z`~`04:40:00Z`). Worker마다 로그가 꾸준한 `peakorder` 컨테이너 하나씩(w1·w2) 골라 3)의 `log-compare.py`로 **두 Worker 모두** 실행하고 결과(원본·Loki 건수, 종료 코드)를 기록한다. 3) 뒤에 같은 구간·같은 컨테이너로 다시 실행해 Loki 건수가 늘었으면 다시 읽은 로그가 중복 저장된 것이다. 0)에서 종료 코드 2가 나오면 다른 컨테이너로 바꾼다.

### 1) tracing-prod 등록과 Sync

```bash
SHA='<승인·병합된 전체 커밋 SHA>'
RAW="https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team02-5xx/${SHA}/deploy/argocd/prod"
kubectl apply --dry-run=server -f "${RAW}/tracing.yaml"
kubectl apply -f "${RAW}/tracing.yaml"
```

Argo CD `tracing-prod` Diff가 위 표의 새 리소스 6개뿐인지 본다. Sync 창에서 차트는 `3.2.1` 그대로 두고 **Git source revision만** 승인 SHA로 넣어 Sync한다(Prune 없음). 실제 revision은 `.status.operationState.syncResult.revisions`로 확인한다.

```bash
kubectl -n monitoring rollout status statefulset/tempo --timeout=5m
kubectl -n monitoring get pod tempo-0 -o wide
kubectl -n monitoring get pvc storage-tempo-0
kubectl -n monitoring get networkpolicy tempo-ingress
grep MemAvailable /proc/meminfo
```

- Tempo가 놓인 Worker를 기록한다(local-path라 이후 이 노드에 묶임).

### 2) monitoring-prod Sync

Argo CD `monitoring-prod` Diff가 위 표의 4개(ServiceMonitor `tempo` 새로, PodMonitor `alloy`, PrometheusRule `tracing-pipeline`, 데이터 소스 ConfigMap)뿐인지 본다. 다른 리소스가 보이면 중단한다. 차트 `93.2.2`는 그대로, **Git source revision만** 승인 SHA로 Sync한다(Prune 없음).

- Prometheus Targets에서 `tempo` UP, 기존 수집 대상 수가 줄지 않음(#735 기준 29/29 + tempo).
- Grafana Connections에서 `Tempo` 데이터 소스 Test 성공, `Loki` Test 성공.
- Grafana Explore(Prometheus)에서 `ALERTS{alertname=~"TempoDown|AlloyDown|TraceExportStuck|TraceSpansDropped"}` 결과 없음(firing·pending 없음).
- Grafana·Prometheus Pod 재시작 없음, `MemAvailable` 재확인.

### 3) logging-prod Sync

Argo CD `logging-prod` Diff가 위 표의 4개(NetworkPolicy `alloy-ingress` 새로, Alloy ConfigMap, DaemonSet, Service `alloy-otlp` 새로)뿐이고 Loki·`loki-ingress`·Loki PVC가 바뀌지 않는지 본다. Sync 시각 `T0`(UTC)를 적고, 차트 `21.3.1`·`1.15.0`은 그대로 **Git source revision만** 승인 SHA로 Sync한다(Prune 없음).

```bash
kubectl -n monitoring rollout status daemonset/alloy --timeout=5m
kubectl -n monitoring get pods -l app.kubernetes.io/name=alloy -o wide
kubectl -n monitoring logs ds/alloy -c alloy --since=10m | grep -c 'level=error'
kubectl -n monitoring top pods -l app.kubernetes.io/name=alloy
grep MemAvailable /proc/meminfo
```

**로그 연속성 판정.** Alloy의 읽은 위치(positions)는 Pod의 emptyDir에 있어 **Pod가 바뀌면 사라진다.** 새 Pod는 노드에 남은 로그 파일을 처음부터 다시 읽으므로 **중복 수집**이 생길 수 있고, 교체 사이에 파일이 회전·삭제되면 **누락**도 생길 수 있다. 그래서 Worker마다 같은 컨테이너의 원본과 Loki를 **같은 시작·종료 시각**, timestamp·원문 단위로 대조한다.

1. 다른 터미널에서 Loki를 연다: `kubectl -n monitoring port-forward svc/loki 3100:3100`
2. 구간은 `S` = `T0` − 5분, `E` = `T0` + 10분(UTC)으로 고정한다. **`E` + 2분이 지난 뒤**(Alloy 전송·Loki 반영 대기) 실행한다. Worker마다(w1·w2) 로그가 꾸준히 나오는 `peakorder` 컨테이너 하나씩 고른다.

```bash
cd ~/761
S='<T0-5분, 예: 2026-12-26T05:00:00Z>'; E='<T0+10분>'
python3 log-compare.py --pod '<w1 Pod>' --container '<컨테이너>' --start "$S" --end "$E"
python3 log-compare.py --pod '<w2 Pod>' --container '<컨테이너>' --start "$S" --end "$E"
python3 log-compare.py --pod '<w1 Pod>' --container '<컨테이너>' --start '<W 시작>' --end '<W 끝>'
```

   - 스크립트는 `(timestamp ns, 원문)` 쌍으로 비교해 원본·Loki 건수, **누락**(원본에만), **추가**(Loki에만, 중복 포함), **Loki 안 중복**을 출력한다. 원문은 출력하지 않고 timestamp만 예로 보여 준다.
   - `kubectl logs --timestamps`는 노드 시간대(dev는 KST, `+09:00`)로 찍힌다. 스크립트가 UTC로 바꿔 비교하므로 `--start`·`--end`는 `Z`나 `+09:00` 중 편한 쪽으로 쓴다.
   - **종료 코드 0(일치)만 정상이다.** 1은 불일치(누락·추가·중복), 2는 판정 불가다. 판정 불가는 정상으로 세지 않고 원인을 고쳐 **다시 실행**한다.

     | 종료 코드 2 원인 | 다시 실행 |
     | --- | --- |
     | `end` + 2분 전 실행 | 2분 뒤 같은 명령 |
     | Loki 조회 실패·`status`가 success 아님·`resultType`이 streams 아님 | port-forward 확인 후 같은 명령 |
     | Loki 결과 5,000건 도달(일부만 받음) | 구간을 둘로 나눠 각각 |
     | 원본·Loki 모두 0건 | 로그가 나오는 다른 컨테이너 |
     | 구간 시작 이후 로그 회전(`0.log.YYYYMMDD-HHMMSS`) 또는 회전 확인 실패 | 회전 뒤 구간이나 다른 컨테이너. 회전 확인은 kubelet 로그 목록(`kubectl get --raw /api/v1/nodes/<노드>/proxy/logs/pods/...`)을 읽는다(dev 12/24 동작 확인) |
     | 구간 시작 이후 컨테이너 (재)시작 | 재시작 뒤 구간이나 다른 컨테이너. `0.log`·`1.log`는 재시작 번호이고 `kubectl logs`는 현재 컨테이너만 읽는다 |

   - 판정: 두 Worker 모두 `T0` 구간 **종료 코드 0**이어야 한다. 기준 구간 `W`는 두 Worker 모두 다시 실행해 Loki 건수를 0)과 비교한다. 늘었으면 중복 건수를 기록하고 운영 영향 기준으로 은제 님과 판정한다. 끝까지 판정 불가면 "미검증"으로 적는다.
   - Sync 뒤 `kubectl -n monitoring get pods -o custom-columns="$C"`를 0)의 `~/761-pods-before.txt`와 비교한다. Alloy 2개만 UID가 바뀌고 나머지는 UID·재시작 수가 같아야 한다.

3. **Alloy Pod별 수집·전송.** 두 Pod 각각에서 지표를 직접 읽는다(Sync 전 0)에도 같은 명령으로 한 번 읽어 둔다).

```bash
for A1 in $(kubectl -n monitoring get pods -l app.kubernetes.io/name=alloy -o name); do
  kubectl -n monitoring get $A1 -o jsonpath='{.metadata.name} {.spec.nodeName}{"\n"}'
  kubectl -n monitoring port-forward $A1 12345:12345 >/dev/null 2>&1 & PF=$!; sleep 3
  curl -sf localhost:12345/metrics > m.txt || echo "지표 조회 실패: $A1"
  grep -E '^(loki_write_(sent_entries|dropped_entries)_total|otelcol_receiver_(accepted|refused)_spans_total|otelcol_exporter_(sent|send_failed|enqueue_failed)_spans_total|otelcol_exporter_queue_size)' m.txt | awk '{split($1,n,"{"); s[n[1]]+=$2} END {for (k in s) print k, s[k]}' | sort
  kill $PF; sleep 1
done
```

   - Pod마다 `loki_write_sent_entries_total`이 0보다 크고 늘어야 하며, `loki_write_dropped_entries_total`은 0이어야 한다. "지표 조회 실패"가 나오면 그 Pod는 판정 불가로 두고 다시 읽는다.
   - Prometheus Targets에서 `monitoring/alloy` 대상 2개가 모두 UP(허용 경로 Prometheus → 12345 확인).
4. Falco: 0)에서 Falco가 설치돼 있지 않았으면 "해당 없음"으로 적는다. 설치돼 있으면 Falco Pod마다 `log-compare.py --namespace falco --pod <Falco Pod> --container falco`를 같은 `T0` 구간으로 실행한다. 이벤트가 없는 구간은 원본·Loki 모두 0건이라 **종료 코드 2(판정 불가)이며 정상이 아니다.** 이때는 "무이벤트, 미검증"으로 적는다(Falco 시험 이벤트 발생은 이번 승인 범위 밖).
5. Alloy 메모리와 재시작: `kubectl -n monitoring top pods -l app.kubernetes.io/name=alloy`와 재시작 수를 Sync 전 값과 비교해 적는다.

### 4) Trace 경로와 쿼리 제거 확인 (Alloy Pod별)

시험 Pod를 만들지 않고 port-forward로 **Alloy Pod마다** 가짜 span 두 개를 보낸다. spanId `...01`은 쿼리·이메일을 URL 속성·span 이름·`url.query`·다른 속성에 넣은 민감 span(지워져야 함), `...02`는 쿼리가 없는 정상 span(그대로 남아야 함)이다. 붙여넣기 줄바꿈 문제를 피하려고 heredoc을 쓰지 않는다.

```bash
cd ~/761
A1='<alloy Pod 이름>'
kubectl -n monitoring port-forward svc/tempo 3200:3200 >/dev/null 2>&1 & PT=$!
kubectl -n monitoring port-forward pod/"$A1" 4318:4318 >/dev/null 2>&1 & PA=$!
sleep 3
curl -sf -o /dev/null localhost:3200/ready && echo "Tempo 연결 확인" || echo "Tempo 연결 실패: 중단"
rm -f span.json resp.json t.json
T=$(openssl rand -hex 16); N=$(date +%s)000000000; M='scrub761@example.invalid'
kv() { printf '{"key":"%s","value":{"stringValue":"%s"}}' "$1" "$2"; }
A1a=$(kv http.url "http://x/check?email=$M"); A2=$(kv url.full "http://x/check?email=$M")
A3=$(kv url.query "email=$M"); A4=$(kv note "email=$M"); A5=$(kv http.url "http://x/ok")
SP1='{"traceId":"'$T'","spanId":"0000000000000001","name":"GET /check?email='$M'","kind":2,"startTimeUnixNano":"'$N'","endTimeUnixNano":"'$N'","attributes":['$A1a','$A2','$A3','$A4']}'
SP2='{"traceId":"'$T'","spanId":"0000000000000002","name":"GET /ok","kind":2,"startTimeUnixNano":"'$N'","endTimeUnixNano":"'$N'","attributes":['$A5']}'
R=$(kv service.name prod-761-check)
printf '%s' '{"resourceSpans":[{"resource":{"attributes":['"$R"']},"scopeSpans":[{"spans":['"$SP1"','"$SP2"']}]}]}' > span.json
OC=$(curl -s -o resp.json -w '%{http_code}' -H 'Content-Type: application/json' --data @span.json localhost:4318/v1/traces); echo "OTLP $OC"
sleep 15
TC=$(curl -s -o t.json -w '%{http_code}' -H 'Accept: application/json' localhost:3200/api/traces/$T); echo "Tempo $TC"
python3 scrub-check.py --trace-id "$T" --otlp-code "$OC" --tempo-code "$TC" resp.json t.json; echo "종료 코드 $?"
kill $PT $PA; sleep 1; ps -o pid= -p $PT $PA || echo "port-forward 정리됨"
```

- "Tempo 연결 실패"면 span을 보내지 않고 port-forward부터 다시 연다. 매 시험 전에 `resp.json`·`t.json`을 지워 이전 결과를 재사용하지 않는다.
- `scrub-check.py` **종료 코드 0(PASS)만 정상이다.** 2(판정 불가)는 OTLP·Tempo HTTP가 200이 아님, OTLP 거절(`partialSuccess`), 응답이 JSON 아님, trace ID 불일치, span이 정확히 두 개(`...01`·`...02` 각 1개)가 아님일 때다. Tempo가 404면 15초 더 기다려 조회만 다시 하고, 나머지는 새 trace로 처음부터 다시 한다. 1(FAIL)은 쿼리 제거 실패이므로 **중단 조건**이다.
- 스크립트는 민감 span의 이름·`http.url`·`url.full`이 쿼리 없이 남고 `url.query`가 없으며 `note`가 `email=REDACTED`인지, 정상 span이 바뀌지 않았는지, 전체 응답에 시험 표식이 0건인지 항목별로 출력한다(값은 출력하지 않는다).
- 두 번째 Alloy Pod로 `A1`만 바꿔 반복한다(Alloy → Tempo 4317 허용 경로가 두 Pod 모두에서 동작하는지 확인).

**Trace 알림·지표 판정** (두 Pod 시험이 끝나고 **3분 이상** 지난 뒤. `TraceExportStuck`은 `for: 2m`이라 그 전에는 "없음"이 정상 판정이 아니다)

1. 규칙 로드·평가: Prometheus에서 확인한다.

```bash
kubectl -n monitoring port-forward svc/monitoring-kube-prometheus-prometheus 9090:9090 >/dev/null 2>&1 & PP=$!; sleep 3
curl -sf 'localhost:9090/api/v1/rules?type=alert' | python3 -c "import json,sys;d=json.load(sys.stdin);[print(g['name'],r['name'],r['health'],r['state'],r.get('lastEvaluation','')[:19]) for g in d['data']['groups'] if g['name'] in('tracing-pipeline','prod-log-collection') for r in g['rules']]"
kill $PP
```

   `TempoDown`·`AlloyDown`·`TraceExportStuck`·`TraceSpansDropped` 4개가 모두 나오고 `health`가 `ok`, `state`가 `inactive`, `lastEvaluation`이 최근 1분 안이어야 한다. 규칙이 없거나 `health`가 `ok`가 아니면 판정 불가로 두고 2)부터 확인한다.
2. Pod별 지표: 3)의 Alloy Pod별 명령을 다시 실행한다. 두 Pod 모두 `otelcol_receiver_accepted_spans_total`과 `otelcol_exporter_sent_spans_total`이 시험 전보다 2 이상 늘고, `otelcol_receiver_refused_spans_total`·`otelcol_exporter_send_failed_spans_total`·`otelcol_exporter_enqueue_failed_spans_total`은 늘지 않고, `otelcol_exporter_queue_size`는 0이어야 한다.
3. 2분 뒤 1)을 한 번 더 실행해 4개 모두 `inactive`인지 다시 본다.

- 가짜 span은 72시간 뒤 지워진다.
- **차단 경로**: 이 절차는 정책이 적용됐는지(`kubectl -n monitoring get networkpolicy tempo-ingress alloy-ingress`)까지만 본다. 앱 Pod에서 Tempo로 직접 보내는 경로가 막히는지는 **서비스 tracing을 켜기 전 검증 조건**으로 남긴다(서비스 tracing PR에서 확인).
- 실제 앱·Gateway Trace의 쿼리 제거 회귀(#732 표식 방식)는 각 Trace를 켜는 단계에서 다시 확인한다.

### 중단 조건

- 어느 확인에서든 Control Plane `MemAvailable` 800Mi 미만
- Diff가 위 표와 다름, Tempo가 5분 안에 Ready가 아님, Prometheus 수집 대상 감소, `TempoDown`·`AlloyDown` firing
- Alloy Pod가 Ready가 아님, 오류 로그 증가, `log-compare.py` 종료 코드 1(누락 1건 이상), `loki_write_dropped_entries_total` 증가, `scrub-check.py` 종료 코드 1(FAIL), Trace 알림 pending·firing, Loki·Grafana·Prometheus Pod UID·재시작 변화
- 판정 불가(종료 코드 2)가 원인을 고친 뒤에도 계속되면 다음 단계로 가지 않고 보고한다
- 1)·2)에서 멈추면 다음 단계로 가지 않는다. 3)에서 문제가 나면 아래 되돌리기의 Alloy부터 한다.

### 되돌리기 (prod, 역순)

차트 버전은 그대로 두고 **Git values source의 revision만** 이전 SHA로 지정해 Sync한다. 이전 SHA는 0)에서 앱별로 기록한 `~/761-revisions-before.txt`의 Git SHA다(앱마다 다를 수 있다). `tracing-prod`는 새로 만든 것이라 이전 revision이 없다.

1. `logging-prod`: Git source revision을 이전 SHA로 Sync한다. 0)에서 받은 Alloy 설정과 같은지 비교한다. 새로 생긴 Service `alloy-otlp`와 NetworkPolicy `alloy-ingress`는 Prune 없이는 남는다. `kubectl -n monitoring get svc alloy-otlp; kubectl -n monitoring get networkpolicy alloy-ingress`로 확인하고, 두 리소스만 Prune하는 것은 따로 승인받는다. Loki·`loki-ingress`·Loki PVC는 건드리지 않는다.
2. `monitoring-prod`: Git source revision을 이전 SHA로 Sync한다. ServiceMonitor `tempo`는 Prune 대상이다(따로 승인). 데이터 소스에서 Tempo가 빠지고 알림 규칙이 이전으로 돌아왔는지 본다.
3. `tracing-prod`: 이전 revision이 없으므로 아래 "tracing-prod 복구"를 따른다.
4. Git은 #761 되돌림 PR로 main을 맞춘다.

### tracing-prod 복구 (최초 등록이라 이전 revision 없음)

1)에서 실패하거나(Diff 불일치, Sync 실패, Tempo 5분 안에 Ready 아님, Pending) 나중 단계에서 Tempo를 빼야 할 때 쓴다. **`monitoring-prod`·`logging-prod`를 이미 Sync했다면 먼저 위 1·2번으로 되돌린 뒤** 한다(Alloy가 없어진 Tempo로 보내거나 TempoDown이 울리지 않게).

1. 상태 기록: `kubectl -n argocd get application tracing-prod -o jsonpath='{.status.sync.status} {.status.health.status} {.status.operationState.phase}{"\n"}'`, `kubectl -n monitoring get pods,pvc,svc,networkpolicy | grep -E 'tempo'`, `kubectl -n monitoring describe pod tempo-0 | tail -20`
2. 진행 중인 Sync가 있으면 Argo CD 화면에서 **Terminate**한다.
3. Argo CD에서 `tracing-prod`를 **Delete**(Propagation Policy **Foreground**)한다. finalizer가 Tempo StatefulSet·Service 2·ConfigMap·ServiceAccount·`tempo-ingress`를 지운 뒤 Application이 사라진다.
4. 남은 것 확인:

```bash
kubectl -n argocd get application tracing-prod
kubectl -n monitoring get statefulset,svc,cm,sa,networkpolicy | grep -E 'tempo'
kubectl -n monitoring get pvc storage-tempo-0
```

   - Application·StatefulSet·Service·ConfigMap·ServiceAccount·`tempo-ingress`가 없어야 한다. PVC `storage-tempo-0`만 남는 것이 정상이다(보존). PVC 삭제는 따로 승인받는다.
   - Delete가 5분 넘게 끝나지 않으면(finalizer 대기) 남은 리소스 이름을 기록하고 **멈춘 뒤 보고한다.** finalizer 강제 제거나 리소스 직접 삭제는 하지 않는다(승인 범위 밖).
5. 기존 영향 확인: Prometheus 수집 대상 수가 Sync 전과 같고(Tempo 제외), Loki·Alloy·Grafana Pod 재시작이 없고, `MemAvailable`이 800Mi 이상인지 본다.
6. 다시 시도는 원인 확인과 새 승인 뒤에 0)부터 한다.

## 서비스 전송 켜기 (prod, #766)

백엔드 6개 prod overlay가 `deploy/components/tracing`을 참조한다(web-frontend 제외, dev와 같음). 렌더 결과는 Deployment마다 env 2개(`MANAGEMENT_TRACING_EXPORT_ENABLED=true`, OTLP 주소 `alloy-otlp.monitoring:4318`)만 늘어난다. 샘플링은 6개 모두 애플리케이션 설정의 100%이고 이번에 바꾸지 않는다.

- **따로 Sync하지 않는다.** 서비스 7개 Sync(#739)에 함께 들어가므로 Pod 교체도 그 Sync에서 한 번만 일어난다.
- 앱은 Alloy로만 보낸다. peakorder의 NetworkPolicy는 Ingress만 막으므로 앱 → Alloy 4318은 열려 있고, Alloy 쪽 `alloy-ingress`가 peakorder namespace의 4317·4318을 허용한다. 앱 → Tempo 직접 접근은 `tempo-ingress`가 막는다(Alloy 쿼리 제거를 건너뛰지 않게).

### Sync 후 확인 (`t2-prod-cp`)

서비스 Sync와 업무 흐름 확인(#739)이 끝난 뒤 한다. 2)는 업무 Pod 안에서 연결만 시도하며 데이터를 바꾸지 않지만, prod Pod에 `kubectl exec`하므로 실행 승인 범위에 넣어 요청한다.

1) env 반영

```bash
J='{.spec.template.spec.containers[0].env[?(@.name=="MANAGEMENT_TRACING_EXPORT_ENABLED")].value}'
for s in auth menu inventory order payment cooking; do echo "$s $(kubectl -n peakorder get deploy $s-service -o jsonpath="$J")"; done
```

6줄 모두 `true`여야 한다.

2) 연결 경로(order Pod 안, busybox `wget`, 3초 제한)

```bash
P=$(kubectl -n peakorder get pod -l app=order-service -o name | head -1); echo $P
A=http://alloy-otlp.monitoring.svc.cluster.local:4318/v1/traces
T=http://tempo.monitoring.svc.cluster.local
kubectl -n peakorder exec $P -- wget -T 3 -q -O /dev/null $A; echo "alloy $?"
kubectl -n peakorder exec $P -- wget -T 3 -q -O /dev/null $T:3200/ready; echo "tempo-3200 $?"
kubectl -n peakorder exec $P -- wget -T 3 -q -O /dev/null $T:4317/; echo "tempo-4317 $?"
```

| 대상 | 기대 | 뜻 |
| --- | --- | --- |
| alloy 4318 | 바로 `server returned error: HTTP/1.1 405`(GET이라 거절) | 연결됨 |
| tempo 3200 | 3초 뒤 `download timed out` | 막힘(허용이면 바로 성공한다) |
| tempo 4317 | 3초 뒤 `download timed out` | 막힘(허용이면 바로 `error getting response` 같은 프로토콜 오류) |

- `bad address`는 이름 오류라 판정하지 않고 주소를 다시 본다.
- 메시지 형식은 정책이 없는 dev에서 같은 명령으로 먼저 본다(dev는 3200이 바로 성공해야 한다). 메시 sidecar가 있으므로 `-c order-service`를 붙인다.

3) Trace 저장과 쿼리 제거(Tempo port-forward는 #761 절차 4)와 같이 띄우고 PID를 확인한다)

```bash
curl -s localhost:3200/api/search/tag/service.name/values; echo
Q='{ span.http.url =~ ".*[?].*" || span.url.full =~ ".*[?].*" || name =~ ".*[?].*" }'
curl -s -G localhost:3200/api/search --data-urlencode "q=$Q" --data-urlencode limit=5; echo
```

- 서비스 이름에 업무 흐름을 거친 서비스(order·menu·payment·inventory·cooking, 로그인했다면 auth)가 보여야 한다. #761 시험 span의 `prod-761-check`가 함께 보일 수 있다(72시간 뒤 삭제).
- 두 번째 결과의 `traces`가 비어 있어야 한다(쿼리 문자열이 남은 span 0건). 결과는 저장하지 않고 건수만 기록한다.

4) Alloy·Tempo 상태: #761 절차 4)의 Alloy Pod별 지표(`otelcol_receiver_refused_spans_total`·`otelcol_receiver_failed_spans_total` 0, `otelcol_exporter_queue_size` 0, `loki_write_dropped_entries_total` 0)와 알림 규칙 4개 `inactive`, `kubectl -n monitoring top pod | grep -E 'tempo|alloy'`, Control Plane `MemAvailable`.

### 중단·끄기

- 기준: 위 2)에서 Tempo가 연결됨, 3)에서 쿼리가 남은 span 1건 이상, Alloy 거절·실패 증가, Tempo·Alloy OOM·재시작, `MemAvailable` 800Mi 미만, 서비스 로그에 OTLP 전송 오류 반복.
- 끄기는 overlay 6개의 component 참조를 지우는 PR → 병합 → 서비스 Sync로 한다(`kubectl edit`·`set env` 금지). 쿼리가 남은 span이 나오면 끄기와 함께 #732 기준으로 보고한다.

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
