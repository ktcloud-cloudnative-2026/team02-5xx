# Gateway 분산 추적 (dev 전용, #691, #700)

Envoy Proxy → `monitoring`의 `alloy-otlp`(OTLP gRPC 4317) → Tempo.

`deploy/platform/gateway.yaml`은 Local·dev·prod가 같이 쓰므로 바꾸지 않는다. dev의 `EnvoyProxy`에 `spec.telemetry`만 server-side apply로 더한다. **Local·prod에는 적용하지 않는다.**

- 선언 파일: `envoyproxy-tracing.yaml` (`apiVersion`·`kind`·`metadata` 포함, `spec.telemetry`만 담음)
- field manager: `peakorder-gateway-tracing`. 클러스터에서 누가 넣은 설정인지 보인다.
- `gateway.yaml`과 같이 Argo CD 관리가 아니라 손으로 적용한다(Gateway를 Argo CD로 옮기는 것은 이 범위 밖, #700 선택지 3).

## 적용 순서

`gateway.yaml` → tracing 순서로 적용한다.

- `gateway.yaml`은 client-side apply(`last-applied` 기준)라, `last-applied`에 없는 `telemetry`는 다시 apply해도 지우지 않는다(#695·#680 반영 때 확인).
- `EnvoyProxy`를 지우고 다시 만들거나(Envoy Gateway 재설치 포함) `kubectl replace`하면 `telemetry`가 빠진다. 그때는 `gateway.yaml` 적용 → 아래 "적용" → "점검" 순서로 다시 한다.

## 적용 (`t2-dev-cp`, 저장소 루트)

`kubectl config current-context`로 dev인지 확인한 뒤 실행한다. Envoy를 바꾸는 다른 배포(메시 편입 등)와 시간을 겹치지 않는다.

```sh
F=deploy/platform/dev/gateway-tracing/envoyproxy-tracing.yaml
M=peakorder-gateway-tracing
kubectl -n monitoring get svc alloy-otlp
kubectl diff --server-side --field-manager="$M" -f "$F"
kubectl apply --server-side --field-manager="$M" -f "$F"
```

- `diff`는 바뀌는 부분만 보여 준다. `telemetry` 밖의 필드가 `-`로 나오면 적용하지 않고 멈춘다.
- 다른 manager가 소유한 필드를 다른 값으로 바꾸면 apply가 충돌(conflict)로 멈춘다. 예: 예전 `kubectl patch`로 넣은 값과 다른 `samplingRate`를 적용할 때. 충돌 메시지의 필드가 `spec.telemetry` 아래뿐인지 확인한 뒤에만 `--force-conflicts`를 붙여 한 번 다시 적용한다.

## 점검

```sh
kubectl diff --server-side --field-manager="$M" -f "$F"
kubectl -n envoy-gateway-system get envoyproxy peakorder-proxy \
  -o jsonpath='{.spec.telemetry}{"\n"}'
kubectl -n envoy-gateway-system get envoyproxy peakorder-proxy \
  --show-managed-fields -o yaml | grep -n 'manager:'
```

- 첫 명령의 출력이 없으면 클러스터가 선언과 같다.
- `telemetry` 값이 선언 파일과 같고, `manager:` 목록에 `peakorder-gateway-tracing`이 있어야 한다.
- 예전 `kubectl patch`로 넣은 값과 같으면 그 manager와 소유를 나눠 가질 수 있다. 동작에는 차이가 없다.

## 확인 (적용·재적용 뒤)

```sh
kubectl -n envoy-gateway-system get gateway peakorder-gateway
kubectl -n envoy-gateway-system get pods -o wide
```

- Gateway가 `PROGRAMMED True`이고 Envoy Pod 2개가 Ready다. 적용 전후의 Pod 이름을 비교해 재시작 여부를 기록한다.
- Envoy Pod가 교체됐다면 2개가 서로 다른 노드에 있는지 본다.
- 주문 1건 뒤 Grafana(Tempo)에서 `peakorder-gateway` span부터 Cooking까지 하나의 Trace로 조회한다.

## 빠지면 Trace가 끊기는 경우

Gateway span이 빠져도 주문은 정상이라 알아채기 어렵다. 아래 작업 뒤에는 "점검"과 Trace 조회를 한다.

- `EnvoyProxy`를 지우고 다시 만들거나 `replace`할 때(위 "적용 순서")
- `monitoring/alloy-otlp` Service 이름·포트를 바꿀 때
- Gateway 쪽 outbound를 제한하거나(Istio `REGISTRY_ONLY` 등) `monitoring`을 메시에 넣을 때. #680 이후 Envoy → Alloy 전송이 Gateway Pod의 sidecar를 거친다. 지금은 Alloy가 메시 밖이라 평문으로 나가고, `peakorder`의 STRICT(#683)와는 관계없다.

## Local·prod

- Local·prod에는 적용하지 않는다. `gateway.yaml`에는 `telemetry`가 없으므로 그 환경의 EnvoyProxy에는 들어가지 않는다.
- prod의 샘플링 비율·도착지·Gateway span 속성(클라이언트 주소, User-Agent)은 #517 항목 9에서 정한다. dev의 100%는 검증용이다.

## 되돌리기

```sh
kubectl -n envoy-gateway-system patch envoyproxy peakorder-proxy \
  --type json -p '[{"op":"remove","path":"/spec/telemetry"}]'
```

소유한 manager와 관계없이 `telemetry`를 지운다. 이 파일에서 `telemetry`를 빼고 apply하는 방식은, 다른 manager가 같이 소유하고 있으면 지워지지 않으므로 쓰지 않는다.

## dev 적용 결과 (2026-12-15, `kubectl patch` 방식)

- 적용 15:20:27(`kubectl patch`). Gateway `PROGRAMMED True`, Envoy Pod 2개는 이름·노드가 그대로이고 재시작 0이다. 설정이 xDS로만 전달됐다.
- 적용 중 `curl`로 Gateway를 0.5초 간격으로 감시했고 응답 코드는 200뿐이었다.
- 결제 요청 1건이 하나의 Trace로 이어졌다. Gateway → order → (menu 검증, payment, inventory 확정) → order Outbox 발행 → RabbitMQ 전송 → cooking 수신. order Pod에 Istio sidecar가 붙은 상태(2/2)였다.
- 이 Trace에서 order 처리 약 265ms 중 menu·payment·inventory 호출 합은 약 60ms이고, 나머지는 order 내부 시간이다. 어디서 쓰였는지는 이 Trace로 알 수 없다.
- Gateway span 속성: `http.method`·`http.url`·`http.status_code`, 클라이언트 주소(`peer.address`), `user_agent`, 요청 ID, 응답 크기 등. Authorization 헤더·본문·이메일·토큰은 없었다. `http.url`에 요청 경로가 들어가므로 쿼리 문자열에 민감값을 넣는 API가 없는지, prod에서는 클라이언트 주소·User-Agent를 남길지 별도 확인한다.
- 메모리(적용 직전 → 5분 뒤): Envoy 19·20Mi → 19·23Mi, Alloy 80·87Mi → 90·90Mi, Tempo 153Mi → 272Mi. Tempo는 감시 `curl`과 조회가 만든 Trace가 섞여 있어 추적 비용으로 보지 않는다.
- 이후 확인(#691, #700 댓글): #695(12-16)·#680(12-17) 병합 뒤 `gateway.yaml`을 다시 apply해도 `telemetry`가 남고 Gateway Trace가 이어졌다. Alloy·Tempo 중단 시험(12-16) 결과는 #691에 있다.

## dev 전환 결과 (server-side apply)

병합 뒤 dev에 적용하고 결과를 여기에 적는다.
