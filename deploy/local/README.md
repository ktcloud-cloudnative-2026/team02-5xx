# Peak Order Local Environment

## 공통 환경 구성

| 항목 | 구성 |
| --- | --- |
| Container Runtime | Docker |
| kind | v0.33.0 |
| Kubernetes | v1.37.0 |
| kubectl | v1.37.2 권장 |
| Architecture | AMD64 / ARM64 |
| Control Plane | 1대 |
| Worker | 2대 |
| Cluster | peakorder-local |
| Context | kind-peakorder-local |
| Pod CIDR | 10.244.0.0/16 |
| Service CIDR | 10.96.0.0/12 |
| CNI | Calico v3.33.0 |
| API Server | 127.0.0.1:16443 |
| Envoy Gateway | v1.9.3 |
| MetalLB | v0.16.1 (L2) |
| Host Access | localhost:8080 (port-forward) |
| Storage Provisioner | Local Path Provisioner v0.0.37 |
| StorageClass | local-path (default) |
| PostgreSQL | 16.16-alpine (외부 Docker 컨테이너) |
| RabbitMQ | 4.3.7-management |
| Metrics Server | v0.9.1 (기본) |
| kube-prometheus-stack | 93.2.2 (선택) |
| Loki / Alloy | 21.3.1 / 1.15.0 (선택) |
| Kyverno | 차트 3.10.0 / v1.20.0 (선택) |
| Falco | 차트 9.2.2 / 0.45.2, falco-rules:5.2.0 (선택) |
| Istio | 1.31.5, istiod·istio-cni (선택) |

## 시스템 요구사항

| 항목 | 기본 환경 권장 최소 | 전체 관측성 포함 권장 |
| --- | --- | --- |
| Host RAM | 16GB | 32GB |
| Virtual CPU | 4 vCPU | 4 vCPU 이상 (개발·빌드 병행 시 8 vCPU 권장) |
| Virtual RAM | 8GB | 12GB 이상 |
| Swap | 2GB | 2GB |
| 실제 디스크 여유 | 50GB | 80GB 이상 |

기본 환경은 클러스터, 네트워크, PostgreSQL, RabbitMQ, 애플리케이션 7개 및 Metrics Server를 포함한다.
Windows Docker Desktop WSL2 / AMD64에서 기본 환경 8GB와 전체 관측성 환경 12GB를 검증했다.
8GB에서 전체 관측성을 설치하면 메모리 압박이 발생할 수 있으므로 필요한 구성만 선택 설치한다.
가상화 CPU·RAM은 실제 구동과 측정을 근거로 한 권장 기준이며, 절대 최소 사양이나 최대 처리량을 의미하지 않는다.
Host RAM, 디스크, 개발·빌드 병행 시의 CPU 권장값은 개발 및 데이터 증가 여유를 고려한 계획 기준이다.
Istio, Tempo, Kyverno, Falco 및 워크로드 이중화의 추가 요구량은 해당 담당자가 설치 전후 실측하여 갱신한다.
Kyverno는 admission controller 2개를 포함한 컨트롤러 5개 합계 실사용 CPU 약 21~28m, 메모리 약 510Mi(요청량 CPU 500m, 메모리 768Mi)다(#618 이중화 기준, 2026-12-14 Windows x86_64 실측). 이중화 전(admission 1개, #570)은 실사용 CPU 약 16~70m(설치 직후가 높음)·메모리 약 190~210Mi, 요청량 CPU 400m·메모리 320Mi였다. 요청량이 448Mi 늘었으므로 다른 확장 기능과 함께 설치할 때는 노드별 남은 메모리와 Pending 여부를 확인한다.
Istio는 설치 직후(서비스 편입 전) istiod 1개 실사용 CPU 약 14m·메모리 약 42Mi, istio-cni 노드당 약 1m·13Mi(요청량 합계 CPU 250m, 메모리 448Mi)다(#586, Windows x86_64 실측). 서비스 편입 후 sidecar 증가분은 편입 단계에서 갱신한다.
ARM64 및 macOS Lima 실제 구축은 미검증이다.

### Linux 커널 사전 점검 — inotify

WSL2 및 Linux VM에서 심화 인프라를 추가하기 전에 inotify 한도를 확인한다.
[#510 사전 검증](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/510#issuecomment-7508389715)에서는 WSL 기반 3노드 kind의 Istio CNI 설치 중 `too many open files` 오류가 발생했으며 다음 값으로 해결했다. 기본 kind의 필수 최소 사양이 아니라 사전 점검 권장값이다.

| 설정 | 권장값 |
| --- | ---: |
| `fs.inotify.max_user_instances` | 512 이상 |
| `fs.inotify.max_user_watches` | 524288 이상 |

Docker Engine이 실행되는 Linux 환경에서 확인한다.

```bash
sysctl fs.inotify.max_user_instances fs.inotify.max_user_watches
```

권장값보다 낮은 항목만 상향한다. 기존의 더 높은 값은 유지한다.

```bash
if [ "$(sysctl -n fs.inotify.max_user_instances)" -lt 512 ]; then
    sudo sysctl -w fs.inotify.max_user_instances=512
fi
if [ "$(sysctl -n fs.inotify.max_user_watches)" -lt 524288 ]; then
    sudo sysctl -w fs.inotify.max_user_watches=524288
fi
```

영구 적용은 systemd 기반 Linux에서 `sudoedit /etc/sysctl.d/99-peakorder-local.conf`로 설정 파일을 작성한다. 상향이 필요한 항목만 기록하고 기존 설정과 충돌하지 않는지 확인한다. 두 항목 모두 상향이 필요한 경우의 예시:

```ini
fs.inotify.max_user_instances=512
fs.inotify.max_user_watches=524288
```

```bash
sudo sysctl -p /etc/sysctl.d/99-peakorder-local.conf
```

- Linux: Docker Engine이 실행되는 호스트에 적용한다.
- macOS Lima: macOS 호스트가 아닌 Docker Engine이 실행되는 Linux VM에 적용한다.
- Windows WSL2: Docker Engine이 사용하는 Linux 커널을 대상으로 한다. systemd 기반 사용자 배포판에서는 해당 배포판 시작 시 sysctl 설정이 로드된다. Docker Desktop 사용 시 사용자 배포판 설정이 실제 Docker Engine 환경에 반영되는지 별도로 확인한다. Docker Desktop 내부 배포판의 파일 변경을 영구 적용 방법으로 가정하지 않는다.

VM 또는 WSL 재시작 후 같은 `sysctl` 명령으로 실제 값을 확인한다. Docker Desktop 사용 시 PowerShell에서 다음 명령으로도 확인할 수 있다(해당 배포판 및 kind 노드가 존재하는 경우).

```powershell
wsl -d docker-desktop -u root -- sysctl fs.inotify.max_user_instances fs.inotify.max_user_watches
docker exec peakorder-local-worker sysctl fs.inotify.max_user_instances fs.inotify.max_user_watches
```

재시작 후 설정이 유지되지 않으면 해당 VM/WSL의 설정 로드 방식을 확인한다. 실행 중인 클러스터를 재시작할 필요는 없다. Istio 설치는 별도 이슈 #510의 범위다.

## 공통 설정 파일

- `kind-config.yaml`: 클러스터 구성 및 노드 이미지 버전 정의
- `verification.md`: 구축 검증 및 리소스 측정 기록
- `calico-installation.yaml`: Calico 공통 네트워크 설정
- `metallb-pool.example.yaml`: 개인 환경별 LoadBalancer IP Pool 설정 양식
- `local-path-config.yaml`: Local Path Provisioner 공통 설정
- `postgresql-service.yaml`: 외부 PostgreSQL 연결용 Kubernetes Service
- `postgresql-endpointslice.example.yaml`: 개인별 PostgreSQL IP 연결 설정 양식
- `postgresql-init.sql`: Local 전용 DB 및 사용자 초기화 SQL
- `../platform/local/rabbitmq/kustomization.yaml`: RabbitMQ Local 배포 진입점
- `apps/kustomization.yaml`: 전체 애플리케이션 Local 배포 진입점
- `../components/jwt-local/kustomization.yaml`: Local JWT 설정
- `../platform/local/metrics-server/kustomization.yaml`: 기본 Metrics Server 배포 진입점
- `../platform/local/monitoring/values.yaml`: Local 관측성 Helm 추가 설정
- `../platform/istio/istiod-values.yaml`, `../platform/istio/cni-values.yaml`: Istio 공통 Helm 설정
- `../platform/local/istio/istiod-values.yaml`: Istio Local Helm 추가 설정

## 클러스터 생성 및 삭제

저장소 루트에서 실행한다.

### 생성

```sh
kind create cluster --config deploy/local/kind-config.yaml
```

### 삭제

```sh
kind delete cluster --name peakorder-local
```

클러스터 삭제 시 노드 내부의 데이터와 리소스도 삭제된다.

### 재구축 및 데이터 보존

- kind 삭제 시 Kubernetes Secret 및 노드 내부 PVC 데이터(RabbitMQ, Prometheus, Loki 등)가 삭제된다.
- 외부 PostgreSQL 컨테이너와 Named Volume은 별도로 보존할 수 있다.
- 재생성 후 본 문서의 네트워크, 스토리지, DB 연결, Secret, 애플리케이션, 관측성 절차를 순서대로 적용한다.
- PostgreSQL IP를 재확인하고 EndpointSlice를 갱신한다. 기존 DB에는 초기화 SQL 및 Seed를 반복 실행하지 않는다.
- 기존 DB 비밀번호와 일치하는 Secret을 재생성한다. JWT 키 재생성 후에는 다시 로그인한다.
- 신규 DB 초기화는 기존 데이터 보존 재구축과 구분한다. 데이터 삭제 전 대상과 백업 여부를 확인한다.

### API Server 포트 충돌 대응

API Server는 127.0.0.1:16443으로 고정한다. Windows에서 동적 할당 포트가 TCP 제외 범위에 포함되어 호스트 접근에 실패한 사례가 있다.
클러스터 생성 전 포트 사용 여부 및 제외 범위를 확인한다.

```powershell
netsh interface ipv4 show excludedportrange protocol=tcp
Get-NetTCPConnection -LocalPort 16443 -ErrorAction SilentlyContinue
```

충돌 시 개인용 kind 설정 복사본에서 사용 가능한 포트를 지정한다. OS 제외 범위를 임의로 삭제하지 않는다.
기존 클러스터에는 설정 파일 변경만으로 적용되지 않으므로 데이터 보존 범위를 확인한 후 재생성 여부를 결정한다.

## 네트워크 인프라 구성

### Calico

```sh
kubectl --context kind-peakorder-local apply --server-side -f https://raw.githubusercontent.com/projectcalico/calico/v3.33.0/manifests/v1_crd_projectcalico_org.yaml
kubectl --context kind-peakorder-local apply --server-side -f https://raw.githubusercontent.com/projectcalico/calico/v3.33.0/manifests/tigera-operator.yaml
kubectl --context kind-peakorder-local -n tigera-operator rollout status deployment/tigera-operator --timeout=180s
kubectl --context kind-peakorder-local apply --server-side -f deploy/local/calico-installation.yaml
kubectl --context kind-peakorder-local wait --for=condition=Ready nodes --all --timeout=300s
kubectl --context kind-peakorder-local -n kube-system rollout status deployment/coredns --timeout=180s
kubectl --context kind-peakorder-local get tigerastatus
```
TigeraStatus의 모든 항목이 Available=True, Degraded=False인지 확인한다.
Calico IPAM, VXLAN Always, Iptables, BGP Enabled,
Control Plane Replicas 2를 사용한다. MTU는 자동 감지한다.

### Envoy Gateway 및 MetalLB

```sh
kubectl --context kind-peakorder-local apply --server-side -f https://github.com/envoyproxy/gateway/releases/download/v1.9.3/install.yaml
kubectl --context kind-peakorder-local apply --server-side -f https://raw.githubusercontent.com/metallb/metallb/v0.16.1/config/manifests/metallb-native.yaml
kubectl --context kind-peakorder-local -n envoy-gateway-system rollout status deployment/envoy-gateway --timeout=300s
kubectl --context kind-peakorder-local -n metallb-system rollout status deployment/controller --timeout=300s
kubectl --context kind-peakorder-local -n metallb-system rollout status daemonset/speaker --timeout=300s
```

### LoadBalancer IP Pool

```sh
docker network inspect kind
```

`metallb-pool.example.yaml`을 참고하여 개인 Docker 네트워크의
IPv4 대역에 맞는 IP Pool을 구성한다.

- Gateway 및 기존 컨테이너 IP와 중복되지 않아야 한다.
- Docker IPAM에서 별도로 예약된 범위는 아니므로 충돌 여부를 확인한다.
- 개인별 IP Pool 변경값은 공통 설정 파일에 커밋하지 않는다.

개인 IP Pool 파일은 저장소 외부에 작성하고 다음 명령으로 적용한다.
`PATH_TO_POOL_FILE`은 실제 파일 경로로 변경한다.

```sh
kubectl --context kind-peakorder-local apply -f PATH_TO_POOL_FILE
```
### 공통 네트워크 리소스

```sh
kubectl --context kind-peakorder-local apply -f deploy/platform/namespaces.yaml
kubectl --context kind-peakorder-local apply -k deploy/platform/base/network-policies
kubectl --context kind-peakorder-local apply -f deploy/platform/gateway.yaml
kubectl --context kind-peakorder-local -n envoy-gateway-system wait --for=condition=Programmed gateway/peakorder-gateway --timeout=300s
```

### 호스트 접근

```sh
kubectl --context kind-peakorder-local -n envoy-gateway-system get svc -l gateway.envoyproxy.io/owning-gateway-name=peakorder-gateway
```

생성된 Envoy Proxy의 LoadBalancer Service 이름을 확인한다.

```sh
kubectl --context kind-peakorder-local -n envoy-gateway-system port-forward svc/<SERVICE_NAME> 8080:80 --address 127.0.0.1
```

호스트에서는 localhost:8080을 통해 접근한다.
실제 HTTP 응답은 애플리케이션 및 HTTPRoute 배포 이후 확인할 수 있다.

## 스토리지 및 데이터 인프라 구성

클러스터 및 네트워크 인프라 구축이 완료된 상태에서 진행한다.
모든 명령은 저장소 루트에서 실행한다.

### Local Path Provisioner

기존 kind 기본 Provisioner를 v0.0.37로 교체한다.
교체 전 기존 PV 및 PVC가 없는지 반드시 확인한다.

```sh
kubectl --context kind-peakorder-local get pv
kubectl --context kind-peakorder-local get pvc -A
kubectl --context kind-peakorder-local get storageclass
```

기존 PV 또는 PVC가 존재하면 교체를 중단한다.

```sh
kubectl --context kind-peakorder-local -n local-path-storage scale deployment/local-path-provisioner --replicas=0
kubectl --context kind-peakorder-local -n local-path-storage wait --for=delete pod -l app=local-path-provisioner --timeout=120s
kubectl --context kind-peakorder-local apply -f https://raw.githubusercontent.com/rancher/local-path-provisioner/v0.0.37/deploy/local-path-storage.yaml
kubectl --context kind-peakorder-local -n local-path-storage rollout status deployment/local-path-provisioner --timeout=300s
kubectl --context kind-peakorder-local delete storageclass standard
kubectl --context kind-peakorder-local annotate storageclass local-path storageclass.kubernetes.io/is-default-class=true --overwrite
kubectl --context kind-peakorder-local apply -f deploy/local/local-path-config.yaml
kubectl --context kind-peakorder-local -n local-path-storage rollout restart deployment/local-path-provisioner
kubectl --context kind-peakorder-local -n local-path-storage rollout status deployment/local-path-provisioner --timeout=180s
kubectl --context kind-peakorder-local get storageclass
```

| 항목 | 구성 |
| --- | --- |
| Provisioner | rancher/local-path-provisioner:v0.0.37 |
| Helper Image | busybox:1.37.0 |
| StorageClass | local-path (default) |
| ReclaimPolicy | Delete |
| VolumeBindingMode | WaitForFirstConsumer |
| Node Storage Path | /opt/local-path-provisioner |

Local Path는 노드 종속 스토리지이며 Pod 재생성 시 데이터를
유지할 수 있지만 노드 장애에 대한 스토리지 이중화를 제공하지 않는다.

### PostgreSQL

기존 Dev·Prod 환경과 동일하게 Kubernetes 외부에 PostgreSQL을 구성한다.
Local에서는 별도의 Docker 컨테이너와 Named Volume을 사용한다.

| 항목 | 구성 |
| --- | --- |
| Image | postgres:16.16-alpine |
| Container | peakorder-local-postgres |
| Network | kind |
| Volume | peakorder-local-postgres-data |
| Data Path | /var/lib/postgresql/data |
| Port | 5432 |
| Kubernetes Service | postgresql |
| Host Port Publishing | 사용하지 않음 |

기존 컨테이너 및 볼륨 존재 여부를 먼저 확인한다.

```sh
docker ps -a --filter name=peakorder-local-postgres
docker volume ls --filter name=peakorder-local-postgres-data
docker pull postgres:16.16-alpine
docker volume create peakorder-local-postgres-data
```

신규 환경에서만 초기화한다. 기존 데이터 볼륨은 삭제하지 않는다.

#### 컨테이너 생성 — Windows PowerShell

```powershell
$securePassword = Read-Host "PostgreSQL 관리자 비밀번호" -AsSecureString
$env:POSTGRES_PASSWORD = [System.Net.NetworkCredential]::new("", $securePassword).Password

try {
    docker run -d --name peakorder-local-postgres `
        --network kind `
        --mount source=peakorder-local-postgres-data,target=/var/lib/postgresql/data `
        --env POSTGRES_PASSWORD `
        postgres:16.16-alpine
} finally {
    Remove-Item Env:POSTGRES_PASSWORD
    $securePassword.Dispose()
    Remove-Variable securePassword
}
```

#### 컨테이너 생성 — macOS / Linux Bash

```bash
read -r -s -p "PostgreSQL 관리자 비밀번호: " POSTGRES_PASSWORD
echo
export POSTGRES_PASSWORD

docker run -d --name peakorder-local-postgres \
    --network kind \
    --mount source=peakorder-local-postgres-data,target=/var/lib/postgresql/data \
    --env POSTGRES_PASSWORD \
    postgres:16.16-alpine

unset POSTGRES_PASSWORD
```

관리자 비밀번호는 개인별로 설정한다.
Docker 컨테이너 검사 권한이 있는 사용자는 환경변수를 확인할 수 있으므로
전체 docker inspect 결과를 공유하지 않는다.

#### PostgreSQL 상태 확인

```sh
docker exec peakorder-local-postgres pg_isready -h 127.0.0.1 -U postgres -d postgres
docker exec peakorder-local-postgres psql -U postgres -d postgres -c "SHOW server_version;"
```

#### 서비스별 DB 및 사용자 초기화

| 서비스 | DB | 사용자 |
| --- | --- | --- |
| Auth | auth_local | auth_local_user |
| Menu | menu_local | menu_local_user |
| Inventory | inventory_local | inventory_local_user |
| Order | order_local | order_local_user |
| Payment | payment_local | payment_local_user |
| Cooking | cooking_local | cooking_local_user |

다음 초기화 SQL은 신규 PostgreSQL에서 한 번만 실행한다.
이미 DB와 사용자가 존재하는 환경에서는 실행하지 않는다.

Windows PowerShell:

```powershell
Get-Content deploy/local/postgresql-init.sql -Raw |
    docker exec -i peakorder-local-postgres psql -U postgres -d postgres -v ON_ERROR_STOP=1
```

macOS / Linux Bash:

```bash
docker exec -i peakorder-local-postgres psql -U postgres -d postgres -v ON_ERROR_STOP=1 < deploy/local/postgresql-init.sql
```

서비스별 사용자를 해당 DB의 Owner로 지정하고 다른 서비스 DB에 대한
접속 권한 및 기본 DB의 PUBLIC 접속 권한을 제한한다.

서비스별 비밀번호는 psql 대화형 터미널에서 설정한다.

```sh
docker exec -it peakorder-local-postgres psql -U postgres -d postgres
```

```sql
\password auth_local_user
\password menu_local_user
\password inventory_local_user
\password order_local_user
\password payment_local_user
\password cooking_local_user
\q
```

비밀번호는 SCRAM-SHA-256 방식으로 관리하며 Git, 문서 및 채팅에
실제 인증 정보를 기록하지 않는다.

Flyway 마이그레이션 및 초기 업무 데이터 적용은 애플리케이션 배포 단계에서 진행한다.

#### Kubernetes 연결

PostgreSQL 컨테이너의 IP를 확인한다.

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' peakorder-local-postgres
kubectl --context kind-peakorder-local apply -f deploy/local/postgresql-service.yaml
```

postgresql-endpointslice.example.yaml의 예시 IP를 실제 PostgreSQL
컨테이너 IP로 변경하여 적용한다.

Windows PowerShell:

```powershell
$dbIp = docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' peakorder-local-postgres

(Get-Content deploy/local/postgresql-endpointslice.example.yaml -Raw).Replace("192.0.2.1", $dbIp) |
    kubectl --context kind-peakorder-local apply -f -
```

macOS / Linux Bash:

```bash
DB_IP=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' peakorder-local-postgres)

sed "s/192\.0\.2\.1/${DB_IP}/g" deploy/local/postgresql-endpointslice.example.yaml |
    kubectl --context kind-peakorder-local apply -f -
```

위 명령은 PostgreSQL 컨테이너가 kind 네트워크에만 연결된 구성을 기준으로 한다.

```sh
kubectl --context kind-peakorder-local -n peakorder get svc postgresql
kubectl --context kind-peakorder-local -n peakorder get endpointslice postgresql-external -o wide
```

애플리케이션은 postgresql:5432를 통해 접근한다.
PostgreSQL 컨테이너 IP가 변경되면 EndpointSlice를 갱신해야 한다.

### Local Secret

기존 애플리케이션의 Secret 이름 및 Key 규약을 유지한다.

| Secret | URL Key | Username Key | Password Key |
| --- | --- | --- | --- |
| auth-service-db | DB_URL | DB_USER | DB_PASSWORD |
| menu-service-db | MENU_DB_URL | MENU_DB_USERNAME | MENU_DB_PASSWORD |
| inventory-service-db | DB_URL | DB_USER | DB_PASSWORD |
| order-service-db | DB_URL | DB_USER | DB_PASSWORD |
| payment-service-db | DB_URL | DB_USER | DB_PASSWORD |
| cooking-service-db | DB_URL | DB_USER | DB_PASSWORD |

JDBC URL 형식:

    jdbc:postgresql://postgresql:5432/서비스_local

DB 비밀번호는 PostgreSQL에서 설정한 비밀번호와 동일해야 한다.
기존 Secret이 존재하면 덮어쓰지 않고 내용을 확인한다.

```sh
kubectl --context kind-peakorder-local -n peakorder get secrets
```

#### DB 및 RabbitMQ Secret 생성 — Windows PowerShell

```powershell
foreach ($service in @("auth", "menu", "inventory", "order", "payment", "cooking", "rabbitmq")) {
    $securePassword = Read-Host "$service 비밀번호" -AsSecureString

    try {
        $password = [System.Net.NetworkCredential]::new("", $securePassword).Password

        if ($service -eq "rabbitmq") {
            $name = "rabbitmq-secret"
            $app = "rabbitmq"
            $data = @{
                username = "peakorder_local"
                password = $password
            }
        } else {
            $name = "${service}-service-db"
            $app = "${service}-service"
            $url = "jdbc:postgresql://postgresql:5432/${service}_local"
            $user = "${service}_local_user"

            if ($service -eq "menu") {
                $data = @{
                    MENU_DB_URL = $url
                    MENU_DB_USERNAME = $user
                    MENU_DB_PASSWORD = $password
                }
            } else {
                $data = @{
                    DB_URL = $url
                    DB_USER = $user
                    DB_PASSWORD = $password
                }
            }
        }

        $encoded = @{}
        foreach ($key in $data.Keys) {
            $encoded[$key] = [Convert]::ToBase64String(
                [System.Text.Encoding]::UTF8.GetBytes($data[$key])
            )
        }

        @{
            apiVersion = "v1"
            kind = "Secret"
            metadata = @{
                name = $name
                namespace = "peakorder"
                labels = @{
                    app = $app
                    team = "team02"
                }
            }
            type = "Opaque"
            data = $encoded
        } | ConvertTo-Json -Depth 5 -Compress |
            kubectl --context kind-peakorder-local create -f -

        if ($LASTEXITCODE -ne 0) {
            throw "$name 생성 실패"
        }
    } finally {
        $securePassword.Dispose()
        Remove-Variable password, securePassword, data, encoded -ErrorAction SilentlyContinue
    }
}
```

#### DB 및 RabbitMQ Secret 생성 — macOS / Linux Bash

아래 명령은 Bash에서 실행한다.

```bash
for service in auth menu inventory order payment cooking; do
    read -r -s -p "${service} DB 비밀번호: " DBPW
    echo

    if [ "$service" = "menu" ]; then
        URL_KEY=MENU_DB_URL
        USER_KEY=MENU_DB_USERNAME
        PASSWORD_KEY=MENU_DB_PASSWORD
    else
        URL_KEY=DB_URL
        USER_KEY=DB_USER
        PASSWORD_KEY=DB_PASSWORD
    fi

    kubectl --context kind-peakorder-local -n peakorder create secret generic "${service}-service-db" \
        --from-literal="${URL_KEY}=jdbc:postgresql://postgresql:5432/${service}_local" \
        --from-literal="${USER_KEY}=${service}_local_user" \
        --from-file="${PASSWORD_KEY}"=<(printf '%s' "$DBPW")

    result=$?
    unset DBPW

    if [ "$result" -ne 0 ]; then
        break
    fi

    kubectl --context kind-peakorder-local -n peakorder label secret "${service}-service-db" app="${service}-service" team=team02
done
```

RabbitMQ Secret:

```bash
read -r -s -p "RabbitMQ Local 비밀번호: " RABBITPW
echo

kubectl --context kind-peakorder-local -n peakorder create secret generic rabbitmq-secret \
    --from-literal=username=peakorder_local \
    --from-file=password=<(printf '%s' "$RABBITPW")

unset RABBITPW

kubectl --context kind-peakorder-local -n peakorder label secret rabbitmq-secret app=rabbitmq team=team02
```

RabbitMQ 비밀번호는 별도의 Local 전용 비밀번호를 사용한다.

Secret 생성 결과를 확인한다.

```sh
kubectl --context kind-peakorder-local -n peakorder get secrets -l team=team02
```

Secret의 실제 값은 출력하거나 공유하지 않는다.
Base64 인코딩은 암호화가 아니다.

### RabbitMQ

기존 공통 Base를 재사용하며 Local 전용 Kustomize 진입점을 적용한다.

```sh
kubectl kustomize deploy/platform/local/rabbitmq
kubectl --context kind-peakorder-local apply --dry-run=server -k deploy/platform/local/rabbitmq
kubectl --context kind-peakorder-local apply -k deploy/platform/local/rabbitmq
kubectl --context kind-peakorder-local -n peakorder rollout status statefulset/rabbitmq --timeout=300s
kubectl --context kind-peakorder-local -n peakorder get statefulset,pod,svc,pvc -l app=rabbitmq
```

| 항목 | 구성 |
| --- | --- |
| Image | rabbitmq:4.3.7-management |
| Workload | StatefulSet |
| Replicas | 1 |
| CPU Request / Limit | 100m / 500m |
| Memory Request / Limit | 256Mi / 512Mi |
| PVC | 2Gi / ReadWriteOnce |
| StorageClass | local-path |
| AMQP | 5672 |
| Management | 15672 |
| Prometheus | 15692 |
| Secret | rabbitmq-secret |

RabbitMQ의 PVC는 기본 StorageClass를 사용한다.
Redis는 현재 서비스 구성에서 사용하지 않으므로 설치하지 않는다.

### 데이터 유지 및 초기화 범위

| 작업 | PostgreSQL 데이터 | RabbitMQ 데이터 |
| --- | --- | --- |
| 애플리케이션 Pod 재생성 | 유지 | 유지 |
| PostgreSQL 컨테이너 재시작 | 유지 | 영향 없음 |
| RabbitMQ Pod 재생성 | 영향 없음 | 유지 |
| RabbitMQ PVC 삭제 | 영향 없음 | 삭제 |
| kind 클러스터 삭제 | Docker Volume 유지 시 보존 | 삭제 |
| PostgreSQL Docker Volume 삭제 | 삭제 | 영향 없음 |

kind 클러스터를 재생성하면 Kubernetes Secret, Service, EndpointSlice
등의 클러스터 리소스도 다시 구성해야 한다.

PostgreSQL 컨테이너의 kind 네트워크 연결 상태와 IP를 확인하고
필요하면 다시 연결한 후 EndpointSlice를 갱신한다.

Local PostgreSQL 및 RabbitMQ는 단일 인스턴스 구성으로,
데이터베이스 및 메시지 브로커 이중화를 제공하지 않는다.

## 애플리케이션 배포

클러스터, 네트워크 및 데이터 인프라 구성 완료 후 저장소 루트에서 진행한다. `kubectl --context kind-peakorder-local get nodes`로 대상 클러스터와 3개 노드의 Ready 상태를 확인한다.

### 구성

| 항목 | 설정 |
| --- | --- |
| 애플리케이션 | Auth, Menu, Inventory, Order, Payment, Cooking, Web Frontend |
| 통합 진입점 | `deploy/local/apps` |
| 서비스별 Overlay | `deploy/apps/<서비스>/overlays/local` |
| JWT Component | `deploy/components/jwt-local` |
| 초기 Replica / HPA | 각 1개 / 미사용 |
| 백엔드 Request / Limit | 100m·384Mi / 1 CPU·768Mi |
| Frontend Request / Limit | 25m·32Mi / 250m·128Mi |
| HikariCP 최대 / 최소 유휴 | 4 / 1 |
| JWT Issuer / Allowed Origin | `http://localhost:8080` |
| JWT Audience | `peakorder-api-local` |
| JWT Key ID | `peakorder-local-key` |

기존 Base를 재사용하고 Local의 불필요한 Replica 고정은 피한다. Local 이미지 태그는 Dev와 같은 기준으로 CI 이미지 태그 자동 갱신 PR에서 관리한다(#638). 개인 환경 반영은 아래 스크립트를 원하는 시점에 직접 실행한다.

### 이미지 준비

비공개 GHCR 접근이 필요한 경우 `read:packages` 권한의 토큰을 `docker login ghcr.io`의 대화형 비밀번호 입력으로 제공한다. 토큰을 명령 인자 또는 Git에 기록하지 않는다.

```sh
kubectl kustomize deploy/local/apps
```

렌더링된 Deployment의 이미지 7개를 확인한다. 실제 이미지 전체 이름과 태그를 `IMAGE`에 대입하여 아키텍처 확인, pull 및 kind 로드를 수행한다.

```sh
docker buildx imagetools inspect IMAGE
docker pull IMAGE
kind load docker-image IMAGE --name peakorder-local
```

각 명령 성공 후 다음 명령을 실행한다. Windows에서 kind가 PATH에 없다면 설치된 kind.exe의 실제 경로를 사용한다. #499 당시 GHCR 이미지 7개는 AMD64 단일 아키텍처였으며 ARM64 미지원 이미지는 아래 로컬 빌드로 대체한다. AMD64 에뮬레이션은 기본 방식으로 삼지 않는다.

### 로컬 이미지 빌드 및 반영

기존 CI의 Java/React Dockerfile 및 컨텍스트 준비 함수를 재사용한다. Node.js, Git, Docker가 필요하다. 컨텍스트는 Git 추적 파일로 구성되므로 새 소스는 먼저 Git 추적 대상으로 등록한다. 실제 Secret·개인 환경 파일을 추적 대상으로 등록하지 않는다.

PowerShell 예시(서비스명과 고유 이미지 태그를 변경하여 재사용):

```powershell
$service = 'web-frontend' # 백엔드 예: menu-service
$image = "peakorder/${service}:local-dev-01"
$context = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
$dockerfile = 'java.Dockerfile'
if ($service -eq 'web-frontend') { $dockerfile = 'react.Dockerfile' }
try {
    New-Item -ItemType Directory -Path $context | Out-Null
    node --input-type=module -e "import {prepareContext,executeCommand} from './.github/ci/image-ci.mjs'; import {realpathSync} from 'node:fs'; const [s,c]=process.argv.slice(1); prepareContext(realpathSync(process.cwd()),{path:'services/'+s,kind:s==='web-frontend'?'node':'java'},c,executeCommand)" $service $context
    if ($LASTEXITCODE -ne 0) { throw 'Context preparation failed' }
    docker build -f ".github/ci/docker/$dockerfile" -t $image $context
    if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
    docker image inspect $image --format '{{.Os}}/{{.Architecture}}'
    if ($LASTEXITCODE -ne 0) { throw 'Inspect failed' }
    kind load docker-image $image --name peakorder-local
    if ($LASTEXITCODE -ne 0) { throw 'Load failed' }
} finally {
    if (Test-Path $context) { Remove-Item -LiteralPath $context -Recurse -Force }
}
```

Bash 예시(Linux, WSL, macOS Lima에서 Docker CLI 연결 환경):

```bash
(
    set -e
    service=web-frontend
    image="peakorder/${service}:local-dev-01"
    context=$(mktemp -d)
    trap 'rm -rf "$context"' EXIT
    dockerfile=java.Dockerfile
    if [ "$service" = web-frontend ]; then dockerfile=react.Dockerfile; fi
    node --input-type=module -e "import {prepareContext,executeCommand} from './.github/ci/image-ci.mjs'; import {realpathSync} from 'node:fs'; const [s,c]=process.argv.slice(1); prepareContext(realpathSync(process.cwd()),{path:'services/'+s,kind:s==='web-frontend'?'node':'java'},c,executeCommand)" "$service" "$context"
    docker build -f ".github/ci/docker/$dockerfile" -t "$image" "$context"
    docker image inspect "$image" --format '{{.Os}}/{{.Architecture}}'
    kind load docker-image "$image" --name peakorder-local
)
```

CI의 `prepareContext`는 공통 `.dockerignore`와 Frontend용 `ci-nginx.conf`를 추가한다. 출력된 이미지 아키텍처가 kind 노드와 일치하는지 확인한다. 위 함수 호출 방식은 현재 CI 소스 기반 가이드이며 #499 실제 검증은 동일한 컨텍스트 규칙의 수동 복사를 사용했다(최초 Java 빌드는 서비스 디렉터리를 직접 사용).

실행 중인 Deployment에 개발 이미지를 반영하는 예시:

```sh
kubectl --context kind-peakorder-local -n peakorder set image deployment/web-frontend web-frontend=peakorder/web-frontend:local-dev-01
kubectl --context kind-peakorder-local -n peakorder rollout status deployment/web-frontend --timeout=180s
```

빌드마다 새 태그를 사용하고 실제 HTTP 응답을 확인한다. Gateway Endpoint 반영에 지연이 있을 수 있으므로 롤아웃 직후 일시적 오류는 재조회한다. 기존 이미지 복원은 아래 통합 Overlay 적용으로 수행한다(지원 아키텍처 확인 필요).

ARM64 신규 환경 등에서 미지원 GHCR 이미지를 대체할 경우 `deploy/local/.local-image-overrides/kustomization.yaml`에 개인용 이미지 Override를 구성한다. 예시는 Frontend 한 개이며, 미지원 이미지 모두를 실제 빌드한 태그로 지정한다. GHCR 이미지 이름은 각 Local Overlay의 `images.name`을 기준으로 한다. 개인용 설정은 커밋하지 않는다.

```yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - ../apps
images:
  - name: ghcr.io/ktcloud-cloudnative-2026/team02-5xx/web-frontend
    newName: peakorder/web-frontend
    newTag: local-dev-01
```

```sh
kubectl kustomize deploy/local/.local-image-overrides
kubectl --context kind-peakorder-local apply --dry-run=server -k deploy/local/.local-image-overrides
kubectl --context kind-peakorder-local apply -k deploy/local/.local-image-overrides
```

렌더링에서 모든 미지원 이미지가 대체됐는지 확인한다. ARM64 실환경 및 개인 Override 절차는 미검증 상태다.

### Auth 전용 Secret

DB 6개 및 RabbitMQ Secret 외에 Auth Secret 2개가 필요하다. 기존 Secret이 있는 환경에서는 덮어쓰지 않는다. Local 전용 RSA 2048비트 키를 임시 디렉터리에 생성한다. Windows는 OpenSSL이 PATH에 없을 경우 Git for Windows의 `usr/bin/openssl.exe`를 사용할 수 있다.

PowerShell:

```powershell
$openssl = (Get-Command openssl -ErrorAction SilentlyContinue).Source
if (!$openssl) {
    $openssl = Join-Path (Split-Path (Split-Path (Get-Command git).Source)) 'usr/bin/openssl.exe'
}
if (!(Test-Path $openssl)) { throw 'OpenSSL not found' }
$keyDir = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
try {
    New-Item -ItemType Directory -Path $keyDir | Out-Null
    & $openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$keyDir/private-key.pem"
    if ($LASTEXITCODE -ne 0) { throw 'Key generation failed' }
    & $openssl pkey -in "$keyDir/private-key.pem" -check -noout
    if ($LASTEXITCODE -ne 0) { throw 'Key validation failed' }
    & $openssl pkey -in "$keyDir/private-key.pem" -pubout -out "$keyDir/public-key.pem"
    if ($LASTEXITCODE -ne 0) { throw 'Public key extraction failed' }
    kubectl --context kind-peakorder-local -n peakorder create secret generic auth-service-jwt `
        --from-file="private-key.pem=$keyDir/private-key.pem" `
        --from-file="public-key.pem=$keyDir/public-key.pem"
    if ($LASTEXITCODE -ne 0) { throw 'JWT Secret creation failed' }
} finally {
    if (Test-Path $keyDir) { Remove-Item -LiteralPath $keyDir -Recurse -Force }
}
```

Bash:

```bash
(
    set -e
    umask 077
    key_dir=$(mktemp -d)
    trap 'rm -rf "$key_dir"' EXIT
    openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$key_dir/private-key.pem"
    openssl pkey -in "$key_dir/private-key.pem" -check -noout
    openssl pkey -in "$key_dir/private-key.pem" -pubout -out "$key_dir/public-key.pem"
    kubectl --context kind-peakorder-local -n peakorder create secret generic auth-service-jwt \
        --from-file="private-key.pem=$key_dir/private-key.pem" \
        --from-file="public-key.pem=$key_dir/public-key.pem"
)
```

Runtime Secret 및 라벨(공통):

```sh
kubectl --context kind-peakorder-local -n peakorder create secret generic auth-service-runtime --from-literal=issuer=http://localhost:8080 --from-literal=audience=peakorder-api-local --from-literal=key-id=peakorder-local-key --from-literal=allowed-origins=http://localhost:8080
kubectl --context kind-peakorder-local -n peakorder label secret auth-service-jwt auth-service-runtime app=auth-service team=team02
kubectl --context kind-peakorder-local -n peakorder get secrets
```

Issuer·Audience는 JWT Component와 일치해야 한다. 필요한 Secret 9개 및 각 생성 성공을 확인한다. 실제 키·비밀번호·토큰은 Git에 저장하거나 출력하지 않는다.

### 배포 및 초기 데이터

```sh
kubectl kustomize deploy/local/apps
kubectl --context kind-peakorder-local apply --dry-run=server -k deploy/local/apps
kubectl --context kind-peakorder-local apply -k deploy/local/apps
kubectl --context kind-peakorder-local -n peakorder get deployments
kubectl --context kind-peakorder-local -n peakorder get pods -o wide
```

각 명령 성공 후 다음 명령을 실행한다. ARM64 Override 사용 시 진입점을 개인용 Kustomization으로 대체한다. 7개 Deployment가 1/1 Available인지 확인하고 백엔드 로그의 DB 연결 및 Flyway 마이그레이션 성공을 확인한다.

Flyway 완료 후 비어 있는 Local DB에 Menu, Inventory 순으로 Seed를 한 번만 적용한다. 기존 데이터가 있으면 실행하지 않는다.

```sh
docker cp services/menu-service/scripts/local/seed-menu-local.sql peakorder-local-postgres:/tmp/seed-menu-local.sql
docker exec peakorder-local-postgres psql -X -U menu_local_user -d menu_local -v ON_ERROR_STOP=1 -f /tmp/seed-menu-local.sql
docker exec peakorder-local-postgres rm -f /tmp/seed-menu-local.sql
docker cp services/inventory-service/scripts/local/seed-inventory-local.sql peakorder-local-postgres:/tmp/seed-inventory-local.sql
docker exec peakorder-local-postgres psql -X -U inventory_local_user -d inventory_local -v ON_ERROR_STOP=1 -f /tmp/seed-inventory-local.sql
docker exec peakorder-local-postgres rm -f /tmp/seed-inventory-local.sql
```

초기 기준은 카테고리 4개, 메뉴 12개, 옵션 20개, 판매 중/중지/숨김 8/2/2, 재고 10개(품절 1개, 저재고 2개로 품절 포함)이다. 재고 Seed는 Menu Seed의 메뉴 ID에 의존한다.

### 기본 연동 및 유지보수

호스트 접근 절차로 포트포워딩을 시작하고 `http://localhost:8080`에서 회원가입·로그인한다. 약관은 TERMS, PRIVACY 모두 `demo-v1`이다. Local 전용 이메일과 비밀번호로 고객과 별도 관리자 계정을 생성한다. 관리자 계정은 Local Auth DB에서 역할만 변경한다.

```sh
docker exec -it peakorder-local-postgres psql -X -U auth_local_user -d auth_local
```

```sql
UPDATE users
SET role = 'STORE_ADMIN', updated_at = CURRENT_TIMESTAMP
WHERE email = 'local-admin@example.com'
  AND role = 'CUSTOMER'
  AND current_database() = 'auth_local'
RETURNING id, email, role, status;
```

이메일은 본인이 생성한 Local 관리자 계정으로 바꾼다. `UPDATE 1`을 확인한 후 재로그인한다. 고객 계정은 CUSTOMER로 유지한다. `\q`로 psql을 종료한다.

기본 검증은 Frontend·공개 조회·JWKS 200, 보호 API 비인증 401, 고객의 관리자 접근 403, 관리자의 관리자 접근 200 및 정상 주문 한 건의 결제·재고 차감·조리 완료다. 검증 후 포트포워딩을 종료하고 테스트 인증 변수를 제거한다.

Windows Docker Desktop 호스트에서는 MetalLB IP 직접 접근이 제한될 수 있다. 공통 호스트 접근은 포트포워딩으로 유지하고 실제 MetalLB 동작은 kind 노드 내부에서 확인한다.

```sh
docker exec peakorder-local-worker curl -fsS http://LOADBALANCER_IP/
```

`LOADBALANCER_IP`는 실제 Gateway IP로 바꾼다. 환경 재개 시 Docker, 노드, PostgreSQL 컨테이너, RabbitMQ 및 Deployment 상태를 확인한다. PostgreSQL IP 변경 시 EndpointSlice를 갱신한다. 코드나 공통 배포 설정 변경 후에는 변경 내용을 확인하고 적절한 Local Overlay를 재적용한다. 기존 DB에 초기화 SQL 또는 Seed를 반복 적용하지 않는다.

## 기존 Local 환경 업데이트 (#638)

Node.js 24, Git, Docker, kind, kubectl을 PATH에 준비하고 저장소 루트에서 실행한다. Windows PowerShell과 macOS에서 같은 `update.mjs`를 사용한다. 이 스크립트는 이미 구축된 `peakorder-local` 클러스터만 대상으로 하며 재구축·DB 초기화·Seed·강제 동기화를 수행하지 않는다.

### Dev 태그 수동 변경·롤백 시 동기화 원칙

Dev 이미지 태그를 수동으로 바꾸거나 이전 이미지로 롤백할 때도 같은 PR에서 해당 서비스의 `overlays/dev/kustomization.yaml`과 `overlays/local/kustomization.yaml`의 `newTag`를 동일하게 변경한다. Local의 환경별 patches·components는 유지하고, Base·Prod 및 개인 `.local-image-overrides`는 이 동기화 대상에 포함하지 않는다. 되돌리기 PR도 두 태그가 함께 복원되는지 확인한다.

자동 태그 PR은 기존 Dev 태그 이후 서비스 소스·공통 Dockerfile 변경 및 이번 실행의 이미지 게시 성공 여부로 대상을 선정한다. 수동 변경이나 태그만의 롤백으로 생긴 불일치를 자동으로 복구한다고 가정하지 않는다. 게시되지 않은 이미지로 태그를 변경하지 않으며, Git의 태그 변경이 개인 kind에 즉시 적용되는 것은 아니다. 팀원이 새 계획을 검토하고 업데이트 스크립트를 실행하는 시점에 반영한다. 이미지 롤백은 DB 마이그레이션 되돌리기를 의미하지 않으므로, 마이그레이션 이후 이전 앱 이미지의 호환성은 별도로 확인한다.

### 최신 Git 확인과 계획

일반 모드는 **미커밋·미추적 변경이 없는 main**을 요구한다. `origin/main`을 fetch해 HEAD와 비교하고, 뒤처졌으면 중단한다. 최신화가 필요할 때만 다음 명령을 명시한다. fast-forward가 가능한 경우에만 Git을 갱신하고 종료하므로 같은 명령을 다시 실행한다. 분기된 이력은 직접 정리하며 자동 stash·reset·rebase·브랜치 전환은 하지 않는다. 무시된 개인 파일과 충돌하는 fast-forward도 거부한다.

```sh
node deploy/local/update.mjs --update-git --plan
```

현재 Context는 사용자가 직접 확인·전환한다. 스크립트는 Context 이름, kind 클러스터 존재, API 서버의 Local 포트, kind/Kubernetes 노드 목록·Ready 상태·아키텍처를 모두 확인한다. 다른 Context에 있으면 자동 전환하지 않고 중단한다. 모든 kubectl 명령에 Local Context를 명시한다.

```sh
kubectl --context kind-peakorder-local config current-context
kubectl --context kind-peakorder-local config use-context kind-peakorder-local
node deploy/local/update.mjs --plan
```

계획 모드는 Kustomize 렌더링과 Kubernetes 서버 측 dry-run을 수행한다. 리소스는 저장하지 않는다. 변경되는 리소스·필드 경로, 준비할 이미지, 수동 검토 경로 및 **64자리 계획 해시**를 출력한다. 실제 설정 값이나 Secret은 출력하지 않는다. 라이브 리소스와 서버가 기본값·기존 개인 필드를 반영한 dry-run 결과를 비교하므로 실행 상태·resourceVersion만 달라진 경우 재배포하지 않는다.

### 확인한 계획 적용

계획을 검토한 뒤 출력된 해시를 대입한다. 적용 직전 계획을 다시 계산하며 Git/구성/개인 Overlay/라이브 구성/클러스터가 달라졌으면 이전 승인으로 적용하지 않는다. `--update-git`을 이 단계에 추가할 필요는 없다.

```sh
node deploy/local/update.mjs --apply --approve OUTPUT_PLAN_HASH
```

자동 처리 범위는 앱 7개의 Local Kustomize 결과와 `deploy/platform/base/network-policies`, `deploy/platform/gateway.yaml`이다. 변경된 이미지가 팀 GHCR 이미지이면 노드 플랫폼으로 pull하고 아키텍처를 검사해 kind에 로드한다. 개인 이미지는 Docker에 이미 빌드되어 있어야 하며 pull하지 않고 검사·로드한다. 이미지 이름이 그대로면 다시 다운로드하지 않는다. **모든 이미지 준비가 성공한 뒤** 변경된 공통/앱 부속 리소스를 적용하고, 변경된 Deployment만 서비스 등록 순서로 하나씩 적용해 각각 최대 300초 `rollout status`를 확인한다. 관리 대상 ConfigMap 변경은 그 ConfigMap을 참조하는 앱의 템플릿 해시에 반영한다.

이미지별 준비 순번과 다운로드·아키텍처 확인·kind 로드·준비 완료를 표시한다. 적용 중에는 리소스 순번과 Deployment 배포 순번, 기동 대기(최대 300초) 및 기동 확인 완료를 표시한다. 실패한 단계에는 완료 메시지를 출력하지 않으며 다음 배포로 진행하지 않는다.

변경이 없는 재실행에서는 이미지 pull/load, 실제 apply, rollout 명령을 실행하지 않는다. 이미지 준비·API 검증·적용·기동 확인 중 실패하면 후속 작업을 중단한다. 이미 성공한 리소스는 자동 되돌리지 않으며, 원인을 해결하고 새 계획으로 재실행하면 라이브 상태를 기준으로 남은 변경만 처리한다. 정상 기동 확인은 Deployment 롤아웃 범위이며, HTTP 응답·DB 연결·Flyway·주문 연동은 위의 기존 검증 절차로 별도 확인한다. 새 앱 버전의 정상 기동 과정에서 실행되는 Flyway 마이그레이션은 애플리케이션의 기존 동작을 따른다.

### 개인 설정·선택 설치 보존

- 기존 `deploy/local/.local-image-overrides/kustomization.yaml`이 있으면 자동으로 앱 진입점으로 선택한다. `--overlay deploy/local/.local-image-overrides`로 명시해도 된다. 개인 패치는 이 디렉터리의 Kustomize에 유지하며, 이 경로와 갱신 기록은 Git에서 무시한다. 라이브에만 `set image`로 반영한 개인 이미지를 GHCR로 덮어쓰는 경우는 중단하므로 먼저 개인 Overlay에 기록한다. 빌드마다 고유 태그를 사용한다.
- Secret, DB/초기화 SQL, PVC/PV, EndpointSlice, MetalLB 풀, 개인 IP 파일은 적용 대상에 포함하지 않는다. 앱 Service의 기존 외부 IP와 Gateway의 기존 주소도 유지한다. 개인 환경 변수·리소스 패치는 개인 Overlay에 선언한다. 개인 파일의 내용을 수정하지 않는다.
- RabbitMQ, Metrics Server, CNI, Gateway 컨트롤러, 관측성, Kyverno, Istio 및 후속 선택 구성(Falco 등)은 설치·삭제·업그레이드하지 않는다. 관련 공통 플랫폼/Local 파일의 변경 경로는 별도로 출력하므로 해당 README의 기존 설치 버전·절차를 확인하고 필요할 때 직접 반영한다. 선택하지 않은 구성은 새로 설치하지 않는다.
- 이전 기록에 있던 리소스가 새 Kustomize 결과에서 빠져도 삭제하지 않는다. 라이브에 남아 있으면 수동 삭제 검토 목록으로 계속 표시한다. `prune`, `delete`, PVC/Secret 수정 및 플랫폼 버전 변경 명령은 실행하지 않는다.

첫 정상 실행 이후 `deploy/local/.update-state.json`에 클러스터 UID, 검토한 Git 커밋, 리소스 식별자 및 플랫폼 파일 해시만 기록한다. Secret·매니페스트 본문·개인 IP 값은 기록하지 않는다. 이 파일은 **플랫폼 설치 버전 증명**이 아니라 마지막에 검토한 Git 파일 기준이다. 최초 실행에는 이전 변경/삭제 기준이 없다는 안내를 표시한다. 클러스터 UID가 달라지면 기존 기록을 자동 초기화하지 않는다. `.update.lock`으로 동시 적용을 막으며, 강제 종료 후 잠금이 남았다면 다른 갱신 프로세스가 없는지 확인한 뒤 잠금 파일만 직접 정리한다.

### 미커밋 Worktree 시험 및 검증

현재 #638 Worktree처럼 미커밋 변경·작업 브랜치·main과 차이가 있는 상태에서는 `--worktree-test`를 명시한다. fetch로 원격 기준은 확인하지만 Git 파일/브랜치를 통합하지 않고 **현재 작업 파일**을 렌더링한다. 이 모드는 `--update-git`과 함께 사용할 수 없다. 기본은 계획만 확인하며, 시험 구성의 실제 Local 적용도 사용자가 계획을 확인한 뒤 직접 실행한다.

```sh
node --test deploy/local/update.test.mjs
node deploy/local/update.mjs --worktree-test --plan
node deploy/local/update.mjs --worktree-test --apply --approve OUTPUT_PLAN_HASH
node deploy/local/update.mjs --worktree-test --plan
```

마지막 계획에서 변경 0개를 확인한 뒤 그 새 해시로 재실행하면 실제 apply/rollout 없이 종료해야 한다. 개인 Override를 쓰면 모든 명령에서 같은 진입점을 유지한다.

자체 테스트는 외부 명령을 대체한 임시 저장소/클러스터 모델로 변경 감지, Context 차단, 이미지 준비 실패, 순차 적용·중단, 개인 설정 보존, 삭제/플랫폼 변경 안내 및 변경 없는 재실행을 검증한다. 자체 테스트는 실제 클러스터를 수정하지 않는다. Windows AMD64 kind의 2026-12-11 실제 동기화 및 변경 없는 재실행 결과는 [검증 기록](verification.md#8-local-환경-지속적-동기화-638)에 기록한다. macOS 실환경 실행과 이번 동기화 후 HTTP 직접 호출은 미검증이며, 자체 테스트와 실환경 결과를 구분한다.

## 관측성 구성

Metrics Server는 기본 구성으로 유지하고, 메트릭·대시보드(monitoring)와 로그(loki + alloy)는 필요에 따라 선택 설치한다. Helm으로 Local 클러스터에 직접 설치하며 Dev의 공통 values를 재사용한다. Grafana는 Local values로 CPU Limit 1000m, Memory Request 512Mi, Memory Limit 1Gi를 지정한다. Dev·Prod와 공통 Base는 변경하지 않는다.

### Metrics Server (기본)

```sh
kubectl --context kind-peakorder-local apply -k deploy/platform/local/metrics-server
kubectl --context kind-peakorder-local -n kube-system rollout status deployment/metrics-server --timeout=180s
kubectl --context kind-peakorder-local wait --for=condition=Available apiservice/v1beta1.metrics.k8s.io --timeout=180s
kubectl --context kind-peakorder-local top nodes
kubectl --context kind-peakorder-local -n peakorder top pods
```

Base의 Metrics Server v0.9.1을 재사용한다. 선택 관측성 구성 제거 시에도 Metrics Server는 유지한다.

### Helm 및 공통 준비

Helm v4.3.1로 검증했다. Helm 설치 및 버전 확인 후 필요한 차트 저장소를 등록한다. 명령은 저장소 루트에서 실행한다.

```sh
helm version
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo add grafana-community https://grafana-community.github.io/helm-charts
helm repo add grafana https://grafana.github.io/helm-charts
helm repo update
kubectl --context kind-peakorder-local create namespace monitoring
```

이미 등록된 저장소와 namespace는 재사용한다. `monitoring` namespace는 두 선택 구성에서 공유한다.

### Prometheus 및 Grafana (선택)

`grafana-admin` Secret이 없을 때만 Local 전용 비밀번호로 생성한다. 기존 Secret은 재사용한다. 비밀번호는 명령 인수, Git, 로그에 남기지 않는다.

Windows PowerShell:

```powershell
$pw = Read-Host 'Grafana Local password' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($pw)
try {
    $data = @{
        'admin-user' = 'YWRtaW4='
        'admin-password' = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)))
    }
    @{
        apiVersion = 'v1'
        kind = 'Secret'
        metadata = @{ name = 'grafana-admin'; namespace = 'monitoring' }
        type = 'Opaque'
        data = $data
    } | ConvertTo-Json -Depth 5 -Compress | kubectl --context kind-peakorder-local create -f -
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $pw.Dispose()
    Remove-Variable data,pw,ptr -ErrorAction SilentlyContinue
}
```

macOS/Linux Bash:

```bash
read -rsp 'Grafana Local password: ' GF_PW; echo
kubectl --context kind-peakorder-local -n monitoring create secret generic grafana-admin --from-literal=admin-user=admin --from-file=admin-password=<(printf '%s' "$GF_PW")
unset GF_PW
```

```sh
kubectl --context kind-peakorder-local -n monitoring get secret grafana-admin
helm upgrade --install monitoring prometheus-community/kube-prometheus-stack --kube-context kind-peakorder-local --namespace monitoring --version 93.2.2 -f deploy/platform/monitoring/values.yaml -f deploy/platform/local/monitoring/values.yaml --wait --timeout 8m
kubectl --context kind-peakorder-local -n monitoring get pods,pvc
```

Prometheus는 7일/8GB 보관 제한, 10Gi PVC를 사용한다. Alertmanager와 기본 대시보드도 포함한다. Grafana는 영구 저장소를 사용하지 않으므로 사용자 설정은 Pod 교체 시 사라질 수 있다. Loki가 없으면 Grafana의 Loki 데이터 소스는 조회할 수 없다.

### Loki 및 Alloy (선택)

Loki 설치 성공 후 Alloy를 설치한다. 로그 수집만 필요한 경우 monitoring 릴리스 없이도 설치할 수 있다.

```sh
helm upgrade --install loki grafana-community/loki --kube-context kind-peakorder-local --namespace monitoring --version 21.3.1 -f deploy/platform/logging/loki-values.yaml --wait --timeout 8m
helm upgrade --install alloy grafana/alloy --kube-context kind-peakorder-local --namespace monitoring --version 1.15.0 -f deploy/platform/logging/alloy-values.yaml --wait --timeout 8m
kubectl --context kind-peakorder-local -n monitoring get pods,pvc
```

Loki는 단일 바이너리, 72시간 보관, 5Gi PVC를 사용한다. Alloy는 Worker별 DaemonSet으로 `peakorder` namespace의 Pod 로그를 수집한다. 추적 구성(Tempo 등)은 후속 이슈에서 독립적으로 추가한다.

### 접근 및 확인

각 포트포워딩 명령은 별도 터미널에서 실행한다. 외부 HTTPRoute는 추가하지 않는다.

```sh
kubectl --context kind-peakorder-local -n monitoring port-forward --address 127.0.0.1 svc/monitoring-kube-prometheus-prometheus 9090:9090
kubectl --context kind-peakorder-local -n monitoring port-forward --address 127.0.0.1 svc/monitoring-grafana 3000:80
kubectl --context kind-peakorder-local -n monitoring port-forward --address 127.0.0.1 svc/loki 3100:3100
```

설치한 구성에 해당하는 명령만 실행한다. Prometheus `http://127.0.0.1:9090/targets`에서 대상 상태를 확인한다. Grafana `http://127.0.0.1:3000`에 Local 관리자 계정으로 로그인하고 Explore에서 조회한다.

| 데이터 소스 | 쿼리 | 확인 항목 |
| --- | --- | --- |
| Prometheus | `up{namespace="peakorder"}` | 백엔드 6개 및 RabbitMQ 7/7 UP |
| Prometheus | `sum by (job) (rate(http_server_requests_seconds_count{namespace="peakorder"}[5m]))` | HTTP 요청률 |
| Loki | `{namespace="peakorder"}` | 최근 Pod 로그 |
| Loki | `sum by (app) (count_over_time({namespace="peakorder"}[15m]))` | 앱별 로그 집계 |

Loki 단독 설치 시 `http://127.0.0.1:3100/ready` 및 Loki HTTP API로 확인할 수 있다. Grafana 응답 지연 시 `/api/health`, Pod 이벤트, 재시작, 메모리 및 CPU Throttling을 확인한다. 관측성 설치 전후와 서비스 사용 중 `docker stats --no-stream`, `docker system df`, `kubectl --context kind-peakorder-local top nodes` 및 Pod 상태를 비교한다. 시스템 요구사항과 실측 결과는 본 문서 및 `verification.md`의 #501 기록을 참고한다. Grafana OOMKilled가 발생하면 본체의 메모리 제한과 사용량을 확인한다. 512Mi 제한에서 발생한 조회 중 종료는 Local Memory Limit 1Gi로 상향하여 정상 조회를 확인했다.

검증 완료 후 사용한 포트포워딩을 Ctrl+C로 종료하고 임시 터미널을 닫는다. 클러스터 및 설치된 관측성 구성은 유지한다.

### 선택 제거 및 재설치

해당 포트포워딩을 종료한 후 제거할 릴리스만 선택한다. Loki를 제거할 때는 Alloy를 먼저 제거한다.

```sh
helm uninstall alloy --kube-context kind-peakorder-local -n monitoring --wait --timeout 3m
helm uninstall loki --kube-context kind-peakorder-local -n monitoring --wait --timeout 3m
helm uninstall monitoring --kube-context kind-peakorder-local -n monitoring --wait --timeout 3m
```

모두 제거할 필요는 없다. namespace, `grafana-admin`, CRD 및 보존된 PVC는 삭제하지 않는다. PVC 상태와 기본 앱 동작을 확인하고 위 설치 명령으로 필요한 릴리스를 복구한다. 보관된 데이터가 필요하지 않을 때도 PVC 삭제는 별도로 판단한다.

```sh
kubectl --context kind-peakorder-local -n monitoring get pods,pvc
kubectl --context kind-peakorder-local -n peakorder get pods
kubectl --context kind-peakorder-local top nodes
```

## 사용자 RBAC 역할 (선택)

조회(`team02:viewers`)·장애 시험(`team02:operators`) 역할을 Local에서 확인한다(#579). 역할과 인증서 발급 절차는 [docs/advanced/rbac.md](../../docs/advanced/rbac.md)를 참고한다.

```sh
kubectl --context kind-peakorder-local apply -k deploy/platform/local/rbac
kubectl --context kind-peakorder-local auth can-i list secrets -n peakorder --as=test --as-group=team02:viewers
kubectl --context kind-peakorder-local auth can-i delete pods -n peakorder --as=test --as-group=team02:operators
```

첫 번째는 `no`, 두 번째는 `yes`가 나와야 한다. 제거는 `delete -k`로 한다.

## 배포 정책 구성 — Kyverno (선택)

이미지 허용 목록·`latest` 금지·팀 GHCR 서명 검증 정책을 Local에서 검증한다(#570). Dev와 같은 공통 values(`deploy/platform/kyverno/values.yaml`)와 정책 base(`deploy/platform/base/kyverno-policies`)를 쓴다. 정책은 Dev와 같이 Deny라 위반 이미지는 배포가 거부된다. Kyverno가 응답하지 못하면 `peakorder` Pod·Deployment·StatefulSet 생성·수정도 거부된다(webhook 실패 정책 Fail, #703). 풀어야 할 때는 kyverno.md의 비상 해제를 따른다. admission controller 2개를 서로 다른 worker에 띄우므로 worker 2대가 필요하다(팀 `kind-config.yaml` 기준). 운영·전환 내용은 [docs/advanced/kyverno.md](../../docs/advanced/kyverno.md)를 참고한다.

```sh
helm repo add kyverno https://kyverno.github.io/kyverno/
helm repo update kyverno
helm upgrade --install kyverno kyverno/kyverno --kube-context kind-peakorder-local --namespace kyverno --create-namespace --version 3.10.0 -f deploy/platform/kyverno/values.yaml --wait --timeout 8m
kubectl --context kind-peakorder-local -n kyverno get pods
kubectl --context kind-peakorder-local apply -k deploy/platform/local/kyverno-policies
kubectl --context kind-peakorder-local get validatingpolicies,imagevalidatingpolicies
```

정책 3개가 READY=true인지 확인한다. 위반 리소스를 적용하면 `admission webhook ... denied the request: Policy ... failed`로 거부된다. 이미 실행 중인 리소스의 결과는 PolicyReport에 쌓인다.

```sh
kubectl --context kind-peakorder-local -n peakorder get policyreports -o custom-columns='KIND:.scope.kind,NAME:.scope.name,PASS:.summary.pass,FAIL:.summary.fail'
```

#543 이전에 게시된 팀 이미지는 서명이 없어 거부된다. Local 이미지 태그를 최신 main 기준([기존 Local 환경 업데이트](#기존-local-환경-업데이트-638))으로 맞춘 뒤 설치한다. 서명 정책은 팀 GHCR 이미지가 있는 Pod만 평가하므로 RabbitMQ와 직접 빌드 이미지(`peakorder/<서비스>`)는 결과에 나오지 않는다. Local overlay는 직접 빌드 이미지를 허용 목록에 추가한다.

정책을 바꾼 뒤에는 이전 결과가 PolicyReport에 남을 수 있다. 판정이 의심되면 해당 리소스의 PolicyReport를 지우고 리소스를 다시 적용해 새로 생성한다.

제거할 때는 정책을 먼저 지운다.

```sh
kubectl --context kind-peakorder-local delete -k deploy/platform/local/kyverno-policies
helm uninstall kyverno --kube-context kind-peakorder-local -n kyverno --wait --timeout 3m
```

`helm uninstall` 후에도 차트가 보존하도록 지정한 CRD 5개와 `kyverno` namespace(ConfigMap, 인증서 Secret)가 남는다. 다시 설치할 예정이면 그대로 둔다. 완전히 지울 때만 다음을 실행한다.

```sh
kubectl --context kind-peakorder-local delete namespace kyverno
kubectl --context kind-peakorder-local delete crd cleanuppolicies.kyverno.io clustercleanuppolicies.kyverno.io clusterpolicies.kyverno.io policies.kyverno.io policyexceptions.kyverno.io
```

## 런타임 보안 — Falco (선택, #575)

공통 구성은 `deploy/platform/base/falco/`, Local 진입점은 `deploy/platform/local/falco/`다(#506, PR #584). `values.yaml`을 원본으로 공식 차트 9.2.2의 렌더 결과를 `chart.yaml`에 Git 고정하고, 공통 라벨·최소 접근 패치를 Kustomize로 적용한다. Namespace 정의는 `deploy/platform/namespaces.yaml` 한 곳에서 관리하며 Falco 진입점에는 포함하지 않는다. Dev·Prod 진입점과 Application은 아직 추가하지 않았다.

### 설정과 권한

- `falco` Namespace에만 PSA enforce `privileged`, audit/warn `restricted`(v1.37)를 지정한다. `peakorder`의 Restricted 설정은 유지한다. Falco Pod의 hostPath·추가 capability 등에 대한 restricted 경고는 예상되며 예외 범위는 관련 담당자 리뷰 대상이다.
- Linux Worker별 DaemonSet이며 Control Plane·구형 master 라벨을 모두 제외한다. `tolerations: []`는 차트 렌더에서 필드가 생략된다. 실제 DaemonSet Pod에는 Kubernetes가 기본 toleration을 추가할 수 있다.
- Modern eBPF와 `leastPrivileged`를 켠다. `drop: ALL` 후 `BPF`·`PERFMON`(eBPF 수집), `SYS_RESOURCE`(자원 한도), `SYS_PTRACE`(프로세스 정보)만 허용한다. privileged 컨테이너·SYS_ADMIN·hostPID·hostNetwork는 사용하지 않는다. 차트가 생성하는 AppArmor unconfined 주석은 유지하므로 호스트 보안 모듈 호환성은 적용 후 확인한다.
- hostPath는 `/proc`(프로세스 상태), `/etc`(호스트 사용자 정보), `/sys/kernel`(커널 tracing 접근), `/run/containerd`(CRI 메타데이터)만 읽기 전용으로 남긴다. 차트의 미사용 `/boot`·`/lib/modules`·`/usr` 볼륨은 후처리에서 삭제한다. 소켓 디렉터리를 마운트하여 Runtime 재시작 시 소켓 교체를 따라간다. 읽기 전용 마운트도 소켓 API 호출 권한까지 제한하지는 않는다.
- CRI 엔진의 `/run/containerd/containerd.sock`만 사용한다. Docker·Podman·다른 CRI 소켓 및 k8s-metacollector는 끈다. Pod/namespace/container 식별은 Runtime 라벨을 사용하므로 Kubernetes API RBAC를 만들지 않고 서비스 계정 토큰 자동 마운트도 끈다. ServiceAccount는 Pod 실행 ID로만 남긴다.
- `falcoctl:0.14.3` init container가 `falco-rules:5.2.0` 및 container plugin `0.7.6`을 설치한다. artifact follow는 끄고 Stable 원본, #686 출력 재정의, #652 사용자 규칙 순으로 읽는다. JSON stdout은 켜고 syslog는 끈다. 사용자 규칙은 render.ps1이 단일 원본에서 주입한다. 초기 설치에는 이미지 저장소·OCI artifact·공식 index 접근이 필요하다.
- 합의한 `falco.rule_matching: all`을 유지한다. 첫 일치 규칙에서 중단하지 않고 같은 이벤트에 일치하는 다른 규칙도 평가한다([공식 설정](https://github.com/falcosecurity/falco/blob/0.45.2/falco.yaml#L669-L690)). [PR #584](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/584)의 2026-12-11 실제 검증에서 실행 설정 all, Worker 2/2 Ready·재시작 0, 15:44:24/16:10:13 KST TTY Notice 탐지·대상 식별을 확인했다. 다중 규칙 동시 출력의 상세 시험은 #652, 동일 부하 성능·drop 비교는 후속 범위다. 같은 이벤트의 다중 규칙 매칭과 kind 공유 커널 중복은 구분한다.
- 기본 센서 렌더에서는 Falcosidekick, 자동 대응, 차트의 ServiceMonitor·Grafana dashboard를 끈다. 8765 포트는 Pod health probe와 #662 Prometheus 지표가 공유한다. 별도 Service 없이 Local PodMonitor로 수집한다. Local 로그 수집은 [기존 Alloy·Loki 경로](../platform/logging/README.md)를 사용한다. #652에서 수집 설정과 Grafana·Dev·Prod 구성은 변경하지 않는다.
- 자원은 차트 기본값(Pod당 request 100m/512Mi, limit 1000m/1024Mi)을 유지한다. Worker 2대의 본체 request 합계는 200m/1Gi이며 실측한 최소 요구량이 아니다. 설치 전후 CPU·RAM·재시작·이벤트 drop을 확인한다.

### 사용자 정의 탐지 규칙 (#652)

사용자 규칙 원본은 `deploy/platform/base/falco/rules/peakorder-rules.yaml`이다. `render.ps1`이 이 파일과 생성한 `stable-output-overrides.yaml`을 Helm `--set-file`로 `falco-rules` ConfigMap에 넣는다. `/etc/falco/falco_rules.yaml`의 Stable 25개는 Worker 전체에서 기존 조건과 심각도를 유지한다. `/etc/falco/rules.d/`의 출력 재정의 25개는 기존 이름에만 적용한다. 뒤이어 읽는 사용자 규칙 17개는 `po_scope`(`container and k8s.ns.name=peakorder`)로 제한한다. 유효 규칙은 42개이며 Incubating 전체는 설치하지 않는다.

**출력 정책(#686)** — Stable의 탐지 조건에 필요한 명령 인자는 평가에 계속 사용한다. 출력 템플릿에서 현재·부모 명령줄, 전체 프로세스·syscall 인자와 argv[0] 별칭을 빼고 PID·PPID와 실행 경로를 남긴다. 패킷 소켓은 전체 인자 대신 domain을 기록한다. 버전 갱신 시 자동 추가 필드(`append_output.suggested_output`)까지 포함한 JSON `output`과 `output_fields`를 합성 표식으로 재검증한다. 경로·파일명·계정·주소에는 민감정보가 남을 수 있다. 기존 로그는 소급 정제되지 않으며 Loki 열람 권한과 보존 정책은 별도 확인한다.

규칙 원문과 근거는 [Stable 5.2.0](https://github.com/falcosecurity/rules/blob/falco-rules-5.2.0/rules/falco_rules.yaml), 필요한 조건만 참고한 [Incubating](https://github.com/falcosecurity/rules/blob/falco-rules-5.2.0/rules/falco-incubating_rules.yaml), 실제 Falco 0.45.2 `--list/--list-events`다. 12월 14일 Local 재검증에서 커널 반환값 18/18, 탐지와 음성 대조 16/18이 기대와 일치했다. 디렉터리 조건 보완 후 해당 두 호출만 다시 실행해 WARNING 2건과 Loki 수집 2건을 확인했다. 아래 **제안**은 코드에 사용한 검토용 값으로 최종 합의나 변경 후 탐지 성공을 의미하지 않는다. 정상 런타임의 좁은 분류 조건은 아래 한계를 따른다.

| 규칙(공통 PeakOrder 접두어 생략) | 범위·조건 | 심각도 / 근거 |
| --- | --- | --- |
| Non-TTY Shell | execve/execveat 성공, Stable shell_procs, tty=0. container_entrypoint 제한 제거로 실행형 하위 Shell 포함 | NOTICE, 기존 합의 유지 |
| Nested TTY Shell | 성공한 TTY Shell exec 중 not container_entrypoint | NOTICE 제안, Stable Terminal shell과 같은 수준 |
| Sensitive File Opened For Reading | 기존 Stable open_read 및 중요 경로 | WARNING 제안. 일반 파일 조건 유지 |
| Sensitive Directory Opened For Reading | open/openat/openat2 읽기 성공, fd.num≥0, fd.type=directory, fd.name이 /etc/sudoers.d 또는 /etc/pam.d와 정확히 일치하고 아래 runtime 신원 조건 미충족 | WARNING 제안. 프로세스명만으로 예외 처리하지 않음 |
| Runtime Sensitive Directory Open | init 단계 이름 + 실행 파일 + containerd-shim 조상 경로가 모두 일치하며 fd.type=directory, 정확히 /etc/sudoers.d 또는 /etc/pam.d를 read-open | NOTICE 제안. 기록 유지, 파일·하위 경로 읽기를 일괄 제외하지 않음 |
| Sensitive File Access Denied | open/openat/openat2, evt.rawres in (-13,-1), 중요 파일 및 /etc/pam.d·/etc/sudoers.d 루트와 하위 경로 | WARNING, 사전 합의 유지 |
| Sensitive File Opened For Writing | Stable open_write: evt.is_open_write=true, fd.typechar=f, fd.num>=0 | ERROR, 사전 합의 유지. 쓰기 가능 open이지 실제 내용 변경의 증거는 아님 |
| Sensitive Path Removed | unlink/unlinkat/rmdir 성공, 중요 경로 | ERROR 제안, 중요 파일·디렉터리 제거 |
| Sensitive Path Renamed | rename/renameat2는 기존 fs.path 유지. renameat만 evt.abspath.src/dst로 양쪽 dirfd 복원 | ERROR 제안, 이동·덮어쓰기 양쪽 경로 포함 |
| Sensitive File Mode Set | chmod/fchmod/fchmodat 성공, 중요 경로 | ERROR 제안. 동일 mode 재설정도 포함, 이전/새 mode 비교는 아님 |
| Sensitive File Ownership Set | chown/lchown/fchown/fchownat 성공, 중요 경로 | ERROR 제안. 동일 소유자·-1 유지 요청도 포함 가능 |
| UID Change Request | setuid/setreuid/setresuid 및 요청 인자·결과 기록 | NOTICE 제안, 일반 UID 변경·권한 하강·무변경도 감사하며 상승이라고 판정하지 않음 |
| UID Change Denied | setuid/setreuid/setresuid의 EPERM/EACCES. root뿐 아니라 다른 UID 대상의 거부도 포함 | WARNING 제안. 사용자명에 무관한 지원 대안이며 runtime 거부도 제외하지 않음 |
| Capability Change Request | capset 결과, driver event의 호출 후 E/P/I와 thread에 추적된 상태를 구분 | NOTICE 제안. 실제 요청 bit는 고정 driver가 제공하지 않으며 시험 프로그램에서 별도 기록 |
| High Risk Effective Capabilities After Capset | capset 성공 후 effective에 SYS_ADMIN/MODULE/PTRACE, SETUID/GID/PCAP, DAC_OVERRIDE/READ_SEARCH 중 하나 존재 | ERROR 제안, 고위험 **상태** 신호. 이전 집합 대비 bit 증가의 증거는 아님 |
| User Or Mount Namespace Unshare Request | unshare의 CLONE_NEWUSER 또는 CLONE_NEWNS, 성공/실패 결과 기록 | NOTICE 제안, Incubating unshare와 같은 수준. 정상 sandbox일 수도 있음 |
| User Or Mount Namespace Setns Request | setns의 user/mount 또는 nstype=0(자동 판별) | NOTICE 제안. nstype=0은 실제 대상 종류/host 여부를 확정하지 못함 |

**기본 규칙과의 관계:** Stable `Terminal shell in container`는 TTY와 container_entrypoint를 요구하고, `Run shell untrusted`는 protected spawner·부모 및 여러 정상 예외 조건을 둔다. 추가 Shell 규칙은 이 조건으로 빠지는 성공한 Shell exec를 보완한다. Stable `Read sensitive file untrusted`·`Read sensitive file trusted after startup`은 출력만 바꾸고 WARNING을 유지한다. 추가 읽기는 Stable과 중복될 수 있다. UID 호출은 NOTICE로 감사하고 EPERM·EACCES일 때 거부 WARNING도 남긴다. `rule_matching: all`의 다중 매칭과 kind 공유 커널 중복은 구분한다.

**경로·타입·판정 한계:**

- 중요 경로는 Stable sensitive_file_names(`/etc/shadow`, `/etc/sudoers`, `/etc/pam.conf`, `/etc/security/pwquality.conf`)·sensitive_files와 `/etc/sudoers.d/`, `/etc/pam.d/` 하위 경로를 재사용한다. 삭제/rename/mode/owner에는 디렉터리 자체도 포함한다. 단순한 `/etc` 전체 확대는 하지 않는다.
- Falco 0.45.2의 [libs 0.26.1 fs.path 구현](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/sinsp_filtercheck_fspath.cpp)은 성공한 호출에서만 fs.path.*를 제공한다. 접근 거부는 fd.name과 evt.arg.name을 사용한다. 실패한 상대 경로는 cwd/dirfd가 복원되지 않으면 미탐지할 수 있다.
- [고정 fs.path 구현](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/sinsp_filtercheck_fspath.cpp)은 renameat2만 dirfd 특수 처리를 하고 renameat의 상대 경로는 cwd로 복원한다. 따라서 renameat에 한해 [evt.abspath.src/dst 구현](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/sinsp_filtercheck_event.cpp)을 사용한다. 출력의 engine_source/target은 renameat에서 잘못 복원될 수 있으며 이 호출은 dirfd_source/target으로 판단한다. 절대 경로 및 다른 rename 조건은 그대로다. FD 상태 누락, alias·symlink/hardlink·지원 이벤트 밖 호출까지 보장하지 않는다.
- UID raw 인자는 UID 타입이다. [비교 허용 검사](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/filter_compare.cpp)가 UID에 대한 숫자 비교를 거부한다. 기존 실패한 equality를 반복하지 않았으며, 별도 set-membership 경로인 in(0)도 실제 엔진에서 실패했다. evt.rawarg는 transformer도 허용하지 않아 숫자 cast 대안을 지원한다고 주장하지 않는다. evt.arg.* 사용자명 의존 조건과 취약한 evt.args 텍스트 파싱은 사용하지 않는다. raw 요청 숫자는 출력에 보존하며 정확한 root 대상 필터는 후속 JSON 조회에서 구분할 수 있다. 거부 WARNING은 요청 대상 UID와 무관하다.
- UID 감사·거부 규칙의 `observed_uid`는 libs의 추적값이다. `setreuid`·`setresuid`의 EUID 유지 인자 -1은 `raw_euid=4294967295`로 나타나며 libs 0.26.1은 성공 후 이 값을 `user.uid`에도 기록할 수 있다. 실제 UID나 권한 상승으로 판정하지 않는다. TID·PPID·부모/조부모 경로와 `proc.pid.ts`는 상관 분석용이며 누락될 수 있다. 내부 UID 추적 한계와 공통 런타임 예외는 그대로다.
- Stable 5.2.0의 `open_read`는 `fd.typechar='f'`를 요구한다. 일반 파일 읽기에서 중복된 디렉터리 제외 조건을 제거했다. 두 루트의 성공한 디렉터리 읽기 열기는 별도 매크로로 판정한다. [libs 0.26.1 파서](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/parsers.cpp)는 O_DIRECTORY 플래그로 디렉터리 FD를 분류한다. 해당 플래그 없는 접근 전반이나 실제 내용 열람을 보장하지 않는다.
- 공통 runtime init 분류에는 기존 단계 이름, 허용된 runc 실행 경로, containerd-shim-runc-v2 조상 경로가 모두 필요하다. [고정 버전 구현](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/sinsp_filtercheck_thread.cpp)에서 `proc.aexepath[1]`은 부모, `[2]`는 조부모다. 인덱스가 없으면 조건에서 확인 가능한 조상 각각을 비교하고 출력에는 경로를 공백으로 연결한다.
- 12월 14일 RabbitMQ의 Root UID WARNING 6건에서 조상 경로로 보인 값은 `/usr/local/sbin/runc`뿐이다. 당시 shim을 확인할 수 없어 WARNING을 유지했다. 이후 #690에서 도입한 UID 전용 예외도 #709 최종 정책에서 제거했다. 이름이나 경로만으로 예외를 넓히지 않는다. 기존 조건을 충족하는 디렉터리 열기만 NOTICE로 기록한다. UID 변경 거부와 Stable 탐지에는 이 분류를 적용하지 않는다.
- [libs 파서](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/parsers.cpp)는 성공한 UID/capset 호출의 상태를 먼저 갱신한다. observed_uid나 thread.cap_effective는 호출 전 상태가 아니다. [Modern eBPF capset](https://github.com/falcosecurity/libs/blob/0.26.1/driver/modern_bpf/programs/tail_called/events/syscall_dispatched_events/capset.bpf.c)은 사용자 요청 구조체 대신 호출 후 현재 task의 E/P/I를 읽는다. event_post_*는 이 값, tracked_*는 thread 추적 상태다. **실제 요청 bit와 정확한 이전/이후 상승은 이 이벤트만으로 제공되지 않는다.** 시험 프로그램의 요청/전후 기록은 별도 증거이며 고정 엔진 규칙이 요청값을 관측한 것으로 간주하지 않는다.
- user namespace 성공 시 parser가 capability 집합을 갱신하므로 Incubating의 사후 not CAP_SYS_ADMIN 조건을 그대로 복제하면 성공 사례를 놓칠 수 있다. user/mount flag를 명시적으로 제한하고 사후 cap 조건은 쓰지 않았다. CLONE_FILES/CLONE_FS 등만 사용하는 unshare와 명시적 network-only setns는 이 규칙에서 제외한다. 정상 sandbox·권한 하강·같은 namespace 재진입은 여전히 가능하므로 실제 상승/탈출로 판정하지 않는다.
- Shell은 Stable shell_binaries에 있는 이름의 exec를 대상으로 한다. fork-only `( ... )`, eval/source 같은 Shell 내부 동작과 목록 밖 Shell까지 탐지한다고 주장하지 않는다. namespace 메타데이터가 없는 이벤트는 사용자 규칙의 확정 scope에 매칭하지 못하며 기본 규칙/기존 수집의 미식별 중복을 삭제하지 않는다.

모든 이벤트 기록 및 Warning 이상 알림이라는 기존 설계를 유지한다. NOTICE를 알림 대상으로 올리지 않고 Stable 우선순위도 바꾸지 않는다. 신규 제안 심각도·고위험 capability 목록·정상 예외는 관련 담당자 검토 후 확정해야 한다.

**Local 최종 실측 (2026-12-14)**

- 격리된 시험 Pod에서 일반 호출과 이름 변경을 시도한 호출이 모두 `/etc/sudoers.d` 열기에 성공했다. Falco가 각각 WARNING을 기록했고 사용자가 Loki에서 두 이벤트를 확인했다. 두 번째도 `proc.name=po652-probe`로 기록되어 이름 위장 상태의 식별은 확인하지 못했다.
- RabbitMQ의 정상 runtime에서 Root UID WARNING 6건이 관측됐다. 조상 신원 조건은 유지했다. 실제 권한 상승 및 runtime NOTICE 양성은 미검증이다.
- 시험 Pod 2개를 제거했고 기존 애플리케이션 Pod가 유지됐다. 애플리케이션 7/7 Ready, RabbitMQ 정상, Falco 2/2 Ready 및 재시작 0회를 확인했다. [단계별 검증 기록](verification.md#9-falco-사용자-정의-규칙-구현-및-검증-652)에 실측 근거와 한계를 구분했다.

### #686 Local 전환과 복구 기준

**2026-12-15 적용 결과** — [Local 실측 기록](verification.md#686-local-적용-및-운영-실측)에서 두 중요 디렉터리의 접근 거부 WARNING과 stdout·Loki의 합성 인자 표식 미노출을 확인했다. 개선 센서 구성을 유지했다(diff 0, Falco 2/2 Ready, HTTP 출력 꺼짐, Sidekick 0/0). Root UID WARNING은 변경 전후 모두 분당 6건이었다. 아래 절차는 전환을 재현하거나 장애 시 복구할 때 사용한다.

사용자가 Local에서만 진행한다. 기존 설치본과 변경 전 센서 매니페스트가 일치하고 Falco 2/2, HTTP 꺼짐, 지표 켜짐, Sidekick 0 replica, 앱·수집 상태가 정상인지 먼저 확인한다. 불일치하면 진행을 중단한다. 아래 준비 명령은 클러스터를 사용하지 않는다.

```powershell
$backup = Join-Path $env:TEMP ('po686-before-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $backup | Out-Null
git archive --format=tar "--output=$backup/base.tar" ea7e629 deploy/platform/base/falco deploy/platform/local/falco
if ($LASTEXITCODE) { throw '기존 센서 추출 실패' }
tar -xf "$backup/base.tar" -C $backup
if ($LASTEXITCODE) { throw '기존 센서 압축 해제 실패' }
kubectl kustomize "$backup/deploy/platform/local/falco" -o "$backup/pre686-full.yaml"
if ($LASTEXITCODE) { throw '전체 복구본 생성 실패' }
powershell -NoProfile -ExecutionPolicy Bypass -File deploy/platform/base/falco/render.ps1 -Check
if ($LASTEXITCODE) { throw '센서 고정 입력 확인 실패' }
$bundle = powershell -NoProfile -ExecutionPolicy Bypass -File deploy/platform/local/falco-alerts/prepare.ps1 -WorkingTree | Select-Object -Last 1
if ($LASTEXITCODE) { throw '개선 센서 준비 실패' }
```

- 미커밋 후보는 `-WorkingTree`로 검사한다. 센서 변경이 없을 때 기본값은 HEAD이며 #686 이전 리비전에는 재정의 파일이 없으므로 전체 복구본은 위처럼 별도 생성한다. 임시 디렉터리 두 곳을 구분해 보관한다.
- `kind-peakorder-local`에서 변경 내용을 확인한 뒤 **개선본 `$bundle/rollback.yaml`만** 사용한다. `alerts.yaml`과 Sidekick은 적용하지 않는다. 센서 2/2와 로드 오류·재시작·drop, 대표 Shell의 합성 인자 미노출(stdout·Loki), 보호 경로 거부·UID 진단, Grafana 대상 필드와 Prometheus 지표를 대조한다. 동일 조건의 정상 구간에서 반복 WARNING 빈도도 기록한다.
- 성공하면 개선본을 유지한다. 로드 실패·수집 이상 등으로 전환을 되돌려야 할 때만 `$backup/pre686-full.yaml`로 센서 전체를 복구하고 diff·워크로드·수집 상태를 재확인한다. 이전 출력 정책도 복원되므로 민감정보 의심 시 로그 접근을 우선 제한하고 복구 여부를 판단한다.

### Local 빌드 및 적용

저장소 루트에서 일반 kubectl 내장 Kustomize로 빌드한다. 빌드에는 Helm·독립 Kustomize·외부 차트 다운로드·`--enable-helm`이 필요 없다. 출력은 ServiceAccount 1, ConfigMap 3(설정·falcoctl·규칙), DaemonSet 1, 지표 접근 NetworkPolicy 1의 **6개**이며 Namespace는 별도다. 실행 중인 Pod의 이미지·규칙·플러그인 다운로드 요구는 기존과 같다.

```powershell
$manifest = Join-Path $env:TEMP 'peakorder-falco-575.yaml'
kubectl kustomize deploy/platform/local/falco -o $manifest
if ($LASTEXITCODE -ne 0) { throw 'Falco Kustomize 빌드 실패' }
```

아래 클러스터 명령은 사용자가 직접 실행한다. 공통 Namespace 파일 전체를 Falco 전용 설치·삭제 명령으로 적용하거나 삭제하지 않는다. 초기 공통 환경의 Namespace 구성 절차와 별개로 Falco만 설치할 때는 다음처럼 공통 파일에서 `falco` 문서 하나만 추출한다(PowerShell). 정의를 복사해 별도 Namespace 파일로 관리하지 않는다.

```powershell
$namespaceManifest = Join-Path $env:TEMP 'peakorder-falco-namespace-575.yaml'
$documents = (Get-Content -Raw -Encoding utf8 deploy/platform/namespaces.yaml) -split '(?m)^---\s*$'
$falcoNamespace = @($documents | Where-Object { $_ -match '(?m)^  name: falco\s*$' })
if ($falcoNamespace.Count -ne 1) { throw 'Falco Namespace 정의는 정확히 1개여야 한다' }
[System.IO.File]::WriteAllText($namespaceManifest, $falcoNamespace[0], (New-Object System.Text.UTF8Encoding($false)))
kubectl --context kind-peakorder-local apply --dry-run=server -f $namespaceManifest
kubectl --context kind-peakorder-local apply -f $namespaceManifest
kubectl --context kind-peakorder-local apply --dry-run=server -f $manifest
```

기존 임시 Helm release에서 전환하는 경우 먼저 `helm history falco --kube-context kind-peakorder-local -n falco`와 정상 복구 후보 revision의 values·manifest를 저장소 밖에 보관한다. 실패한 UID 규칙이 있는 revision을 재사용하지 않는다. revision 4도 전체 기능이 재검증된 복구 지점은 아니다. 위 dry-run과 렌더 검토 후 **기존 release가 있을 때만** `helm uninstall falco --kube-context kind-peakorder-local -n falco --keep-history --wait --timeout 3m`을 실행하고, 남은 동명 리소스의 소유권을 확인한다. uninstall부터 새 DaemonSet Ready까지 탐지 공백이 생긴다. 2026-12-09 실제 전환·이력 보존 성공 기록은 [verification.md](verification.md)에 있다. 이미 공통 구성을 쓰는 환경은 다시 uninstall하지 않는다.

```powershell
kubectl --context kind-peakorder-local apply -f $manifest
kubectl --context kind-peakorder-local -n falco rollout status daemonset/falco --timeout=5m
kubectl --context kind-peakorder-local -n falco get daemonset,pods -o wide
kubectl --context kind-peakorder-local -n falco logs -l app=falco -c falcoctl-artifact-install --prefix --tail=100
kubectl --context kind-peakorder-local -n falco logs -l app=falco -c falco --prefix --tail=100
kubectl --context kind-peakorder-local -n peakorder get deployments,pods
```

Worker Desired/Ready 2/2·Control Plane 미배치·재시작·규칙 컴파일·Modern eBPF 초기화와 앱 7개·RabbitMQ 상태를 확인한다. 대표 TTY 시험:

```sh
kubectl --context kind-peakorder-local -n peakorder exec -it deployment/web-frontend -- sh -c 'echo falco-575-tty-check'
kubectl --context kind-peakorder-local -n falco logs -l app=falco -c falco --since=2m --prefix --max-log-requests=2
```

`Terminal shell in container` Notice JSON과 실제 Pod/namespace/container 정보를 대조한다. kind 공유 커널의 메타데이터 누락 중복 이벤트는 정상 식별 이벤트와 구분한다. 검증 기록과 순간 자원 실측은 [verification.md](verification.md)를 따른다.

### 고정 렌더 결과 재생성·비교

공식 차트 저장소는 `https://falcosecurity.github.io/charts`, 소스는 [falco-9.2.2](https://github.com/falcosecurity/charts/tree/falco-9.2.2/charts/falco)다. `falco-9.2.2.tgz` 아카이브 SHA256은 `b8a1aa984c3d513ab1639be760e6a07a9eb203d4da77a45a1512d382b6d3687d`다. 렌더 조건은 Helm v4.3.1, releaseName/namespace `falco`, kubeVersion `1.37.0`, `base/falco/values.yaml` 및 `--set-file`로 전달하는 `rules/peakorder-rules.yaml` 및 `rules/stable-output-overrides.yaml`이다. 다른 values·API versions·`--set`은 없다. 아카이브 SHA256은 다운로드한 파일의 동일성을 확인하는 값이며 OCI 규칙·플러그인 서명 검증과 구분한다.

센서 렌더는 GitHub의 고정 Stable 5.2.0 원문을 받아 SHA-256을 확인한다. `render.ps1`은 해당 버전의 한 줄 output 형식에서 활성 규칙별 `override: {output: replace}`만 생성한다. `-Check`는 이 예상 파일 전체를 비교하므로 규칙명 누락·교체, 속성 추가, 템플릿 변경을 거부한다. Stable 갱신 시 values의 refs, 스크립트의 버전·해시, 원문 형식·활성 집합과 출력 필드를 함께 검토한다. 원문 해시 검사는 런타임 OCI artifact 검증과 별개다.

`stable-output-overrides.yaml`과 `chart.yaml`은 직접 수정하지 않는다. values·규칙 원본 또는 차트 버전을 변경할 때 아래 스크립트로 재생성하고, 원본과 최종 Kustomize diff를 검토한다. 규칙을 values의 customRules 문자열에 수동 복사하거나 규칙 입력 없이 helm template을 따로 실행하지 않는다. 비교 모드는 파일을 덮어쓰지 않고 불일치 시 종료 코드가 실패한다. 이 개발 절차에는 Helm과 외부 차트 저장소·GitHub 원문 접근이 필요하며, 일반 빌드·배포에는 필요 없다.

```powershell
# 차트·Stable 원문 SHA256 확인 후 출력 재정의 및 chart.yaml 재생성
powershell -NoProfile -ExecutionPolicy Bypass -File deploy/platform/base/falco/render.ps1
# values.yaml과 Git 고정 결과의 일치 검사(불일치 시 실패)
powershell -NoProfile -ExecutionPolicy Bypass -File deploy/platform/base/falco/render.ps1 -Check
kubectl kustomize deploy/platform/local/falco
git diff -- deploy/platform/base/falco
```

`-ExecutionPolicy Bypass`는 이 자식 프로세스에만 적용하며 영구 정책을 변경하지 않는다. 스크립트는 차트를 임시 디렉터리에 받아 고정 SHA256을 검사하고 같은 조건으로 렌더링한다. 출력은 UTF-8(BOM 없음)·LF 및 줄 끝 공백 제거로 정규화한다. 새 차트 버전은 스크립트의 버전·SHA256·메타데이터와 values를 함께 검토해야 한다.

차트 values만으로 ConfigMap 공통 라벨·미사용 기본 hostPath 삭제·CRI 소켓 readOnly·토큰 자동 마운트 차단을 모두 처리할 수 없어 공통 Kustomize 패치는 유지한다. 향후 Argo CD는 Git에 고정된 리소스를 일반 Kustomize로 빌드할 수 있으며 전역 `--enable-helm`, 외부 Helm source, CMP가 필요 없다. 실제 Argo CD 렌더링·Sync는 미검증이고 Argo CD 전역 설정·AppProject는 이번 수정에서 변경하지 않는다.

### Falco 및 Sidekick 지표 (#662)

기존 monitoring 설치 후 `deploy/platform/local/falco-metrics`를 별도 적용한다. 이 진입점은 워크로드나 Secret을 만들지 않는다.

- Falco 0.45.2 / 차트 9.2.2의 공식 ServiceMonitor는 전용 Service가 필요하다. 대신 PodMonitor가 기존 `web:8765/metrics`를 Pod별로 읽고 노드명을 `sensor_node`에 보존한다. 공식 Service와 Monitor는 끈다. Falco 설정 `metrics.interval: 30s`와 두 Monitor의 30초 수집, 10초 타임아웃은 초기값이다. HTTP 조회 시점에 카운터를 읽으므로 내부 주기와 수집 시각이 동기화되지는 않는다. `output_rule: false`로 지표 이벤트를 내보내지 않는다.
- Falcosidekick 2.32.0 / 의존 차트 0.14.1은 기본으로 지표를 노출한다. 공식 Monitor와 같은 방식으로 기존 core Service의 `http:2801/metrics`만 선택한다. #661의 차트 Monitor는 끈 채 유지한다. Falco의 HTTP **출력**은 별도 설정이며 꺼져 있어도 센서 수집이 가능하다.
- kube-prometheus-stack 93.2.2 렌더에서 두 Monitor 및 Namespace selector는 모두 `{}`다. Operator는 Monitor를, Prometheus는 Pods·Services·Endpoints·EndpointSlices를 클러스터 범위에서 get/list/watch할 수 있다. Monitor는 monitoring에 두고 대상은 falco로 제한한다. 별도 RBAC 변경은 없다.
- Ingress는 monitoring의 `app=prometheus` Pod에서만 해당 포트에 추가 허용한다. 기존 Sidekick의 센서 수신 정책과 합산된다. 정책을 집행하는 CNI가 필요하며 노드 트래픽은 별도다. L4 정책은 같은 포트의 다른 경로(2801 이벤트 POST 포함)를 구분하지 못한다. 외부 공개는 없다. 수집 전송에는 전체 응답이 포함되므로 원시 endpoint 접근도 제한한다.
- 규칙 이름·숫자 priority·source·규칙 태그가 붙는 센서 카운터는 유지한다. Sidekick의 대상 Pod·hostname·규칙별 `falcosecurity_falcosidekick_falco_events_total`은 고카디널리티와 중복 집계를 피하려고 저장하지 않는다. 메시지, URL, 토큰을 라벨에 넣지 않는다.

#### PromQL과 판정

아래 식은 한 줄씩 실행한다. 첫 두 식에서 서로 다른 worker 두 개에 각각 한 시계열, 값 1을 기대한다. `up=0`은 수집 실패이고 빈 결과는 미발견·비활성화·시계열 만료 등을 점검한다. Ready와 수집 성공은 별개다.

```promql
up{namespace="falco",container="falco",endpoint="web"}
count by (sensor_node) (up{namespace="falco",container="falco",endpoint="web"})
up{namespace="falco",service="falco-falcosidekick",endpoint="http"}
kube_daemonset_status_number_ready{namespace="falco",daemonset="falco"}
kube_deployment_spec_replicas{namespace="falco",deployment="falco-falcosidekick"}
kube_pod_container_status_ready{namespace="falco"}
kube_pod_container_status_restarts_total{namespace="falco"}
```

다음 지표는 모두 counter다. 원본 누적값과 함께 비교한다. `increase`는 시계열별 리셋 보정과 외삽 후 합산하므로 소수가 나올 수 있다. Pod 교체 시 새 시계열의 최초 표본 이전 증가는 복원하지 못한다.

```promql
falcosecurity_falco_rules_matches_total{namespace="falco"}
sum by (sensor_node,pod,rule_name,priority) (increase(falcosecurity_falco_rules_matches_total{namespace="falco"}[5m]))
resets(falcosecurity_falco_rules_matches_total{namespace="falco"}[15m])
increase(falcosecurity_scap_n_evts_total{namespace="falco"}[5m])
increase(falcosecurity_scap_n_drops_total{namespace="falco"}[5m])
increase(falcosecurity_falco_outputs_queue_num_drops_total{namespace="falco"}[5m])
increase(falcosecurity_falcosidekick_inputs_total{namespace="falco",source="requests",status="accepted"}[5m])
increase(falcosecurity_falcosidekick_outputs_total{namespace="falco",destination="webhook",status=~"ok|error"}[5m])
```

- `rules_matches_total`은 최초 일치 후 노출된다. kind 공유 커널에서 센서 간 중복과 `rule_matching: all`의 다중 일치가 가능하다. 탐지 규칙 일치 수를 고유 사건 수로 해석하지 않는다. syscall 수, 큐 drop, 전송 실패는 각각 다른 단계다. 큐 용량 0(무제한) 설정에서 drop 0도 전체 무손실을 보장하지 않는다.
- Sidekick 0 Replica면 활성 대상과 현재 표본이 없어야 한다. 과거 범위에는 이전 표본이 남을 수 있다. 첫 이벤트 전 없는 시계열, 2개 미만 표본, 수집 공백을 0으로 대체하지 않는다. 연속 정상 수집과 리셋 여부를 확인한 구간에서 변화가 없을 때만 증가량 0으로 읽는다.

기존 cAdvisor에서 CPU 코어와 working set MiB를 읽는다. 적용 전후 같은 조건에서 안정화 후 각각 15분 동안 30초 간격으로 조회하고 시각·노드·Pod·자연 이벤트 수·재시작·평균·최댓값을 기록한다. CPU는 직전 5분 구간까지 안정된 뒤 측정한다. 정지한 컨테이너는 측정 대상에서 제외한다.

```promql
sum by (node,pod,container) (rate(container_cpu_usage_seconds_total{job="kubelet",metrics_path="/metrics/cadvisor",namespace="falco",container=~"falco|falcosidekick|discord-relay"}[5m]))
max by (node,pod,container) (container_memory_working_set_bytes{job="kubelet",metrics_path="/metrics/cadvisor",namespace="falco",container=~"falco|falcosidekick|discord-relay"}) / 1024 / 1024
```

#### 격리 검증과 한계

- Falco 고정 이미지의 nodriver에서 HTTP 200과 출력 큐 drop counter 0을 확인했다. 별도 scap replay는 Warning 2건을 기록했다. replay는 웹 서버를 시작하지 않는다. 규칙 일치와 modern eBPF의 syscall·drop 총계는 고정 소스(`falco_metrics.cpp`, libs 0.26.1 `libpman/src/stats.c`)와 차트에서 확인하고, 실제 worker 값은 아래 Local 실측으로 확인했다.
- 외부망 없는 고정 Sidekick과 #661 `1910130`의 sender·receiver, localhost 모의 수신처로 확인했다. 세 입력 모두 HTTP 200이었다. Notice에서 accepted 1, 출력 없음. Warning에서 모의 200 → relay 204 → accepted 2, ok 1. 다음 Warning에서 모의 400 → relay 503 → accepted 3, ok 1, error 1. 각 Warning에 모의 요청은 한 번이었다.
- accepted는 수락한 요청 수다. ok는 relay 응답 성공이며 이 버전은 하위 HTTP 200/204 후 성공을 반환한다. error에는 연결 실패·응답 유실도 포함될 수 있다. 최종 게시·사용자 열람, 내부 재시도 횟수는 판별할 수 없다. 정밀 구분이 필요하면 기존 전송기 상태 로그와 대조하고 후속으로 제한된 결과 라벨의 최종 전송 counter를 검토한다. 전송기는 변경하지 않았다.

#### 2026-12-14 Local 실측 (#662)

#657의 사용자 규칙을 유지한 임시 통합본으로 검증했다. PodMonitor에서 worker 2/2가 UP이었고 `sensor_node`와 `pod`로 각각 구분됐다. 아래 값은 관측 시점의 누적값이다.

| 센서 | 커널 이벤트 | syscall drop | 출력 큐 drop |
|---|---:|---:|---:|
| worker | 2,239,982 | 0 | 0 |
| worker2 | 2,036,674 | 0 | 0 |

두 drop 지표가 0이어도 다른 단계에서의 유실 여부는 알 수 없다. 자연 발생한 규칙 일치 카운터의 변화는 다음과 같다.

| 규칙 | 이전 | 이후 | 증가 |
|---|---:|---:|---:|
| PeakOrder UID Change Request | 105 | 169 | 64 |
| PeakOrder Root UID State After Change | 15 | 24 | 9 |
| PeakOrder Capability Change Request | 15 | 24 | 9 |
| PeakOrder User Or Mount Namespace Setns Request | 15 | 24 | 9 |
| 합계 | 150 | 241 | 91 |

RabbitMQ 관련 stdout WARNING 12건도 확인했다. 로그와 카운터의 측정 구간이 달라 건수 일치는 검증하지 않았다.

| 센서 두 개 합계 | 적용 전 11:38:11 KST | 적용 후 11:43:01 KST | 차이 |
|---|---:|---:|---:|
| CPU | 53m | 58m | +5m |
| 메모리 | 161Mi | 135Mi | −26Mi |

전후 각 한 시점의 관측값이다. 위 15분 측정 절차에 따른 평균이나 지표 활성화의 인과적 비용으로 해석할 수 없다. 정상·부하 비교 및 오버헤드 분석은 Local 통합 검증에 남겨 둔다.

**Sidekick Local 격리 실측** — 기존 ServiceMonitor로 임시 Service를 발견하고 Prometheus에서 모두 PASS를 확인했다. 기존 Service의 Endpoint와 임시 Pod는 분리됐다. 아래 값은 원본 counter이며 미생성은 해당 시계열이 아직 없다는 뜻이다.

| 단계 | UP | accepted | ok | error |
|---|---:|---:|---:|---:|
| 0 초기 | 1 | 미생성 | 미생성 | 미생성 |
| 1 Notice | 1 | 1 | 미생성 | 미생성 |
| 2 Warning 성공 | 1 | 2 | 1 | 미생성 |
| 3 Warning 실패 | 1 | 3 | 1 | 1 |

전송기 로그에서 모의 HTTP 200 → relay 204, 모의 HTTP 400 → relay 503을 확인했다. 실제 Discord Secret 사용과 외부 Discord 전송은 없었다. Prometheus의 허용 경로를 확인했고 비인가 접근과 외부 egress 차단은 실측하지 않았다.

**종료 상태** — 임시 Pod·Service·ConfigMap·NetworkPolicy 4개를 제거해 남은 시험 리소스는 0개다. Falco 2/2 Ready, 재시작 0회, 사용자 규칙 18개, metrics 활성화, HTTP 출력 비활성화, 기존 Sidekick 0 Replica, PodMonitor와 ServiceMonitor를 유지했다. 앱 7/7, RabbitMQ 1/1 및 Alloy·Loki·Grafana·Prometheus 워크로드 Ready를 확인했다. Loki 이벤트 수집 연속성과 전체 Prometheus 대상의 적용 전후 일대일 비교는 미확인이다. 당시 사용한 #661 후보와 아래 재검증 후보는 서로 다르다.

#### 당시 Local Sidekick 시험 구성과 판정 근거

기존 Sidekick 0 Replica와 Falco HTTP 출력 비활성화를 유지한 채 #661 `191013014e8d033ee8c383b2a8b673621a6be4d4`의 relay 원본과 고정 이미지·보안 컨텍스트·자원 제한을 사용했다. 임시 시험 파일은 저장소에 포함되지 않으며 아래는 당시 조건과 결과 해석을 위한 기록이다. 독립 실행용 자동화는 제공하지 않는다.

- falco Namespace에 `po662-scrape-5c5d` 이름의 Pod·Service·ConfigMap·NetworkPolicy를 구성했다. 임시 Pod와 Service의 Pod 선택자는 `app=po662-scrape-5c5d,team=team02`였고 Service에만 기존 ServiceMonitor의 `app.kubernetes.io/name=falcosidekick`, `app.kubernetes.io/instance=falco`, `app.kubernetes.io/component=core` 라벨을 추가했다. ClusterIP의 http 포트와 컨테이너 2801을 연결했다.
- 정책은 monitoring의 Prometheus Pod에서 오는 TCP 2801만 허용하고 `egress: []`로 구성했다. 서비스 계정 토큰 자동 마운트를 끄고 재시작 Never, 실행 상한 1200초를 사용했다. 외부 차단 자체는 실측하지 않았다.
- Node 컨테이너에 ConfigMap을 읽기 전용으로 마운트했다. Sidekick은 Warning 이상을 같은 Pod의 `127.0.0.1:9910/event`에 POST했고 relay는 `127.0.0.1:9911/mock`에 전달했다. 모의 서버는 첫 embed의 Rule이 PO662-success이면 200, 그 외에는 400을 반환했다.
- 초기 UP 확인 후 Pod 내부에서 `127.0.0.1:2801/`로 source가 syscall인 합성 JSON 세 건(PO662-notice, PO662-success, PO662-failure)을 한 건씩 보냈다. 각 단계에서 임시 service·pod로 한정한 새 scrape의 원본 누적값을 위 표와 대조했다. 최초 시계열 생성과 실제 0을 구분하기 위해 increase를 사용하지 않았다. 종료 후 임시 리소스만 제거했다.

#### #657 병합 후 정적 검증과 #661 후보 격리 검증

위 Local 실측 이후 main `0af235a`를 통합했다. 이번 검증은 오프라인 렌더와 격리 HTTP 시험으로 수행했다. Local 클러스터나 실제 Discord에 다시 연결하지 않았다.

- #657의 사용자 규칙 18개, Stable 5.2.0 우선 로드, JSON stdout, `rule_matching: all`, 기존 권한과 HTTP 출력 비활성화를 유지했다. main 대비 센서 변경은 지표 설정과 8765 접근 정책 및 설정 체크섬이다. Windows에서는 규칙 파일의 CRLF 변환만으로도 Helm의 `checksum/rules`가 달라진다. 재생성 전 `git ls-files --eol deploy/platform/base/falco/rules/peakorder-rules.yaml`에서 원본과 작업 파일이 모두 LF인지 확인한다.
- kube-prometheus-stack 93.2.2와 Local values를 렌더했다. #666의 Tempo ServiceMonitor(`tempo-prom-metrics`, 3200)와 Alloy PodMonitor(`http-metrics`, 12345)는 monitoring만 선택한다. 렌더한 Monitor 20개 중 falco를 검색하는 것은 #662의 두 개뿐이다. 실제 Monitor CRD를 사용한 Kubernetes 1.37 strict 검사에서 기본 구성 9개, 임시 통합 구성 19개, 추적 Monitor 2개가 통과했다.
- #661 후보 `0018e766e82e694cc2edc96ba119a6acba7c9223`을 저장소 밖에서 결합했다. 센서 및 Sidekick 고정 렌더가 일치하고 활성화·복구 센서의 차이는 HTTP 출력 인자뿐이었다. 두 구성 모두 지표와 18개 규칙을 유지했다. 기존 core Service의 라벨, `http` 포트와 Pod의 2801 연결 및 두 ingress 정책의 합산 범위를 확인했다.
- 외부망을 차단한 Node 24.24.0에서 수정된 relay 테스트 9/9가 통과했다. 고정 Sidekick과 후보 relay를 연결한 별도 loopback 시험에서 Notice와 두 Warning을 순서대로 수락했다. 모의 200 → relay 204, 모의 400 → relay 503이었고 최종 accepted 3, ok 1, error 1을 직접 읽었다. 이 값은 후보의 로컬 HTTP 지표이며 후보를 사용한 클러스터 scrape는 미검증이다.

#### Local 적용·확인·복구

**현재 Local은 적용 완료 상태다.** 센서 metrics 활성화, HTTP 출력 비활성화, Sidekick 0 Replica와 두 Monitor를 유지한다. 다음은 저장소 루트 PowerShell에서 향후 승인된 변경을 검토할 때의 절차다. #661 워크로드와 알림 활성화 overlay는 적용하지 않는다.

1. 적용 전 사용하던 정상 센서 렌더와 기존 정책·Monitor의 유무를 기록한다. 이전 센서가 설치돼 있다면 해당 버전에서 `$previousSensor`에 보관할 파일 경로를 지정한 뒤 `kubectl kustomize deploy/platform/local/falco -o $previousSensor`로 저장소 밖에 보관하고 적용 전 diff 0을 확인한다. 현재 렌더를 과거 복구본으로 사용하지 않는다.
2. `deploy/platform/local/falco`는 공통 Base의 센서와 `deploy/platform/base/falco/metrics-ingress.yaml`을 함께 적용한다. 신규 설치 시 8765 정책을 먼저 적용하고 그다음 센서를 적용한다. 이 정책은 별도 수집 진입점을 설치하지 않아도 센서와 함께 유지된다.
3. `deploy/platform/local/falco-metrics`는 `deploy/platform/base/falco-monitors`의 두 Monitor와 `deploy/platform/base/falco-sidekick-metrics/sidekick-ingress.yaml`을 함께 적용한다. Sidekick이 존재하면 #661의 `falco-sidekick-ingress`가 센서 수신을 허용하는지 먼저 확인한다. 두 정책을 합치면 같은 falco Namespace의 Falco Pod와 monitoring의 Prometheus Pod가 TCP 2801에 접근할 수 있다. 수집 정책만 먼저 설치하면 기존 센서의 입력이 차단될 수 있다. 기존 센서 수신 정책을 대체하지 않는다.

```powershell
$ctx = 'kind-peakorder-local'
$sensor = 'deploy/platform/local/falco'
$monitors = 'deploy/platform/local/falco-metrics'
kubectl --context $ctx -n falco get ds,deploy,pods,networkpolicy
kubectl --context $ctx -n monitoring get podmonitor,servicemonitor
foreach ($entry in $sensor,$monitors) {
    kubectl --context $ctx diff -k $entry
    if ($LASTEXITCODE -notin 0,1) { throw "diff 실패 $entry" }
}
```

diff 0은 변경 없음, 1은 차이 검토가 필요하다. Windows에서 외부 diff를 찾지 못하면 [Git for Windows 설정](../README.md)을 확인한다. 오류, 규칙 누락, 예상 밖 권한·HTTP 출력 변경이 있으면 중단한다. 아래 명령은 필요한 단계만 실행하며 실패 시 진행하지 않는다.

```powershell
kubectl --context $ctx apply -f "deploy/platform/base/falco/metrics-ingress.yaml"
if ($LASTEXITCODE) { throw '센서 접근 정책 적용 실패' }
kubectl --context $ctx apply -k $sensor
if ($LASTEXITCODE) { throw '센서 적용 실패' }
kubectl --context $ctx -n falco rollout status ds/falco --timeout=5m
if ($LASTEXITCODE) { throw '센서 상태 확인 필요' }
kubectl --context $ctx apply -k $monitors
if ($LASTEXITCODE) { throw '수집 설정 적용 실패' }
kubectl --context $ctx -n monitoring port-forward --address 127.0.0.1 svc/monitoring-kube-prometheus-prometheus 9090:9090
```

두 번 이상 수집 후 http://127.0.0.1:9090/targets 및 위 PromQL로 worker별 UP 1개씩, 총 2/2와 Sidekick 활성 대상 부재를 확인한다. 자연 발생 시 같은 센서의 누적값을 5분 이상 간격으로 비교하고 Loki에서 시각·센서·규칙을 대조한다. 기존 타깃, 앱 7개, RabbitMQ와 관측성 워크로드도 전후 비교한다. 부하와 drop을 유발하지 않는다.

**복구** — 현재 Local에 적용한 리소스는 삭제하지 않는다. 향후 변경을 되돌릴 때는 새로 추가한 Monitor만 먼저 제거하고 기존 리소스는 보관한 직전 구성으로 복구한다. 예를 들어 두 Monitor와 Sidekick 수집 정책이 모두 신규였을 때만 `kubectl --context $ctx delete -k $monitors`를 사용한다. 센서를 되돌려야 한다면 아래에서 실제 보관한 경로를 지정한다.

```powershell
$previousSensor = Read-Host '적용 전 검증한 센서 렌더 경로'
if (!(Test-Path -LiteralPath $previousSensor -PathType Leaf)) { throw '복구본 확인 필요' }
kubectl --context $ctx apply -f $previousSensor
if ($LASTEXITCODE) { throw '복구 실패' }
kubectl --context $ctx -n falco rollout status ds/falco --timeout=5m
if ($LASTEXITCODE) { throw '센서 복구 확인 필요' }
kubectl --context $ctx diff -f $previousSensor
if ($LASTEXITCODE) { throw '복구본 불일치 또는 diff 오류' }
```

이전 버전에 8765 정책이 없었고 지표 노출이 종료된 경우에만 `kubectl --context $ctx delete -f "deploy/platform/base/falco/metrics-ingress.yaml"`로 신규 정책을 제거한다. 센서 2/2, 사용자 규칙 18개, HTTP 출력 비활성화, Sidekick 0 Replica와 기존 수집 상태를 다시 확인한다.

#### 후속 검토

- #661 최종 병합 후 확정된 렌더 분기, Service 라벨·포트, 정책 합산, 두 센서의 규칙·지표·HTTP 인자, relay 응답 및 중복 scrape 여부를 최신 main에서 다시 확인한다.
- 지표 활성화는 공통 values에 있고 접근 정책은 Local에 있다. Dev·Prod 전환 시 지표 노출과 해당 환경의 NetworkPolicy 및 CNI 집행을 함께 검토한다.
- Istio 편입 전후 동일 시간대·조건에서 센서별 NOTICE 규칙 증가량을 비교한다. syscall 및 출력 큐 drop 알림의 필요성·지속 시간·임계값은 수집 공백과 카운터 리셋을 고려해 후속 결정한다. 이번 변경에 PrometheusRule이나 새 알림은 없다.

### 제거 및 이전 Helm 구성 복구

선택 제거는 Falco 워크로드 진입점만 대상으로 한다. 공통 Namespace 파일이나 `falco` Namespace를 삭제하지 않으므로 다른 Namespace와 보존한 Helm 이력 Secret에 영향을 주지 않는다.

```sh
kubectl --context kind-peakorder-local delete -k deploy/platform/local/falco
```

Kustomize 구성과 Helm upgrade/rollback/uninstall을 혼용하면 동일 리소스를 덮어쓰거나 삭제할 수 있다. 이전 Helm 구성으로 복구하려면 먼저 위 워크로드를 제거한 뒤, 보존한 history에서 실패한 규칙이 없는 정상 revision을 명시해 `helm rollback falco <확인한번호> --kube-context kind-peakorder-local -n falco --wait --timeout 5m`을 실행하고 기본 동작을 재검증한다. 실제 Helm 복구는 미검증이다. history가 없으면 저장한 정상 values와 고정 차트로 재설치해야 한다. 향후 Argo CD 관리 상태에서는 먼저 자동 Sync/자기 복구를 중지한다. 공통 구성 자체의 되돌리기는 이전 검증 Git revision의 Local 진입점을 빌드·적용한다.

## Falcosidekick 및 Discord 알림 (선택, #659)

기존 센서 배포와 알림 활성화를 분리한다. Falco 0.45.2의 JSON stdout과 Alloy → Loki 수집은 그대로 두고 Local DaemonSet 인자에만 HTTP 출력을 추가한다. Falco는 같은 Namespace의 `http://falco-falcosidekick:2801`로 이벤트를 보낸다. `rule_matching: all`, 기존 권한·규칙·심각도는 유지한다.

- [공식 Falco 차트 9.2.2](https://github.com/falcosecurity/charts/tree/falco-9.2.2/charts/falco)의 의존 차트 falcosidekick 0.14.1은 appVersion 라벨이 2.31.1이지만 기본 이미지가 **2.32.0**이다. 이미지와 Node.js 24.24.0 Alpine은 digest까지 고정했다. 기존 Helm·SHA256 검증을 재사용하고 `render.ps1 -Sidekick`으로 Service와 Deployment만 생성한다. chart.yaml을 직접 편집하지 않는다.
- 기존 센서 ServiceAccount는 변경하지 않는다. Sidekick은 1 replica, ClusterIP TCP 2801만 사용한다. NetworkPolicy가 같은 Namespace의 Falco Pod에서 오는 수신만 허용한다. CNI 정책 집행과 다른 허용 정책의 합산은 실환경에서 확인한다. 의존 차트의 API 토큰·Role·RoleBinding·Secret 전체 참조·보조 포트는 사용하지 않는다. UI, 외부 노출, 자동 대응 및 별도 데이터 소스는 없다.
- 내장 Discord 출력은 원문과 문자열 필드를 넣는다. [고정 버전 Webhook 출력](https://github.com/falcosecurity/falcosidekick/blob/2.32.0/outputs/webhook.go)에 `WEBHOOK_MINIMUMPRIORITY=warning`을 설정하고 `127.0.0.1:9910/event`로만 전달한다. 동일 Pod의 Node.js 표준 모듈 전송기가 우선순위를 다시 확인한다. 내장 Test rule의 임계값 우회도 차단한다. 전송기 전용 Service는 없다.
- 전송기만 `falco/falco-discord` Secret의 `webhook-url` 키를 참조한다. Local overlay의 `ALERT_ENVIRONMENT=Local`은 메시지에 고정 표시된다. 이후 Dev·Prod는 각자 별도 채널·Secret과 Dev 또는 Prod 값을 사용해야 한다. 이번에는 연결하지 않았다.
- 전송 내용은 환경·원래 심각도·규칙·탐지 UTC 시각·센서 노드·대상 Namespace/Pod/컨테이너 8개뿐이다. 값은 각각 240 Unicode 코드 포인트까지이며 누락은 Unknown이다. [Discord embed 한도](https://docs.discord.com/developers/resources/message#embed-limits)를 지킨다. 원문, 명령 인자, 파일 내용, 자유 형식 오류는 전달하지 않는다. 멘션은 끄고 TLS 인증서 검증을 유지한다. URL은 discord.com의 HTTPS Webhook 기본 주소만 받으며 Node.js fetch의 `redirect: 'manual'`로 3xx 응답을 직접 확인한다. 목적지로 이동하거나 재시도하지 않고, 본문 정리 실패 시에도 확인된 상태를 유지한다. 로그에는 상태·시도 번호 및 고정 실패 문구만 남긴다.

### Root 탐지 정책 (#690 / #709)

**승인된 구성은 Stable 25개와 사용자 정의 17개다.** `PeakOrder Root UID State After Change`, `PeakOrder Root Process Execution` 및 두 RabbitMQ 전용 매크로를 제거했다. 공통 `po_runc_init_identity`는 민감 디렉터리 열기 분류에 계속 사용한다. 공통 Base 변경을 Local에 적용했다. Dev·Prod에는 배포하지 않았다.

- **판단 근거** — RabbitMQ Probe와 Menu exec의 runc 초기화가 UID 0을 거쳐 최종 UID 999·100으로 전환됐다. 실제 백엔드 생성 때 kind OCI 훅도 Root로 실행됐다. 종료 시점에는 종료 훅과 일치하는 정황을 확인했다. Falco의 호출 후 UID만으로 상승 여부를 알 수 없고 조상 경로가 null에서 빈 문자열로 바뀌면서 경고가 재발했다. 워크로드별 예외 확대나 전달 집약으로 해결하지 않는다.
- **남는 보호** — 비특권 배포 정책과 함께 UID 변경 요청 NOTICE, EPERM·EACCES WARNING, capset 감사 및 고위험 effective capability ERROR, 중요 파일·의심 실행 탐지를 유지한다. stdout·Loki와 Prometheus 수집, WARNING 이상 Discord 개별 전달 경로는 그대로다.
- **수용한 공백** — 성공한 UID 0 설정 자체에 즉시 경고하지 않는다. 다른 규칙에 걸리지 않는 Root 실행은 별도 감사 이벤트조차 남지 않을 수 있다. 기존 UID 감사는 모든 exec의 기록을 보장하지 않는다. 두 규칙의 새 로그와 전용 매칭 시계열도 생성되지 않는다. 이전 로그·지표의 보존 정책은 변경하지 않는다.

[재발 근거](verification.md#709-재발-검증)와 [공식 원문 대조 및 변경 검증](verification.md#709-최종-탐지-정책)을 참조한다. 공식 규칙과 Kubernetes 정책은 설계 참고 자료이며 두 경고를 제외한 결정은 Peak Order의 위험 판단이다.

#### 센서 버전 구분

| 구분 | 규칙 | 체크섬 | 용도 |
|---|---|---|---|
| 최초 `1d9a542` | 25+18 | `485aa5fc105fe41f47e9b2743abd8f27f5948cf30cfbbb6f1e33d942b5f619ce` | #690 이전 규칙으로 되돌릴 때만 사용 |
| 중간 | 25+19 | `deadf2be6d3f6e1f8180c9a714be3e813e579b01b60139898ce83afe8a26e547` | Root 실행 예외가 없어 90초에 9건 경고. 과거 중간본 |
| 직전 `e01f028` | 25+19 | `1aee1b932de192946b512100cf068ee7f663ae644c26cfe278e4f50c5ca3c9a4` | 12월 21일 전환 직전 설치본과 일치. 이전 정책 원복용 |
| Local 적용본 | 25+17 | `02ca77e308b84396e094f577333ef215e33974701bd3f44f344cb083baf8e449` | HTTP 비활성, Sidekick 0/0. 90초 PASS |

#### Local 42개 구성의 최종 검증 (2026-12-21)

**90초 PASS.** 09:41:53~09:43:23 KST에 WARNING 이상 0건, RabbitMQ Readiness 6회·Liveness 3회 성공, UID 감사 64건·capset 9건·setns 9건을 확인했다. stdout과 Loki의 NOTICE 82건이 일치했다. 이전 센서의 측정 전 종료 요약 12줄 때문에 첫 집계가 중단돼 원본을 보존하고 동일 구간을 재집계했다. 두 센서 UP 1, 커널·출력 드롭 및 센서·서비스 재시작 증가 0건이었다. [실제 scrape 경계와 재집계 근거](verification.md#709-local-42개-규칙-최종-검증)를 참조한다. Discord는 기존 개별 전달 증적을 재사용했다.

#### 이전 44개 구성의 시험 결과 (2026-12-16)

**기동 완료 후 정상 대기 900초 PASS.** HTTP 비활성·Sidekick 0 Replica에서 Readiness 60회와 Liveness 30회가 성공했다. RabbitMQ 주 스레드 UID 0·999 감사가 각각 90건 남았고 stdout과 Loki의 NOTICE 809건 및 규칙별 카운터 증가량이 일치했다. 두 Root 규칙을 포함한 WARNING 이상, 커널·출력 큐 드롭 및 재시작 증가는 모두 0건이었다.

12월 15일 대비 두 센서의 평균 CPU는 58.72 → 55.45 mCPU, 평균 working set은 135.46 → 123.69 MiB였다. 전달 구성과 커널 이벤트 발생량도 달라 감소분을 규칙 변경 효과로 단정할 수 없다.

**개별 전달과 복구 확인.** 당시 개별 전달 Relay로 WARNING 5건·ERROR 1건이 각각 Discord 서버에 생성됐다(최대 2.041초). stdout과 Loki에서 확인한 NOTICE 579건에 대응하는 추가 전송은 관측되지 않았다. 채널 화면 표시 지연은 미확인이다. 시험 Pod 삭제 후 최종 44개 규칙, HTTP 비활성, Falco 2/2 및 Sidekick 0/0으로 복구했다. [측정값과 대조 근거](verification.md#690-최종-운영-실측)는 별도 시험 구간별로 기록했다.

**이전 구성의 오탐.** 전달 6건 중 3건은 시험 컨테이너 생성 시 kind의 OCI `createContainer` 훅에서 발생했다. 1건은 수동 exec의 runc 초기화 정황과 일치했다. Local 서비스 8개에도 같은 생성 훅이 설정돼 있어 정상 롤아웃·재시작 때 경고가 발생할 수 있다. 12월 21일 백엔드 자동 재기동에서도 같은 계보를 확인했다. 정상 롤링 교체의 발생 빈도는 미확인이다.

당시 정상 운영 판정은 900초 동안 추가 exec 없이 모든 WARNING 이상 0건, RabbitMQ Probe 성공 주기와 UID 0·999 감사 유지, 전체 이벤트 stdout·Loki 일치, Prometheus 실제 샘플 및 카운터 대조, UP 유지, drop·재시작·서비스 장애 없음이다. 시계열 부재를 수치 0으로 대체하지 않는다. 시간 경계의 카운터 차이는 원시 샘플과 로그를 확인할 때까지 보류한다. 센서 CPU는 기존 #690 실측 기준 `rate(...[2m])`, 30초 간격 31시점으로 비교한다. 위 #662 운영 조회 예시의 5분식과 구분한다. HTTP 비활성 상태에서는 실제 Discord 수신 여부나 지연을 판정할 수 없다.


### 재현과 규칙 보존

센서 변경이 남아 있으면 `prepare.ps1`은 입력 생략을 거부한다. `-WorkingTree`로 42개 작업본을 생성한다. `-RulesRef e01f028`은 전환 전 44개, `-RulesRef 1d9a542`는 최초 43개 센서의 추출용이다. Sidekick은 항상 작업 파일을 사용한다. 각 번들의 `rollback.yaml`은 **그 번들과 같은 규칙의 HTTP 비활성본**이다. HTTP 중지와 정책 원복을 구분하고 세 경로를 섞지 않는다.

```powershell
$bundle = $null
$bundle = & {
    $ErrorActionPreference = 'Stop'
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File deploy/platform/base/falco/render.ps1 -Check | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Sensor render failed' }
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File deploy/platform/base/falco/render.ps1 -Sidekick -Check | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Sidekick render failed' }
    node --test deploy/platform/base/falco-sidekick/relay.test.mjs | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Relay verification failed' }
    $dir = powershell.exe -NoProfile -ExecutionPolicy Bypass -File deploy/platform/local/falco-alerts/prepare.ps1 -WorkingTree | Select-Object -Last 1
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($dir)) { throw 'Bundle build failed' }
    $dir
}
function Assert-FalcoReviewBundle([string]$Directory) {
    $ErrorActionPreference = 'Stop'
    if ([string]::IsNullOrWhiteSpace($Directory)) { throw 'Missing bundle path' }
    $meta = Get-Content -LiteralPath (Join-Path $Directory 'bundle.json') -Encoding UTF8 -Raw | ConvertFrom-Json
    if (!$meta.workingTree -or $meta.customRules -ne 17 -or
        $meta.rulesChecksum -ne '02ca77e308b84396e094f577333ef215e33974701bd3f44f344cb083baf8e449') { throw 'Wrong sensor' }
    $approved = @{
        'rollback.yaml'='45E2424167FE9FE5FFFD62D1F0146C3E5B7423B2701F7095C6E70977F6EF1824'
        'alerts.yaml'='18F064491E0F0ACECF6718CED193264A9080C3E86BDDB9FD8471BF5C2A9CB8A7'
        'sidekick.yaml'='7248BB4B5A4F3293466B07386B1F89C2D055BEFF5D8B36B441C00F59A0EFF88A'
    }
    foreach ($file in $approved.Keys) {
        $hash = (Get-FileHash -LiteralPath (Join-Path $Directory $file) -Algorithm SHA256).Hash
        if ($hash -ne $approved[$file] -or $hash -ne $meta.sha256.$file) { throw "Review $file again" }
    }
}
Assert-FalcoReviewBundle $bundle
```

이 해시는 검수 시점의 Local 렌더에 한정한다. 이후 입력·도구·줄바꿈 차이로 결과가 바뀌면 변경 내용을 다시 검토한다. 현재 센서의 `rollback.yaml`은 HTTP 비활성, `alerts.yaml`은 HTTP 활성이다. 두 파일은 HTTP 인자 외에는 동일하다. `sidekick.yaml`은 1 Replica 및 개별 전달 구성이며 기존 운영 중지 상태와 다르다. 아래 절차는 승인 후에만 실행한다.

### Local 센서 정책 전환 (44개에서 42개로 전환한 절차)

12월 21일 Local 전환은 완료했다. 아래는 전환 당시의 기준이며 이미 42개 구성인 환경에는 반복 적용하지 않는다.

1. `kind-peakorder-local`에서 서비스 Ready, HTTP 비활성, Sidekick 0/0과 직전 센서 신원을 확인한다. `prepare.ps1 -RulesRef e01f028`의 출력을 별도 경로에 보관하고 해당 `rollback.yaml`과 설치본의 diff가 0인지 확인한다. 다르면 중단한다.
2. 위 `Assert-FalcoReviewBundle $bundle`을 통과한 42개 `$bundle/rollback.yaml`을 비교한다. 예상 차이는 두 규칙·전용 매크로 삭제 및 규칙 체크섬 변경뿐이다. 승인된 경우에만 이 파일을 적용하고 Falco 롤아웃과 [최소 검증](verification.md#709-최종-탐지-정책)을 확인한다. 이 단계에서 Sidekick과 HTTP는 켜지 않는다.
3. 롤아웃 실패, 센서·서비스 이상 또는 감사 누락 시 후속 작업을 중단한다. 정책 원복은 전환 전 확인한 **44개** 비활성본을 다시 적용하고 센서 2/2, 이전 체크섬과 설치본 diff 0을 확인한다. 기존 반복 경고가 재발할 수 있어 HTTP를 계속 끈다.

### Local Discord 전달 시험 (별도 승인 후, 42개 센서 전환 완료 시)

**2026-12-14 당시 시험은 종료했다.** 정상 RabbitMQ runtime WARNING이 반복되어 Sidekick을 0 replica로 축소하고 센서 HTTP 출력을 비활성화했다. 아래는 향후 승인된 시험용 절차다. 현재 상태에서 Sidekick 매니페스트를 다시 적용하면 1 replica로 복원되므로 단순 확인 목적으로 적용하지 않는다.

채널 담당자와 짧은 시험 구간·중단 담당자를 정한다. 전용 채널의 기존 보안 관리 수단으로 Secret을 준비한다. 최초 생성이 필요한 경우 아래처럼 Git 밖의 접근 제한 파일 경로만 입력한다. 파일은 URL 한 줄만 포함하며 끝 개행·공백·쿼리 문자열이 없어야 한다. URL을 명령 인자·화면·이력에 쓰지 않고 Secret을 출력하지 않는다. 기존 Secret이 있으면 생성은 생략한다.

```powershell
$ctx = 'kind-peakorder-local'
$path = Read-Host 'Protected file path only'
kubectl --context $ctx -n falco create secret generic falco-discord "--from-file=webhook-url=$path"
```

Windows에서 `kubectl diff`가 외부 diff 실행 파일을 찾지 못하면 비교 자체가 실패한다. PowerShell의 `diff` 별칭은 `Compare-Object`이므로 kubectl이 실행할 수 없다. Git for Windows의 `diff.exe`를 **현재 PowerShell 세션에서만** 다음과 같이 지정한다. 실행 파일 경로에 공백이 있어도 명령 이름으로 호출할 수 있다.

```powershell
$gitBin = Join-Path (Split-Path (Split-Path (Get-Command git.exe).Source)) 'usr\bin'
if (!(Test-Path -LiteralPath (Join-Path $gitBin 'diff.exe'))) { throw 'Git for Windows diff.exe not found' }
$env:Path = "$gitBin;$env:Path"
$env:KUBECTL_EXTERNAL_DIFF = 'diff.exe -u -N'
(Get-Command diff.exe).Source
```

`kubectl diff` 직후 `$LASTEXITCODE`를 확인한다. 0은 일치, 1은 변경 있음, 1 초과는 실행 오류다. 실행 오류를 변경 없음으로 판정하지 않는다. 복구 시에도 아래의 rollback.yaml 비교를 다시 수행해 0을 확인한다.

Discord 활성화 전 `$bundle`을 위에서 검증한 상태로 유지한다. 절차별 블록 전체를 실행하고 실패 시 다음 단계로 넘어가지 않는다. 설치본과 복구본 일치, Sidekick의 사전 상태(0 Replica, 설치된 Relay ConfigMap·이미지·환경 설정과 NetworkPolicy), 정상 서비스 상태를 먼저 확인한다. 원래의 Sidekick 구성이 다르면 해당 구성을 보존하고 별도 복구 계획을 검토한다.

```powershell
& {
    $ErrorActionPreference = 'Stop'
    Assert-FalcoReviewBundle $bundle
    $ctx = 'kind-peakorder-local'
    kubectl --context $ctx -n falco diff -f "$bundle/rollback.yaml"
    if ($LASTEXITCODE -ne 0) { throw 'Installed sensor differs or diff failed' }
    kubectl --context $ctx -n falco diff -f "$bundle/sidekick.yaml"
    if ($LASTEXITCODE -ne 1) { throw 'Expected inactive Sidekick' }
    kubectl --context $ctx -n falco diff -f "$bundle/alerts.yaml"
    if ($LASTEXITCODE -ne 1) { throw 'Expected only HTTP arguments to differ' }
}
```

12월 16일 최초 전환에서는 Sidekick 0→1, Relay ConfigMap 생성과 참조 변경(`falco-discord-relay-92kfkcmc86` → `falco-discord-relay-86kkcbdgcd`), 집약 환경 변수 제거를 확인했다. 이후 같은 개별 전달 구성을 다시 켤 때는 0→1만 예상한다. 이전 ConfigMap은 자동 삭제되지 않는다. 의도하지 않은 리소스 변경·설치 실패가 있으면 센서 HTTP를 켜지 않는다. 전달 시험 승인 후에만 다음 단계로 진행한다.

```powershell
& {
    $ErrorActionPreference = 'Stop'
    Assert-FalcoReviewBundle $bundle
    $ctx = 'kind-peakorder-local'
    kubectl --context $ctx -n falco apply -f "$bundle/sidekick.yaml"
    if ($LASTEXITCODE -ne 0) { throw 'Check partial Sidekick apply and restore' }
    kubectl --context $ctx -n falco rollout status deployment/falco-falcosidekick --timeout=180s
    if ($LASTEXITCODE -ne 0) { throw 'Restore Sidekick, keep HTTP off' }
}
```

Sidekick 1/1, 두 컨테이너 Ready와 새 Relay ConfigMap 참조를 확인하고 별도 터미널에서 `kubectl --context kind-peakorder-local -n falco logs -f deploy/falco-falcosidekick -c discord-relay --timestamps`로 상태만 관측한다. 센서 교체 중 노드별 관측 공백이 가능하다.

```powershell
& {
    $ErrorActionPreference = 'Stop'
    Assert-FalcoReviewBundle $bundle
    $ctx = 'kind-peakorder-local'
    kubectl --context $ctx -n falco diff -f "$bundle/rollback.yaml"
    if ($LASTEXITCODE -ne 0) { throw 'Sensor drift' }
    kubectl --context $ctx -n falco diff -f "$bundle/sidekick.yaml"
    if ($LASTEXITCODE -ne 0) { throw 'Sidekick drift' }
    kubectl --context $ctx -n falco rollout status deployment/falco-falcosidekick --timeout=180s
    if ($LASTEXITCODE -ne 0) { throw 'Sidekick unavailable' }
    kubectl --context $ctx -n falco apply -f "$bundle/alerts.yaml"
    if ($LASTEXITCODE -ne 0) { throw 'Partial sensor apply possible. Restore now' }
    kubectl --context $ctx -n falco rollout status ds/falco --timeout=300s
    if ($LASTEXITCODE -ne 0) { throw 'Restore sensor now' }
}
```

### 판정 및 중단

1. 센서 Worker 2/2, Sidekick 1/1, 기존 앱 7개·RabbitMQ 및 기존 Grafana/Loki 조회를 확인한다. 최초 Worker가 바뀌는 순간부터 채널을 관찰한다. 자연 발생 Warning을 우선 사용하고 Notice는 같은 구간의 Falco JSON stdout 및 Loki와 대조한다. 과거 #652 이벤트가 재전송되지는 않는다. 표본이 없으면 미검증으로 남긴다.
2. Discord의 Local·규칙·심각도·탐지 시각·센서 노드·대상을 Falco 원문 및 Loki와 대조한다. 기존 Explore 스트림은 `{namespace="falco",app="falco",container="falco"}`다. Warning 이상 각각의 30초 이내 도달을 확인하고 Notice 이하 미전달을 확인한다. kind 중복·미식별 대상도 보존한다. HTTP 200만으로 채널 도달을 판정하지 않는다.
3. 시계 동기화를 확인하고 Discord 개발자 모드에서 수신 메시지 ID를 복사한다. [Discord Snowflake](https://docs.discord.com/developers/reference#snowflakes)의 서버 생성 시각과 Falco JSON time의 차이를 측정한다. 실제 클라이언트에 처음 표시된 UTC도 별도 기록한다. 서버 생성과 화면 도달을 구분하며 음수·시계 오차·누락은 PASS로 처리하지 않는다.

```powershell
$rawTime = Read-Host 'Falco JSON time in UTC'
$detected = [DateTimeOffset]::Parse(($rawTime -replace '(\.\d{7})\d+Z$', '$1Z'))
$messageId = [long](Read-Host 'Discord message ID')
$created = [DateTimeOffset]::FromUnixTimeMilliseconds(($messageId -shr 22) + 1420070400000L)
$visible = [DateTimeOffset]::Parse((Read-Host 'First visible UTC (ISO 8601)'))
[PSCustomObject]@{ ServerMs = ($created - $detected).TotalMilliseconds; VisibleMs = ($visible - $detected).TotalMilliseconds }
```

**중단·복구** — 반복 경고, 429, 전달 실패, 30초 초과, 정보 노출, 부분 적용 및 롤아웃 실패 시 아래 복구를 수행한다. 정상 시험 종료도 운영 중지 상태로 돌아간다. 진행 중인 메시지는 이미 도착했을 수 있다. 종료 중 처리하던 개별 요청은 유실될 수 있다. HTTP 연결 오류가 일시 발생할 수 있다.

```powershell
& {
    $ErrorActionPreference = 'Stop'
    $ctx = 'kind-peakorder-local'
    kubectl --context $ctx -n falco scale deployment/falco-falcosidekick --replicas=0
    $stopFailed = $LASTEXITCODE -ne 0
    Assert-FalcoReviewBundle $bundle
    kubectl --context $ctx -n falco apply -f "$bundle/rollback.yaml"
    if ($LASTEXITCODE -ne 0) { throw 'Sensor restore incomplete. Inspect resources and retry verified rollback' }
    kubectl --context $ctx -n falco rollout status ds/falco --timeout=300s
    if ($LASTEXITCODE -ne 0) { throw 'Sensor rollout incomplete' }
    kubectl --context $ctx -n falco diff -f "$bundle/rollback.yaml"
    if ($LASTEXITCODE -ne 0) { throw 'Sensor differs after restore' }
    kubectl --context $ctx -n falco get ds,deploy,pods
    if ($LASTEXITCODE -ne 0 -or $stopFailed) { throw 'Check Sidekick shutdown separately' }
}
```

전달 시험 종료 시 확인할 상태는 Sidekick 0/0 및 해당 Pod 없음, Falco 2/2, HTTP 꺼짐, Stable 25개와 사용자 17개, stdout·Loki·지표 및 서비스 정상이다. 축소 실패 시 센서 복구도 시도하고 중지를 별도 재확인한다. 파일 검사가 실패하면 보관한 동일 체크섬 번들을 복구하거나 다시 생성해 검증한다. 축소 후에도 새 개별 전달 구성이 남는다. 센서 복구는 Sidekick의 Deployment·Service·ConfigMap·정책을 복원하지 않는다. 기존 리소스는 삭제하지 않는다. 부분 적용 시 각 리소스를 전환 전 보관본과 비교해 달라진 구성만 별도 복구한다. 노출 의심 시 채널 담당자가 Webhook을 폐기·교체한다.

### #659 정적 검증 및 격리 시험 (2026-12-14, #657 병합 전 기록)

| 범위 | 결과 |
| --- | --- |
| 고정 렌더 | main `2960e62`의 센서와 선택 Sidekick 모두 -Check 통과. 단독 main 센서의 알림 overlay는 스키마 검사용이며 현재 Local에 적용하지 않는다. |
| #657 임시 통합 | `7d1dbc9`의 센서와 현재 변경을 별도 폴더에서 대조했다. 사용자 규칙 18개와 Stable 5.2.0, container 0.7.6, Falco 0.45.2 컴파일 통과. 활성화와 복구의 차이는 HTTP 인자뿐이다. 두 PR의 render.ps1 및 README 3-way 병합 모의 검사와 통합 렌더 -Check 통과. Windows의 CRLF 변환으로 checksum/rules가 달라져 규칙 및 전송기 입력은 LF로 고정했다. |
| Kubernetes 1.37 strict | Sidekick 4/4(Service, Deployment, ConfigMap, NetworkPolicy), 통합 센서 및 복구 각각 5/5. Role·RoleBinding·Secret 생성 없음. |
| 격리 전송 | 외부 네트워크가 없는 Docker에서 실제 Sidekick 2.32.0 → Node.js 24.24.0 → 모의 수신처로 확인했다. 8단계 중 Emergency·Alert·Critical·Error·Warning만 전달하고 Notice·Informational·Debug는 미전달했다. 환경·시각·센서·대상 8개 필드와 원문/명령 인자 제외를 확인했다. |
| 제한·실패 | 모의 429 후 대기 및 성공, 503 3회로 종료, 400 즉시 실패, 4초 타임아웃 후 재시도 성공. 표준 모듈 테스트 7/7 통과. 토큰 대신 사용한 시험 표식이 전송 본문·오류 로그에 출력되지 않았다. |
| 기록 경로 | [libs 0.26.1 공개 캡처](https://github.com/falcosecurity/libs/blob/0.26.1/test/libsinsp_e2e/resources/captures/test_ipv6_client.scap)를 임시 시험 규칙으로 오프라인 재생했다. HTTP 연결 실패 2회에도 JSON stdout 2건이 남았다. 이 두 줄을 격리 Loki 3.7.10에 직접 넣고 원문 일치 2/2를 확인했다. 이 격리 시험은 Alloy를 거치지 않았다. 실제 Local 수집 결과는 아래에 별도로 기록했다. |

**#657 병합 후 재검증** — main `b810420` 통합 후 센서와 Sidekick 고정 렌더가 각각 일치했고 Kubernetes 1.37 strict 검사에서 Sidekick 4개·알림 센서 5개·복구 센서 5개가 통과했다. 두 센서의 HTTP 출력 인자 외 차이는 없었다. Node.js 24 테스트 9/9가 통과했다. 실제 fetch와 loopback HTTP 302 응답에서 최초 요청 1회, 목적지 요청 0회, 최종 실패 반환 및 고정 상태·실패 문구만 기록됨을 확인했다. 별도 모의 시험에서 3xx 본문 정리 실패도 재시도로 이어지지 않았다. 외부 Discord 전송이나 Local 재적용은 하지 않았다.

#652 마지막 표본에서 rabbitmq-0의 정상 Root UID WARNING이 약 50초 관측 중 6건 발생했다. 약 30초마다 3건이 발생했고 가장 가까운 두 건은 약 0.294초 간격이었다. 이 표본의 평균만으로 리밋 여유를 판단할 수 없다. 1초 간격 전송 시 인접 두 건은 순차 대기하고, 다른 규칙·센서 중복·429 재시도가 겹치면 대기 시간이 더 늘어난다. Discord의 실제 한도는 응답 헤더 기준이며 고정 건수로 가정하지 않는다. 기존 경고의 심각도·예외·중복 처리에는 손대지 않았다.

### #659 최종 Local 실측 및 복구 (2026-12-14)

사용자가 실제 Local 클러스터와 Discord 전용 채널에서 확인한 결과다. 제출 준비 과정에서는 Sidekick을 다시 활성화하거나 메시지를 추가 전송하지 않았다.

| 구간 | 실제 확인 결과 |
| --- | --- |
| 활성화 | Falcosidekick Deployment 1/1, Pod 2/2 Ready, 재시작 0회. Falco HTTP 출력 활성화 및 Worker 2/2 Ready |
| 전송 | Discord HTTP 200 응답 5/5, 재시도 없음. 실제 채널 도달 확인 |
| 메시지 | 허용된 8개 필드의 환경(Local), 심각도(Warning), 규칙, 탐지 시각, 센서 노드, 대상 Namespace·Pod·컨테이너 확인 |
| 지연 | 화면과 전송 로그를 대응할 수 있었던 4건에서 탐지 시각부터 HTTP 200 응답까지 각각 약 0.45초, 1.23초, 0.44초, 0.37초. 나머지 1건의 지연은 산출하지 않았다. |
| 시험 중단 | 정상 RabbitMQ runtime WARNING 반복으로 실채널 시험을 중단하고 Sidekick을 0 replica로 축소했다. 429 발생으로 판정한 것은 아니다. |
| 수집 지속 | Sidekick 0 replica 상태에서도 Falco JSON stdout과 실제 Alloy를 거친 Loki 수집이 계속됐다. 명시적인 HTTP 연결 실패 로그와 장애 구간 전체 이벤트의 무손실 여부는 확인하지 못했다. |
| 복구 | HTTP 출력 비활성화 후 Git for Windows의 diff.exe를 사용한 `kubectl diff`에서 복구본과 일치(종료 코드 0). 사용자 정의 규칙 18개 유지, Falco 2/2 Ready, 앱 7/7 Ready 및 기존 Pod 유지, RabbitMQ 1/1 Ready |

**#659 당시 판정 한계** — 4건의 HTTP 응답 지연은 모두 30초 미만이다. 실제 Discord 메시지 생성 시각과 탐지 시각의 정확한 차이는 측정하지 않아 30초 도달 목표의 최종 판정은 보류한다. 당시 Notice 이하 미전달은 격리 시험에서만 확인했다. 후속 #690의 Local 결과는 [검증 기록](verification.md#690-최종-운영-실측)을 참조한다.

**당시 후속 검증 과제** — RabbitMQ의 readiness(15초)·liveness(30초) exec probe 주기는 30초 동안 세 차례 실행되는 패턴과 맞지만 반복 WARNING의 원인인지는 확인하지 못했다. Local 통합 및 Dev에서 실행 시각·프로세스·대상 컨테이너를 이벤트와 대조한다. relay readiness probe는 10초마다 별도 `node -e` 프로세스를 시작하므로 전송 중 probe가 겹칠 때의 최대 메모리와 128Mi 제한 대비 여유도 측정한다. 이번 검증에서는 측정하지 않았다.

**후속 조치** — Dev에서 정상 runtime WARNING 발생률과 채널 전송 제한 영향을 재평가하고 Prod 적용 전에 처리 방침을 확정한다. 이번 시험을 근거로 이벤트 심각도나 탐지 예외, 중복 처리 기준을 변경하지 않는다.

### Local 통합 검증 이후 운영 기준 (#678)

**#678 당시 판단** — Local에서 반복 WARNING이 과도하게 발생해 실제 Discord 전송 시험을 조기 중단했다. Dev에서는 센서·로그·지표 구성 적용을 검토할 수 있다. **Discord 상시 활성화는 반복 알림 개선 및 재검증 전까지 보류한다.** 당시에는 정상 초기화와 위험한 UID 변경을 구분하기 어려워 조건과 심각도를 유지했다. 이후 #690에서 전용 예외를 적용했으나 재발해 #709 최종 정책에서 두 Root 경고를 제외했다. 최종 전달 방식은 개별 전달이다. Istio 편입 이후의 통합 검증은 남아 있다.

Local 시험 종료 시 센서의 HTTP 출력은 끄고 지표 수집은 유지하며 Sidekick을 0 replica로 복구했다. 전달 지연, 리소스 실측과 복구 근거는 [#678 통합 검증 기록](verification.md#10-falco-local-통합-검증-678)을 참조한다.

#### Dev 센서 배포 선행 조건

1. **Worker별 배치 여력** — [Falco 센서 requests](../platform/base/falco/values.yaml)는 Worker당 CPU 100m·메모리 512Mi로, Worker 2대에 총 200m·1Gi가 추가된다. Local 사용량과 별도로 각 Dev Worker의 CPU·메모리 Allocatable에서 기존 Pod의 requests 합계를 빼고, Kyverno·Istio 사이드카·Envoy 등 배포 예정 구성과 센서의 requests가 해당 노드에 들어가는지 확인한다. 이미 반영된 requests는 중복 계산하지 않는다.
2. **Worker 1대 장애 시 수용 여력** — 각 Worker가 한 대씩 중단되는 경우를 따로 계산한다. 남은 Worker의 기존 배치와 추가 인프라를 포함해, 배치 제약을 만족하면서 장애 노드에서 재스케줄링할 워크로드의 CPU·메모리 requests까지 수용할 수 있어야 한다. Falco DaemonSet은 남은 Worker에 한 개만 계산한다. 정상 또는 장애 시 용량이 부족하면 자원 조정이나 VM 증설 방침을 확정하고 확보한 용량을 다시 확인한 뒤 배포한다.
3. **커널 호환성** — Local WSL2의 BTF 확인 결과를 Dev에 그대로 적용하지 않는다. 각 Dev Worker에서 커널 BTF 파일(`/sys/kernel/btf/vmlinux`)을 읽을 수 있는지 확인하고, `bpftool feature probe kernel`로 [Falco modern eBPF에 필요한 커널 기능](https://falco.org/docs/concepts/event-sources/kernel/)(BPF ring buffer 및 tracing 프로그램 지원)을 점검한다.

**Dev 배포 완료 조건** — 모든 대상 Worker에서 센서가 modern eBPF로 기동해 Ready가 되고, 각 센서의 커널 이벤트 카운터(`falcosecurity_scap_n_evts_total`)가 실제로 증가하는지 확인한다.

#### Dev 메시 편입 후 탐지 영향 확인

사용자 정의 규칙의 `po_scope`는 `peakorder` Namespace의 컨테이너에 적용하므로 메시 편입 Pod의 `istio-proxy`와 `istio-validation`도 포함한다. `envoy-gateway-system`의 Envoy Gateway는 이 범위 밖이다. Stable 규칙은 센서가 실행되는 Worker 전체에서 각 규칙의 조건에 따라 평가하며 `peakorder`로 제한하지 않는다.

Dev Worker별로 containerd의 기본 OCI 설정과 실제 컨테이너의 `createContainer` 훅, runc 버전 및 실행 경로를 확인한다. Local kind의 훅을 Dev에도 있다고 가정하지 않는다. 정상 대기·주기적 Probe, 최초 기동·롤아웃·장애 복구에 따른 재생성, 수동 exec를 구분한다. 두 Root 경고가 발생하면 부모 PID·실행 경로와 후속 프로그램 UID를 대조하고 애플리케이션·초기화 컨테이너·사이드카별로 판정한다.

Dev에서는 Pod 초기화·기동, 정상 운영과 종료 시점의 Falco stdout과 Loki 이벤트를 Namespace·Pod·컨테이너별로 구분한다. 두 Istio 컨테이너 각각에서 유지된 UID 감사·거부 및 capability 관련 규칙명·심각도·발생 간격을 확인하고, 같은 구간의 센서별 규칙 카운터와 대조한다. 반복 탐지와 실제 반복 알림은 구분하고, 알림 경로를 검증하지 않았다면 미검증으로 남긴다. [#686 Local 검증](verification.md#11-falco-규칙-출력과-중요-경로-보완-686)에서는 Dev 메시 편입의 실제 영향과 반복 알림 여부를 확인하지 않았다.

## 서비스 메시 — Istio (선택)

서비스 메시(#510)의 컨트롤 플레인(istiod)과 노드 플러그인(istio-cni)을 설치한다(#586). Dev와 같은 공통 values(`deploy/platform/istio/`)에 Local values(`deploy/platform/local/istio/istiod-values.yaml`)를 겹친다. 이 단계는 설치만 하며, 서비스 편입과 정책은 별도 절차로 추가한다. 설정 이유와 Dev 설치는 [deploy/platform/istio/README.md](../platform/istio/README.md)를 참고한다.

사전 조건:
- [inotify 사전 점검](#linux-커널-사전-점검--inotify)의 권장값을 영구 설정했다. 부족하면 istio-cni가 `too many open files`로 실패한다.
- Calico 설치가 끝났다. istio-cni가 Calico 설정(`10-calico.conflist`)에 이어 붙는다.
- `istio-system` namespace에는 PSA 라벨을 걸지 않는다(istio-cni가 root·`NET_ADMIN`·`SYS_ADMIN`·hostPath 사용).

```sh
helm repo add istio https://blob.istio.io/istio-release/charts
helm repo update istio
helm upgrade --install istio-base istio/base --kube-context kind-peakorder-local --namespace istio-system --create-namespace --version 1.31.5
helm upgrade --install istio-cni istio/cni --kube-context kind-peakorder-local --namespace istio-system --version 1.31.5 -f deploy/platform/istio/cni-values.yaml --wait --timeout 5m
helm upgrade --install istiod istio/istiod --kube-context kind-peakorder-local --namespace istio-system --version 1.31.5 -f deploy/platform/istio/istiod-values.yaml -f deploy/platform/local/istio/istiod-values.yaml --wait --timeout 5m
```

순서는 base(CRD) → istio-cni → istiod로 지킨다. istiod는 `-f` 두 파일을 겹치며, 뒤 파일이 같은 키를 덮어쓴다.

```sh
helm --kube-context kind-peakorder-local ls -n istio-system
kubectl --context kind-peakorder-local -n istio-system get pods -o wide
kubectl --context kind-peakorder-local -n istio-system logs -l k8s-app=istio-cni-node --prefix --tail=-1 | grep "Wrote CNI config"
```

릴리스 3개가 `deployed`, istio-cni Pod 3개(노드마다)와 istiod 1개가 Running이고, `Wrote CNI config to /host/etc/cni/net.d/10-calico.conflist`가 3줄 나와야 한다. 서비스 편입 전이므로 `peakorder` Pod는 재시작되지 않는다.

제거할 때는 설치의 반대 순서로 지운다. 서비스에 sidecar가 붙어 있으면 편입을 먼저 해제하는 것이 원칙이다. STRICT·인가를 켰다면 그보다 먼저 정책을 푼다([mesh-policies README "롤백·복원 순서"](../platform/base/mesh-policies/README.md#롤백복원-순서-747)). 먼저 지운 경우는 아래 "Istio를 먼저 지운 경우"를 따른다.

```sh
helm uninstall istiod --kube-context kind-peakorder-local -n istio-system
helm uninstall istio-cni --kube-context kind-peakorder-local -n istio-system
helm uninstall istio-base --kube-context kind-peakorder-local -n istio-system
```

base 차트의 CRD 15개(`*.istio.io`)는 `helm.sh/resource-policy: keep`이라 남는다. 다시 설치할 예정이면 그대로 둔다. 완전히 지울 때만 다음을 실행한다.

```sh
kubectl --context kind-peakorder-local get crd -o name | grep 'istio.io$' | xargs kubectl --context kind-peakorder-local delete
kubectl --context kind-peakorder-local delete namespace istio-system
```

Istio를 먼저 지운 경우(편입 해제 전, 2026-12-14 Local 시험):

- 이미 떠 있는 Pod는 sidecar가 받아 둔 설정으로 계속 동작한다. 인증서를 갱신할 수 없으므로(기본 24시간) 바로 재시작한다.
- 제거 후 재시작하면 주입 webhook이 없어 `sidecar.istio.io/inject: "true"` 라벨이 있어도 sidecar 없이 뜬다(평문 통신, 메시 정책 효과 없음).
- 다시 설치한 뒤 재시작하면 sidecar가 다시 붙는다. CRD와 메시 정책(VirtualService·AuthorizationPolicy·PeerAuthentication)은 남아 있어 다시 적용하지 않아도 된다.

편입한 서비스만 재시작한다(아래는 order 예시, 편입한 서비스가 늘면 이름을 더한다).

```sh
kubectl --context kind-peakorder-local -n peakorder rollout restart deploy/order-service
kubectl --context kind-peakorder-local -n peakorder rollout status deploy/order-service --timeout=300s
```

## 주의사항

- Docker 내장 Kubernetes는 사용하지 않는다.
- 기존 Docker, WSL, VPN 네트워크와 CIDR 충돌 여부를 확인한다.
- Kubernetes 작업 시 Local context를 명시한다.
- Dev·Prod 환경의 인증 정보 및 데이터를 사용하지 않는다.
- kind 기본 CNI는 비활성화되어 있으며, Calico 설치 전 노드는 NotReady 상태일 수 있다.

## 관련 이슈

- #494 Local kind 공통 개발 및 테스트 환경 구축
- #496 Local kind 클러스터 설정 및 버전 관리
- #497 Local 네트워크 인프라 구축
- #498 Local 스토리지 및 데이터 인프라 구축
- #499 Local 애플리케이션 배포 구성
- #500 Local 관측성 구성
- #501 Local 통합 검증 및 공통 환경 구성 정리
- #570 Kyverno 정책 Local 구성과 검증
- #575 Falco 공통 구성 및 Local 배포
- #586 Istio 설치 values와 Local 설치 절차
