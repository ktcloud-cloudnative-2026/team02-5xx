# 분산 추적 저장소 (Tempo, dev·prod)

#552, [ADR 0002](../../../docs/adr/0002-distributed-tracing.md). 이 단계는 저장소와 조회 화면만 만든다. Trace는 Alloy 수신(#563)과 앱 계측(#580)이 반영돼야 들어온다. dev는 백엔드 6개 overlay가 `deploy/components/tracing`을 참조해 전송을 켠다(#610). Local은 꺼짐이다. prod는 #761에서 저장소(Tempo)와 Alloy 수신 경로만 만들고, 서비스 전송(overlay의 component 참조)은 서비스 Sync 일정에 맞춰 따로 켠다. dev에서 끄려면 overlay의 component 참조를 지운다.

## 파일

| 파일 | 내용 |
| --- | --- |
| `tempo-values.yaml` | Tempo Helm values |
| `deploy/argocd/dev/tracing.yaml` | Argo CD Application `tracing-dev` (수동 Sync, AppProject `monitoring-dev`) |
| `deploy/argocd/prod/tracing.yaml` | Argo CD Application `tracing-prod` (수동 Sync, AppProject `monitoring-prod`, #761) |
| `deploy/platform/prod/logging/alloy-values.yaml` | prod Alloy. #761부터 덮어쓰지 않고 공통 설정(로그·Falco·Trace 경로)을 그대로 쓴다 |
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

승인과 시작 공지 뒤에 한다. `t2-prod-cp`에서 실행하고 결과는 #761에 남긴다. Prod Sync는 담당자 간 협의·승인 후 순서대로 한다.

바뀌는 것

| Application | 바뀌는 것 | Pod 영향 |
| --- | --- | --- |
| `tracing-prod`(새로 등록) | Tempo: ConfigMap, Service 2개, ServiceAccount, StatefulSet(PVC 5Gi, local-path) | Tempo 1개 생성 |
| `logging-prod` | Alloy ConfigMap에 Trace 경로 추가(로그·Falco 수집부는 그대로), DaemonSet 컨테이너 포트 4317·4318 추가, Service `alloy-otlp` 새로 생성 | Alloy 2개 재시작(포트 변경). 재시작 동안 로그는 위치(positions)부터 이어 읽는다 |

- 렌더 비교(#761): prod Alloy 렌더 결과에서 지워지는 줄 0, 더해지는 줄은 Trace 경로·포트·`alloy-otlp` Service뿐이다. 새 렌더는 dev 공통 렌더와 같다.
- Grafana 데이터 소스 `Tempo`와 Tempo 수집 대상(ServiceMonitor `tempo`)은 공통 monitoring values에 이미 있다. Tempo가 생기면 그대로 연결된다(monitoring-prod Sync 불필요).
- 서비스는 아직 Trace를 보내지 않는다. 이 단계 뒤에도 앱 동작·Pod는 바뀌지 않는다.

**0) 준비** (`t2-prod-cp`)

```bash
hostname
kubectl top nodes
kubectl -n monitoring get pods -o wide
kubectl -n monitoring get cm alloy -o jsonpath='{.data.config\.alloy}' > ~/alloy-config-before-761.txt
wc -l ~/alloy-config-before-761.txt
```

- Control Plane 가용 메모리가 **800Mi 이상**이어야 한다(#735 중단 기준). 아니면 시작하지 않는다.
- Worker 여유가 Tempo 요청(100m / 256Mi)보다 충분한지 본다.
- 받은 Alloy 설정 파일은 되돌릴 때 비교용이다(비밀값 없음).

**1) Tempo 등록과 Sync**

```bash
SHA='<승인·병합된 전체 커밋 SHA>'
RAW="https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team02-5xx/${SHA}/deploy/argocd/prod"
kubectl apply --dry-run=server -f "${RAW}/tracing.yaml"
kubectl apply -f "${RAW}/tracing.yaml"
```

Argo CD에서 `tracing-prod`의 Diff가 새 리소스 5개(ConfigMap, Service 2, ServiceAccount, StatefulSet)뿐인지 확인하고, Revision에 승인 SHA를 넣어 Sync한다(Prune 없음). 확인:

```bash
kubectl -n monitoring rollout status statefulset/tempo --timeout=5m
kubectl -n monitoring get pvc -l app.kubernetes.io/name=tempo
```

- Prometheus Targets에서 `tempo`가 UP, Grafana Explore에서 `Tempo` 데이터 소스 연결 성공.

**2) Alloy Sync**

Argo CD에서 `logging-prod`의 Diff가 Alloy ConfigMap, DaemonSet(포트), Service `alloy-otlp`(새로)뿐인지 확인한다. Loki·Loki NetworkPolicy는 바뀌지 않아야 한다. 승인 SHA로 Sync한다(Prune 없음). 확인:

```bash
kubectl -n monitoring rollout status daemonset/alloy --timeout=5m
kubectl -n monitoring logs ds/alloy -c alloy --since=5m | grep -i -E 'level=(error|warn)' | tail
```

- Grafana Explore(Loki)에서 `sum(count_over_time({namespace="peakorder"}[5m]))`과 Falco 로그 쿼리가 Sync 전처럼 0보다 크다.

**3) Trace 경로와 쿼리 제거 확인** (시험 Pod를 만들지 않는다. port-forward와 가짜 span만 쓴다. 붙여넣기 줄바꿈 문제를 피하려고 heredoc을 쓰지 않는다)

```bash
kubectl -n monitoring port-forward svc/alloy-otlp 4318:4318 >/dev/null 2>&1 &
kubectl -n monitoring port-forward svc/tempo 3200:3200 >/dev/null 2>&1 &
sleep 3
T=$(openssl rand -hex 16); S=$(openssl rand -hex 8); N=$(date +%s)000000000
U='http://x/check?email=scrub761@example.invalid'
A='{"key":"service.name","value":{"stringValue":"prod-761-check"}}'
H='{"key":"http.url","value":{"stringValue":"'$U'"}}'
P='{"traceId":"'$T'","spanId":"'$S'","name":"GET /check","kind":2,"startTimeUnixNano":"'$N'","endTimeUnixNano":"'$N'","attributes":['$H']}'
printf '%s' '{"resourceSpans":[{"resource":{"attributes":['$A']},"scopeSpans":[{"spans":['$P']}]}]}' > span.json
curl -s -o /dev/null -w '%{http_code}\n' -H 'Content-Type: application/json' --data @span.json localhost:4318/v1/traces
sleep 15
curl -s -H 'Accept: application/json' localhost:3200/api/traces/$T > t.json
grep -c prod-761-check t.json; grep -c scrub761 t.json
kill %1 %2
```

- 전송 200, Tempo 조회에 `prod-761-check`가 1 이상, **`scrub761`은 0**이어야 한다(쿼리 제거 동작).
- 가짜 span은 72시간 뒤 자동으로 지워진다.

**중단 조건**

- Control Plane 가용 메모리 800Mi 미만, Tempo가 5분 안에 Ready가 안 됨, Alloy Pod가 Ready가 안 되거나 Loki 로그 수집이 끊김, `TraceSpansDropped` 알림.
- 1)에서 멈추면 2)를 하지 않는다. 2)에서 문제가 나면 아래 되돌리기의 Alloy부터 한다.

**되돌리기 (prod)**

1. Alloy: #761 변경을 되돌리는 PR(prod `alloy-values.yaml` 복원)을 병합하고 `logging-prod`를 Sync한다. 0)에서 받은 설정과 같은지 비교한다. 급하면 이전 커밋 SHA로 Sync한다.
2. Tempo: Argo CD에서 `tracing-prod`를 Delete(Foreground)한다. PVC는 남는다. 지우려면 따로 승인받는다.

## 되돌리기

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
