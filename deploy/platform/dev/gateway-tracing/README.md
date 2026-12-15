# Gateway 분산 추적 (dev 전용, #691)

Envoy Proxy → `monitoring`의 `alloy-otlp`(OTLP gRPC 4317) → Tempo.

`deploy/platform/gateway.yaml`은 Local·dev·prod가 같이 쓰므로 바꾸지 않고, dev의 `EnvoyProxy`에 patch로 더한다. **Local·prod에는 적용하지 않는다.**

## 적용 (`t2-dev-cp`, 저장소 루트)

`kubectl config current-context`로 dev인지 확인한 뒤 실행한다. Envoy를 바꾸는 다른 배포(메시 편입 등)와 시간을 겹치지 않는다.

```sh
F=deploy/platform/dev/gateway-tracing/envoyproxy-tracing.yaml
kubectl -n monitoring get svc alloy-otlp
kubectl -n envoy-gateway-system patch envoyproxy peakorder-proxy \
  --type merge --patch-file "$F" --dry-run=server
kubectl -n envoy-gateway-system patch envoyproxy peakorder-proxy \
  --type merge --patch-file "$F"
```

## 확인

```sh
kubectl -n envoy-gateway-system get gateway peakorder-gateway
kubectl -n envoy-gateway-system get pods -o wide
kubectl -n envoy-gateway-system top pods --containers
```

- Gateway가 `PROGRAMMED True`이고 Envoy Pod 2개가 Ready다. 적용 전후의 Pod 이름을 비교해 재시작 여부를 기록한다.
- Envoy Pod가 교체됐다면 2개가 서로 다른 노드에 있는지 본다. 한 노드에 몰렸으면 하나를 지워 다시 나눈다.
- Envoy 2개의 메모리를 적용 전후로 남긴다.
- 주문 1건 뒤 Grafana(Tempo)에서 `peakorder-gateway` span부터 Cooking까지 하나의 Trace로 조회한다.
- #680(Envoy 메시 편입)보다 먼저 적용했다면, #680 반영 뒤에 Trace 조회를 한 번 더 확인한다.

## 인계 주의

`telemetry`는 Git의 `gateway.yaml`에 없는 patch다. Envoy Gateway를 다시 설치하거나 `EnvoyProxy`를 새로 만들거나 Argo CD 관리로 옮기면 빠질 수 있으므로, 그때 이 patch를 다시 적용하거나 매니페스트에 합친다.

## 되돌리기

```sh
kubectl -n envoy-gateway-system patch envoyproxy peakorder-proxy \
  --type json -p '[{"op":"remove","path":"/spec/telemetry"}]'
```

`gateway.yaml`을 다시 `kubectl apply`해도 patch로 더한 `telemetry`는 남는다. 끄려면 위 명령을 쓴다.
