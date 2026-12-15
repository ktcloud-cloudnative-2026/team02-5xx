# 분산 추적 저장소 (Tempo, dev)

#552, [ADR 0002](../../../docs/adr/0002-distributed-tracing.md). 이 단계는 저장소와 조회 화면만 만든다. Trace는 Alloy 수신(#563)과 앱 계측(#580)이 반영돼야 들어온다. dev는 백엔드 6개 overlay가 `deploy/components/tracing`을 참조해 전송을 켠다(#610). prod와 Local은 꺼짐이며, dev에서 끄려면 overlay의 component 참조를 지운다.

## 파일

| 파일 | 내용 |
| --- | --- |
| `tempo-values.yaml` | Tempo Helm values |
| `deploy/argocd/dev/tracing.yaml` | Argo CD Application `tracing-dev` (수동 Sync, AppProject `monitoring-dev`) |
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
