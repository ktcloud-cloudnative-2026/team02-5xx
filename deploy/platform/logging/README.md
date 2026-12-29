# dev 로그 수집 (Loki·Alloy)

`peakorder` 서비스 Pod 로그와 `falco` Namespace의 Falco 본체 로그를 같은 Grafana Alloy가 모아 Loki에 저장한다. 설치 방식은 #293에서 정했다(이슈 #323). Falco 수집 추가(#585)는 기존 공통 values를 Local에서도 그대로 사용하며 별도 Alloy나 Local values 복제본을 만들지 않는다.

## 파일

| 파일 | 내용 |
|---|---|
| `loki-values.yaml` | Loki 차트 values |
| `alloy-values.yaml` | Alloy 차트 values(수집 설정 포함) |
| `deploy/argocd/dev/logging.yaml` | Argo CD Application `logging-dev`(차트 2개 + Git values 및 Dev Kustomize 경로) |
| `deploy/argocd/dev/monitoring-project.yaml` | AppProject `monitoring-dev`(공유). 로깅용으로 차트 저장소 2개와 `apps/StatefulSet`·`networking.k8s.io/NetworkPolicy`를 허용한다 |
| `deploy/platform/monitoring/values.yaml` | Grafana에 Loki 데이터 소스(`grafana.additionalDataSources`) |

- Application은 `monitoring-dev`와 **분리**한다(따로 Sync·롤백, #293 이태훈 님). AppProject는 설치 namespace(`monitoring`)가 같아 공유한다.
- 수동 Sync만 쓴다(`automated` 없음).

## 버전

| 차트 | 저장소 | 버전 | 앱 버전 |
|---|---|---|---|
| `loki` | `https://grafana-community.github.io/helm-charts` | **21.3.1**(2026-11-16) | Loki 3.7.10 |
| `alloy` | `https://grafana.github.io/helm-charts` | **1.15.0**(2026-10-29) | Alloy v1.21.3 |

- Loki OSS 차트는 2026-03-16에 `grafana/helm-charts`에서 `grafana-community/helm-charts`로 옮겨졌다(6.55.0에서 분기). `grafana/loki` 7.x는 Grafana Enterprise Logs 전용이라 쓰지 않는다(차트 README 공지).
- 두 차트 모두 거의 매일·격주로 새 버전이 나와, 게시 후 1~2주 지난 버전으로 고정했다.

## 바꾼 설정

### Loki (`loki-values.yaml`)

| 설정 | 값 | 이유 |
|---|---|---|
| `deploymentMode` | `Monolithic` | Pod 1개. dev 규모(하루 수십 GB 이하)에 맞음 |
| `loki.auth_enabled` | `false` | 단일 테넌트. 켜면 `X-Scope-OrgID` 헤더가 필요 |
| 저장소 | `filesystem`, 스키마 `tsdb` `v13`(인덱스 24h) | 오브젝트 스토리지 없음. 보관 기능은 인덱스 주기 24h에서만 동작 |
| 보관 | `limits_config.retention_period: 72h`, compactor `retention_enabled: true`, `delete_request_store: filesystem` | 3일(하루 로그량 실측 후 확정). 기간이 지나도 `retention_delete_delay`(기본 2h) 뒤에 지워진다 |
| `singleBinary` | replicas 1, PVC `local-path` 5Gi, requests 100m/256Mi, limit 512Mi | 자원 값은 시작값. 설치 후 사용량으로 조정 |
| 끈 것 | read·write·backend(0), gateway, chunksCache·resultsCache·memcached·exporter, lokiCanary, test, rollout_operator | 분산 모드·캐시·시험용 구성 요소. memcached는 메모리를 많이 쓴다 |
| `sidecar.rules.enabled` | `false` | 규칙 사이드카가 **클러스터 전체 `configmaps`·`secrets` 읽기** ClusterRole을 만든다. Loki 알림 규칙은 쓰지 않는다 |
| `rbac.namespaced` | `true` | 사이드카를 끄면 ClusterRole 권한이 비므로 클러스터 단위 RBAC를 만들지 않는다 |
| `commonLabels` | `app: loki`, `team: team02` | 모든 리소스에 공통 라벨 |

### Alloy (`alloy-values.yaml`)

| 설정 | 값 | 이유 |
|---|---|---|
| 배치 | DaemonSet, tolerations 없음 | control-plane taint 때문에 **cp에는 뜨지 않는다**(워커 2개). 앱 Pod는 워커에만 있다 |
| 수집 대상 | `peakorder` 앱 및 별도 `falco` 검색의 본체 컨테이너, **자기 노드의 Pod만**(`spec.nodeName=$K8S_NODE_NAME`) | Falco 검색은 namespace/container 모두 `falco`인 대상만 유지. falcoctl·Falcosidekick 제외, DaemonSet끼리 파일 중복 수집 방지 |
| 수집 방식 | 노드의 `/var/log/pods` **파일을 읽음**(`loki.source.file`) | API 서버를 거치는 방식(`loki.source.kubernetes`)은 로그가 cp를 지나가 cp 부담이 커진다(#293 정진혁 님) |
| hostPath | `/var/log/pods` **읽기 전용 하나** | `/var/log` 전체(`mounts.varlog`) 대신 필요한 경로만 |
| securityContext | `runAsUser: 0`, `privileged: false`, `allowPrivilegeEscalation: false`, `readOnlyRootFilesystem: true`, `capabilities.drop: [ALL]` | `/var/log/pods`는 `root:root 750`, 로그 파일은 `root:root 640`이라 root가 **소유자로** 읽는다. SELinux가 없어 `privileged`·capability가 필요 없다(차트 README는 `privileged: true`를 권장하지만 SELinux 노드까지 고려한 것) |
| `/tmp/alloy` | `emptyDir`(100Mi) | `readOnlyRootFilesystem`이라 읽은 위치(positions)를 쓸 곳이 필요. 노드에 쓰는 hostPath는 쓰지 않는다 |
| 라벨 | `namespace`, `app`(Pod 라벨), `pod`, `container` | `docs/observability.md` 1절. 라벨을 늘리면 Loki 색인이 커진다 → 요청 ID 등은 조회 때 `| json`으로 찾는다 |
| 파싱 | `stage.cri`로 containerd 접두어만 떼고 **원문 저장** | ECS JSON 서비스와 텍스트 로그 서비스가 섞여 있고, JVM의 `Picked up JAVA_TOOL_OPTIONS` 줄은 JSON이 아니다(#274). 수집 단계에서 버리지 않는다 |
| 전송 | `http://loki.monitoring.svc.cluster.local:3100/loki/api/v1/push` | 같은 `monitoring` namespace의 Alloy와 Grafana만 Loki HTTP 포트에 접근한다(#757) |
| `crds.create` | `false` | CRD를 설치하지 않는다(11/23 cp 장애 교훈) |
| RBAC | ClusterRole: `pods`·`namespaces`의 `get`·`list`·`watch`만 | #293 **B안**(이태훈 님). 기본값은 `secrets`·`configmaps`를 포함한 넓은 권한이다. 차트 템플릿이 빈 `clusterRules`를 처리하지 못해 `namespaces` 읽기를 둔다 |
| `service.enabled` | `false` | Alloy UI·지표용 Service. 로그는 Alloy가 Loki로 보내는 방식이라 필요 없고, Alloy 지표 수집은 합의 범위가 아니다. OTLP 수신용 Service는 아래처럼 따로 둔다 |
| `enableReporting` | `false` | Grafana Labs로 익명 사용 통계를 보내지 않는다 |

### Trace 수신·전달 (#563, [ADR 0002](../../../docs/adr/0002-distributed-tracing.md))

| 설정 | 값 | 이유 |
|---|---|---|
| 수신 | OTLP gRPC 4317, HTTP 4318 | 앱·Gateway가 보내는 Trace |
| Service | `alloy-otlp` (`extraObjects`, ClusterIP, OTLP 포트만) | #323의 "Service 없음"을 바꾼다. 차트 Service는 `app`·`team` 라벨을 붙일 수 없고 12345가 함께 열려 쓰지 않는다 |
| 앱 전송 주소 | `http://alloy-otlp.monitoring.svc.cluster.local:4318/v1/traces` | |
| 처리 | `memory_limiter`(400MiB, spike 100MiB) → `batch` → Tempo `4317`(내부 평문) | Trace가 몰려도 로그 수집이 메모리 부족으로 멈추지 않게 |
| 자원 | request 256Mi, limit 512Mi (이전 64Mi / 256Mi) | 로그 수집만으로 약 250Mi 사용(2026-12-09 dev). 적용 후 사용량과 `memory_limiter`의 Trace 거절 로그를 확인해 조정 |

- Tempo(`tracing-dev`)를 먼저 설치한 뒤 `logging-dev`를 Sync한다. DaemonSet이 롤링 재시작되므로 그동안 로그 수집이 잠깐 늦어질 수 있다.
- Local은 같은 values를 재사용한다. Tempo를 설치하지 않으면 Trace만 전달에 실패하고 로그 수집 설정은 그대로다.

로컬 Docker 확인(2026-12-09, Alloy v1.21.3, Tempo 3.1.1): 설정 `validate` 통과, Spring Boot 시험 앱 → Alloy → Tempo 저장·조회, Tempo 없이 Alloy 기동, Tempo 중단 중에도 앱 요청 정상. 중단 후 복구한 재시험에서는 받은 span 218개가 모두 전달됐다. 첫 시험(중단 중 요청 2만 건)에서는 확인용 Trace 1건이 복구 후 조회되지 않았고 원인은 확인하지 못했다. 로그 수집 경로와 Kubernetes 적용은 이 시험에 포함되지 않는다.

## 렌더링 결과 (13개)

```bash
helm template loki grafana-community/loki --version 21.3.1 -n monitoring -f deploy/platform/logging/loki-values.yaml
helm template alloy grafana/alloy --version 1.15.0 -n monitoring -f deploy/platform/logging/alloy-values.yaml
```

| 차트 | 종류 (개수) |
|---|---|
| Loki (7) | StatefulSet (1), Service (3), ConfigMap (2), ServiceAccount (1) |
| Alloy (6) | DaemonSet (1), Service (1, `alloy-otlp`), ServiceAccount (1), ConfigMap (1), ClusterRole (1), ClusterRoleBinding (1) |

- **CRD 0개**(`--include-crds`로도 0개). Webhook·Job 없음.
- 모든 리소스는 `monitoring` namespace(ClusterRole·Binding은 클러스터 단위).
- **`app`·`team` 라벨이 없는 리소스 3개**: Alloy의 ConfigMap, ClusterRole, ClusterRoleBinding. Alloy 차트에 이 리소스들의 추가 라벨 키가 없다. 차트가 지원하는 DaemonSet(`controller.extraLabels`)·Pod(`controller.podLabels`)·ServiceAccount(`serviceAccount.additionalLabels`)에는 붙였다. 이 3개는 **차트 1.15.0 한정 팀장님 예외 승인** 대상이다(#323).
- AppProject `monitoring-dev` 허용 목록과 대조: 최초 차트 설치에는 StatefulSet을 추가했고 #757 정책에는 NetworkPolicy 허용이 필요하다. PVC는 StatefulSet 컨트롤러가 만든다.

## 기존 Dev에 Loki 접근 제한 적용 (#757)

[공통 정책](../base/loki-ingress/loki-ingress.yaml)은 Dev·Prod의 Loki Pod에만 적용한다. TCP 3100은 같은 namespace의 Alloy와 Grafana에, TCP 9095·7946은 Loki 내부 통신에만 허용한다. 조회와 쓰기는 같은 HTTP 포트를 사용하므로 정책이 API별 권한을 구분하지는 않는다. Prometheus는 Alloy Pod에서 직접 지표를 수집한다. Prod 전용 `alloy-ingress`와 Local 구성은 유지한다.

1. 리뷰·Dev Sync 승인 후 메시 시험과 시간을 조율한다. GitOps 담당자가 병합 커밋의 `monitoring-dev` AppProject를 먼저 반영한 뒤 기존 `logging-dev` Application에 Git source의 `path`를 반영한다. 이 프로젝트를 공유하는 앱도 `monitoring`의 NetworkPolicy를 관리할 수 있다.
2. Argo CD Diff에 `loki-ingress` 추가만 있는지 확인하고 같은 Git revision으로 `logging-dev` 전체를 수동 Sync한다. 정책은 wave -1, 차트는 기본 wave 0이다. 기존 Loki와 Alloy를 재설치하거나 Grafana를 다시 Sync할 필요는 없다.
3. 양쪽 Worker의 Alloy 전송 오류·Drop과 기존 로그 유입, Grafana Loki Health·조회, Prometheus Alloy 타깃, Loki Ready와 내부 통신을 확인한다. 승인된 기존 비허용 Pod에서 같은 namespace와 다른 namespace 모두 Loki Pod IP의 TCP 3100·9095·7946 연결이 차단되는지 확인한다. DNS 오류는 차단 증적으로 사용하지 않는다.

## dev 최초 설치 (병합 후)

`t2-dev-cp`에서, cp **available 1Gi 이상**을 확인하고 팀 채널에 공지한 뒤 진행한다. 단계마다 `free -m`으로 다시 재고, **available이 300Mi 아래로 내려가거나 `TLS handshake timeout`이 나면 멈춘다.**

0. **AppProject 선적용**(이태훈 님): `monitoring-project.yaml`의 `sourceRepos`·`StatefulSet`·`NetworkPolicy` 허용을 확인한다. Application이 참조하는 저장소가 허용되지 않으면 Sync가 거부된다.
1. 접속·여유 확인
   ```bash
   hostname
   free -m | awk 'NR==2{print "available:",$7,"Mi"}'
   ```
2. Application 등록(Argo CD가 Application 파일을 관리하지 않으므로 한 번 직접 적용)
   ```bash
   REV='<병합 커밋 전체 SHA>'
   B="https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team02-5xx/${REV}/deploy/argocd/dev"
   kubectl apply --dry-run=server -f "$B/logging.yaml"
   kubectl apply -f "$B/logging.yaml"
   kubectl get application logging-dev -n argocd     # OutOfSync / Missing
   ```
3. `logging-dev` Sync(터미널로 요청할 때는 `syncOptions`를 **명시**한다 — `kubectl patch`는 앱의 syncOptions를 담지 않는다)
   ```bash
   kubectl -n argocd patch application logging-dev --type merge -p '{"operation":{"sync":{"syncOptions":["ServerSideApply=true"]}}}'
   ```
4. Grafana 데이터 소스: `monitoring-dev`에서 ConfigMap 하나만 선택 Sync. Loki가 뜬 **뒤에** 한다. Grafana Pod는 재시작되지 않고 데이터 소스 사이드카가 다시 불러온다.
   ```bash
   kubectl -n argocd patch application monitoring-dev --type merge -p '{"operation":{"sync":{"syncOptions":["ServerSideApply=true"],"resources":[{"group":"","kind":"ConfigMap","name":"monitoring-kube-prometheus-grafana-datasource","namespace":"monitoring"}]}}}'
   ```

## 확인

```bash
kubectl -n argocd get application logging-dev -o jsonpath='{.status.sync.status} {.status.health.status}{"\n"}'
kubectl -n monitoring get pods -o wide | grep -E 'loki|alloy'     # loki-0 1/1, alloy 2개(t2-dev-w1·w2), cp에는 없음
kubectl -n monitoring get pvc | grep loki                         # 5Gi Bound
kubectl -n monitoring logs ds/alloy -c alloy --since=5m | grep -i -E 'error|denied|permission' | tail -5
```

Grafana(port-forward, 겹치지 않는 포트 사용 — cp의 3000·18082 등은 이미 쓰이는 경우가 있었다) → Explore → 데이터 소스 **Loki**:

```logql
{namespace="peakorder", app="cooking-service"}
{namespace="peakorder", app="cooking-service"} | json | log_level="ERROR"
```

- 필드 이름은 `docs/observability.md` 3-1 대응표(`log.level` → `log_level`, `service.name` → `service_name`)를 따른다.
- Pod를 재시작한 뒤에도 이전 Pod의 로그가 조회되면 정상이다.
  11/25 #349로 Cooking Pod가 교체된 뒤 아래 쿼리에서 종료된 Pod(`2t2wq`)와 새 Pod(`q8j4d`)가 함께 조회됐다(#347).
  ```logql
  sum by (pod) (count_over_time({namespace="peakorder", app="cooking-service"}[6h]))
  ```
- **안 보이면 시간 범위부터 넓힌다.** 로그는 받은 시각이 아니라 **원래 찍힌 시각**으로 저장된다. 조용한 서비스(예: 주문이 없을 때의 Cooking)는 기본 범위(Last 1 hour)에 0줄일 수 있다.
- Grafana 접속 예: cp에서 `kubectl -n monitoring port-forward svc/monitoring-grafana 13000:80`, 내 PC에서 `ssh -L 13000:localhost:13000 lab@t2-dev-cp` → `http://localhost:13000`. 같은 `lab` 계정을 쓰므로 사람마다 포트를 다르게 한다.

### 설치·재시작 직후 보이는 정상 경고

- **Alloy `final error sending batch … status=400 … timestamp too old`**: Alloy가 처음 뜰 때(또는 재시작 뒤) 노드에 남은 로그를 처음부터 읽어 보내고, Loki가 **7일보다 오래된 줄만** 거부한 것이다. 최근 줄은 저장된다. 과거 로그를 다 읽으면 멈춘다.
- **Loki `failed to resolve loki-memberlist… no such host`**: headless Service는 Ready가 된 Pod만 DNS에 올리므로, Loki가 Ready 되기 전 자기 자신을 찾다 나는 경고다. Ready 뒤 재시작 없이 사라진다.

## Falco 이벤트 수집 및 Local 검증 (#585)

`discovery.kubernetes.falco` → `discovery.relabel.falco` → `local.file_match.falco` → `loki.source.file.falco` → **기존** `loki.process.cri` → `loki.write.default` 경로를 추가했다. 파일 경로는 기존과 같은 `/var/log/pods/*<Pod UID>/falco/*.log`다. 노드 제한은 API field selector를 사용하고 권한·마운트를 늘리지 않는다. JSON 파싱·재직렬화·심각도 필터·중복 제거는 수집 단계에서 하지 않는다. 모든 심각도는 **Falco가 stdout으로 출력한 이벤트** 기준이며 Falco 자체 규칙·출력 임계값은 이 작업에서 변경하지 않는다. 시작 로그 등 비이벤트 줄도 보존하고 조회할 때 구분한다.

| 구분 | 조회할 정보 |
| --- | --- |
| Loki 스트림 라벨 `namespace/app/pod/container` | 센서인 Falco Pod의 정보. `namespace="falco"`, `app="falco"`, `container="falco"` |
| JSON `hostname` | 센서 노드. #575는 `FALCO_HOSTNAME`을 Pod의 `spec.nodeName`으로 설정 |
| JSON `time`, `rule`, `priority` | 이벤트 발생 시각·탐지 규칙·심각도. Loki의 CRI 타임스탬프와 이벤트 시각을 함께 대조 |
| `output_fields["k8s.ns.name"]`, `["k8s.pod.name"]` | 실제 탐지 대상 Namespace·Pod. 센서 스트림 라벨과 혼동하지 않음 |
| `output_fields["container.name"]`, `["container.id"]` | 실제 탐지 대상 Container 이름·ID |
| 나머지 JSON·`output_fields` | 원문 유지. `hostname`, 규칙, 대상 정보는 새 인덱스 라벨로 만들지 않음 |

kind 공유 커널에서 다른 센서가 같은 동작을 잡아 대상 메타데이터가 누락된 중복 이벤트를 만들 수 있다. 이를 수집 단계에서 삭제하지 않는다. 규칙마다 출력 필드가 다르므로 대상 정보 누락을 모두 kind 중복으로 단정하지 말고, 대표 시험의 시각·규칙·명령과 대조한다. 실제 비밀번호·토큰을 시험 입력으로 사용하지 않으며 출력 필드의 민감정보 개선은 후속 규칙 작업이다.

### 사용자 실행: 기존 Local Alloy 반영

아래는 `kind-peakorder-local`에 **이미 선택 설치된 Alloy·Loki만** 갱신·확인하는 PowerShell 명령이다. 릴리스가 없으면 중단하고 환경 상태를 기록한다. Falco 설치·eBPF 초기화·기본 규칙 시험은 반복하지 않는다. Dev/Prod Sync나 선택 설치 관리 방식을 변경하지 않는다.

```powershell
helm status alloy --kube-context kind-peakorder-local -n monitoring
if ($LASTEXITCODE -ne 0) { throw '기존 Local Alloy 릴리스를 확인할 수 없음' }
helm status loki --kube-context kind-peakorder-local -n monitoring
if ($LASTEXITCODE -ne 0) { throw '기존 Local Loki 릴리스를 확인할 수 없음' }
helm history alloy --kube-context kind-peakorder-local -n monitoring
kubectl --context kind-peakorder-local -n monitoring get pods -l app=alloy -o wide
helm repo add grafana https://grafana.github.io/helm-charts
helm repo update grafana
# 기존 릴리스의 추가 설정을 유지하고 최신 공통 values를 덮어쓴다. 버전은 유지한다.
helm upgrade alloy grafana/alloy --kube-context kind-peakorder-local -n monitoring --version 1.15.0 --reuse-values -f deploy/platform/logging/alloy-values.yaml --wait --timeout 8m
if ($LASTEXITCODE -ne 0) { throw 'Alloy 반영 실패. history·상태를 확인한 뒤 진행' }
kubectl --context kind-peakorder-local -n monitoring rollout status daemonset/alloy --timeout=5m
kubectl --context kind-peakorder-local -n monitoring get pods -l app=alloy -o wide
kubectl --context kind-peakorder-local -n monitoring logs -l app=alloy -c config-reloader --since=5m --prefix --max-log-requests=2
kubectl --context kind-peakorder-local -n monitoring logs -l app=alloy -c alloy --since=5m --prefix --max-log-requests=2
```

정적 렌더에서는 ConfigMap만 바뀌며 DaemonSet 템플릿은 동일하다. config-reloader의 재로드 성공과 Alloy 구성 오류·권한 오류·Loki 전송 오류를 확인한다. 강제 재시작은 하지 않는다. 기존 재시작 수를 기록하고 반영 후 증가 여부를 대조한다. 개인 릴리스의 추가 override가 있다면 의도한 설정도 유지됐는지 확인한다.

### 사용자 실행: 대표 이벤트 및 Loki 조회

먼저 별도 터미널에서 포트포워딩을 유지한다. 포트가 사용 중이면 빈 로컬 포트로 바꾼다.

```powershell
kubectl --context kind-peakorder-local -n monitoring port-forward --address 127.0.0.1 svc/loki 13100:3100
```

다른 PowerShell 터미널에서 시험 시각을 기록하고 대표 TTY Shell 한 건만 발생시킨다. 이 명령에는 비밀값이 없다.

```powershell
$testStart = [DateTimeOffset]::UtcNow
kubectl --context kind-peakorder-local -n peakorder exec -it deployment/web-frontend -c web-frontend -- sh -c 'echo falco-585-check'
kubectl --context kind-peakorder-local -n falco get pods -o wide
kubectl --context kind-peakorder-local -n peakorder get pods -l app=web-frontend -o wide
```

수집 지연을 감안해 다음 조회를 재실행한다. `rule` 필터는 조회 시에만 적용하며 수집 필터가 아니다.

```powershell
$lokiBase = 'http://127.0.0.1:13100'
$start = $testStart.ToUnixTimeMilliseconds().ToString() + '000000'
$end = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds().ToString() + '000000'
$query = '{namespace="falco",app="falco",container="falco"} | json | __error__="" | rule!=""'
$uri = $lokiBase + '/loki/api/v1/query_range?query=' + [uri]::EscapeDataString($query) + '&start=' + $start + '&end=' + $end + '&limit=1000&direction=backward'
$result = Invoke-RestMethod -Uri $uri
if ($result.status -ne 'success') { throw 'Loki 조회 실패' }
$events = @(foreach ($stream in $result.data.result) {
    foreach ($entry in $stream.values) {
        $event = $entry[1] | ConvertFrom-Json
        [pscustomobject]@{
            Time = $event.time; Rule = $event.rule; Priority = $event.priority
            SensorPod = $stream.stream.pod; SensorNode = $event.hostname
            TargetNamespace = $event.output_fields.'k8s.ns.name'
            TargetPod = $event.output_fields.'k8s.pod.name'
            TargetContainer = $event.output_fields.'container.name'
            TargetContainerId = $event.output_fields.'container.id'; Raw = $entry[1]
        }
    }
})
$events | Select-Object Time,Rule,Priority,SensorPod,SensorNode,TargetNamespace,TargetPod,TargetContainer,TargetContainerId | Format-List
$events | Group-Object Priority | Select-Object Name,Count
```

`Terminal shell in container` Notice 이벤트의 실제 대상이 `peakorder`의 web-frontend인지, 센서 Pod/노드가 위 Pod 목록과 맞는지 확인한다. 메타데이터 누락 중복은 별도 건수로 기록한다. 원문 보존은 시험 이벤트 하나를 골라 해당 센서의 stdout과 문자열로 대조한다.

```powershell
$sample = $events | Where-Object { $_.Raw -like '*falco-585-check*' -and $_.TargetNamespace -eq 'peakorder' } | Select-Object -First 1
if ($null -eq $sample) { throw '시험 이벤트가 아직 없거나 대상 식별 실패. 조회 범위와 수집 상태 확인 필요' }
$stdout = @(kubectl --context kind-peakorder-local -n falco logs $sample.SensorPod -c falco --since-time $testStart.ToString('o'))
if ($stdout -ccontains $sample.Raw) { 'PASS: Falco stdout JSON과 Loki 원문 동일' } else { '미확인: 센서 로그·조회 범위·원문 확인 필요' }
```

심각도별 건수는 **실제로 관측한 수준만** 입증한다. 나머지 심각도 이벤트를 억지로 만들거나 규칙을 변경하지 않는다. 정적 설정에는 priority 조건이 없고 shared CRI 처리만 거쳐 전달하므로 수집 단계의 심각도 필터는 없다. 모든 8개 수준의 실이벤트를 검증했다고 기록하지 않는다.

### 사용자 실행: 기존 로그·Trace 회귀 확인

동일 Loki API에서 최근 앱 로그를 조회한다. 조회 결과의 최신 시각·앱 종류를 확인하고 시험 전 결과와 비교한다.

```powershell
$appQuery = [uri]::EscapeDataString('{namespace="peakorder"}')
$appLogs = Invoke-RestMethod ($lokiBase + '/loki/api/v1/query_range?query=' + $appQuery + '&since=15m&limit=100&direction=backward')
$appLogs.data.result | ForEach-Object { $_.stream; $_.values | Select-Object -First 3 }
kubectl --context kind-peakorder-local -n monitoring get svc alloy-otlp
kubectl --context kind-peakorder-local -n monitoring get svc tempo
```

Tempo가 없거나 Local 앱의 Trace 전송이 꺼져 있으면 실제 Trace 회귀는 **미검증**으로 기록한다. 검증을 위해 Tempo·Istio를 새로 설치하거나 앱 설정을 바꾸지 않는다. 이미 Trace 전송이 활성화되어 있다면 기존 정상 업무 요청을 실행하고, 별도 터미널의 `kubectl --context kind-peakorder-local -n monitoring port-forward --address 127.0.0.1 svc/tempo 13200:3200` 뒤 다음 조회로 **이번 요청의 새 Trace**를 확인한다(이전 Trace 조회만으로 회귀 PASS 처리하지 않는다).

```powershell
$fromSeconds = $testStart.ToUnixTimeSeconds()
$toSeconds = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
Invoke-RestMethod ('http://127.0.0.1:13200/api/search?start=' + $fromSeconds + '&end=' + $toSeconds + '&limit=20')
# 위 검색/기존 앱 로그에서 이번 요청의 실제 Trace ID를 선택한 뒤 실행한다.
# Invoke-RestMethod ('http://127.0.0.1:13200/api/traces/' + $traceId)
kubectl --context kind-peakorder-local -n monitoring get pods -l app=alloy -o wide
kubectl --context kind-peakorder-local -n monitoring logs -l app=alloy -c alloy --since=5m --prefix --max-log-requests=2
```

검증 후 포트포워딩만 Ctrl+C로 종료한다. 기존 Alloy·Loki 릴리스·PVC 및 다른 선택 설치 구성은 유지한다.

### 검증 기록 (2026-12-11, 정적 및 Local 실제 검증)

기준은 `origin/main` `5397579`, 브랜치는 `infra/585-falco-logging`이다. #567 OTLP 경로·#637 Redis 제거를 보존하며 #584의 Falco 구성, #638 Local 동기화·공통 문서 및 #626/#627 ApplicationSet·이미지 태그 영역은 수정하지 않았다. Dev logging-dev는 수동 Sync를 유지하며 이번 작업에서 Sync하지 않았다.

| 확인 | 결과 |
| --- | --- |
| Alloy 차트 1.15.0 strict lint | PASS, 1 chart / 0 failed |
| Helm 렌더 전후 비교 | PASS, 리소스 6개 유지. ConfigMap 내용만 변경, DaemonSet·RBAC·보안·볼륨·자원·OTLP Service 동일 |
| Alloy v1.21.3 `validate` | PASS, Helm에서 생성한 실제 ConfigMap 내용 사용. 공식 Windows AMD64 바이너리의 SHA256SUMS 대조 후 실행 |
| 기존 config 비교 | PASS, Falco 컴포넌트 추가 부분을 제외하면 앱 로그·CRI·writer·OTLP·memory limiter·batch·Tempo 설정 동일 |
| 수집 범위 검토 | falco Namespace 및 자기 노드 검색, namespace/container 정확히 falco만 유지, UID/container 파일 경로, shared CRI → 기존 writer 연결 |
| 보존 정책 | JSON 변형·심각도/대상 메타데이터 기반 이벤트 drop·중복 제거·추가 Loki 라벨 없음, Loki values 및 72h 보관 변경 없음 |
| Kubernetes 1.37 strict 스키마 | PASS, Valid 6 / Invalid 0 / Errors 0 / Skipped 0 |
| 명령 및 변경 범위 | PowerShell 명령 블록 7개 구문 검사 PASS, `git diff --check` PASS. 변경은 공통 Alloy values와 이 README 2개 파일뿐 |

정적 검증 시에는 Docker 엔진을 사용할 수 없어 Windows 바이너리로 [validate](https://grafana.com/docs/alloy/latest/reference/cli/validate/)를 실행했다. 이는 설정 유효성 검사이며 실환경 수집 성공의 근거와 구분한다. 이후 사용자가 직접 수행한 Local 실제 검증 결과는 아래에 기록한다.

### Local 실제 검증 결과 (2026-12-11, 사용자 실행)

아래는 사용자가 직접 적용·시험하고 전달한 결과다. 에이전트는 결과 반영을 위해 클러스터 명령이나 추가 시험을 실행하지 않았다.

| 확인 | 실제 결과 |
| --- | --- |
| Alloy 배포 | Helm revision 2 배포 성공, Worker 2/2 Ready, 신규 Pod 재시작 0회 |
| 컴포넌트 초기화 | Falco 전용 수집 및 기존 로그·OTLP 컴포넌트 정상 초기화 |
| 대표 Falco 이벤트 | 14:41:01 KST web-frontend TTY Shell 시험에서 Notice 이벤트 2건 발생 및 Loki 수집 확인 |
| 이벤트 정보 보존 | JSON 원문, 이벤트 시각, rule, priority, hostname 및 실제 탐지 대상 메타데이터 보존 확인 |
| kind 공유 커널 중복 | 메타데이터 누락 중복 이벤트 1건도 보존됨. 정상 식별 이벤트와 구분하여 기록 |
| 심각도 식별 | Loki `detected_level`은 `unknown`. Falco 심각도 분류에는 JSON `priority` 사용 |
| 기존 앱 로그 | 14:50:12 KST Menu Service INFO·WARN 로그 정상 조회 |
| Alloy 상태 | 확인 시점 최근 5분간 오류·경고 출력 없음 |
| OTLP·Tempo | 기존 설정 보존 및 초기화 확인. Local Tempo 미설치로 실제 Trace 전달은 미검증 |

별도로 발생한 백엔드 장애는 PostgreSQL 미기동에 따른 것이었다. 기존 DB 컨테이너를 시작한 뒤 IP·EndpointSlice 변경 없이 앱 7개가 자동 복구되었다. 이를 #585 수집 파이프라인 구현 장애와 구분한다.

대표 이벤트의 Local 수집·조회와 기존 앱 로그 회귀 확인은 위 결과로 기록한다. 모든 심각도에 대한 수집 필터가 없다는 정적 확인과, 실제 관측한 Notice 이벤트는 구분하며 모든 8개 수준의 실이벤트를 시험했다고 처리하지 않는다. 실제 Trace 전달·독립 VM 및 장시간 안정성 등 확인하지 않은 범위는 미검증으로 유지한다. CI 및 필수 외부 리뷰도 후속 단계다. 이번 결과 반영은 이 README에 한정하며 기존 설정 변경·추가 시험·Commit·Push·PR은 수행하지 않았다.

## 한계

- **보관은 기간 기준뿐**이다. Loki(OSS)에는 용량 기준 삭제가 없다.
- local-path PVC는 **hostPath 방식이라 `5Gi`가 실제 용량 한도가 아니다.** 로그가 많으면 노드 디스크가 찰 수 있다. PVC 사용량 알림(`KubePersistentVolumeFillingUp`)은 hostPath 볼륨의 kubelet 지표가 없어 동작하지 않는다(11/25 확인) → **노드 디스크 알림**(`NodeFilesystemSpaceFillingUp`·`NodeFilesystemAlmostOutOfSpace`)이 감시한다.
- local-path PVC는 Loki Pod가 처음 뜬 노드에 고정되고 확장할 수 없다(dev 한정 감수). **dev에서는 `t2-dev-w2`**(11/25 설치). w2가 내려가면 Loki는 다른 워커로 옮겨 가지 못하고, w2가 돌아올 때까지 로그 저장·조회가 멈춘다(#330 리뷰).
- Alloy의 `/tmp/alloy`는 emptyDir라 **Pod가 다시 만들어지면 읽은 위치를 잊는다.** 재시작 직후 일부 로그가 중복되거나 빠질 수 있다. 위 `timestamp too old` 경고도 이 때문에 재시작 때 다시 보인다.
- Alloy 설정은 ConfigMap 문자열이라 `helm template`으로 문법을 검사하지 못한다. 설치 후 Alloy 로그로 확인한다.
- 실제로 `/var/log/pods` 읽기가 `privileged` 없이 되는지는 cp에서 파일 권한·SELinux로 확인했고, 워커에서는 설치 후 수집 여부로 확인한다.

## 후속

- 하루 로그량 실측 → 보관 기간(3일/2일) 확정
- 런북 공통 확인 순서에 Loki 조회 방법 추가(`kubectl logs`와 병행)
- 설치 후 cp·워커 메모리 기록, 자원 값 조정
- prod 구성(미정)
