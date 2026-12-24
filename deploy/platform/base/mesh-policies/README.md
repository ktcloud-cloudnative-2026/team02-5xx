# 메시 정책 (mTLS·인가·트래픽)

`peakorder` namespace에 적용하는 Istio 보안 정책이다(#510 작업 4, #587). 처음에는 **아무것도 막지 않는 안전한 값**으로 둔다. 서비스가 메시에 편입되면 정책 판정 기록을 모으고, 확인이 끝난 단계만 환경 진입점에서 켠다.

예외: 트래픽 정책(timeout·재시도, #510 작업 5, #653)은 dry-run이 없어 **적용 즉시 동작**한다. timeout은 앱보다 길고 재시도는 줄이는 방향이라 정상 흐름은 바뀌지 않는다(아래 "트래픽 정책").

선행: Istio 설치(`deploy/platform/istio/`, #586). Istio CRD가 없으면 적용되지 않는다.

## 파일

| 파일 | 리소스 | 내용 |
|---|---|---|
| `base/mesh-policies/peer-authentication.yaml` | PeerAuthentication `default` | mTLS **PERMISSIVE**: 암호화 연결과 평문 연결을 모두 받는다 |
| `base/mesh-policies/authz-common.yaml` | AuthorizationPolicy `allow-nothing` | 기본 거부: 아래 ALLOW에 맞지 않는 요청은 거부 대상 |
| | AuthorizationPolicy `allow-gateway` | Envoy Gateway → 서비스: 공개 경로 허용, `/internal/*`·`/actuator/*` 제외 |
| `base/mesh-policies/authz-services.yaml` | AuthorizationPolicy `allow-to-menu`·`allow-to-inventory`·`allow-to-payment`·`allow-to-cooking` | 서비스 간 내부 호출: 받는 쪽마다 호출자(ServiceAccount)·메서드·경로 허용 목록 |
| `base/mesh-policies/traffic-policies.yaml` | VirtualService `menu-service`·`inventory-service`·`payment-service`·`cooking-service` | 서비스 간 내부 호출의 timeout·재시도(아래 "트래픽 정책") |
| `local/mesh-policies/kustomization.yaml` | | Local 진입점(base만 포함) |
| `dev/mesh-policies/kustomization.yaml` | | dev 진입점(base + `traffic-outlier.yaml`) |
| `dev/mesh-policies/traffic-outlier.yaml` | DestinationRule `menu-service`·`inventory-service`·`payment-service`·`cooking-service` | dev만: 서비스 간 내부 호출의 Outlier Detection(아래 "Outlier Detection") |

- AuthorizationPolicy 6개에는 모두 `istio.io/dry-run: "true"`가 붙어 있다. **실제로 막지 않고** sidecar 로그에 "막았을 것(shadow denied)"만 남긴다. 이 기록은 기본 로그 레벨에서는 보이지 않는다(아래 "shadow 기록 보기").
- 서비스 간 허용 목록은 호출자를 ServiceAccount 이름(`cluster.local/ns/peakorder/sa/<서비스>`)으로 구분한다. 각 서비스의 ServiceAccount는 #588에서 추가한다.
- 공통 라벨 `app: mesh-policies`, `team: team02`는 base `kustomization.yaml`에서 붙인다(selector에는 붙이지 않음).

## 편입 대상

- 대상: 백엔드 6개, web-frontend, Envoy Gateway. 이 문서의 정책은 이 Pod들을 기준으로 한다.
- **편입하지 않음**: 같은 namespace의 RabbitMQ(플랫폼 StatefulSet). sidecar를 붙이면 `allow-nothing` 대상이 되기 때문이다.
  - RabbitMQ: 서비스 쪽 sidecar는 `traffic.sidecar.istio.io/excludeOutboundPorts`로 5672(와 PostgreSQL 5432)를 우회한다. 메시와 무관하게 평문으로 연결한다.

## 서비스 간 허용 목록

| 받는 쪽 | 호출자 | 허용 |
|---|---|---|
| menu | order, cooking | `POST /internal/v1/menus/validate-purchase` |
| menu | inventory | `GET /internal/v1/menus/{id}/existence` |
| inventory | order | `POST /internal/v1/inventory/holds`, `.../holds/{id}/confirm`, `.../restorations` · `DELETE .../holds/{id}` |
| payment | order | `POST /internal/v1/payments`, `.../payments/{id}/refund` |
| cooking | order | `GET /internal/v1/cooking/orders/{id}`, `GET /actuator/health` · `POST .../orders/{id}/cancel` |

서비스 간 API가 추가·변경되면 이 표와 `authz-services.yaml`을 같은 PR에서 고친다. 빠뜨리면 차단을 켠 뒤 그 호출이 403이 된다.

## Local 적용

저장소 루트에서 실행한다. Istio가 설치된 팀 Local이어야 한다(`deploy/local/README.md`).

```sh
kubectl --context kind-peakorder-local diff -k deploy/platform/local/mesh-policies
kubectl --context kind-peakorder-local apply -k deploy/platform/local/mesh-policies --dry-run=server
kubectl --context kind-peakorder-local apply -k deploy/platform/local/mesh-policies
kubectl --context kind-peakorder-local -n peakorder get peerauthentication,authorizationpolicy -l app=mesh-policies
```

- 기대값: PeerAuthentication 1개(PERMISSIVE), AuthorizationPolicy 6개. `allow-nothing`은 규칙이 없어 ACTION 칸이 비어 있다.
- 편입 전이라 앱 Pod는 재시작되지 않고 동작도 그대로다.

제거:

```sh
kubectl --context kind-peakorder-local delete -k deploy/platform/local/mesh-policies
```

## dev 적용

dev는 Git PR → Argo CD로만 반영한다. Application `mesh-policies-dev`(`deploy/argocd/dev/mesh-policies.yaml`, #628)가 진입점 `deploy/platform/dev/mesh-policies`를 `peakorder-dev` AppProject로 배포한다. 수동 Sync다.

선행: Istio CRD. `istio-base-dev` → `istio-cni-dev` → `istiod-dev`(`deploy/platform/istio/README.md` dev 설치)가 Synced·Healthy인 뒤에 Sync한다. CRD가 없으면 Sync가 실패한다.

선행 2: `peakorder-dev` AppProject(수동 적용)에 PeerAuthentication·AuthorizationPolicy 허용(#521)이 반영돼 있어야 한다. 없으면 Sync가 "not permitted"로 실패한다. 아래가 두 줄 나와야 한다.

```bash
kubectl -n argocd get appproject peakorder-dev -o jsonpath='{range .spec.namespaceResourceWhitelist[*]}{.group}/{.kind}{"\n"}{end}' | grep -E 'security.istio.io/(PeerAuthentication|AuthorizationPolicy)'
```

등록(`t2-dev-cp`에서, 승인·병합된 커밋 기준):

```bash
hostname
kubectl config current-context
GITOPS_REVISION='<승인·병합된 전체 커밋 SHA>'
GITOPS_RAW_ROOT="https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team02-5xx/${GITOPS_REVISION}/deploy/argocd/dev"
kubectl apply --dry-run=server -f "${GITOPS_RAW_ROOT}/mesh-policies.yaml"
kubectl apply -f "${GITOPS_RAW_ROOT}/mesh-policies.yaml"
```

Sync 후 확인:

```bash
kubectl -n peakorder get peerauthentication,authorizationpolicy -l app=mesh-policies
```

- 기대값: PeerAuthentication 1개(PERMISSIVE), AuthorizationPolicy 6개(모두 `istio.io/dry-run: "true"`)
- 편입 전이라 앱 Pod는 재시작되지 않고 동작도 그대로다.
- 제거: Argo CD UI에서 Application 삭제 시 Foreground 또는 Background(관리 리소스 함께 삭제)를 고른다(CLI는 `argocd app delete mesh-policies-dev --cascade`). Non-cascading을 고르거나 `kubectl delete application`으로 지우면 Application에 finalizer(`resources-finalizer.argocd.argoproj.io`)가 없어 정책 리소스는 남는다(Argo CD 문서 App Deletion). 남은 정책은 `kubectl -n peakorder delete peerauthentication,authorizationpolicy -l app=mesh-policies`로 지운다. 편입 뒤에 지우면 인가 기록과 mTLS 설정이 사라진다.

## 트래픽 정책 (timeout·재시도, #653)

서비스 간 내부 호출에 메시 timeout을 걸고 Istio 기본 재시도를 제한한다(#510 작업 5). 보안 정책과 달리 dry-run이 없어 **적용 즉시 동작**하지만, timeout이 앱보다 길고 재시도는 줄이는 방향이라 정상 흐름은 바뀌지 않는다.

| 받는 쪽 | 호출자 | 호출 | 앱 connect/read | 메시 timeout | 재시도 |
|---|---|---|---|---|---|
| menu | order | POST `validate-purchase` | 2s / 3s | 4s | 0 |
| menu | cooking | POST `validate-purchase` | 1s / 2s | 3s | 0 |
| menu | inventory | GET `existence` | 2s / 3s | 4s | 연결 실패만 |
| inventory | order | POST·DELETE `holds`·`confirm`·`restorations` | 2s / 3s | 4s | 0 |
| payment | order | POST `payments`·`refund` | 2s / 3s | 4s | 0 |
| cooking | order | GET 조회·`/actuator/health` | 1s / 2s | 3s | 연결 실패만 |
| cooking | order | POST `cancel` | 2s / 3s | 4s | 0 |
| 4개 공통 | 그 밖 | `default` route | — | 없음 | 0 |

- **timeout = 앱 read + 1s**(잠정). 앱이 먼저 끊고, 메시는 앱 timeout이 동작하지 않을 때의 안전망이다(#510 12/08 합의).
- **재시도**: "0"은 `attempts: 0`(Istio 기본 재시도 끔). "연결 실패만"은 `connect-failure,refused-stream`, 2번이다. 요청이 앱에 닿기 전 실패만 다시 보낸다. `5xx`·`retriable-status-codes`는 넣지 않는다(결제·주문 중복 위험).
- 참고: Istio 1.31.5 기본 재시도는 2번, `connect-failure,refused-stream,unavailable,cancelled,retriable-status-codes`(지정 코드 없음)이다(12/08 `config_dump` 실측). 버전 기본값에 맡기지 않으려고 Git에 적는다.
- **호출자에 sidecar가 있어야** 동작한다(timeout·재시도는 호출하는 쪽 sidecar가 건다). 호출자 편입 전에는 지금과 같다.
- **앱 timeout이나 호출 경로·메서드가 바뀌면** 이 파일도 고친다. 특히 Order → Cooking에 새 GET이 생기면 `from-order-get`(3s)에 함께 걸린다.
- auth·web-frontend는 메시 안에서 호출하는 쪽이 없어 VirtualService를 두지 않는다.

확인(Local): 호출자 sidecar의 route 설정(timeout·재시도)을 config_dump로 읽는다(istioctl 불필요). 호출자마다 자기 route만 보이므로 `deploy/order-service`를 `cooking-service`·`inventory-service`로 바꿔 menu route도 본다. 재시도 0인 route는 `retry_policy`가 비어 있다.

```bash
# jq 필요
kubectl --context kind-peakorder-local -n peakorder exec deploy/order-service -c istio-proxy -- \
  pilot-agent request GET 'config_dump?resource=dynamic_route_configs' 2>/dev/null \
  | jq '.configs[].route_config | select(.name=="8080") | .virtual_hosts[] | select(.name|test("^(menu|inventory|payment|cooking)-service")) | {name, routes: [.routes[] | {name, timeout: .route.timeout, retries: .route.retry_policy.num_retries, retryOn: .route.retry_policy.retry_on}]}'
```

```powershell
# jq 없이(PowerShell)
$d = kubectl --context kind-peakorder-local -n peakorder exec deploy/order-service -c istio-proxy -- pilot-agent request GET 'config_dump?resource=dynamic_route_configs' 2>$null | Out-String | ConvertFrom-Json
$d.configs.route_config | Where-Object name -eq '8080' | ForEach-Object { $_.virtual_hosts } |
  Where-Object name -match '^(menu|inventory|payment|cooking)-service' | ForEach-Object {
    $vh = $_.name; $_.routes | ForEach-Object {
      [pscustomobject]@{ host = $vh; route = $_.name; timeout = $_.route.timeout; retries = $_.route.retry_policy.num_retries; retryOn = $_.route.retry_policy.retry_on } } } |
  Format-Table -AutoSize
```

기대값: 위 표와 같다(예: order 기준 cooking `from-order-get` 3s·2·`connect-failure,refused-stream`, `from-order` 4s·재시도 없음, `default` 0s·재시도 없음).

되돌리기: base `kustomization.yaml`에서 `traffic-policies.yaml` 한 줄을 빼고 다시 적용(또는 Sync)한다. VirtualService가 지워지면 Istio 기본값(timeout 없음, 기본 재시도)으로 돌아간다.

### Outlier Detection (dev만, #664)

서비스 간 내부 호출에서 5xx를 연속으로 내는 Pod를 잠시 부하 분산 대상에서 뺀다(#510 작업 5-2). 파일은 `dev/mesh-policies/traffic-outlier.yaml`이다.

| 항목 | 값 | 뜻 |
|---|---|---|
| `consecutive5xxErrors` | 5 | 한 Pod가 5xx를 연속 5번 내면 제외 |
| `interval` | 10s | 판정 주기 |
| `baseEjectionTime` | 30s | 제외 시간(다시 제외될 때마다 늘어남) |
| `maxEjectionPercent` | 50 | 한 서비스에서 동시에 제외할 수 있는 Pod 비율 상한 |
| `minHealthPercent` | 50 | 정상 Pod가 이 비율 미만이면 제외를 멈추고 남은 Pod로 계속 보냄(Pod 1개만 남았을 때 503만 나가는 것 방지) |

- 대상: menu·inventory·payment·cooking(위 VirtualService와 같은 받는 쪽 4개).
- **dev에만 둔다.** Local은 replica 1이라 뺄 Pod가 없다.
- **호출자에 sidecar가 있어야** 동작한다(호출하는 쪽 sidecar가 판정). Envoy Gateway가 편입된 뒤(#680)에는 Gateway sidecar가 호출자가 되어 외부 요청에도 적용된다. dev에서 order sidecar와 Gateway sidecar 모두 4개 서비스에 같은 값(`consecutive_5xx` 5, 10s, 30s, 50%, `healthy_panic_threshold` 50)이 들어간 것을 config_dump로 확인했다(2026-12-24, #758).
- `tls`를 적지 않는다. auto mTLS가 그대로 동작하며 PERMISSIVE/STRICT 전환과 무관하다.
- 주의: 메시 timeout(504)·연결 실패(503)도 5xx로 센다. 받는 쪽이 느려 timeout이 연속으로 나면 그 Pod가 제외될 수 있다.

dev 동작 확인(2026-12-24, [#734 댓글](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/734#issuecomment-8019305508)): 실제 서비스에는 장애를 넣지 않고, 임시 namespace `mesh-test`에서 같은 형식·값의 VirtualService·DestinationRule로 시험한 뒤 지웠다.

| 시험 | 결과 |
|---|---|
| Timeout 3s(재시도 0) | 6초 걸리는 요청이 504, 3.007s(`upstream request timeout`), 재시도 0 |
| Outlier 제외 | 500을 연속 5번 낸 Pod가 즉시 제외, 다시 돌아와 실패할 때마다 30s → 60s → 90s |
| 요청 영향 | 0.2초 간격 800건 중 500은 15건(제외 직전 5건씩 3번), 연결 실패 0 |
| 복귀 | 고친 Pod가 제외 시간이 끝난 뒤 다시 200 응답 |

- 한계: 실제 서비스 sidecar는 Istio 기본 통계 설정상 서비스별 cluster 통계(제외·timeout 횟수)를 내보내지 않는다(`xds-grpc`만). 보려면 `proxy.istio.io/config`의 `proxyStatsMatcher`가 필요하고 Pod 재시작이 따른다. 지금은 서비스 사이 호출만 `istio_requests_total`의 `response_code`·`response_flags`(`UO`·`UH`·`UT` 등)로 판단한다. Gateway sidecar가 만든 503·504는 이 지표에 나오지 않으므로(dev Prometheus에 Gateway의 `source` 지표 없음) Gateway 구간은 아래 "롤백·복원 순서 > 단계별 확인"의 기준대로 Gateway 경유 응답(k6·curl 결과)으로 판단한다.
- 메시 timeout(4s)이 앱 read timeout(3s)보다 길어, 실제 경로의 메시 504는 앱 timeout이 동작하지 않을 때만 나온다(설계대로).

되돌리기: dev `kustomization.yaml`에서 `traffic-outlier.yaml` 한 줄을 빼고 Sync한다. DestinationRule이 지워지면 제외 없이 모든 Pod로 보낸다.

## 차단 켜기 (STRICT·dry-run 해제)

base는 항상 안전한 값으로 둔다. 차단은 **환경 진입점에 patch를 추가하는 PR**로 켜고, Local → dev → prod 순서로 한다.

| 단계 | 바꾸는 것 | 조건 |
|---|---|---|
| 1. STRICT (dev: #681) | PeerAuthentication `mode: STRICT` | 백엔드 6개·web-frontend·Envoy Gateway가 **모두** 메시에 편입됨. 메시 밖 호출자가 있으면 그 요청은 503 |
| 2. dry-run 해제 (dev: #682) | AuthorizationPolicy 6개의 `istio.io/dry-run` 제거(**6개 한 번에**) | 1단계 확인 후, dry-run 기간 동안 기능 회귀(k6·주요 API)에서 shadow denied가 없음(또는 원인 확인). **Prometheus 수집 정상: 편입한 서비스마다 `count(up{namespace="peakorder", job="<서비스>"})` = 그 시점 Ready Pod 수(PodMonitor `peakorder-mesh`, 대상이 0개면 TargetDown도 울리지 않음)** |

- 두 단계는 **따로** 한다. 한 번에 하나씩 바꿔야 문제가 생겼을 때 원인을 구분할 수 있다.
- 정책 변경은 sidecar 반영까지 시간이 걸린다. 적용 후 30초 이상 기다린 뒤 확인한다.
- 되돌리기: 해당 patch를 뺀 PR(또는 Local은 진입점에서 patch를 지우고 다시 `apply -k`).
- **Prometheus 지표 수집**: Prometheus는 메시 밖(평문)이라 `from.source.namespaces`로 허용할 수 없고, STRICT에서는 요청 자체가 거부된다. 그래서 편입된 Pod는 8080 직접 수집 대신 sidecar의 지표 병합 포트 15020(PodMonitor `peakorder-mesh`)으로 수집한다(#589). 15020은 sidecar가 직접 응답하므로 AuthorizationPolicy·STRICT의 영향을 받지 않는다(12/10 팀 Local 확인: order 편입 후 STRICT·dry-run 해제 상태에서 15020 수집은 그대로, 메시 밖 평문 8080 요청은 연결 거부). 앱 지표가 병합되려면 Pod에 `prometheus.io/port`·`prometheus.io/path` 어노테이션이 있어야 하며, 편입 component에서 붙인다.
- **shadow 기록 해석**: `allow-gateway`도 상대 namespace(mTLS identity)로 판정한다. Envoy Gateway가 편입되기 **전**에는 외부 요청이 모두 shadow denied로 남으므로, 그 기간의 `allow-gateway` 기록은 판단에 쓰지 않는다.
- **shadow 기록 보기**: sidecar 기본 로그 레벨(`warning`)에서는 RBAC 판정이 남지 않는다. 판단 기간에만 대상 Deployment의 Pod 템플릿에 어노테이션 `sidecar.istio.io/componentLogLevel: "rbac:debug"`를 붙이고(Pod 재시작됨), `kubectl logs <Pod> -c istio-proxy | grep 'shadow denied'`로 확인한다. 로그의 `sourceIP`로 호출한 쪽을 구분한다. 판단이 끝나면 어노테이션을 뺀다(로그 양 증가).
  - 토큰 없는 외부 요청은 Gateway의 JWT 검사에서 401로 끝나 sidecar까지 오지 않는다. 회귀 확인은 토큰이 있는 요청(k6·주요 API)으로 한다.

진입점 patch 예시(단계마다 하나씩 추가):

```yaml
patches:
  # 단계 1: STRICT
  - target:
      kind: PeerAuthentication
      name: default
    patch: |-
      - op: replace
        path: /spec/mtls/mode
        value: STRICT
  # 단계 2: dry-run 해제(kind만 지정 → 6개 모두)
  - target:
      kind: AuthorizationPolicy
    patch: |-
      - op: remove
        path: /metadata/annotations/istio.io~1dry-run
```

## 롤백·복원 순서 (#747)

차단을 켠 환경(dev: STRICT·인가 적용)에서 메시를 되돌릴 때는 **정책부터 풀고, 그다음에 편입을 해제한다.** 순서를 바꾸면 그 사이 요청이 실패한다.

대상 Application: dev `mesh-policies-dev`(수동 Sync). **prod에는 아직 메시(Istio·정책)가 등록되지 않았다**(2026-12-24). prod 반영 때 이 절을 prod 이름으로 다시 확인한다.

시작 전에 디스케줄러를 멈춘다([descheduler README "멈추는 방법"](../../descheduler/README.md#멈추는-방법)). Pod가 바뀌는 중에 디스케줄러가 Pod를 옮기면 원인을 구분하기 어렵다. 멈추기 전에 `kubectl -n kube-system get cronjob descheduler-dev -o jsonpath='{.spec.suspend}'`로 원래 값을 적어 두고, 끝나면 **그 값으로 되돌린다**(원래 멈춰 있었으면 켜지 않는다). 멈추고 되돌린 사람이 팀에 알린다.

### 롤백

| 순서 | 롤백 | Git에서 바꾸는 것 | Pod 재시작 |
|---|---|---|---|
| 1 | 인가 dry-run | 진입점에서 dry-run 해제 patch(단계 2)를 뺀다 → base의 `istio.io/dry-run: "true"`로 돌아간다 | 없음 |
| 2 | PERMISSIVE | 진입점에서 STRICT patch(단계 1)를 뺀다 | 없음 |
| 3 | (필요할 때만) 편입 해제 | 서비스 overlay에서 편입 component 2줄을 지운다([components/mesh](../../../components/mesh/README.md) "되돌리기"). Envoy Gateway는 `gateway.yaml`의 주입 라벨 | 있음(롤링) |
| 4 | (필요할 때만) Istio 제거 | [deploy/local/README.md](../../../local/README.md) Istio 제거 절, dev는 Argo CD Application 역순 | 있음 |

- 1·2는 정책 리소스만 바뀌어 Pod 재시작이 없다. Local 리허설에서는 2~3초 안에 반영됐지만, 운영에서는 아래 "단계별 확인"으로 **반영을 확인한 뒤** 다음으로 간다.
- 1·2를 한 PR로 묶어도 되지만, 3으로 가기 전에는 **둘 다** 반영됐는지 확인한다.
- **3의 진입 조건: 1·2가 모두 반영되고(AuthorizationPolicy 6개 모두 dry-run, PeerAuthentication PERMISSIVE) 정상 호출이 성공한 뒤.**
  - 확인 명령으로 반영을 확인할 수 없거나(istiod 장애 등 정책 전파를 확인할 수 없을 때) 정상 호출이 실패하면 **3으로 가지 않고 멈춘다.**
  - 인가가 켜진 채 편입을 해제하면 sidecar가 없는 호출자는 신원(mTLS identity)이 없어 403이 된다. STRICT가 켜진 채면 연결 자체가 끊긴다.
  - 1·2가 반영된 뒤라면 서비스 사이 해제 순서는 상관없다(메시 안 호출자는 sidecar 없는 서비스로 평문 전환, sidecar 없는 호출자는 PERMISSIVE라 허용).
- 3에서 함께 바뀌는 것(서비스마다 확인):
  - **지표 수집**: 주입 라벨이 빠지면 PodMonitor `peakorder-mesh`(15020) 대상에서 빠지고 ServiceMonitor(8080)가 다시 수집한다(monitoring values의 라벨 조건, #589). 서비스마다 `up{namespace="peakorder", job="<서비스>"}`가 Ready Pod 수만큼 있고 모두 1인지, 앱 지표(예: `http_server_requests_seconds_count{namespace="peakorder", job="<서비스>"}`)가 계속 늘어나는지 본다(대상 수만 맞고 값이 0이거나 앱 지표가 끊긴 경우를 거른다).
  - **HTTPRoute URLRewrite·dev HPA ContainerResource**: 서비스 전용 mesh component를 같이 지우면 원래대로 돌아간다([components/mesh](../../../components/mesh/README.md) "편입 현황").
  - **NetworkPolicy**: 메시 전용 규칙 `allow-monitoring-mesh-metrics`(monitoring → 15020, `base/network-policies/network-policies.yaml`)가 있다. 주입 라벨(`sidecar.istio.io/inject: "true"`)로 대상을 고르므로 편입을 해제한 Pod는 자동으로 빠지고, 8080 수집 규칙은 그대로라 **정책은 바꾸지 않는다.**
  - Pod `1/1`(sidecar 없음) Ready, 아래 업무 회귀.
- **Envoy Gateway**: 주입 라벨이 있는 `gateway.yaml`은 Local·dev·prod가 같이 쓰고, dev에서는 Argo CD가 아니라 손으로 적용한다(`deploy/platform/README.md`). dev 때문에 라벨을 빼는 변경은 prod에도 들어가므로 기존 `gateway.yaml` 적용 승인 절차와 #746 전환 상태(prod Argo CD 관리 전환)를 따른다. 일반 긴급 예외로 직접 적용하지 않는다. 적용은 일반 `kubectl apply -f`만 쓴다(server-side apply 금지, [gateway-tracing README](../../dev/gateway-tracing/README.md) 사고 기록).

### 원인 구분

정책 완화(1·2)로 풀리는 것은 **보안 정책** 원인(403, mTLS 거부로 인한 연결 실패·503)뿐이다. 다음은 1·2로 풀리지 않는다.

| 증상 | 원인 후보 | 조치 |
|---|---|---|
| 일정 시간 뒤 504, 재시도로 늘어난 호출 | 트래픽 정책(timeout·재시도, `traffic-policies.yaml`) | 위 "트래픽 정책" 절의 되돌리기 |
| 특정 Pod로 요청이 안 감, 503 `UH` | Outlier Detection(`traffic-outlier.yaml`, dev) | 위 "Outlier Detection" 절의 되돌리기 |
| 새 Pod가 뜨지 않음(`FailedCreate`, 주입 webhook 오류) | istiod 장애(주입 webhook `failurePolicy: Fail`) | **istiod 상태 확인·복구가 먼저다.** istiod가 멈추면 1·2를 Sync해도 기존 sidecar는 마지막 설정(STRICT·인가)을 그대로 쓰고 새 Pod 주소도 전달되지 않는다. 정책 전파를 확인할 수 없으면 3의 진입 조건을 채울 수 없으므로 **편입 해제와 Pod 재시작을 하지 않는다**(하면 "STRICT를 켠 채 편입 해제"가 되어 #724처럼 실패). |
| sidecar 재시작·Ready 안 됨 | sidecar 자원·설정 | 해당 서비스만 3 |

### 복원

반대 순서다.

1. 편입: 모든 호출자(백엔드 6개·web-frontend·Envoy Gateway)가 `2/2`(Envoy `3/3`)이고 지표가 15020으로 수집되는지 확인한다.
2. STRICT patch 추가([차단 켜기](#차단-켜기-strictdry-run-해제) 단계 1).
3. dry-run 해제 patch 추가(단계 2). 조건은 "차단 켜기" 표와 같다.

**하지 않는다**

- **STRICT나 인가를 켠 채 편입을 해제하지 않는다.** sidecar가 없어진 호출자는 평문·신원 없이 요청하고, 상대가 끊거나 403으로 막는다(Local 리허설 98/98 실패). 12/22 #724에서 Envoy가 sidecar 없이 다시 떠 외부 요청이 모두 503이 된 것과 같은 원리다.
- STRICT 전에 호출자 편입을 빠뜨리지 않는다(같은 이유).

### 반영 경로

- dev·prod 모두 기존대로 **Git PR → Argo CD 수동 Sync**로만 반영한다. 이번(#747)에는 긴급 직접 변경을 일반 예외로 두지 않는다. 긴급 예외가 필요하면 권한·조건·사후 Git 정합성 복구를 따로 팀 합의로 정한다.
- 따라서 롤백에는 PR·리뷰·Sync 시간이 걸린다. 장애가 길어질 수 있음을 감안해 1·2를 한 PR로 묶어 빠르게 올리는 것을 기본으로 한다.

### 단계별 확인

정책 상태(따옴표 필수: 없으면 bash가 `\`를 지워 DRYRUN이 늘 `<none>`으로 보인다):

```sh
kubectl -n peakorder get peerauthentication,authorizationpolicy -l app=mesh-policies \
  -o 'custom-columns=NAME:.metadata.name,MODE:.spec.mtls.mode,DRYRUN:.metadata.annotations.istio\.io/dry-run'
```

- 1 뒤: AuthorizationPolicy 6개 모두 `DRYRUN`이 `true`. 2 뒤: PeerAuthentication `MODE`가 `PERMISSIVE`.
- 반영 후 30초 이상 기다린 뒤 아래를 본다.

업무 회귀(Gateway 경유, 각 API의 기대 코드로 판정. 200 고정이 아니다):

| 확인 | 기대 |
|---|---|
| 메뉴 목록 조회 | 200 |
| 로그인 | 200, 토큰 발급 |
| 토큰 없이 보호 API | 401(Gateway JWT 정상) |
| 주문 생성 | 201 |
| 결제 | 200, 이후 cooking 수신(로그·Trace) |
| 관리자 API(관리자 토큰) | 200, 고객 토큰은 403 |

지표:

- **503은 Gateway 경유 요청의 응답(k6·curl 결과)으로 판단한다.** sidecar가 없는 호출자(편입 해제된 Envoy 등)는 `istio_requests_total{reporter="source"}`를 남기지 않는다. 12/22 #724 장애 시간에도 이 지표의 503은 0이었다.
- 403은 `reporter` 조건 없이 본다(Gateway에서 온 요청은 `destination`에만 기록된다): `sum by (destination_workload, reporter) (increase(istio_requests_total{response_code="403"}[5m]))`
- 지표 수집: 서비스마다 `up{namespace="peakorder", job="<서비스>"}`가 Ready Pod 수만큼 있고 모두 1, 앱 지표(`http_server_requests_seconds_count`)가 계속 늘어남.

### Local 리허설 (2026-12-24, #734)

Local kind에 Istio 1.31.5를 설치하고, 서비스 대신 같은 정책 구조(STRICT, `allow-nothing` + 호출자 principal 허용)의 시험용 namespace에서 0.2초 간격 요청으로 확인했다. 서비스 7개는 Local CPU 부족으로 쓰지 못했다.

| 단계 | 메시 안 호출자 | 메시 밖 호출자 |
|---|---|---|
| 인가 dry-run | 200 43/43 | 차단(아직 STRICT) |
| PERMISSIVE | 200 49/49 | 약 3초 뒤 200 |
| 호출받는 쪽 편입 해제 | 200 79/79 | 200(Pod 교체 순간 몇 건 실패) |
| 복원: 편입 → STRICT → 인가 | 정책 단계 실패 0 | STRICT 후 차단(정상) |
| 잘못된 순서: STRICT·인가 상태에서 호출자 편입 해제 | **98/98 연결 실패** | - |
| 그 상태에서 인가 dry-run + PERMISSIVE | 약 4초 뒤 회복 | - |

한계: 실제 서비스(HTTPRoute URLRewrite, PodMonitor 15020, HPA)는 포함하지 않았다. 편입·해제 롤링 중 Pod 교체 순간의 실패는 시험용 서비스가 1개이고 종료 대기가 없어서 생긴 것으로 보며, 서비스(Pod 2개·PDB)에서 실패 0인지는 확인하지 않았다. 정책 반영 시간 2~3초는 Local(작은 구성) 값이라 운영에서는 확인 명령으로 판단한다.

## 관련 이슈

- #510 Service Mesh
- #586 Istio 설치
- #587 메시 공통 정책
- #588 서비스 ServiceAccount
- #589 메시 Pod 지표 수집(15020)
- #653 메시 트래픽 정책(timeout·재시도)
- #747 롤백·복원 순서
