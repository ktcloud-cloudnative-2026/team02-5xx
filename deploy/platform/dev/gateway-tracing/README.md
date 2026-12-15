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
kubectl -n envoy-gateway-system get pods
```

- Gateway가 `PROGRAMMED True`이고 Envoy Pod 2개가 Ready다. 적용 전후의 Pod 이름을 비교해 재시작 여부를 기록한다.
- 주문 1건 뒤 Grafana(Tempo)에서 `peakorder-gateway` span부터 Cooking까지 하나의 Trace로 조회한다.

## 되돌리기

```sh
kubectl -n envoy-gateway-system patch envoyproxy peakorder-proxy \
  --type json -p '[{"op":"remove","path":"/spec/telemetry"}]'
```

`gateway.yaml`을 다시 `kubectl apply`해도 patch로 더한 `telemetry`는 남는다. 끄려면 위 명령을 쓴다.
