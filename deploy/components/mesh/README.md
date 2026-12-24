# 메시 편입 component (#510)

서비스 overlay의 `components:`에 아래 2줄을 넣으면 그 서비스 Pod에 Istio sidecar가 붙는다.

| component | 내용 |
|---|---|
| `deploy/components/mesh` (공통) | 주입 라벨 `sidecar.istio.io/inject: "true"`, `excludeOutboundPorts` 5672·5432(RabbitMQ·PostgreSQL은 메시 밖), 백엔드 6개 `prometheus.io/*`(15020 지표 병합, #589) |
| `deploy/apps/<서비스>/components/mesh` | HTTPRoute URLRewrite hostname = 서비스 FQDN, dev HPA `ContainerResource`(앱 컨테이너 기준) |

선행: Istio 설치(`deploy/platform/istio/README.md`). 메시 정책은 `deploy/platform/base/mesh-policies/README.md`.

## 편입

- **한 서비스씩** 적용한다. 여러 Deployment를 한 번에 바꾸면 Java Pod가 겹쳐 떠서 재시작이 반복될 수 있다.
- Local: `kubectl --context kind-peakorder-local apply -k deploy/apps/<서비스>/overlays/local` → `rollout status`
- dev: 서비스별 PR 병합 = 자동 Sync로 바로 롤아웃된다. 병합 시점을 팀 dev 일정과 맞춘다.

## 확인

- Pod `READY 2/2`(앱 + `istio-proxy`), 재시작 0. `istio-proxy`는 native sidecar라 `initContainers`에 있다.
- API 회귀(Gateway 경유), 앱 로그에 DB·RabbitMQ 연결 오류 없음.
- 지표: `count(up{namespace="peakorder", job="<서비스>"})` = Ready Pod 수. 편입한 Pod는 ServiceMonitor(8080)에서 빠지고 PodMonitor `peakorder-mesh`(15020)가 수집한다.

## 되돌리기

overlay에서 2줄을 지운다(Local은 다시 `apply -k`, dev는 PR). 새 Pod는 sidecar 없이 뜨고, HTTPRoute filters·HPA는 원래대로 돌아간다.

**STRICT·인가가 켜진 환경에서는 먼저 인가 dry-run과 PERMISSIVE를 반영·확인한 뒤** 편입을 해제한다. 그 전에 해제하면 그 서비스가 보내는 요청이 실패한다(STRICT면 연결 끊김, 인가면 403). 순서는 [mesh-policies README "롤백·복원 순서"](../../platform/base/mesh-policies/README.md#롤백복원-순서-747)를 따른다.

## 편입 현황

| 서비스 | HTTPRoute URLRewrite | dev HPA ContainerResource | PR |
|---|---|---|---|
| order | `order-service`·`-admin`(새로) | ✅ | #643 |
| menu·inventory·cooking | 기본 route(기존 filters 뒤)·`-admin`(새로) | ✅ | #644 |
| auth | `auth-service`(기존 filters 뒤) | ✅ | #644 |
| payment | 없음(외부 노출 없음) | ✅ | #644 |
| web-frontend | `web-frontend`(기존 filters 뒤) | HPA 없음 | #644 |
