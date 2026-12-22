# B 환경 일원화·이미지/배포 보안 개선 전 기준선 (#495)

심화 프로젝트 B(Dev·Prod 환경 일원화, 이미지 및 배포 보안)의 **개선 전 상태**를 기록한다. 이후 B 개선 이슈는 이 문서와 같은 방법으로 다시 측정해 전후를 비교한다. 측정만 했고 매니페스트·CI·클러스터는 바꾸지 않았다.

## 측정 조건

| 항목 | 값 |
| --- | --- |
| 기준 커밋 | main `5cd1c50` (Peak Order v1.0.0) |
| 측정일 | 2026-12-08 |
| 매니페스트 | `kubectl kustomize deploy/apps/<서비스>/overlays/{dev,prod}` 렌더 결과 (서비스 7개) |
| dev 클러스터 | `t2-dev-cp`에서 읽기 전용 `kubectl get` (Kubernetes v1.37.2). `exec`·Secret 조회 없음 |
| prod 클러스터 | **조회하지 않음.** prod 항목은 Git 매니페스트 기준이다 (아래 "확인하지 못한 것") |
| 이미지 | prod overlay가 가리키는 GHCR 이미지 7개. 측정일 기준 dev에서 실행 중인 digest와 7개 모두 같다 |
| 취약점 스캐너 | Trivy `0.77.0` (`aquasec/trivy@sha256:6c905f47…`), 로컬 Docker, `--scanners vuln` |

## 요약

| 영역 | 지표 | 개선 전 |
| --- | --- | --- |
| 이미지 취약점 | CRITICAL / HIGH (7개 합계) | 4 / 81 (전부 수정 버전 있음) |
| 이미지 취약점 | CRITICAL·HIGH가 1건 이상인 이미지 | 7 / 7 |
| 이미지 신뢰 | 서명 · SBOM · provenance가 있는 이미지 | 0 / 7 · 0 / 7 · 0 / 7 |
| 이미지 신뢰 | prod overlay에서 digest로 지정한 이미지 | 0 / 7 (전부 `sha-*` 태그) |
| 워크로드 권한 | 컨테이너 `securityContext`가 있는 서비스 | 0 / 7 |
| 워크로드 권한 | `runAsNonRoot` · `allowPrivilegeEscalation: false` · capabilities drop · `readOnlyRootFilesystem` · seccomp | 0 / 7 (항목 전부) |
| 워크로드 권한 | 이미지 `USER`가 non-root | 7 / 7 (단, 숫자 UID가 아닌 이름) |
| 계정·권한 | 서비스 전용 ServiceAccount | 0 / 7 (전부 `default`) |
| 계정·권한 | API 토큰이 자동 마운트된 Pod (dev, `peakorder`) | 9 / 9 |
| 정책 | 배포 차단 정책(Kyverno·Gatekeeper·자체 ValidatingAdmissionPolicy) | 없음 |
| 정책 | Pod Security Admission 라벨이 있는 namespace (`peakorder`·`monitoring`·`argocd`) | 0 / 3 |
| 환경 일원화 | dev와 같은 내용으로 따로 둔 prod overlay 파일 (주석 제외) | 13 / 26 |
| 환경 일원화 | dev와 같은 내용으로 따로 둔 prod 플랫폼 파일 | 2개, 323줄 (차이 0줄) |
| 환경 일원화 | Argo CD Application 정의 파일 | dev 11 + prod 10 (환경별 개별 파일) |
| 승격 절차 | dev→prod 승격에서 사람이 하는 단계 | 10단계 (자동화 대상 5) |

## 1. 이미지 취약점

Trivy 취약점 DB 갱신 시각 2026-12-07 13:03 UTC, Java DB 2026-12-08 00:58 UTC. 7개 모두 같은 DB로 스캔했다.

| 서비스 | 베이스 OS | CRITICAL | HIGH | MEDIUM | LOW | HIGH 이상 중 OS 패키지 / 앱 라이브러리 |
| --- | --- | --- | --- | --- | --- | --- |
| auth | Alpine 3.24.4 | 0 | 9 | 10 | 9 | 9 / 0 |
| cooking | Alpine 3.24.4 | 0 | 9 | 10 | 9 | 9 / 0 |
| inventory | Alpine 3.24.4 | 0 | 9 | 10 | 9 | 9 / 0 |
| menu | Alpine 3.24.4 | 0 | 9 | 10 | 9 | 9 / 0 |
| order | Alpine 3.24.4 | 0 | 13 | 15 | 10 | 9 / 4 |
| payment | Alpine 3.24.4 | 0 | 13 | 15 | 10 | 9 / 4 |
| web-frontend | Alpine 3.24.4 | 4 | 19 | 22 | 13 | 23 / 0 |
| **합계** | | **4** | **81** | **92** | **69** | **77 / 8** |

CRITICAL·HIGH 85건의 출처:

| 출처 | 대상 이미지 | 패키지 | 건수 | 수정 버전 |
| --- | --- | --- | --- | --- |
| 베이스 OS 공통 | 7개 전부 | busybox·busybox-binsh·ssl_client, libcrypto3·libssl3 | HIGH 7 × 7 | 있음 (Alpine 패키지 갱신) |
| Java 베이스 | Java 서비스 6개 | openssl | HIGH 2 × 6 | 있음 (Alpine 패키지 갱신) |
| 프론트엔드 베이스 | web-frontend | nginx (CRITICAL 4, HIGH 2), libxml2·libxslt (HIGH 10) | CRITICAL 4, HIGH 12 | 있음 (`nginx` 1.30.7, Alpine 패키지 갱신) |
| 앱 의존성 | order·payment | `com.rabbitmq:amqp-client` 5.30.0 | HIGH 4 × 2 | 있음 (5.34.0) |

- 85건 중 77건은 베이스 이미지 패키지에서 나온다. 앱 코드를 바꾸지 않아도, 베이스를 갱신해 다시 빌드하면 고칠 수 있다.
- 앱 라이브러리 취약점은 order·payment의 RabbitMQ 클라이언트 하나뿐이다. 이건 의존성 버전을 올려야 고쳐진다.
- 같은 Alpine 3.24.4인데도 web-frontend(11/30 빌드)의 openssl은 Java 이미지보다 오래된 리비전(`3.5.9-r0`)이다. 빌드 시점마다 베이스 패키지가 달라진다는 근거다.
- 측정 대상은 prod overlay 태그의 digest이며, 측정일 기준 dev 실행 이미지와 같다.
- Trivy 취약점 DB는 날마다 갱신되므로, 재측정 시 같은 digest라도 수치가 달라질 수 있다. 전후 비교는 측정일과 DB 갱신 시각을 함께 적는다.

### 1-1. CI 검사 도입 후 (#512)

- PR·main 이미지 작업에서 Trivy 검사를 자동 실행한다. 수정 가능한 CRITICAL이 있으면 게시를 차단하고, HIGH 이하는 건수만 보고한다([docs/ci.md](../ci.md#이미지-취약점-검사trivy--issue-512)).
- web-frontend 베이스를 nginx 1.30.8로 올렸다. 1.30.8 기반 이미지 실측(2026-12-08, 같은 Trivy 0.77.0): CRITICAL 4 → 0, HIGH 13(모두 수정 가능, Alpine 패키지).
- Java 기반 이미지(`eclipse-temurin:21-jre-alpine`) 실측: CRITICAL 0, HIGH 9. 기준선과 같다.
- 결과적으로 CRITICAL은 4 → 0이다. HIGH는 아직 남아 있다(베이스 OS 패키지, order·payment `amqp-client` 4건씩).

### 1-2. HIGH 조치 후 (#582)

- 공통 Dockerfile에서 빌드할 때 Alpine 패키지를 갱신하고, order·payment·cooking `amqp-client`를 5.34.0으로 올렸다([docs/ci.md](../ci.md#high-조치--issue-582)).
- Local 실측(2026-12-09, Trivy 0.77.0, DB 12-09 01:22 UTC, 같은 소스로 변경 전후 빌드):

| 이미지 | 변경 전 CRITICAL / HIGH (수정 가능) | 변경 후 | 변경 전 HIGH 출처 |
| --- | --- | --- | --- |
| auth | 0 / 12 (12) | 0 / 0 | busybox·openssl·libssl3·libcrypto3·sqlite-libs·ssl_client |
| order | 0 / 16 (16) | 0 / 0 | 위 OS 패키지 12, `amqp-client` 4 |
| web-frontend | 0 / 13 (13) | 0 / 0 | busybox·libssl3·libcrypto3·libxml2·ssl_client |

- 변경 전 HIGH가 기준선(auth 9, order 13)보다 많은 것은 기준선 측정 뒤 새 CVE가 추가됐기 때문이다. 같은 날 같은 DB로 전후를 비교했다.
- 나머지 서비스(cooking·inventory·menu·payment)는 같은 Dockerfile을 쓰며 PR CI Trivy 결과로 확인한다.

## 2. 이미지 신뢰

| 서비스 | prod 태그 | digest | 서명 | SBOM | 압축 크기 |
| --- | --- | --- | --- | --- | --- |
| auth | `sha-6219d6b…` | `sha256:fffdc595…` | 없음 | 없음 | 142MB |
| cooking | `sha-6219d6b…` | `sha256:4698d317…` | 없음 | 없음 | 139MB |
| inventory | `sha-b4ea137…` | `sha256:dc0f550b…` | 없음 | 없음 | 134MB |
| menu | `sha-46d1801…` | `sha256:de53bf04…` | 없음 | 없음 | 134MB |
| order | `sha-7ba14a6…` | `sha256:619ba813…` | 없음 | 없음 | 139MB |
| payment | `sha-aebac79…` | `sha256:80bc4bb1…` | 없음 | 없음 | 139MB |
| web-frontend | `sha-a989671…` | `sha256:cd24e979…` | 없음 | 없음 | 27MB |

- GHCR 패키지 7개 모두 `public`이다. cosign 서명 태그(`sha256-*.sig`/`.att`)가 0개다.
- 매니페스트가 단일 플랫폼(`application/vnd.docker.distribution.manifest.v2+json`)이다. 이미지 index가 아니어서 SBOM·provenance attestation이 붙어 있지 않다. ARM64용 이미지도 없다(Local kind #494의 ARM64 환경과 관련).
- 빌드 베이스 이미지(`eclipse-temurin:21-jre-alpine`, `node:24-alpine`, `nginx:1.30.6-alpine`)를 digest 없이 태그로만 지정하고 `docker build --pull`로 빌드한다. 같은 커밋이라도 빌드 시점에 따라 베이스가 달라질 수 있다.

### 2-1. CI 서명·SBOM 도입 후 (#543)

- main 게시 작업에서 게시한 이미지 digest마다 cosign keyless 서명과 CycloneDX SBOM attestation을 붙인다. 하나라도 실패하면 게시 작업이 실패한다([docs/ci.md](../ci.md#이미지-서명sbomcosign-keyless--issue-543)).
- 서명 키를 두지 않는다. 서명 주체는 `pr-ci.yml@refs/heads/main` 워크플로 identity로 고정된다.
- 병합 후 첫 main 게시에서 서명·SBOM 개수와 `cosign verify` 결과를 실측해 이 절에 추가한다. 이전 게시 이미지(현재 prod 태그 7개)는 여전히 서명이 없다.
- 실측(2026-12-10, dev 실행 이미지 기준):

| 서비스 | dev 태그 | GHCR 서명 · SBOM | dev Kyverno 서명 검증 |
| --- | --- | --- | --- |
| cooking·inventory·menu·order·payment | `sha-664de73` (#583 이후) | 5 / 5 · 5 / 5 | pass 5 |
| auth | `sha-6219d6b` (#543 이전) | 없음 | fail |
| web-frontend | `sha-a989671` (#543 이전) | 없음 | fail |

  - GHCR 수치는 이미지 digest의 OCI referrers(`sha256-<digest>` 태그의 index)를 익명으로 조회했다. 서명 이미지마다 `https://sigstore.dev/cosign/sign/v1` 1개와 `https://cyclonedx.org/bom` 1개가 있다.
  - 서명 검증은 dev에 반영한 Kyverno `verify-image-signatures`(#590)가 `pr-ci.yml@refs/heads/main` identity로 확인한 결과다. 사람이 `cosign verify`를 따로 실행하지는 않았다.
  - auth·web-frontend는 #583이 공통 Dockerfile만 바꿔 자동 dev 태그 PR에서 빠졌다. #600으로 감지 기준을 고쳤고, 다음 dev 태그 PR이 반영되면 7 / 7이 된다.
- provenance(SLSA)와 베이스 이미지 digest 고정은 이번 범위에 넣지 않았다.

## 3. 워크로드 권한

prod 렌더 결과 기준이다. dev도 base가 같아서 결과가 같다(dev 클러스터 조회로 확인).

| 서비스 | Pod securityContext | 컨테이너 securityContext | 이미지 USER | ServiceAccount |
| --- | --- | --- | --- | --- |
| auth | `fsGroup: 2000`만 | 없음 | `app` | `default` |
| cooking | 없음 | 없음 | `app` | `default` |
| inventory | 없음 | 없음 | `app` | `default` |
| menu | 없음 | 없음 | `app` | `default` |
| order | 없음 | 없음 | `app` | `default` |
| payment | 없음 | 없음 | `app` | `default` |
| web-frontend | 없음 | 없음 | `nginx` | `default` |

- 이미지 7개는 모두 non-root 사용자로 실행되도록 빌드된다(`.github/ci/docker/java.Dockerfile`·`react.Dockerfile`). 하지만 Kubernetes는 이를 강제하지 않는다. 다른 이미지로 바뀌어도 root 실행을 막을 설정이 없다.
- `USER`가 숫자가 아닌 이름이라, 나중에 `runAsNonRoot: true`를 켜면 kubelet이 non-root인지 확인하지 못해 Pod가 뜨지 않는다. 숫자 `runAsUser`를 함께 지정하거나 Dockerfile에서 숫자 UID를 써야 한다.
- 플랫폼 워크로드(RabbitMQ, Redis)도 securityContext가 없다(dev 확인).
- CI는 공용 템플릿 `.github/ci/docker/*.Dockerfile`로 빌드한다. `services/{inventory,order,payment}-service/Dockerfile`은 CI 이미지 빌드에 쓰이지 않는다.

### 3-1. 워크로드 권한 제한 후 (#516)

서비스 7개 base Deployment에 적용했다(dev·prod 공통). 렌더 결과(dev·prod 14개) 기준이다.

| 항목 | 개선 전 | #516 후 |
| --- | --- | --- |
| 컨테이너 `securityContext`가 있는 서비스 | 0 / 7 | 7 / 7 |
| `runAsNonRoot` + 숫자 UID·GID | 0 / 7 | 7 / 7 (Java 100/101, nginx 101/101: 이미지 실측값) |
| `allowPrivilegeEscalation: false` · capabilities `drop: [ALL]` · `readOnlyRootFilesystem` · seccomp `RuntimeDefault` | 0 / 7 | 7 / 7 |
| API 토큰 자동 마운트(서비스 Pod) | 7 / 7 | 0 / 7 (`automountServiceAccountToken: false`) |

- 쓰기가 필요한 `/tmp`만 `emptyDir`(64Mi)로 둔다. 서비스 코드에 파일 쓰기가 없음을 확인했다.
- UID·GID는 현재 이미지 실측값(Java `app` 100/101, nginx 101/101)이다. 이미지 파일은 모두 읽기 권한이 열려 있어, 베이스 갱신으로 이미지 쪽 UID가 바뀌어도 기동에는 영향이 없다.
- 플랫폼 워크로드(RabbitMQ·Redis)와 namespace PSA 라벨은 아직이다.

### 3-2. 플랫폼 워크로드 권한 제한 후 (#527)

RabbitMQ(dev·prod 공통 base)와 Redis(dev)에 서비스와 같은 기준을 적용했다.

- 두 이미지는 root로 시작해 entrypoint에서 UID 999로 바꾸는 구조다. 처음부터 `runAsUser: 999`로 실행하고 `allowPrivilegeEscalation: false`·capabilities `drop: [ALL]`·`readOnlyRootFilesystem`·seccomp `RuntimeDefault`를 적용했다. API 토큰 자동 마운트도 껐다.
- 로컬에서 같은 제한 조건으로 실행해 Redis `PONG`, RabbitMQ 기동 완료·ping 성공을 확인했다.
- `fsGroup`은 두지 않았다. dev 데이터 볼륨(local-path)은 `777 999:0`이라 그대로 쓸 수 있다. fsGroup을 주면 kubelet이 기존 볼륨 권한을 일괄 변경해 RabbitMQ `.erlang.cookie`(400)가 그룹에 열리고 기동이 실패한다.
- 서비스 7개(#516)와 합치면 `peakorder` Pod 9개 모두 securityContext가 적용되고 토큰 자동 마운트가 0이 된다.

## 4. 계정·권한·정책

| 항목 | dev (클러스터 조회) | prod (매니페스트) |
| --- | --- | --- |
| `peakorder` ServiceAccount | `default` 1개 | 매니페스트에 ServiceAccount 없음 |
| API 토큰 자동 마운트 | 9 / 9 Pod (서비스 7 + RabbitMQ + Redis) | `automountServiceAccountToken` 설정 없음 |
| `peakorder` Role / RoleBinding | 0 | 매니페스트에 없음 |
| `peakorder` SA를 가리키는 ClusterRoleBinding | 0 | — |
| Pod Security Admission 라벨 | 없음 (`peakorder`·`monitoring`·`argocd`) | `deploy/platform/namespaces.yaml`에 없음 |
| 배포 차단 정책 | Kyverno·Gatekeeper CRD 없음. ValidatingAdmissionPolicy는 Gateway API 기본 `safe-upgrades` 1개뿐 | 매니페스트에 없음 |

Argo CD AppProject:

| AppProject | 클러스터 리소스 | 대상 namespace | 비고 |
| --- | --- | --- | --- |
| `peakorder-dev` | 허용 안 함 | `peakorder` | 앱 7개 사용 |
| `peakorder-prod` | 허용 안 함 | `peakorder` | 허용 종류: Deployment·Service·HTTPRoute·SecurityPolicy·StatefulSet·NetworkPolicy (Git 기준) |
| `monitoring-dev` | CRD·ClusterRole·ClusterRoleBinding | `monitoring` | monitoring·logging 앱 |
| `default` (dev) | 전부 허용 | 전부 | dev에서 이 프로젝트를 쓰는 앱은 없음 |

- 서비스용 AppProject는 이미 좁게 제한돼 있다. 서비스 전용 ServiceAccount를 추가하려면 `ServiceAccount`를 허용 종류에 넣어야 한다.
- dev 자동 Sync는 `prune: false`, `selfHeal: false`다. 클러스터에서 직접 바뀐 내용이 Git 상태로 자동 복구되지 않는다.

### 4-1. Pod Security Admission 적용 후 (#529)

| namespace | 강제 | 경고·감사 | 근거(dev `kubectl label --dry-run=server`) |
| --- | --- | --- | --- |
| peakorder | restricted | restricted | #516·#527 dev 적용 후 restricted 위반 0건(적용 전에는 Pod 9개 위반) |
| argocd | restricted | restricted | restricted 통과 |
| monitoring | 없음 | 없음 | baseline부터 위반(node-exporter·Alloy hostPath·host namespace) |

- PSA 라벨이 있는 namespace: 0 / 3 → 2 / 3(monitoring은 예외로 기록).
- 기준선 "권한 상승 제한" 항목은 peakorder에서 Kubernetes가 강제한다. 위반 Pod는 생성 단계에서 거부된다.

### 4-2. 배포 정책 Local 검증 (#570)

- Kyverno(v1.20.0)와 정책 3개(이미지 허용 목록, latest 금지, 팀 GHCR 서명 검증)를 Audit·Warn으로 구성하고 Local kind에서 검증했다([kyverno.md](kyverno.md)).
- Local 매니페스트(앱 7개·RabbitMQ): 허용 목록·latest 위반 0건, 서명 위반 7건(#543 이전 이미지). #543 이후 서명 이미지는 검증 통과.
- 배포 차단 정책: Dev·Prod 없음(변화 없음). Dev 반영은 검토 후 진행한다.
- **dev 반영(2026-12-09, #590)**: Argo CD `kyverno-dev`·`kyverno-policies-dev`를 Sync했고, 둘 다 Synced·Healthy다. 정책은 Audit·Warn이라 배포를 막지 않는다.
  - PolicyReport(2026-12-10, `peakorder` Deployment 7·StatefulSet 2 기준): 허용 목록 위반 0, latest 위반 0, 서명 검증 pass 5·fail 2(auth·web-frontend, 2-1 참고).
  - 배포 차단 정책이 있는 환경: Dev·Prod 0 → Dev 1(보고 단계). prod는 아직이다.
- **admission controller 이중화(#613, Local)**: 1개 → 2개. admission Pod 하나를 지우는 동안 검사 없이 통과한 요청이 60회 중 24회 → 0회가 됐다([kyverno.md](kyverno.md#admission-controller-이중화-613)).
- **Deny 전환 dev 반영(2026-12-16, #688)**: dev 정책 3개를 Deny로 바꾸고 admission 2개를 노드마다 1개로 고정했다. 외부 저장소·`latest`·서명 없는 이미지는 거부되고 dev 서비스 이미지 7개는 통과한다. 서비스 Pod 변화 없음([kyverno.md](kyverno.md#dev-반영-결과-2026-12-16)).
  - 배포 차단 정책이 있는 환경: Dev 1(보고 단계) → Dev 1(차단). prod는 서명 이미지 승격 전까지 Audit·Warn이다.

### 4-3. 사용자 RBAC 역할 Local 검증 (#579)

- 개선 전(dev 조회): 팀원 모두 `kubernetes-admin`(cluster-admin) 하나를 함께 쓴다. 사람별 계정 0개, 역할 구분 0개.
- `team02:viewers`(조회, Secret 제외)·`team02:operators`(장애 시험용 Pod 삭제·replica 조정) 역할을 만들고 Local kind에서 권한 표와 CSR 발급 인증서 접속으로 확인했다([rbac.md](rbac.md)). 두 역할 모두 Secret 조회·`exec`·RBAC 변경 거부.
- dev 반영과 팀원 인증서 발급은 병합·팀 합의 후 진행한다.
- **dev 반영(2026-12-09, #594)**: Argo CD `rbac-dev`(AppProject `access-dev`)를 Sync했고 Synced·Healthy다. ClusterRole 3, ClusterRoleBinding 2, RoleBinding 6이 만들어졌다.
  - dev 권한 판정(`kubectl auth can-i` 가장 조회): operators는 `peakorder` Pod 삭제 yes, viewers는 `peakorder` Secret 조회 no.
  - 사람별 계정은 아직 0개다. 인증서를 발급하기 전이라 모두 `kubernetes-admin`을 쓴다.

## 5. 환경 일원화

| 항목 | 개선 전 |
| --- | --- |
| prod overlay 파일 | 26개, 그중 13개는 dev 파일과 주석 빼고 같음 |
| prod 플랫폼 복사본 | `deploy/platform/prod/rabbitmq/rabbitmq.yaml` 87줄, `deploy/platform/prod/network-policies/network-policies.yaml` 236줄. dev 원본과 차이 0줄 |
| dev·prod 렌더 결과 실제 차이 | dev 전용 HPA(백엔드 6개), JWT issuer·audience(SecurityPolicy가 있는 4개: cooking·inventory·menu·order). web-frontend는 차이 없음 |
| Argo CD Application 정의 | `deploy/argocd/dev/` 11개, `deploy/argocd/prod/` 10개. 템플릿(ApplicationSet 등) 없음 |
| Sync 방식 | dev 서비스 7개 자동 Sync, prod 전부 수동 Sync |

서비스별 prod overlay:

| 서비스 | prod 파일 | dev와 같은 파일 | prod 줄 수 (주석 제외) | dev·prod 렌더 차이 줄 수 |
| --- | --- | --- | --- | --- |
| auth | 2 | 1 | 85 | 23 (HPA) |
| cooking | 4 | 2 | 75 | 27 |
| inventory | 4 | 2 | 83 | 27 |
| menu | 6 | 4 | 133 | 27 |
| order | 6 | 2 | 126 | 31 |
| payment | 2 | 0 | 24 | 23 (HPA) |
| web-frontend | 2 | 2 | 26 | 0 |

실제로 환경마다 달라야 하는 값은 HPA 유무와 JWT issuer·audience뿐이다. 나머지는 같은 내용을 두 번 관리하고 있다.

### 5-1. 1차 개선 후 (#503)

같은 방법(`kubectl kustomize` 렌더, 주석 제외 파일 비교)으로 다시 쟀다.

| 항목 | 개선 전 | #503 후 |
| --- | --- | --- |
| prod overlay 파일 | 26 | 11 |
| 그중 dev와 내용이 같은 파일 | 13 | 3 (menu Hikari, web-frontend 이미지 태그·리소스: 값이 지금 같을 뿐 환경별로 관리하는 값) |
| prod 플랫폼 복사본 | 2개, 323줄 | 0 (`deploy/platform/base`를 dev·prod가 참조) |
| JWT issuer·audience를 적는 매니페스트 | 환경마다 5개 파일 | 환경마다 1개 (`deploy/components/jwt-<환경>`) |
| 렌더 결과 변화 | — | 서비스 5개·플랫폼 2개는 변경 전과 같음. menu·order Deployment는 환경변수 **순서만** 바뀜(값·개수 같음) |

### 5-2. 서비스 Argo CD Application 일원화 후 (#626)

| 항목 | 개선 전 | #626 후 |
| --- | --- | --- |
| 서비스 Application 정의 | 파일 14개(dev 7·prod 7), 서비스마다 같은 설정을 반복 | ApplicationSet 템플릿 1개(`deploy/argocd/services/base`) + 환경별 overlay 2개 |
| dev·prod 차이를 적는 곳 | 파일 14개에 흩어짐 | overlay 2개의 env·project·autoSync 3개 값 |
| 공통 설정 한 번 바꿀 때 고칠 파일 | 최대 14개 (예: replicas 비교 제외는 dev PR 6개 + prod 1개) | 1개 |
| 생성되는 Application | — | 이름·spec이 기존 파일과 같음 (Local 검증, [Argo CD README](../../deploy/argocd/README.md#local-검증-2026-12-10-local-kind--argo-cd-v361)) |

- Local kind에서 dev·prod 각각 기존 Application 7개를 ApplicationSet이 넘겨받게 했다. UID·spec·Sync 이력·Pod·재시작 횟수가 모두 그대로였다.
- dev는 2026-12-16에 등록했다. 기존 Application 7개를 그대로 넘겨받았고 UID·spec·Sync 이력·Pod·재시작 횟수는 바뀌지 않았다([Argo CD README](../../deploy/argocd/README.md#dev-등록-2026-12-16)).
- prod 등록은 prod 반영 일정에 맞춰 한다. prod까지 등록해야 이 항목의 일원화가 끝난다.

## 6. 승격 절차

최근 prod 승격 PR 4건(#436 Payment, #447 Order, #474 Inventory, #478 Frontend)의 실제 절차다.

| # | 단계 | 지금 | 자동화 대상 |
| --- | --- | --- | --- |
| 1 | dev에서 검증한 이미지 태그 확인 | 사람이 `kubectl get deploy`나 dev overlay를 봄 | ✅ |
| 2 | dev 실행 digest와 GHCR digest 대조 | 사람이 대조 (4건 중 #478 1건만 기록) | ✅ |
| 3 | 승격 Issue 작성 | 사람 | ✅ |
| 4 | 브랜치 만들고 prod overlay `newTag` 수정 | 사람 | ✅ |
| 5 | Kustomize 렌더 확인 | 사람 | ✅ |
| 6 | PR 작성 | 사람 | — (내용 검토는 사람) |
| 7 | 작성자 외 팀원 승인 | 사람 | — (유지) |
| 8 | Squash and merge | 사람 | — (유지) |
| 9 | prod Argo CD 수동 Sync | 사람 | — (유지) |
| 10 | 배포 확인 | 사람 | — |

- PR 생성부터 병합까지 걸린 시간: #436 1시간 25분, #447 5시간 28분, #474 1시간 16분, #478 1시간 39분. Issue 작성과 Sync는 포함하지 않았다.
- prod overlay는 digest가 아니라 태그를 쓴다. "dev에서 검증한 그 이미지"인지는 2번 단계를 사람이 했을 때만 확인된다.
- 7~9번은 팀 규칙(필수 리뷰, Squash and merge, prod 직접 적용 금지)에 따라 사람이 하는 단계로 유지한다.

### 6-1. 승격 PR 자동화 후 (#553)

- 1·2·4·5단계(dev 태그 확인, GHCR digest 확정, prod overlay 수정, 형식 검사)는 수동 실행 워크플로가 대신합니다([docs/ci.md](../ci.md#prod-이미지-승격-pr--issue-553)). 3단계(승격 Issue)는 PR 본문의 `Refs #553`과 승격 표로 대체합니다.
- prod overlay가 `newTag`와 함께 `digest`를 고정합니다. 승격 PR을 거친 서비스부터 "dev에서 검증한 그 이미지"가 Git에 digest로 남습니다.
- dev에서 실제로 실행 중인 digest와의 대조는 CI가 dev 클러스터에 접근하지 않으므로 PR 본문의 명령으로 사람이 확인합니다.
- 6~10단계(PR 검토·승인·병합·prod 수동 Sync·배포 확인)는 그대로 사람이 합니다.
- 2026-12-08 실측(쓰기 없이 계획만): GHCR digest 7개를 모두 조회했고 기준선 2절 값과 같습니다. dev와 prod 태그가 다른 서비스는 menu·inventory 2개이고, 나머지 5개는 같은 태그에 digest만 추가됩니다.

## 확인하지 못한 것

- **prod 클러스터 실제 상태.** 이 측정 세션에서 prod 조회를 하지 않았다. prod의 namespace 라벨, admission 설정, ServiceAccount, 실제 실행 digest는 Git 매니페스트 기준으로만 적었다.
- **컨테이너 실제 실행 UID.** `kubectl exec`를 쓰지 않았다. 이미지 설정의 `USER` 값(이름)만 확인했다.
- **사용자(사람) 계정의 클러스터 권한.** 측정 당시에는 조회하지 않았다. 12-09 조회 결과는 4-3에 적었다.

## 재측정 방법

```bash
# 1. 렌더와 dev·prod 비교
for a in deploy/apps/*/; do n=$(basename "$a")
  for e in dev prod; do kubectl kustomize "$a/overlays/$e" > "render/$n-$e.yaml"; done
  diff "render/$n-dev.yaml" "render/$n-prod.yaml" | grep -c '^[<>]'
done

# 2. 보안 설정 개수 (서비스별)
grep -cE 'runAsNonRoot|allowPrivilegeEscalation|readOnlyRootFilesystem|seccompProfile|serviceAccountName|automountServiceAccountToken' render/<서비스>-prod.yaml

# 3. 이미지 digest·서명 태그
docker buildx imagetools inspect ghcr.io/ktcloud-cloudnative-2026/team02-5xx/<서비스>:<태그>
gh api --paginate "orgs/ktcloud-cloudnative-2026/packages/container/team02-5xx%2F<서비스>/versions?per_page=100" \
  --jq '.[].metadata.container.tags[]' | grep -cE '^sha256-|\.sig$|\.att$'

# 4. 취약점 (digest 지정)
docker run --rm -v trivy-cache:/root/.cache aquasec/trivy:0.77.0 image --image-src remote \
  --scanners vuln --format json ghcr.io/ktcloud-cloudnative-2026/team02-5xx/<서비스>@sha256:<digest>

# 5. dev 클러스터 (읽기 전용)
kubectl get ns peakorder monitoring argocd --show-labels
kubectl get validatingadmissionpolicies,validatingwebhookconfigurations
kubectl -n peakorder get sa,roles,rolebindings
kubectl -n peakorder get pods -o custom-columns='POD:.metadata.name,SA:.spec.serviceAccountName,PODSC:.spec.securityContext,CSC:.spec.containers[0].securityContext,IMAGEID:.status.containerStatuses[0].imageID'
kubectl -n argocd get appprojects,applications
```
