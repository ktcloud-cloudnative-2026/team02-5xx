# Gateway 분산 추적 (dev 전용, #691, #700)

Envoy Proxy → `monitoring`의 `alloy-otlp`(OTLP gRPC 4317) → Tempo.

`deploy/platform/gateway.yaml`은 Local·dev·prod가 같이 쓰므로 바꾸지 않는다. dev의 `EnvoyProxy`에 `spec.telemetry`만 병합 패치로 더한다. **Local·prod에는 적용하지 않는다.**

- 선언 파일: `envoyproxy-tracing.yaml`. `EnvoyProxy` 전체가 아니라 `spec.telemetry`만 담은 병합 패치 파일이다(`apiVersion`·`kind`가 없다).
- **`kubectl apply -f`와 `kubectl apply --server-side`로 올리지 않는다.** 아래 "사고 기록"처럼 `telemetry` 밖의 설정(`provider`, `routingType`, 라벨)이 지워져 Gateway가 503이 된다. 이 파일에는 `kind`가 없어 `apply -f`는 오류로 멈춘다.
- `gateway.yaml`과 같이 Argo CD 관리가 아니라 손으로 적용한다(Gateway를 Argo CD로 옮기는 것은 이 범위 밖, #700 선택지 3).

## 적용 순서

`gateway.yaml` → tracing 순서로 적용한다.

- `gateway.yaml`은 client-side apply(`last-applied` 기준)라, `last-applied`에 없는 `telemetry`는 다시 apply해도 지우지 않는다(#695·#680 반영 때 확인, 2026-12-22 복구 때도 `telemetry`가 그대로 남았다).
- `EnvoyProxy`를 지우고 다시 만들거나(Envoy Gateway 재설치 포함) `kubectl replace`하면 `telemetry`가 빠진다. 그때는 `gateway.yaml` 적용 → 아래 "적용" → "점검" 순서로 다시 한다.

## 적용 (`t2-dev-cp`, 저장소 루트)

`kubectl config current-context`로 dev인지 확인한 뒤 실행한다. Envoy를 바꾸는 다른 배포(메시 편입 등)와 시간을 겹치지 않는다.

```sh
F=deploy/platform/dev/gateway-tracing/envoyproxy-tracing.yaml
kubectl -n monitoring get svc alloy-otlp
kubectl -n envoy-gateway-system get envoyproxy peakorder-proxy -o jsonpath='{.spec.telemetry}' > /tmp/telemetry-before.json
kubectl -n envoy-gateway-system patch envoyproxy peakorder-proxy --type=merge --patch-file "$F" --dry-run=server
kubectl -n envoy-gateway-system patch envoyproxy peakorder-proxy --type=merge --patch-file "$F"
```

- 세 번째 줄은 적용 전 `telemetry` 값을 `/tmp/telemetry-before.json`에 남긴다(되돌릴 때 비교용).
- `--dry-run=server`가 `patched (no change)`를 출력하면 이미 선언과 같다는 뜻이다. 그러면 마지막 줄은 필요 없다.
- 이 패치는 `spec.telemetry`만 바꾼다. 같은 값을 다시 적용해도 다른 필드는 건드리지 않는다.

## 점검

새 터미널이면 `F`를 먼저 정한다(저장소 루트에서).

```sh
F=deploy/platform/dev/gateway-tracing/envoyproxy-tracing.yaml
kubectl -n envoy-gateway-system patch envoyproxy peakorder-proxy --type=merge --patch-file "$F" --dry-run=server
kubectl -n envoy-gateway-system get envoyproxy peakorder-proxy \
  -o jsonpath='{.spec.telemetry}{"\n"}'
kubectl -n envoy-gateway-system get envoyproxy peakorder-proxy \
  -o jsonpath='{.spec.provider.type}{" "}{.spec.routingType}{"\n"}'
```

- 첫 명령이 `patched (no change)`를 출력하면 클러스터가 선언과 같다.
- `telemetry` 값이 선언 파일과 같아야 한다(서버가 `group`, `kind`, `weight` 기본값을 붙여 보일 수 있다).
- 세 번째 명령에 `Kubernetes Service`가 나와야 한다. 비어 있으면 `provider`가 지워진 것이므로 바로 "복구"를 따른다.

## 확인 (적용·재적용 뒤)

```sh
kubectl -n envoy-gateway-system get gateway peakorder-gateway
kubectl -n envoy-gateway-system get pods -o wide
```

- Gateway가 `PROGRAMMED True`이고 Envoy Pod 2개가 모두 `3/3`(istio-proxy 포함)이다. `2/2`나 Pod 1개면 `provider` 설정이 빠진 것이다.
- 적용 전후의 Pod 이름을 비교해 재시작 여부를 기록한다. Envoy Pod가 교체됐다면 2개가 서로 다른 노드에 있는지 본다.
- 외부 주소로 메뉴 조회가 200인지 본다.
- 주문 1건 뒤 Grafana(Tempo)에서 `peakorder-gateway` span부터 Cooking까지 하나의 Trace로 조회한다.

## 복구 (`provider`·`routingType`이 지워졌을 때)

```sh
curl -fsSL https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team02-5xx/main/deploy/platform/gateway.yaml -o /tmp/gateway.yaml
kubectl diff -f /tmp/gateway.yaml
kubectl apply -f /tmp/gateway.yaml
kubectl -n envoy-gateway-system get pods
```

- `diff`에서 `provider`·`routingType`·`team` 라벨이 `+`로 나오면 복구되는 것이다. 일반 `kubectl apply -f`(client-side)로 올린다.
- 복구 뒤 "점검"과 "확인"을 다시 한다. `telemetry`는 그대로 남아 있다.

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

`telemetry`만 지운다. 이 파일에서 값을 빼고 다시 적용하는 방식은 병합 패치가 키를 지우지 않으므로 쓰지 않는다.

## dev 적용 결과 (2026-12-15, `kubectl patch` 방식)

- 적용 15:20:27(`kubectl patch`). Gateway `PROGRAMMED True`, Envoy Pod 2개는 이름·노드가 그대로이고 재시작 0이다. 설정이 xDS로만 전달됐다.
- 적용 중 `curl`로 Gateway를 0.5초 간격으로 감시했고 응답 코드는 200뿐이었다.
- 결제 요청 1건이 하나의 Trace로 이어졌다. Gateway → order → (menu 검증, payment, inventory 확정) → order Outbox 발행 → RabbitMQ 전송 → cooking 수신. order Pod에 Istio sidecar가 붙은 상태(2/2)였다.
- 이 Trace에서 order 처리 약 265ms 중 menu·payment·inventory 호출 합은 약 60ms이고, 나머지는 order 내부 시간이다. 어디서 쓰였는지는 이 Trace로 알 수 없다.
- Gateway span 속성: `http.method`·`http.url`·`http.status_code`, 클라이언트 주소(`peer.address`), `user_agent`, 요청 ID, 응답 크기 등. Authorization 헤더·본문·이메일·토큰은 없었다. `http.url`에 요청 경로가 들어가므로 쿼리 문자열에 민감값을 넣는 API가 없는지, prod에서는 클라이언트 주소·User-Agent를 남길지 별도 확인한다.
  - 2026-12-23 이메일 중복 확인(`GET /api/v1/auth/email-availability?email=`)의 이메일이 `http.url`에 남는 것을 확인했다(#732). Alloy의 `otelcol.processor.transform "scrub_query"`([alloy-values.yaml](../../logging/alloy-values.yaml))에서 Tempo 저장 전에 URL 속성의 쿼리 문자열을 지운다. 쿼리로 값을 받는 다른 API는 inventory `lowStockOnly`·`menuIds`, menu `categoryId`·`query`·`sort`, order 조회 조건·페이지다. 이 중 menu `query`(검색어)는 자유 입력이라 개인정보가 들어올 수 있다. 12/24 dev 시험(가짜 값)에서 검색어는 `http.url`에만 남았고 URL 외 속성에서는 확인되지 않았으며, 같은 처리로 함께 지워진다.
- 메모리(적용 직전 → 5분 뒤): Envoy 19·20Mi → 19·23Mi, Alloy 80·87Mi → 90·90Mi, Tempo 153Mi → 272Mi. Tempo는 감시 `curl`과 조회가 만든 Trace가 섞여 있어 추적 비용으로 보지 않는다.
- 이후 확인(#691, #700 댓글): #695(12-16)·#680(12-17) 병합 뒤 `gateway.yaml`을 다시 apply해도 `telemetry`가 남고 Gateway Trace가 이어졌다. Alloy·Tempo 중단 시험(12-16) 결과는 #691에 있다.

## 사고 기록: server-side apply 적용 (2026-12-22, #724)

#724에서 이 폴더를 `kubectl apply --server-side --force-conflicts --field-manager=peakorder-gateway-tracing`로 dev에 적용했다. 그 결과 `EnvoyProxy`의 `spec.provider`와 `routingType`이 지워졌다.

- 증상: Envoy Pod가 1개 `2/2`(istio-proxy 없음)로 다시 만들어졌고, STRICT mTLS(#683) 때문에 서비스가 평문을 거부해 dev 외부 요청이 503이었다. 약 14:42~14:56, 약 13분.
- 원인(증상과 일치하는 추정): `gateway.yaml`을 일반 `kubectl apply`(client-side)로 올린 객체에 server-side apply를 하면, client-side가 소유하던 필드가 새 field manager로 넘어간다. 그 manager가 `telemetry`만 담은 설정을 올렸으므로 나머지 필드가 지워졌다.
- 적용 전 `kubectl diff --server-side`는 이 삭제를 보여 주지 못했다(diff 0). 충돌 오류(`kubectl-patch`와 `backendRefs`)도 위 순서에서는 `--force-conflicts`로 넘어가므로 안전 장치가 되지 못한다.
- 같은 이유로 파일이 `EnvoyProxy` 전체 형태이던 이전 버전은 일반 `kubectl apply -f`로도 같은 삭제가 날 수 있었다.
- 복구: main의 `gateway.yaml`을 `kubectl diff -f`로 확인(`provider`·`routingType`·`team` 라벨이 `+`)한 뒤 `kubectl apply -f`. Envoy Pod 2개 `3/3`, 메뉴 조회 200, `telemetry`는 적용 전 값과 같았고 Gateway Trace가 5분 안에 다시 들어왔다.
- Local 재현(2026-12-22, kind): 같은 순서(`gateway.yaml`을 일반 apply → 이전 파일을 server-side apply)로 `provider`·`routingType`·`team` 라벨이 지워지고 Envoy Pod가 2개에서 1개로 줄어드는 것을 재현했다. 적용 전 `kubectl diff --server-side`는 `telemetry` 추가만 보여 줬다. 복구 때 `last-applied-configuration` 어노테이션이 없다는 경고가 나와, server-side apply가 client-side의 `last-applied` 정보까지 지운다는 것도 확인했다.
- Local 검증(새 방식): `kubectl patch --type=merge --patch-file`로 적용해도 `provider`·`routingType`·라벨과 Envoy Pod가 유지됐다. 같은 값의 `--dry-run=server`는 `patched (no change)`였고, 이 파일을 `apply -f`·`apply --server-side`로 올리면 `kind not set` 오류로 멈췄다. `gateway.yaml`을 다시 일반 apply해도 `telemetry`가 남았다.
- 조치: 이 폴더를 병합 패치 방식으로 바꿨다(이 문서의 "적용"). 이 방식은 `spec.telemetry`만 바꾸므로 `gateway.yaml`을 어떤 방식으로 적용했는지와 관계없다.
- 배운 점: 공통 인프라 변경은 Local에서 같은 순서로 먼저 재현한다. 이 사고는 Local 확인 없이 dev에 바로 적용해서 났다.

## dev 전환 결과 (병합 패치 방식)

2026-12-22, 병합 커밋 `85f513a`(#728) 기준. `t2-dev-cp`에서 병합본 파일로 확인했고 클러스터는 바꾸지 않았다(dry-run만, 재적용 없음).

| 확인 | 결과 |
|---|---|
| `patch --dry-run=server` | `patched (no change)`. dev가 선언과 같다. |
| 설정 유지 | `provider` Kubernetes, `routingType` Service, 라벨 `team: team02`, `samplingRate` 100 |
| Gateway·Envoy | `PROGRAMMED True`, Envoy Pod 2개 `3/3`(재시작 0) |
| Gateway Trace | 요청을 만든 뒤 15분 구간에서 20건 이상 조회(조회 한도 20) |

- 이 파일은 `kind`가 없어 `kubectl apply -f`로 올릴 수 없다(Local에서 `kind not set` 오류로 막힘을 확인).
- Local은 검증용으로 넣은 `telemetry`를 제거했다. prod에는 EnvoyProxy가 없어 tracing이 적용되지 않았다(12/22 확인).
- prod의 샘플링 비율·Gateway span 속성(클라이언트 주소·User-Agent)은 통합 배포 계획에서 정한다(#517).
