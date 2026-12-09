# Kyverno 배포 정책 운영 (#566)

계획서 요구사항 "승인되지 않은 이미지 및 정책 위반 배포 제한"을 Kyverno로 적용한다. 지금은 **Audit·Warn(보고만)** 단계다.

## 구성

| 항목 | 위치 | 내용 |
| --- | --- | --- |
| Kyverno 설치 | `deploy/argocd/<env>/kyverno.yaml`, `deploy/platform/kyverno/values.yaml` | 차트 3.10.0(v1.20.0), namespace `kyverno`, 컨트롤러 4개 각 1개. webhook 실패 정책 Ignore 강제 |
| 정책 | `deploy/argocd/<env>/kyverno-policies.yaml`, `deploy/platform/base/kyverno-policies/` | 아래 3개. 대상은 `peakorder` Pod(Deployment·StatefulSet에도 자동 생성) |
| 허용 | `deploy/argocd/<env>/platform-project.yaml` | Kyverno 차트 저장소, `kyverno` namespace, 정책 종류, hook Job |

Kyverno 1.20부터 `ClusterPolicy` 등 기존 API는 실행되지 않으므로 `policies.kyverno.io/v1`(CEL)로 작성했다.

| 정책 | 종류 | 검사 |
| --- | --- | --- |
| `restrict-image-registries` | ValidatingPolicy | 팀 GHCR, RabbitMQ `4.3.7-management`, Redis `7.4`, Istio `proxyv2·install-cni·pilot:1.31.5`(#510)만 허용 |
| `disallow-latest-tag` | ValidatingPolicy | `latest` 또는 태그 없는 이미지 금지(digest 지정은 허용) |
| `verify-image-signatures` | ImageValidatingPolicy | 팀 GHCR 이미지는 `pr-ci.yml@refs/heads/main` cosign keyless 서명 필수(#543) |

## 적용 순서

1. `platform-<env>` AppProject 적용(수동, `kubectl apply -f deploy/argocd/<env>/platform-project.yaml`).
2. Application 2개 생성 후 `kyverno-<env>` → `kyverno-policies-<env>` 순서로 수동 Sync.
3. 위반 현황 확인:

```bash
kubectl -n peakorder get policyreports \
  -o custom-columns='KIND:.scope.kind,NAME:.scope.name,PASS:.summary.pass,FAIL:.summary.fail'
```

위반이 있는 리소스를 `kubectl apply`하면 `Warning: Policy ... failed: ...`가 출력된다. 배포는 막히지 않는다.

## Enforce(Deny) 전환 조건

| 정책 | 조건 |
| --- | --- |
| 레지스트리·latest | dev·prod PolicyReport 위반 0건 확인 |
| 서명 검증 | 서비스 7개 모두 #543 이후 서명된 이미지로 교체(dev 태그 PR, prod는 #553 승격 PR). 서명 검증 성공 PolicyReport 확인 |
| 공통 | admission controller를 2~3개로 늘리고 PDB 적용, webhook 실패 정책 Ignore 강제를 해제할지 결정 |

전환은 정책의 `validationActions`를 `[Deny]`로 바꾸는 PR로 한다(필수 리뷰 대상).

## 허용 목록 변경·예외

- RabbitMQ·Redis 태그를 올리거나 새 외부 이미지를 쓰려면 `restrict-image-registries.yaml`의 `allowedImages`를 같은 PR에서 바꾼다.
- 일시 예외가 필요하면 `PolicyException`(policies.kyverno.io)으로 대상·기한을 좁혀 PR로 올린다. 지금은 예외가 없다.

## 검증 기록 (2026-12-09, 로컬 kind v1.37.0)

`helm template`(우리 values) 결과를 설치하고 정책 3개를 적용했다. 정책 3개 모두 READY였다.

| 생성한 리소스 | 결과 |
| --- | --- |
| 팀 GHCR `auth:sha-6219d6b…` Deployment(#543 이전, 서명 없음) | 생성됨. `verify-image-signatures` 경고("no signatures found"), 나머지 통과 |
| `nginx:latest` Pod | 생성됨. 레지스트리·latest 경고 2건 |
| `busybox`(태그 없음) Pod | 생성됨. 레지스트리·latest 경고 2건 |
| `redis:7.4` Pod | 통과 3건 |
| admission controller 0개일 때 `nginx:latest` Pod | 생성됨(실패 정책 Ignore 확인) |

PolicyReport에 Deployment·Pod별 통과·위반이 기록됐다. 서명된 이미지의 검증 성공은 #543 병합 후 첫 서명 이미지로 dev에서 확인한다.
