# deploy

Kubernetes 매니페스트와 Argo CD 설정을 둡니다. 확정 규칙 원본은 [CLAUDE.md](../CLAUDE.md), 담당자는 [역할표](../docs/roles.md)를 확인합니다.

### Falco 보안 이벤트 대시보드 (#647, Local 선택 구성)

대시보드 JSON은 [platform/base/falco-dashboard/peakorder-falco-security.json](platform/base/falco-dashboard/peakorder-falco-security.json), 공통 ConfigMap 생성은 같은 디렉터리의 Kustomization, Local 진입점은 `platform/local/falco-dashboard`다. 기존 monitoring values·데이터 소스·Grafana·Alloy·Loki 설정과 선택 인프라 관리 방식은 변경하지 않는다. #584의 센서와 #646의 로그 수집 경로를 사용한다. Dev/Prod 진입점·Application은 추가하지 않는다.

- ConfigMap `monitoring/falco-security-dashboard`, 공통 라벨 `app: falco-dashboard`, `team: team02`, 감시 라벨 `grafana_dashboard: "1"`.
- 안정적 UID `peakorder-falco-security`, 제목 **피크오더 · Falco 보안 이벤트**, JSON 파일명도 다른 대시보드와 겹치지 않게 고정했다. 실제 Local의 수동 생성 대시보드와 충돌 여부는 적용 전 확인한다.
- kube-prometheus-stack **93.2.2**의 공통+Local values 렌더 기준: sidecar는 monitoring Namespace의 위 라벨을 WATCH하고 `/tmp/dashboards`에 저장한다. `sidecarProvider`는 30초 주기로 읽으며 folder/folderUid는 비어 있어 **General**에 표시된다. `foldersFromFilesStructure: false`, `allowUiUpdates: false`, `disableDeletion: false`를 그대로 사용한다. 별도 폴더·provider·권한은 추가하지 않는다.
- 기존 Loki UID **`P8E80F9AEF21F6940`**만 참조한다. 로그·Trace 연결 설정은 유지한다. 데이터 소스를 새로 만들지 않는다.

**조회 기준**

스트림은 `{namespace="falco",app="falco",container="falco"}`다. 센서 Pod는 스트림의 `pod`, 센서 노드는 JSON `hostname`이다. 탐지 대상은 `output_fields`의 `k8s.ns.name`, `k8s.pod.name`, `container.name`으로 구분한다. 비거나 `<NA>`인 대상 값은 **미식별**로 묶는다. 심각도는 Falco JSON `priority`를 사용하며 누락 시 Unclassified로 남긴다. Loki의 `detected_level`은 사용하지 않는다.

아래 E는 집계용 파이프라인의 약칭이다. 필요한 JSON 필드를 추출하고 `__error__=""`, 비어 있지 않은 `rule`, 원문 전체의 `fromJson (__line__)` 검사를 거친다. 필드 추출만으로는 rule 뒤에서 잘린 JSON을 놓칠 수 있다. 필터 적용 후 `keep`으로 집계에 필요한 라벨만 남긴다. 실행 가능한 전체 쿼리는 JSON의 `targets[].expr`에 있다.

| 패널 | 조회 내용 |
| --- | --- |
| 전체 탐지 건수 | 선택 범위의 `sum(count_over_time(E[$__range])) or vector(0)` |
| 심각도별 탐지 건수 | `sum by (severity) (count_over_time(E[$__range]))` |
| 시간대별 탐지 추이 | `sum(count_over_time(E[$__interval])) or vector(0)`. 첫 구간에 선택 시작 전 이벤트가 포함될 수 있어 구간 합을 전체 건수로 사용하지 않는다 |
| 대상별 탐지 건수 | `sum by (target_namespace, target_container) (count_over_time(E[$__range]))`. 서비스 구분은 대상 컨테이너 기준 |
| 최근 이벤트 및 센서 로그 | 발생 시각, 심각도, 규칙, 센서 노드·Pod, 대상 Namespace·Pod·컨테이너. 비이벤트 및 JSON 파싱 실패는 규칙 열에 별도 표시 |
| 이벤트 상세 및 원문 | 발생 시각 링크로 이동해 기존 로그의 상세 필드를 확인한다. 같은 시각의 복수 이벤트도 표시한다 |

기본 조회는 최근 6시간, Loki 보관은 기존 72시간이다. 심각도·대상 Namespace·규칙·대상 Pod로 좁힐 수 있다. 상세 발생 시각은 원문 패널에만 적용한다. 전체 필터에서 목록과 원문은 비이벤트와 파싱 실패를 포함해 각각 최근 200줄을 표시한다. 이 제한은 집계에 적용하지 않는다. kind 공유 커널의 중복도 제거하지 않는다. **탐지 이벤트 수는 고유 공격 수가 아니며 0건으로 센서 정상 여부를 판단할 수 없다.**

**집계 해석과 Dev 전환 전 확인**

- 대상별 표는 Namespace와 컨테이너 이름으로 묶는다. Istio 편입 후 같은 Namespace의 여러 서비스에서 발생한 sidecar 이벤트는 `peakorder / istio-proxy` 한 행에 합산된다. 서비스별로 확인하려면 대상 Pod 필터로 좁힌다. 기동 시 UID·Capability 관련 이벤트나 RabbitMQ의 주기적인 exec probe로 인한 Shell NOTICE가 집계에 미치는 영향도 함께 확인한다.
- 대상 Namespace 필터는 부분 일치다. 예를 들어 `peakorder`를 입력하면 `peakorder-test`도 포함될 수 있다. 정확한 범위가 필요하면 대상별 표에서 실제 Namespace를 확인하고 Loki Explore에서 추출한 `target_namespace`에 등호 조건을 사용한다.
- Dev 연결 전 해당 Grafana에서 Loki 데이터 소스 UID가 `P8E80F9AEF21F6940`과 일치하는지 확인한다. 대시보드의 기본 자동 새로고침은 1분이며 쿼리마다 로그 줄의 JSON을 파싱한다. 대표 로그량과 조회 범위에서 Grafana·Loki의 CPU·메모리 사용량, 리소스 제한 대비 여유와 쿼리 지연을 확인한다. 이번 Local 검증에는 Dev 실측이 포함되지 않는다.

**Local 적용 전 확인**

기존 Grafana에 로그인해 위 UID와 제목이 사용 중인지 확인한다. 필요하면 별도 터미널에서 `kubectl --context kind-peakorder-local -n monitoring port-forward --address 127.0.0.1 svc/monitoring-grafana 13149:80`을 실행하고 `http://127.0.0.1:13149`에 접속한다. 기존 대시보드와 Loki UID, Grafana Pod와 재시작 수를 기록한다. 동명 ConfigMap·파일·UID가 이미 있거나 감시 조건이 다르면 적용을 중단한다.

```powershell
$ctx = 'kind-peakorder-local'
$entry = 'deploy/platform/local/falco-dashboard'
kubectl --context $ctx -n monitoring get pods -l app.kubernetes.io/name=grafana
kubectl --context $ctx -n monitoring get cm -l grafana_dashboard=1 -o 'custom-columns=NAME:.metadata.name'
kubectl --context $ctx -n monitoring get cm falco-security-dashboard --ignore-not-found
$grafana = kubectl --context $ctx -n monitoring get deployment monitoring-grafana -o json | ConvertFrom-Json
($grafana.spec.template.spec.containers | Where-Object name -eq 'grafana-sc-dashboard').env | Where-Object { $_.name -in @('METHOD','LABEL','LABEL_VALUE','NAMESPACE','FOLDER') } | Select-Object name,value
kubectl --context $ctx -n monitoring get cm monitoring-grafana-config-dashboards -o 'jsonpath={.data.provider\.yaml}'
kubectl kustomize $entry
```

**최초 적용 및 실측**

아래 명령은 기존 리소스를 덮어쓰지 않도록 create를 사용한다. 렌더 대상은 ConfigMap 한 개다. Helm 설치·Grafana 재시작·추가 탐지 시험은 필요 없다.

```powershell
kubectl --context $ctx -n monitoring create --dry-run=server -k $entry
if ($LASTEXITCODE -ne 0) { throw 'Dashboard dry-run failed' }
kubectl --context $ctx -n monitoring create -k $entry
if ($LASTEXITCODE -ne 0) { throw 'Dashboard creation failed' }
kubectl --context $ctx -n monitoring get cm falco-security-dashboard --show-labels
kubectl --context $ctx -n monitoring logs -l app.kubernetes.io/name=grafana -c grafana-sc-dashboard --since=5m --prefix
kubectl --context $ctx -n monitoring get pods -l app.kubernetes.io/name=grafana
```

1. provider 갱신 후 General에서 제목을 검색하거나 `/d/peakorder-falco-security`를 연다. 기존 대시보드·데이터 소스와 Pod·재시작 수가 유지되고 Query inspector의 Loki UID가 일치하는지 확인한다.
2. #652에서 Loki 수집이 확인된 **2026-12-14 09:40:00~09:41:00 KST**(00:40~00:41 UTC)를 절대 범위로 선택한다. 심각도 Warning, 규칙 `PeakOrder Sensitive Directory Opened For Reading`, 대상 Namespace `peakorder`, 대상 Pod `po652-dir-1557fdd8`로 좁힌다. 다른 runtime 경고가 있으므로 필터 없는 전체 건수를 2로 가정하지 않는다.
3. 같은 범위에서 기존 Loki Explore의 아래 쿼리와 대조한다. 예상값은 전체 2, Warning 2, 대상 peakorder/probe 2다. 센서 `falco-7qgr6` / `peakorder-local-worker2`와 대상 Pod를 구분한다. 최근 목록의 두 시각을 각각 클릭해 원문 `time`이 `00:40:24.744444024Z`, `00:40:25.094778035Z`로 끝나는지 확인한다.

```logql
{namespace="falco",app="falco",container="falco"}
| json event_rule="rule", event_priority="priority", target_namespace="output_fields[\"k8s.ns.name\"]", target_pod="output_fields[\"k8s.pod.name\"]"
| __error__="" | event_priority="Warning" | event_rule="PeakOrder Sensitive Directory Opened For Reading"
| target_namespace="peakorder" | target_pod="po652-dir-1557fdd8"
```

4. 필터를 초기화하고 심각도별 합계와 대상별 합계를 각각 전체와 비교한다. 미식별 표본이 있으면 대상 Namespace에 미식별을 입력해 확인한다. 이벤트가 없는 범위에서 총합 0을 확인한다. 보관 기간 만료나 표본 부재로 확인할 수 없는 항목은 미검증으로 남긴다. 시험을 다시 발생시키지 않는다.

제거가 필요한 경우 **이번에 생성한 ConfigMap만** `kubectl --context $ctx -n monitoring delete configmap falco-security-dashboard`로 제거한다. provider 갱신 후 기존 대시보드와 데이터 소스가 유지되는지 확인한다.

**기존 ConfigMap 갱신**

기존 #647 ConfigMap을 갱신할 때는 저장소 루트에서 먼저 대상과 UID를 확인한다. 아래 명령은 PowerShell 기준이다.

```powershell
$ctx = 'kind-peakorder-local'
$entry = 'deploy/platform/local/falco-dashboard'
$key = 'peakorder-falco-security.json'
$current = kubectl --context $ctx -n monitoring get cm falco-security-dashboard -o json
if ($LASTEXITCODE -ne 0) { throw '기존 ConfigMap 조회 실패' }
$cm = $current | ConvertFrom-Json -ErrorAction Stop
if (($cm.data.$key | ConvertFrom-Json -ErrorAction Stop).uid -cne 'peakorder-falco-security') {
    throw '기존 대시보드 UID 불일치'
}
```

Windows에서 kubectl이 외부 diff 실행 파일을 찾지 못하면 Git for Windows의 `diff.exe`를 사용한다. 실제 확인한 설정이며 현재 PowerShell 세션에만 적용된다.

```powershell
$gitRoot = Split-Path (Split-Path (Get-Command git.exe).Source)
$diffDir = Join-Path $gitRoot 'usr\bin'
$env:PATH = "$diffDir;$env:PATH"
$env:KUBECTL_EXTERNAL_DIFF = 'diff.exe -u -N -r'
Get-Command diff.exe -ErrorAction Stop
```

```powershell
kubectl --context $ctx -n monitoring diff -k $entry
$diffExit = $LASTEXITCODE
if ($diffExit -notin 0,1) { throw "diff 실패($diffExit). 적용 중단" }
```

- 종료 코드 0은 차이가 없어 적용할 필요가 없다.
- 1은 차이가 있다는 뜻이다. 출력에서 `monitoring/falco-security-dashboard` ConfigMap 하나만 변경되고 UID·감시 라벨이 유지되는지 확인한다. 예상 밖 변경이 있으면 중단한다.
- 2 이상은 오류이므로 적용하지 않는다. 인증·권한·연결·렌더·서버 검증 오류는 원인을 해결한 뒤 다시 확인한다.

**외부 diff 실행이 불가능할 때의 대체 확인** — 실행 파일 문제로 diff를 사용할 수 없는 경우에만 실제 사용한 서버 측 dry-run으로 대상과 유효성을 확인한다. dry-run은 변경 전후 차이를 보여 주지 않으므로 기존 JSON과 렌더 내용도 직접 대조한다.

```powershell
$targets = @(kubectl --context $ctx -n monitoring apply --dry-run=server -k $entry -o name)
if ($LASTEXITCODE -ne 0 -or $targets.Count -ne 1 -or $targets[0] -cne 'configmap/falco-security-dashboard') {
    throw '서버 검증 실패 또는 단일 ConfigMap 대상 불일치'
}
$cm.data.$key
kubectl kustomize $entry
if ($LASTEXITCODE -ne 0) { throw '렌더 실패' }
```

렌더의 Namespace가 `monitoring`이고 기존 이름·UID·감시 라벨이 일치해야 한다. 확인할 수 없거나 의도하지 않은 변경이 있으면 중단한다.

변경이 필요하고 위 확인을 통과한 경우에만 `kubectl --context $ctx -n monitoring apply -k $entry`로 반영한다. provider 갱신 후 브라우저를 새로 고친다. 총합이 축약 없는 정수인지, 심각도별 막대와 최근 목록의 색상이 일치하는지, 대상별 표에 Namespace·컨테이너·탐지 건수가 모두 보이는지 확인한다. 최근 목록은 대시보드 시간대의 밀리초까지 표시하고 원문 링크에는 원래 나노초 시각을 전달한다.

**정적 검증 및 격리 시험 기록**

- 2026-12-11 기존 격리 시험에서 Grafana 13.3.1 파일 provisioning, Loki UID 조회, 최근 로그 labels 프레임을 확인했다. 당시 JSON 기준이다.
- 2026-12-14 #584·#646 통합 후 Helm 93.2.2 렌더에서 위 provider·감시 조건과 Loki UID를 확인했다. 기본 대시보드 24개와 UID·제목·파일명 충돌이 없고 ConfigMap 이름도 중복되지 않았다. Kustomize 단일 ConfigMap, Kubernetes 1.37 strict 1/1 통과.
- 격리 Loki 3.7.10에서 6개 패널 쿼리 통과. 합성 이벤트 6건, 미식별 3건, 동일 시각 2건 보존, 빈 범위 0 확인. 별도 시험에서 #652 두 건의 조회 필드만 재사용했다. Warning 2건, 대상 필터 및 시각별 상세 조회가 일치했고 비이벤트 1줄·파싱 실패 3줄은 집계에서 제외되고 목록과 원문에 남았다.
- Local 화면에서 심각도별 패널의 `No numeric fields found`가 보고됐다. Grafana 13.3.1 변환 코드로 기존 필터가 `Value` 외의 숫자 열을 제거하는 경우를 재현했다. 실제 오류 당시의 집계 프레임은 확보하지 못했다. 두 집계 패널은 라벨을 열로 분리하고 병합한 뒤 시간 열만 제외하며 숫자 타입에 탐지 건수 서식을 지정한다.
- 수정 후 모의 집계 프레임과 기존 격리 Grafana 로그 응답으로 변환 결과를 확인했다. 이전 Loki 실행 검증과 별개로 쿼리·필터가 그대로인지 비교했다.

**최종 Local 실측 (2026-12-14)**

사용자가 기존 Local Grafana와 Loki에서 확인한 결과다. 전체 집계와 #652의 두 이벤트를 좁혀 본 결과를 구분했다. 추가 탐지 시험은 수행하지 않았다.

| 확인 항목 | 실측 결과 |
| --- | --- |
| 자동 로드 및 갱신 | 기존 sidecar가 대시보드 ConfigMap을 자동으로 로드하고 변경 사항도 반영했다. 갱신 후 심각도별 패널의 `No numeric fields found` 오류가 해소됐다. |
| 전체 집계 | 같은 조회 조건에서 전체 **3,518건**, 심각도별 합계 **3,518건**, 대상별 합계 **3,518건**이 일치했다. 대상 미식별 **68건**은 전체에 포함된다. |
| #652 기존 이벤트 | 09:40~09:41 KST에 위 조건으로 조회한 `PeakOrder Sensitive Directory Opened For Reading` Warning 2건의 필터·집계 결과, 발생 시각, 센서 및 대상 정보가 기존 증거와 일치했다. |
| 상세 조회 및 빈 상태 | 개별 발생 시각을 클릭해 해당 JSON 원문 1건을 확인했다. 일치하는 이벤트가 없는 조건에서는 전체 0건과 빈 상태가 정상 표시됐다. |
| 운영 상태 | Grafana 3/3 Ready, 적용 이후 재시작 없음. 기존 대시보드 ConfigMap 24개 유지, 신규 1개 추가로 총 25개를 확인했다. |

기존 ConfigMap 수량과 이번 대시보드의 Loki 조회 동작을 확인했다. 기존 대시보드 각각의 화면과 모든 데이터 소스를 전수 검증하지는 않았다.

서비스별 Kustomize Base + dev/prod Overlay를 사용합니다. [Auth 배포 구성](apps/auth-service/README.md)과 [Argo CD dev 연결 절차](argocd/README.md)를 참고합니다.

```text
deploy/
  apps/
    auth-service/
    menu-service/
    inventory-service/
    order-service/
    payment-service/
    cooking-service/
    web-frontend/
  components/
    jwt-dev/
    jwt-prod/
  platform/
  argocd/
```

각 `apps/<서비스>/` 디렉터리에 `base/`, `overlays/dev/`, `overlays/prod/`를 둡니다.

### 시연 대시보드 "피크오더 운영 시연" (#351, #751)

#351 시연 대시보드(20패널)를 Falco 대시보드와 같은 방식으로 Git에서 관리한다. Grafana는 persistence가 꺼져 있어 화면에서 올린 대시보드는 Pod 재시작 때 사라진다.

| 파일 | 내용 |
| --- | --- |
| `platform/base/ops-dashboard/peakorder-ops-demo.json` | Grafana 13 v2 형식, uid `adkn8px`, 제목 "피크오더 운영 시연" |
| `platform/base/ops-dashboard/kustomization.yaml` | ConfigMap `monitoring/ops-demo-dashboard`, 라벨 `app: ops-dashboard`·`team: team02`·`grafana_dashboard: "1"` |
| `platform/dev/ops-dashboard` | dev 진입점 |
| `argocd/dev/ops-dashboard.yaml` | Application `ops-dashboard-dev`(`monitoring-dev`, 수동 Sync) |

- 데이터 소스는 uid로 참조한다: Prometheus `prometheus`(kube-prometheus-stack 기본값), Loki `P8E80F9AEF21F6940`, Grafana 내장. 새 데이터 소스를 만들지 않는다.
- 화면에서 고쳐도 저장되지 않는다(`allowUiUpdates: false`). 바꿀 때는 Grafana에서 JSON을 내보내 이 파일을 고치는 PR로 한다.
- prod는 범위 밖이다. prod 적용은 #735와 따로 협의한다.

패널 해석(#751 리뷰 반영):

- 요약 stat 5개(가용 Pod 0, 앱 응답 5xx, 내려간 수집 대상, 울리는 알림, 조리 대기)는 **원본 지표가 수집될 때만 0**을 보이고, 수집 자체가 없으면 **"수집 없음"**으로 보인다(`(... or vector(0)) and on() (count(<원본>) > 0)`). promtool로 두 경우를 확인했다(2026-12-24).
- "앱 응답 5xx"는 서비스(Spring 앱)가 직접 응답한 5xx만 센다. Envoy Gateway·메시 sidecar가 만든 503·504(대상 없음, timeout, 연결 실패)는 포함되지 않으므로, 이 패널이 0이어도 외부 요청이 실패할 수 있다(#724). 외부 응답은 Gateway 경유 요청 결과로 따로 본다.
- "HPA가 본 CPU vs 목표"는 HPA별 목표를 따로 그린다.

**같은 uid 수동본 이어받기와 되돌리기** (Local Grafana 13.3.1에서 확인, 2026-12-24)

- 같은 uid(`adkn8px`)로 화면에서 올린 대시보드가 있으면 provisioning이 그 대시보드를 이어받는다(중복 없음, 관리 주체가 file provisioning으로 바뀜).
- **ConfigMap을 지우면 대시보드도 지워진다**(이어받은 수동본 포함). 그래서 Sync 전에 수동본을 백업한다.

등록·Sync(`t2-dev-cp`, 승인·병합된 커밋 기준, #734 잔여 시험과 겹치지 않는 시간):

0) 백업: dev Grafana에서 "피크오더 운영 시연" → Export → Export as JSON → 파일로 저장(개인 PC, Git에 올리지 않는다). 기존 대시보드 목록(Falco 대시보드 포함)과 Connections → Data sources 목록을 캡처해 둔다(주소창 제외).

1) 등록:

```bash
hostname
GITOPS_REVISION='<승인·병합된 전체 커밋 SHA>'
RAW="https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team02-5xx/${GITOPS_REVISION}/deploy/argocd/dev"
kubectl apply --dry-run=server -f "${RAW}/ops-dashboard.yaml"
kubectl apply -f "${RAW}/ops-dashboard.yaml"
```

2) Sync: Argo CD에서 `ops-dashboard-dev`의 Diff가 ConfigMap `ops-demo-dashboard` 1개(새 리소스)뿐인지 확인하고, Sync 창의 Revision에 승인한 SHA를 넣어 Sync한다. 다른 리소스가 보이면 멈춘다.

3) 확인:

```bash
kubectl -n monitoring get cm ops-demo-dashboard --show-labels
kubectl -n monitoring logs deploy/monitoring-grafana -c grafana-sc-dashboard --since=5m | grep -i ops-demo
```

- 30초 안에 "피크오더 운영 시연"이 보이고 패널 20개가 값을 그린다. 비어 있는 패널은 원인(사건이 없어서 빈 쿼리인지, 수집이 없는지)을 적는다. 예: 의존성 health 실패·"조리 상태를 알 수 없음" 로그는 사건이 없으면 빈다.
- Falco 대시보드와 데이터 소스 목록이 0)의 캡처와 같다.
- Grafana 재시작 후 유지 확인은 **따로 승인·공지한 뒤** 한다(Grafana를 쓰는 다른 시험과 겹치지 않게).

**되돌리기**

1. Argo CD 화면에서 `ops-dashboard-dev`를 Delete한다. 삭제 방식은 Foreground(관리 리소스 함께 삭제)를 고른다(이 앱의 리소스는 ConfigMap `ops-demo-dashboard` 1개뿐이다. 다른 앱·대시보드·데이터 소스는 건드리지 않는다). 30초 안에 대시보드가 Grafana에서 사라진다.
2. 0)에서 받은 JSON을 Dashboards → New → Import로 올린다(uid `adkn8px` 그대로). Local에서 삭제 후 복원으로 패널 20개가 돌아오는 것을 확인했다.
3. 원인을 고치는 PR을 올린 뒤 다시 등록한다.

### 공통 구성과 환경별 값 (#503)

| 위치 | 두는 것 |
| --- | --- |
| `apps/<서비스>/base/` | dev·prod에 똑같이 들어가는 설정 전부: Deployment·Service·HTTPRoute, 관리자 HTTPRoute, SecurityPolicy 본문, 관리자 기능 켜기, Probe·세션 patch |
| `apps/<서비스>/overlays/<환경>/` | 환경마다 다르게 관리하는 값만: 이미지 태그, HPA(dev), DB 연결 풀(Hikari)·리소스 크기 |
| `components/jwt-<환경>/` | 그 환경 Gateway JWT의 issuer·audience. SecurityPolicy가 있는 서비스 overlay가 포함한다. base의 SecurityPolicy는 자리표시자 값이라, component를 빠뜨리면 요청이 401로 막힌다 |
| `platform/base/<구성>/` | RabbitMQ·NetworkPolicy 공통 매니페스트. `platform/dev/<구성>`과 `platform/prod/<구성>`이 이를 참조하고, 두 환경 모두 Argo CD Application으로 반영한다(dev #711) |

- 새 환경(예: Local)은 `overlays/<환경>/`과 `components/jwt-<환경>/`만 추가하면 됩니다.
- dev·prod 양쪽에 같은 값을 넣어야 하는 변경은 overlay 두 곳이 아니라 base 한 곳에서 합니다.

- 공통 인프라는 `platform/`, Argo CD Application은 `argocd/`, 이미지 빌드 CI는 `.github/workflows/`에 둡니다.
- 기존 `cluster/`는 클러스터 구축 기록을 위한 경로로 남길 수 있으며, 애플리케이션 배포 구조와 구분합니다.
- 기존의 `deploy/base/`와 `deploy/overlays/<환경>/` 안내는 위 서비스별 경로로 대체합니다.
- Auth·Menu·Inventory·Order·Payment·Cooking 6개와 프론트엔드를 기준으로 합니다. 이전 kitchen·congestion·admin 폴더 예시는 사용하지 않습니다.
- dev/prod는 별도 클러스터이며 Namespace는 `peakorder`입니다.
- 모든 리소스에 `app`, `team: team02` 공통 라벨을 둡니다.
- 이미지 저장소는 GHCR이며 `latest` 태그를 금지하고 명시적 버전 태그를 사용합니다.
- 배포 경로는 항상 **Git PR → Argo CD**입니다. prod에 직접 `kubectl apply` 하지 않습니다.
- GitHub Actions의 이미지 빌드·GHCR 게시는 [CI 문서](../docs/ci.md)를 따릅니다. 실제 Argo CD 등록·동기화·서비스 실행 결과는 해당 검증 기록으로 확인합니다.

## 기존 main의 2팀 환경값

아래 값은 기존 안내를 보존한 것입니다. 실제 클러스터 구축·접속 검증 완료를 의미하지 않습니다.

| 항목 | dev | prod |
|---|---|---|
| control plane | 10.10.22.11 | 10.10.22.21 |
| 워커 | 10.10.22.12, .13 | 10.10.22.22, .23 |
| MetalLB 대역 | 10.10.22.100-127 | 10.10.22.200-223 |
| 파드 대역 | 10.244.0.0/16 | 10.244.0.0/16 |

- PostgreSQL은 클러스터 밖 강사 제공 VM t2-db(10.10.22.10)에 PostgreSQL 16으로 설치했습니다(11/13). 서비스별 DB 12개의 이름·접속 허용·백업은 [런북](../docs/runbook.md#postgresql-t2-db)을 확인합니다.

## 상세 확인 필요

- RabbitMQ 배포 방식.
- prod 배포의 추가 승인 절차·자동 동기화 설정. 어떤 방식이든 Git PR → Argo CD 경로를 유지합니다.
- 기존 구축 안내에 언급된 Calico·MetalLB·local-path·Envoy Gateway의 최종 채택과 상세 설정. kubeadm과 Argo CD는 확정 규칙을 따릅니다.

## 비밀정보

admin.conf, kubeconfig, join 토큰, DB 비밀번호·인증 키는 Git·문서·채팅에 올리지 않습니다. Kubernetes Secret의 실제 값도 Git에 저장하지 않습니다. 자격 증명은 GitHub Actions Secrets 등 승인된 저장 수단에서 참조합니다.
