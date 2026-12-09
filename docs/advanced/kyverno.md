# Kyverno 배포 정책 (#570)

계획서 요구사항 "승인되지 않은 이미지 및 정책 위반 배포 제한"을 Kyverno로 적용한다. 진행 순서는 **Local kind 검증 → 검토 → Dev 반영 → Prod 수동 Sync**이며, 지금은 Local 검증 단계다. Dev·Prod 배포 구성(Argo CD AppProject·Application)은 Local 결과를 검토받은 뒤 별도 Issue로 추가한다.

## 구성

| 항목 | 위치 | 내용 |
| --- | --- | --- |
| 공통 values | `deploy/platform/kyverno/values.yaml` | 차트 3.10.0(v1.20.0), 컨트롤러 4개 각 1개, webhook 실패 정책 Ignore 강제 |
| 정책 base | `deploy/platform/base/kyverno-policies/` | 아래 3개. 대상은 `peakorder` Pod, Deployment·StatefulSet 규칙 자동 생성 |
| Local | `deploy/platform/local/kyverno-policies/`, `deploy/local/README.md` | Helm 직접 설치 + Kustomize 정책 적용. 직접 빌드 이미지 `peakorder/*` 허용 추가 |

Kyverno 1.20부터 `ClusterPolicy` 등 기존 API는 실행되지 않으므로 `policies.kyverno.io/v1`(CEL)로 작성했다.

| 정책 | 종류 | 검사 |
| --- | --- | --- |
| `restrict-image-registries` | ValidatingPolicy | 팀 GHCR, RabbitMQ `4.3.7-management`, Redis `7.4`, Istio `proxyv2·install-cni·pilot:1.31.5`(#510)만 허용 |
| `disallow-latest-tag` | ValidatingPolicy | `latest` 또는 태그 없는 이미지 금지(digest 지정은 허용) |
| `verify-image-signatures` | ImageValidatingPolicy | 팀 GHCR 이미지만 대상으로 `pr-ci.yml@refs/heads/main` cosign keyless 서명 확인(#543). 팀 GHCR 이미지가 없는 Pod(RabbitMQ, Istio 구성요소, Local 직접 빌드 이미지)는 평가하지 않음 |

모두 `validationActions: [Audit, Warn]`이다. 배포는 막지 않고, 위반은 적용 시 경고와 PolicyReport로 남는다.

## Local 검증 결과 (2026-12-09)

환경: 팀 Local 구성(`deploy/local/kind-config.yaml`, kind v0.33.0, Kubernetes v1.37.0, Calico v3.33.0, Envoy Gateway v1.9.3, namespace PSA restricted, RabbitMQ, 앱 7개 `deploy/local/apps`). PostgreSQL과 앱 Secret은 구성하지 않아 앱은 기동 전 단계이며, 정책 판정(admission·background)만 확인했다.

| 확인 항목 | 결과 |
| --- | --- |
| Helm 설치(hook 포함) | 컨트롤러 4개 Running, 정책 3개 READY |
| Local 매니페스트(앱 7개·RabbitMQ) | 허용 목록·latest 정책 모두 통과 |
| 서명 정책: #543 이전 이미지(앱 7개) | FAIL "no signatures found"(예상) |
| 서명 정책: #543 이후 main `eed8008` 서명 이미지(auth) | 정책 3개 모두 PASS. cosign v3 서명을 Kyverno 1.20이 검증 |
| 자원 실사용 | 컨트롤러 4개 합계 CPU 약 16m, 메모리 약 190Mi (리뷰어 macOS ARM64 설치 직후 측정: 약 70m, 210Mi) |
| 리뷰 반영 후 재검증 | 직접 빌드 이미지(`peakorder/web-frontend`)·RabbitMQ는 서명 정책 결과 없음, 허용 목록 통과. 서명 이미지(auth)는 3개 모두 PASS |
| 제거 | `helm uninstall` 후 CRD 5개·`kyverno` namespace가 남음. 완전 제거 후 webhook·CRD·ClusterRole 0개, 재설치 정상 |

같은 날 별도 kind 시험에서 `nginx:latest`·`busybox`(태그 없음) Pod가 경고 2건과 함께 생성되고, admission controller가 0개일 때도 Pod 생성이 막히지 않는 것(Ignore)을 확인했다.

## Dev 반영안 (검토 대상)

- `platform-dev` AppProject(Kyverno 차트 저장소, `kyverno` namespace, 정책 종류, hook Job 허용)와 Application 2개(`kyverno-dev`, `kyverno-policies-dev`)를 추가한다. 수동 Sync, ServerSideApply, aggregated ClusterRole `rules` 차이 무시.
- Dev 반영 후 PolicyReport 위반 수를 기준선에 기록한다. Prod는 같은 구성을 PR 병합 후 수동 Sync한다.

## Enforce(Deny) 전환 조건

| 정책 | 조건 |
| --- | --- |
| 레지스트리·latest | Dev·Prod PolicyReport 위반 0건 |
| 서명 검증 | 서비스 7개 모두 #543 이후 서명 이미지로 교체(dev 태그 PR, prod는 #553 승격 PR) 후, 팀 GHCR 이미지를 쓰는 Deployment 7개 각각의 `verify-image-signatures` 결과가 pass인지 확인. pass 건수 합계로 판단하지 않는다 |
| 공통 | admission controller 2~3개와 PDB, webhook 실패 정책 Ignore 강제 해제 여부 결정 |

전환은 `validationActions`를 `[Deny]`로 바꾸는 PR로 한다(필수 리뷰 대상). Local에서 먼저 확인한다.

## 허용 목록 변경·예외

- RabbitMQ·Redis 태그를 올리거나 새 외부 이미지를 쓰려면 `restrict-image-registries.yaml`의 `allowedImages`를 같은 PR에서 바꾼다.
- 일시 예외는 `PolicyException`(policies.kyverno.io)으로 대상·기한을 좁혀 PR로 올린다. 지금은 예외가 없다.
