# Kyverno 배포 정책 (#570)

계획서 요구사항 "승인되지 않은 이미지 및 정책 위반 배포 제한"을 Kyverno로 적용한다. 진행 순서는 **Local kind 검증 → 검토 → Dev 반영 → Prod 수동 Sync**이며, Local 검증(#570)을 마쳤고, Dev·Prod 배포 구성(Argo CD AppProject·Application)은 #590에서 추가했다.

## 구성

| 항목 | 위치 | 내용 |
| --- | --- | --- |
| 공통 values | `deploy/platform/kyverno/values.yaml` | 차트 3.10.0(v1.20.0), 컨트롤러 4개 각 1개, webhook 실패 정책 Ignore 강제 |
| 정책 base | `deploy/platform/base/kyverno-policies/` | 아래 3개. 대상은 `peakorder` Pod, Deployment·StatefulSet 규칙 자동 생성 |
| Local | `deploy/platform/local/kyverno-policies/`, `deploy/local/README.md` | Helm 직접 설치 + Kustomize 정책 적용. 직접 빌드 이미지 `peakorder/*` 허용 추가 |

Kyverno 1.20부터 `ClusterPolicy` 등 기존 API는 실행되지 않으므로 `policies.kyverno.io/v1`(CEL)로 작성했다.

| 정책 | 종류 | 검사 |
| --- | --- | --- |
| `restrict-image-registries` | ValidatingPolicy | 팀 GHCR, RabbitMQ `4.3.7-management`, Istio `proxyv2·install-cni·pilot:1.31.5`(#510)만 허용 |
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

## Dev·Prod 배포 구성 (#590)

| 항목 | 위치 | 내용 |
| --- | --- | --- |
| 허용 | `deploy/argocd/{dev,prod}/platform-project.yaml` | Kyverno 차트 저장소, `kyverno` namespace, CRD `*.kyverno.io`·`*.wgpolicyk8s.io`, `ValidatingPolicy`·`ImageValidatingPolicy`, hook `Job` |
| 엔진 | `deploy/argocd/{dev,prod}/kyverno.yaml` | `kyverno-<환경>`: 차트 3.10.0 + 공통 values. 수동 Sync, `CreateNamespace`, `ServerSideApply` |
| 정책 | `deploy/argocd/{dev,prod}/kyverno-policies.yaml` | `kyverno-policies-<환경>`: `deploy/platform/<환경>/kyverno-policies` → base 그대로 |

- **반영 순서(병합 후)**: AppProject 적용 → Application 2개 등록 → `kyverno-<환경>` Sync → `kyverno-policies-<환경>` Sync. dev는 장애 시험 일정과 조율한다. prod는 dev 확인 후 같은 순서로 수동 Sync한다.
- **Sync는 Argo CD UI·CLI로 한다.** Application의 `syncOptions`는 UI·CLI의 Sync 요청에 채워진다. Application 리소스에 operation을 직접 넣으면 `ServerSideApply`가 빠지고, CRD가 annotation 크기 제한(262144 bytes)에 걸려 실패한다(Local 확인).
- **aggregated ClusterRole**(`kyverno:admission-controller` 등 4개)의 `rules`는 Kubernetes가 채운다. Argo CD v3.6.1 기본값이 이 차이를 무시해 `ignoreDifferences`를 두지 않았다. Local에서 확인했고, dev `argocd-cm`도 같은 기본값이다(`resource.compareoptions` 미설정).
- **helm hook**: `pre-install`·`pre-upgrade` Job은 PreSync, `post-upgrade` Job은 PostSync로 실행된다. helm test Pod 5개는 Argo CD가 만들지 않는다.
- **Local 검증(2026-12-09)**: Local kind의 Argo CD v3.6.1에 `platform-dev`와 dev Application 2개를 적용했다(소스는 작업 브랜치). Helm으로 설치했던 Kyverno는 먼저 제거했다. 결과는 다음과 같다.
  - 두 Application 모두 Synced·Healthy. PreSync·PostSync Job 모두 Succeeded
  - 정책 3개 READY
  - PolicyReport: 레지스트리·latest는 Local GHCR 이미지 모두 pass. 서명 검증은 7개 Deployment 모두 fail로, Local 이미지 태그가 #543 이전 서명 없는 이미지이기 때문이다.
  - prod AppProject·Application은 server dry-run으로 형식만 확인했다.
- 반영 후 dev PolicyReport 위반 수를 기준선에 기록한다.

### dev 반영 결과 (2026-12-09 반영, 12-10 측정)

- 정책 결과: [b-baseline 4-2](b-baseline.md#4-2-배포-정책-local-검증-570). 허용 목록·latest 위반 0, 서명 검증 fail 2(#543 이전 이미지인 auth·web-frontend)
- 컨트롤러 자원(12-10, 노드 재부팅으로 재시작된 지 약 30분 뒤 `kubectl top`):

| 컨트롤러 | CPU | 메모리 | 요청 / 한도 |
| --- | --- | --- | --- |
| admission | 5m | 143Mi | 128Mi / 384Mi |
| background | 3m | 99Mi | 64Mi / 128Mi |
| cleanup | 2m | 92Mi | 64Mi / 128Mi |
| reports | 11m | 88Mi | 64Mi / 128Mi |

- background·cleanup·reports는 차트 기본 한도(128Mi)의 70~77%를 쓴다. admission은 요청보다 많이 쓴다. Enforce 전환(admission 이중화)과 함께 공통 values의 요청·한도를 다시 정한다. 반영 직후(12-09)에는 reports가 첫 검사로 CPU 216m를 썼다.

### admission controller 이중화 (#613)

Enforce 전환 공통 조건을 먼저 갖춘다. 정책은 Audit·Warn 그대로다.

| 항목 | 이전 | #613 |
| --- | --- | --- |
| admission controller | 1개 | 2개, 노드별 분산(`topologySpreadConstraints` hostname, ScheduleAnyway), PDB `minAvailable: 1` |
| admission 메모리 요청 / 한도 | 128Mi / 384Mi | 192Mi / 384Mi |
| background·cleanup·reports 메모리 요청 / 한도 | 64Mi / 128Mi | 128Mi / 256Mi (replica 1 유지, leader election) |

- worker가 2대라 admission은 2개로 했다. 3개면 한 노드에 2개가 몰린다.
- Local 시험(2026-12-10, kind worker 2대). 0.5초 간격으로 latest 태그 Deployment를 `--dry-run=server`로 만들어, Warn 응답이 왔는지(검사가 실행됐는지) 셌다.

| 시험 | admission 1개 | admission 2개 |
| --- | --- | --- |
| admission Pod 1개 삭제 | 60회 중 24회 검사 없이 통과(약 20초 동안) | 60회 모두 검사 |
| worker 1대 정지(`docker stop`) | — | 120회 모두 검사. 응답 중앙값 217ms, 최대 506ms |

- 실패 정책을 Ignore로 강제하고 있어, 1개일 때 검사가 빠진 요청은 거부되지 않고 그냥 통과했다. Enforce 뒤라면 이 동안 서명 없는 이미지도 배포될 수 있었다.
- 확인하지 못한 것: kind의 `docker stop`은 멈춘 Pod 주소로의 연결이 바로 실패한다. 실제 VM이 꺼지면 연결이 시간 초과(webhook 기본 10초)까지 기다릴 수 있다. dev 노드 장애 시험에서 같은 방식으로 다시 잰다.
- Local 실사용(2026-12-14, Windows x86_64, kind worker 2대, 정책 Audit·Warn): 컨트롤러 5개 합계 CPU 약 21~28m, 메모리 약 510Mi(admission 2개 약 113~133Mi씩, background 약 81Mi, cleanup 약 80Mi, reports 약 102Mi). 요청량은 CPU 500m, 메모리 768Mi다.
- dev 요청 증가: CPU +100m, 메모리 약 +450Mi. 12-10 dev worker 2대의 메모리 요청 합계는 6,226Mi이고, 반영 후 약 6,670Mi다. worker 1대의 할당 가능 메모리(약 7,770Mi) 안에 들어간다.

## Enforce(Deny) 전환 조건

| 정책 | 조건 |
| --- | --- |
| 레지스트리·latest | Dev·Prod PolicyReport 위반 0건 |
| 서명 검증 | 서비스 7개 모두 #543 이후 서명 이미지로 교체(dev 태그 PR, prod는 #553 승격 PR) 후, 팀 GHCR 이미지를 쓰는 Deployment 7개 각각의 `verify-image-signatures` 결과가 pass인지 확인. pass 건수 합계로 판단하지 않는다 |
| 공통 | admission controller 2개와 PDB(#613). webhook 실패 정책 Ignore 강제 해제 여부는 Enforce 전환 PR에서 결정 |

전환은 `validationActions`를 `[Deny]`로 바꾸는 PR로 한다(필수 리뷰 대상). Local에서 먼저 확인한다.

## 허용 목록 변경·예외

- RabbitMQ 태그를 올리거나 새 외부 이미지를 쓰려면 `restrict-image-registries.yaml`의 `allowedImages`를 같은 PR에서 바꾼다.
- 일시 예외는 `PolicyException`(policies.kyverno.io)으로 대상·기한을 좁혀 PR로 올린다. 지금은 예외가 없다.
