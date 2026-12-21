# Istio 설치 (service mesh 기반)

서비스 간 mTLS·접근 제어·트래픽 제어(#510)를 위한 Istio 컨트롤 플레인(istiod)과 노드 플러그인(istio-cni)을 설치하는 구성이다. 이 단계는 설치만 하고, 서비스 편입(sidecar 주입)과 정책은 별도 Issue로 진행한다. Local 절차는 [`deploy/local/README.md`](../../local/README.md#서비스-메시--istio-선택)를 따른다.

## 설치 방식

- Local: 공통 values에 Local values를 겹쳐 Helm으로 직접 설치한다([`deploy/local/README.md`](../../local/README.md#서비스-메시--istio-선택)).
- dev: Git PR → Argo CD(CLAUDE.md 8절). `platform-dev` AppProject(#577)에 Application 3개(`istio-base-dev` → `istio-cni-dev` → `istiod-dev`, 수동 Sync)로 설치한다(#616, 아래 "dev 설치"). Application은 이 디렉터리의 values를 쓴다.
- prod: `platform-prod` AppProject로 같은 방식(별도 Issue).

## 파일

| 파일 | 내용 |
|---|---|
| `deploy/platform/istio/istiod-values.yaml` | istiod 공통(dev) 값 |
| `deploy/platform/istio/cni-values.yaml` | istio-cni 공통 값(dev·Local 같음) |
| `deploy/platform/local/istio/istiod-values.yaml` | Local에서 겹쳐 쓰는 값(istiod 1개, sidecar requests 축소) |

## 버전

| 항목 | 값 |
|---|---|
| 차트 저장소 | `https://blob.istio.io/istio-release/charts` |
| 차트 | `base`·`cni`·`istiod` **1.31.5** |
| 이미지 | `docker.io/istio/pilot:1.31.5`, `docker.io/istio/install-cni:1.31.5`, sidecar `docker.io/istio/proxyv2:1.31.5`(Kyverno 허용 목록에는 `peakorder`에서 쓰는 proxyv2만 있음, #576·#713) |

## 바꾼 설정

| 설정 | dev | Local | 이유 |
|---|---|---|---|
| `autoscaleEnabled` | `false` | `false` | 차트 기본 HPA(min 1, max 5) 대신 개수를 고정한다 |
| `replicaCount` | 2 | 1 | dev는 이중화(PDB minAvailable 1, 차트 기본). Local은 메모리 절약 |
| `topologySpreadConstraints` | 노드 분산(ScheduleAnyway) | 같음 | istiod 2개가 한 노드에 몰리지 않게 한다 |
| `cni.enabled` | `true` | `true` | `istio-init`(NET_ADMIN) 없이 트래픽을 가로챈다. peakorder PSA restricted에 필요 |
| istiod requests | 100m / 256Mi | 같음 | |
| sidecar requests | 50m / 64Mi | 20m / 64Mi | 유휴 실측 메모리(anon 약 25Mi)의 약 2.5배. dev는 부하 중 실측 후 조정 |
| sidecar limits | 500m / 256Mi | 같음 | 급증 대비 상한 |
| istio-cni requests | 50m / 64Mi | 같음 | 노드마다 1개 |
| 라벨 | istiod `team`, istio-cni `app: istio-cni`·`team` | 같음 | CLAUDE.md 8절. istiod의 `app`은 차트가 붙인다 |

## dev 설치

Argo CD Application 3개(`deploy/argocd/dev/istio-base.yaml`·`istio-cni.yaml`·`istiod.yaml`, #616)로 설치한다. AppProject는 `platform-dev`(#577), 모두 수동 Sync다.

사전 확인:
- 노드 inotify 한도(`fs.inotify.max_user_instances` 512 이상, `max_user_watches` 524288 이상). 부족하면 istio-cni가 `too many open files`로 실패한다(#510 사전 검증).
- `istio-system`에는 PSA 라벨을 걸지 않는다. istio-cni는 root·`NET_ADMIN`·`SYS_ADMIN`·hostPath(`/opt/cni/bin`, `/etc/cni/net.d`)를 쓴다.

등록(dev 서버에서, 승인·병합된 커밋 기준 — `deploy/argocd/README.md` 최초 등록과 같은 방식):

```bash
hostname
kubectl config current-context
GITOPS_REVISION='<승인·병합된 전체 커밋 SHA>'
GITOPS_RAW_ROOT="https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team02-5xx/${GITOPS_REVISION}/deploy/argocd/dev"
for f in istio-base istio-cni istiod; do kubectl apply --dry-run=server -f "${GITOPS_RAW_ROOT}/${f}.yaml"; done
for f in istio-base istio-cni istiod; do kubectl apply -f "${GITOPS_RAW_ROOT}/${f}.yaml"; done
```

Sync는 Argo CD UI·CLI로 **순서대로** 한다. 앞의 것이 Synced·Healthy가 된 뒤 다음으로 넘어간다.

1. `istio-base-dev`(CRD 15개, `istio-system` 생성)
2. `istio-cni-dev`(노드마다 1개)
3. `istiod-dev`(2개, 다른 노드)

- webhook `caBundle`·`failurePolicy`는 istiod가 실행 중에 바꾸므로 `istio-base-dev`·`istiod-dev`에 `ignoreDifferences`를 두었다. Sync 후 OutOfSync가 반복되지 않는지 확인한다.

## 확인

`CTX`는 대상 클러스터 context다(Local은 `kind-peakorder-local`).

```sh
kubectl --context "$CTX" -n istio-system get pods -o wide
kubectl --context "$CTX" -n istio-system logs -l k8s-app=istio-cni-node --prefix --tail=-1 | grep "Wrote CNI config"
```

- Local은 `helm --kube-context "$CTX" ls -n istio-system`에서 릴리스 3개가 `deployed`, dev는 Application 3개가 Synced·Healthy이다.
- istio-cni Pod가 노드마다 1개(control-plane 포함), istiod가 dev 2개(다른 노드)·Local 1개 Running이다.
- `Wrote CNI config`가 노드 수만큼 나온다. `-l`은 기본 10줄만 보여 주므로 `--tail=-1`을 붙인다.
- 서비스에 sidecar를 넣기 전이라 기존 Pod는 재시작되지 않는다.

## 제거

Local(Helm 설치):

```sh
helm --kube-context "$CTX" uninstall istiod -n istio-system
helm --kube-context "$CTX" uninstall istio-cni -n istio-system
helm --kube-context "$CTX" uninstall istio-base -n istio-system
```

- dev는 Argo CD에서 Application을 `istiod-dev` → `istio-cni-dev` → `istio-base-dev` 순서로 지운다(리소스까지 삭제되는 방식으로).
- 서비스에 sidecar가 붙어 있으면 먼저 편입을 해제한다.
- base 차트의 CRD 15개는 `helm.sh/resource-policy: keep`이라 남는다. 완전히 지울 때만 `kubectl --context "$CTX" get crd -o name | grep istio.io`로 확인 후 삭제한다.

## 버전 올리기

차트 버전과 이미지 태그를 바꿀 때는 Kyverno 이미지 허용 목록(`deploy/platform/base/kyverno-policies/restrict-image-registries.yaml`)의 `proxyv2` 태그를 같은 PR에서 바꾼다. 허용 목록은 `peakorder`에만 적용되므로 sidecar 이미지(`proxyv2`)만 들어 있다(#713). 롤링하는 동안 옛 태그와 새 태그의 `proxyv2`가 함께 뜨므로, 두 태그를 허용 목록에 잠깐 같이 두고 롤아웃이 끝난 뒤 옛 태그를 빼는 PR을 따로 올린다. Local에서 먼저 확인한다.
