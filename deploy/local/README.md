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
Kyverno는 컨트롤러 4개 합계 실사용 CPU 약 16~70m(설치 직후가 높음), 메모리 약 190~210Mi(요청량 CPU 400m, 메모리 320Mi)다(#570, Windows x86_64·macOS ARM64 실측).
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

이미지 허용 목록·`latest` 금지·팀 GHCR 서명 검증 정책을 Local에서 검증한다(#570). Dev와 같은 공통 values(`deploy/platform/kyverno/values.yaml`)와 정책 base(`deploy/platform/base/kyverno-policies`)를 쓴다. 정책은 모두 Audit·Warn(보고만)이며, Kyverno가 멈춰도 배포는 막히지 않는다. 운영·전환 조건은 [docs/advanced/kyverno.md](../../docs/advanced/kyverno.md)를 참고한다.

```sh
helm repo add kyverno https://kyverno.github.io/kyverno/
helm repo update kyverno
helm upgrade --install kyverno kyverno/kyverno --kube-context kind-peakorder-local --namespace kyverno --create-namespace --version 3.10.0 -f deploy/platform/kyverno/values.yaml --wait --timeout 8m
kubectl --context kind-peakorder-local -n kyverno get pods
kubectl --context kind-peakorder-local apply -k deploy/platform/local/kyverno-policies
kubectl --context kind-peakorder-local get validatingpolicies,imagevalidatingpolicies
```

정책 3개가 READY=true인지 확인한다. 위반 리소스를 적용하면 `Warning: Policy ... failed`가 출력되고, 결과는 PolicyReport에 쌓인다.

```sh
kubectl --context kind-peakorder-local -n peakorder get policyreports -o custom-columns='KIND:.scope.kind,NAME:.scope.name,PASS:.summary.pass,FAIL:.summary.fail'
```

#543 이전에 게시된 팀 이미지는 서명이 없어 `verify-image-signatures`만 FAIL로 보고된다. 서명 정책은 팀 GHCR 이미지가 있는 Pod만 평가하므로 RabbitMQ와 직접 빌드 이미지(`peakorder/<서비스>`)는 결과에 나오지 않는다. Local overlay는 직접 빌드 이미지를 허용 목록에 추가한다.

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
- `falcoctl:0.14.3` init container가 `falco-rules:5.2.0` 및 container plugin `0.7.6`을 설치한다. artifact follow는 끄고 Stable 파일을 먼저, #652의 별도 사용자 규칙 파일을 뒤에 읽는다. JSON stdout은 켜고 syslog는 끈다. 사용자 규칙은 render.ps1이 단일 원본에서 주입한다. 초기 설치에는 이미지 저장소·OCI artifact·공식 index 접근이 필요하다.
- 합의한 `falco.rule_matching: all`을 유지한다. 첫 일치 규칙에서 중단하지 않고 같은 이벤트에 일치하는 다른 규칙도 평가한다([공식 설정](https://github.com/falcosecurity/falco/blob/0.45.2/falco.yaml#L669-L690)). [PR #584](https://github.com/ktcloud-cloudnative-2026/team02-5xx/pull/584)의 2026-12-11 실제 검증에서 실행 설정 all, Worker 2/2 Ready·재시작 0, 15:44:24/16:10:13 KST TTY Notice 탐지·대상 식별을 확인했다. 다중 규칙 동시 출력의 상세 시험은 #652, 동일 부하 성능·drop 비교는 후속 범위다. 같은 이벤트의 다중 규칙 매칭과 kind 공유 커널 중복은 구분한다.
- 기본 센서 렌더에서는 Falcosidekick, 자동 대응, 차트의 ServiceMonitor·Grafana dashboard를 끈다. 8765 포트는 Pod health probe와 #662 Prometheus 지표가 공유한다. 별도 Service 없이 Local PodMonitor로 수집한다. Local 로그 수집은 [기존 Alloy·Loki 경로](../platform/logging/README.md)를 사용한다. #652에서 수집 설정과 Grafana·Dev·Prod 구성은 변경하지 않는다.
- 자원은 차트 기본값(Pod당 request 100m/512Mi, limit 1000m/1024Mi)을 유지한다. Worker 2대의 본체 request 합계는 200m/1Gi이며 실측한 최소 요구량이 아니다. 설치 전후 CPU·RAM·재시작·이벤트 drop을 확인한다.

### 사용자 정의 탐지 규칙 (#652)

원본은 `deploy/platform/base/falco/rules/peakorder-rules.yaml` 하나다. `render.ps1`이 `--set-file customRules.peakorder-rules\.yaml=<원본>`으로 읽어 `chart.yaml`의 별도 ConfigMap `falco-rules`를 생성한다. Stable `/etc/falco/falco_rules.yaml` 다음에 `/etc/falco/rules.d/peakorder-rules.yaml`을 로드한다. Stable 기본 규칙·심각도는 Worker 전체에 유지하며, 추가 18개 규칙은 모두 `po_scope`(`container and k8s.ns.name=peakorder`)로 제한한다. Incubating 전체 파일은 설치하지 않는다. 필요한 이벤트 결과·PID/UID·실행 파일/조상 실행 파일 경로·기존 컨테이너/Namespace/Pod 정보를 출력하며 명령 인자·환경 변수·파일 내용은 새로 출력하지 않는다.

규칙 원문과 근거는 [Stable 5.2.0](https://github.com/falcosecurity/rules/blob/falco-rules-5.2.0/rules/falco_rules.yaml), 필요한 조건만 참고한 [Incubating](https://github.com/falcosecurity/rules/blob/falco-rules-5.2.0/rules/falco-incubating_rules.yaml), 실제 Falco 0.45.2 `--list/--list-events`다. 12월 14일 Local 재검증에서 커널 반환값 18/18, 탐지와 음성 대조 16/18이 기대와 일치했다. 디렉터리 조건 보완 후 해당 두 호출만 다시 실행해 WARNING 2건과 Loki 수집 2건을 확인했다. 아래 **제안**은 코드에 사용한 검토용 값으로 최종 합의나 변경 후 탐지 성공을 의미하지 않는다. 정상 런타임의 좁은 분류 조건은 아래 한계를 따른다.

| 규칙(공통 PeakOrder 접두어 생략) | 범위·조건 | 심각도 / 근거 |
| --- | --- | --- |
| Non-TTY Shell | execve/execveat 성공, Stable shell_procs, tty=0. container_entrypoint 제한 제거로 실행형 하위 Shell 포함 | NOTICE, 기존 합의 유지 |
| Nested TTY Shell | 성공한 TTY Shell exec 중 not container_entrypoint | NOTICE 제안, Stable Terminal shell과 같은 수준 |
| Sensitive File Opened For Reading | 기존 Stable open_read 및 중요 경로 | WARNING 제안. 일반 파일 조건 유지 |
| Sensitive Directory Opened For Reading | open/openat/openat2 읽기 성공, fd.num≥0, fd.type=directory, fd.name이 /etc/sudoers.d 또는 /etc/pam.d와 정확히 일치하고 아래 runtime 신원 조건 미충족 | WARNING 제안. 프로세스명만으로 예외 처리하지 않음 |
| Runtime Sensitive Directory Open | init 단계 이름 + 실행 파일 + containerd-shim 조상 경로가 모두 일치하며 fd.type=directory, 정확히 /etc/sudoers.d 또는 /etc/pam.d를 read-open | NOTICE 제안. 기록 유지, 파일·하위 경로 읽기를 일괄 제외하지 않음 |
| Sensitive File Access Denied | open/openat/openat2, evt.rawres in (-13,-1), 중요 경로 | WARNING, 사전 합의 유지 |
| Sensitive File Opened For Writing | Stable open_write: evt.is_open_write=true, fd.typechar=f, fd.num>=0 | ERROR, 사전 합의 유지. 쓰기 가능 open이지 실제 내용 변경의 증거는 아님 |
| Sensitive Path Removed | unlink/unlinkat/rmdir 성공, 중요 경로 | ERROR 제안, 중요 파일·디렉터리 제거 |
| Sensitive Path Renamed | rename/renameat2는 기존 fs.path 유지. renameat만 evt.abspath.src/dst로 양쪽 dirfd 복원 | ERROR 제안, 이동·덮어쓰기 양쪽 경로 포함 |
| Sensitive File Mode Set | chmod/fchmod/fchmodat 성공, 중요 경로 | ERROR 제안. 동일 mode 재설정도 포함, 이전/새 mode 비교는 아님 |
| Sensitive File Ownership Set | chown/lchown/fchown/fchownat 성공, 중요 경로 | ERROR 제안. 동일 소유자·-1 유지 요청도 포함 가능 |
| UID Change Request | setuid/setreuid/setresuid 및 요청 인자·결과 기록 | NOTICE 제안, 일반 UID 변경·권한 하강·무변경도 감사하며 상승이라고 판정하지 않음 |
| UID Change Denied | setuid/setreuid/setresuid의 EPERM/EACCES. root뿐 아니라 다른 UID 대상의 거부도 포함 | WARNING 제안. 사용자명에 무관한 지원 대안이며 runtime 거부도 제외하지 않음 |
| Root UID State After Change | 위 호출 성공 후 user.uid=0, 좁은 runtime init 조건 제외 | WARNING 제안. 이전 UID·요청 대상 전체를 판별하는 규칙이 아님. euid가 비-root인 ruid/suid-only root 요청은 포괄하지 못함 |
| Capability Change Request | capset 결과, driver event의 호출 후 E/P/I와 thread에 추적된 상태를 구분 | NOTICE 제안. 실제 요청 bit는 고정 driver가 제공하지 않으며 시험 프로그램에서 별도 기록 |
| High Risk Effective Capabilities After Capset | capset 성공 후 effective에 SYS_ADMIN/MODULE/PTRACE, SETUID/GID/PCAP, DAC_OVERRIDE/READ_SEARCH 중 하나 존재 | ERROR 제안, 고위험 **상태** 신호. 이전 집합 대비 bit 증가의 증거는 아님 |
| User Or Mount Namespace Unshare Request | unshare의 CLONE_NEWUSER 또는 CLONE_NEWNS, 성공/실패 결과 기록 | NOTICE 제안, Incubating unshare와 같은 수준. 정상 sandbox일 수도 있음 |
| User Or Mount Namespace Setns Request | setns의 user/mount 또는 nstype=0(자동 판별) | NOTICE 제안. nstype=0은 실제 대상 종류/host 여부를 확정하지 못함 |

**기본 규칙과의 관계:** Stable `Terminal shell in container`는 TTY와 container_entrypoint를 요구하고, `Run shell untrusted`는 protected spawner·부모 및 여러 정상 예외 조건을 둔다. 추가 Shell 규칙은 이 조건으로 빠지는 성공한 Shell exec를 보완한다. Stable `Read sensitive file untrusted`·`Read sensitive file trusted after startup`은 WARNING을 유지하며 변경하지 않는다. 추가 읽기는 Stable과 중복될 수 있다. UID 일반 요청 NOTICE는 항상 유지하고 조건에 따라 거부/관측 root 상태 WARNING을 함께 기록한다. `rule_matching: all`의 다중 규칙 매칭과 kind 메타데이터 누락 중복은 구분한다. 기존 `PeakOrder Root UID Request`는 사용자명 해석에 따른 미탐지가 확인되어 이름과 의미가 명확한 두 WARNING 규칙으로 교체했다.

**경로·타입·판정 한계:**

- 중요 경로는 Stable sensitive_file_names(`/etc/shadow`, `/etc/sudoers`, `/etc/pam.conf`, `/etc/security/pwquality.conf`)·sensitive_files와 `/etc/sudoers.d/`, `/etc/pam.d/` 하위 경로를 재사용한다. 삭제/rename/mode/owner에는 디렉터리 자체도 포함한다. 단순한 `/etc` 전체 확대는 하지 않는다.
- Falco 0.45.2의 [libs 0.26.1 fs.path 구현](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/sinsp_filtercheck_fspath.cpp)은 성공한 호출에서만 fs.path.*를 제공한다. 접근 거부는 fd.name과 evt.arg.name을 사용한다. 실패한 상대 경로는 cwd/dirfd가 복원되지 않으면 미탐지할 수 있다.
- [고정 fs.path 구현](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/sinsp_filtercheck_fspath.cpp)은 renameat2만 dirfd 특수 처리를 하고 renameat의 상대 경로는 cwd로 복원한다. 따라서 renameat에 한해 [evt.abspath.src/dst 구현](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/sinsp_filtercheck_event.cpp)을 사용한다. 출력의 engine_source/target은 renameat에서 잘못 복원될 수 있으며 이 호출은 dirfd_source/target으로 판단한다. 절대 경로 및 다른 rename 조건은 그대로다. FD 상태 누락, alias·symlink/hardlink·지원 이벤트 밖 호출까지 보장하지 않는다.
- UID raw 인자는 UID 타입이다. [비교 허용 검사](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/filter_compare.cpp)가 UID에 대한 숫자 비교를 거부한다. 기존 실패한 equality를 반복하지 않았으며, 별도 set-membership 경로인 in(0)도 실제 엔진에서 실패했다. evt.rawarg는 transformer도 허용하지 않아 숫자 cast 대안을 지원한다고 주장하지 않는다. evt.arg.* 사용자명 의존 조건과 취약한 evt.args 텍스트 파싱은 사용하지 않는다. raw 요청 숫자는 출력에 보존하며 정확한 root 대상 필터는 후속 JSON 조회에서 구분할 수 있다. Falco WARNING 대안은 **root 전용보다 넓은 UID 거부**, 성공 후 **effective root 상태**로 탐지 범위가 달라진다.
- Stable 5.2.0의 `open_read`는 `fd.typechar='f'`를 요구한다. 디렉터리 두 곳의 성공한 읽기 열기는 별도 매크로로 판정한다. [libs 0.26.1 파서](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/parsers.cpp)는 O_DIRECTORY 플래그로 디렉터리 FD를 분류한다. 해당 플래그 없는 접근 전반이나 실제 내용 열람을 보장하지 않는다.
- runtime init 분류에는 기존 단계 이름, 허용된 runc 실행 경로, containerd-shim-runc-v2 조상 경로가 모두 필요하다. [고정 버전 구현](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/sinsp_filtercheck_thread.cpp)에서 `proc.aexepath[1]`은 부모, `[2]`는 조부모다. 인덱스가 없으면 조건에서 확인 가능한 조상 각각을 비교하고 출력에는 경로를 공백으로 연결한다.
- 12월 14일 RabbitMQ의 Root UID WARNING 6건에서 조상 경로로 보인 값은 `/usr/local/sbin/runc`뿐이다. shim을 확인할 수 없어 WARNING을 유지한다. 이름이나 경로만으로 예외를 넓히지 않는다. 기존 조건을 충족하는 디렉터리 열기만 NOTICE로 기록한다. UID 변경 거부와 Stable 탐지에는 이 분류를 적용하지 않는다.
- [libs 파서](https://github.com/falcosecurity/libs/blob/0.26.1/userspace/libsinsp/parsers.cpp)는 성공한 UID/capset 호출의 상태를 먼저 갱신한다. observed_uid나 thread.cap_effective는 호출 전 상태가 아니다. [Modern eBPF capset](https://github.com/falcosecurity/libs/blob/0.26.1/driver/modern_bpf/programs/tail_called/events/syscall_dispatched_events/capset.bpf.c)은 사용자 요청 구조체 대신 호출 후 현재 task의 E/P/I를 읽는다. event_post_*는 이 값, tracked_*는 thread 추적 상태다. **실제 요청 bit와 정확한 이전/이후 상승은 이 이벤트만으로 제공되지 않는다.** 시험 프로그램의 요청/전후 기록은 별도 증거이며 고정 엔진 규칙이 요청값을 관측한 것으로 간주하지 않는다.
- user namespace 성공 시 parser가 capability 집합을 갱신하므로 Incubating의 사후 not CAP_SYS_ADMIN 조건을 그대로 복제하면 성공 사례를 놓칠 수 있다. user/mount flag를 명시적으로 제한하고 사후 cap 조건은 쓰지 않았다. CLONE_FILES/CLONE_FS 등만 사용하는 unshare와 명시적 network-only setns는 이 규칙에서 제외한다. 정상 sandbox·권한 하강·같은 namespace 재진입은 여전히 가능하므로 실제 상승/탈출로 판정하지 않는다.
- Shell은 Stable shell_binaries에 있는 이름의 exec를 대상으로 한다. fork-only `( ... )`, eval/source 같은 Shell 내부 동작과 목록 밖 Shell까지 탐지한다고 주장하지 않는다. namespace 메타데이터가 없는 이벤트는 사용자 규칙의 확정 scope에 매칭하지 못하며 기본 규칙/기존 수집의 미식별 중복을 삭제하지 않는다.

모든 이벤트 기록 및 Warning 이상 알림이라는 기존 설계를 유지한다. NOTICE를 알림 대상으로 올리지 않고 Stable 우선순위도 바꾸지 않는다. 신규 제안 심각도·고위험 capability 목록·정상 예외는 관련 담당자 검토 후 확정해야 한다.

**Local 최종 실측 (2026-12-14)**

- 격리된 시험 Pod에서 일반 호출과 이름 변경을 시도한 호출이 모두 `/etc/sudoers.d` 열기에 성공했다. Falco가 각각 WARNING을 기록했고 사용자가 Loki에서 두 이벤트를 확인했다. 두 번째도 `proc.name=po652-probe`로 기록되어 이름 위장 상태의 식별은 확인하지 못했다.
- RabbitMQ의 정상 runtime에서 Root UID WARNING 6건이 관측됐다. 조상 신원 조건은 유지했다. 실제 권한 상승 및 runtime NOTICE 양성은 미검증이다.
- 시험 Pod 2개를 제거했고 기존 애플리케이션 Pod가 유지됐다. 애플리케이션 7/7 Ready, RabbitMQ 정상, Falco 2/2 Ready 및 재시작 0회를 확인했다. [단계별 검증 기록](verification.md#9-falco-사용자-정의-규칙-구현-및-검증-652)에 실측 근거와 한계를 구분했다.

### Local 빌드 및 적용

저장소 루트에서 일반 kubectl 내장 Kustomize로 빌드한다. 빌드에는 Helm·독립 Kustomize·외부 차트 다운로드·`--enable-helm`이 필요 없다. 출력은 ServiceAccount 1, ConfigMap 3(설정·falcoctl·사용자 규칙), DaemonSet 1의 **5개**이며 Namespace는 별도다. 실행 중인 Pod의 이미지·규칙·플러그인 다운로드 요구는 기존과 같다.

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

공식 차트 저장소는 `https://falcosecurity.github.io/charts`, 소스는 [falco-9.2.2](https://github.com/falcosecurity/charts/tree/falco-9.2.2/charts/falco)다. `falco-9.2.2.tgz` 아카이브 SHA256은 `b8a1aa984c3d513ab1639be760e6a07a9eb203d4da77a45a1512d382b6d3687d`다. 렌더 조건은 Helm v4.3.1, releaseName/namespace `falco`, kubeVersion `1.37.0`, `base/falco/values.yaml` 및 `--set-file`로 전달하는 `rules/peakorder-rules.yaml`이다. 다른 values·API versions·`--set`은 없다. 아카이브 SHA256은 다운로드한 파일의 동일성을 확인하는 값이며 OCI 규칙·플러그인 서명 검증과 구분한다.

`chart.yaml`은 직접 수정하지 않는다. values·규칙 원본 또는 차트 버전을 변경할 때 아래 스크립트로 재생성하고, 원본과 최종 Kustomize diff를 검토한다. 규칙을 values의 customRules 문자열에 수동 복사하거나 규칙 입력 없이 helm template을 따로 실행하지 않는다. 비교 모드는 파일을 덮어쓰지 않고 불일치 시 종료 코드가 실패한다. 이 개발 절차에는 Helm과 외부 차트 저장소 접근이 필요하며, 일반 빌드·배포에는 필요 없다.

```powershell
# 출처 아카이브 SHA256 검증 후 chart.yaml 재생성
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

**종료 상태** — 임시 Pod·Service·ConfigMap·NetworkPolicy 4개를 제거해 남은 시험 리소스는 0개다. Falco 2/2 Ready, 재시작 0회, 사용자 규칙 18개, metrics 활성화, HTTP 출력 비활성화, 기존 Sidekick 0 Replica, PodMonitor와 ServiceMonitor를 유지했다. 앱 7/7, RabbitMQ 1/1 및 Alloy·Loki·Grafana·Prometheus 워크로드 Ready를 확인했다. Loki 이벤트 수집 연속성과 전체 Prometheus 대상의 적용 전후 일대일 비교는 미확인이다. 선행 PR 병합 후 최신 main에서 통합 재검증이 필요하다.

#### Local 적용·확인·복구 (재현용)

#657 병합 전에는 이 브랜치의 기본 Falco 렌더에 사용자 규칙이 없다. 현재 Local에 직접 적용하지 않는다. 저장소 루트 PowerShell에서 아래처럼 #657 복구본에 지표 설정만 통합한다. #661 워크로드와 Secret은 적용하지 않는다. 선행 PR 병합 후에는 병합된 values에서 HTTP 출력을 끈 상태로 고정 렌더를 다시 생성하고 정책·규칙·포트와 중복 수집 여부를 재검증한다.

```powershell
$dir = Join-Path $env:TEMP ('po662-' + [guid]::NewGuid())
New-Item -ItemType Directory $dir | Out-Null
$b = 'deploy/platform/base/falco'
$l = 'deploy/platform/local/falco'
git fetch origin pull/657/head
git -c core.autocrlf=false archive -o "$dir/657.tar" 7d1dbc97df6072211c7b430e2543e10fe11617c6 $b $l
tar -xf "$dir/657.tar" -C $dir
kubectl kustomize "$dir/$l" -o "$dir/rollback.yaml"
git -c core.autocrlf=false archive -o "$dir/base.tar" 6a415d1 "$b/values.yaml"
New-Item -ItemType Directory "$dir/base" | Out-Null
tar -xf "$dir/base.tar" -C "$dir/base"
git merge-file "$dir/$b/values.yaml" "$dir/base/$b/values.yaml" "$b/values.yaml"
if ($LASTEXITCODE) { throw 'values 통합 중단' }
Copy-Item "$l/*.yaml" "$dir/$l" -Force
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$dir/$b/render.ps1"
if ($LASTEXITCODE) { throw '렌더 실패' }
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$dir/$b/render.ps1" -Check
if ($LASTEXITCODE) { throw '렌더 불일치' }
kubectl kustomize "$dir/$l" -o "$dir/sensor.yaml"
kubectl kustomize "$l-metrics" -o "$dir/monitors.yaml"
```

아래부터 클러스터 명령이다. Windows에서 diff를 찾지 못하면 Git for Windows의 `usr\bin\diff.exe` 경로를 현재 셸 PATH 앞에 둔다. 기존 복구본 diff 0, Sidekick replicas 0, 기존 `falco-sidekick-ingress` 정책, 신규 Monitor와 정책의 이름 충돌 부재를 확인한다. 새 diff는 1이 변경 있음, 2 이상은 오류다. 센서의 18개 규칙·HTTP 출력 비활성화가 유지되고 지표 설정·checksum과 신규 정책·Monitor만 달라지는지 검토한다. 다르면 중단한다.

```powershell
$ctx = 'kind-peakorder-local'
$env:Path = "$env:ProgramFiles\Git\usr\bin;$env:Path"
kubectl --context $ctx -n falco get ds,deploy,pods,networkpolicy
kubectl --context $ctx -n monitoring get podmonitor,servicemonitor
kubectl --context $ctx diff -f "$dir/rollback.yaml"
if ($LASTEXITCODE -ne 0) { throw '복구 기준 불일치' }
kubectl --context $ctx diff -f "$dir/sensor.yaml"
kubectl --context $ctx diff -f "$dir/monitors.yaml"
```

승인 후 정책부터 적용한다. 센서 설정 checksum 변경으로 DaemonSet이 순차 교체된다. 각 단계 실패 시 진행을 멈춘다.

```powershell
kubectl --context $ctx apply -f "$l/metrics-ingress.yaml"
kubectl --context $ctx apply -f "$dir/sensor.yaml"
kubectl --context $ctx -n falco rollout status ds/falco --timeout=5m
kubectl --context $ctx apply -f "$dir/monitors.yaml"
kubectl --context $ctx -n monitoring port-forward --address 127.0.0.1 svc/monitoring-kube-prometheus-prometheus 9090:9090
```

다른 셸에서 2회 이상 수집 후 http://127.0.0.1:9090/targets 및 위 쿼리를 확인한다. 동일 worker별 규칙 누적값을 5분 이상 간격으로 비교하고 자연 발생 이벤트의 시각·센서·규칙을 기존 Loki와 대조한다. 발생이 없으면 미검증으로 남긴다. 기존 타깃 UP, 앱 7개·RabbitMQ·Grafana·Loki 상태와 로그 유입도 전후 비교한다. 부하나 drop을 유발하지 않는다.

```powershell
kubectl --context kind-peakorder-local -n peakorder get deploy,sts,pods
kubectl --context kind-peakorder-local -n monitoring get pods
kubectl --context kind-peakorder-local -n falco get ds,deploy,pods
```

**임시 Sidekick 시험 재현** — 아래는 승인된 별도 시험에서만 사용한다. 동일 이름의 기존 리소스가 있으면 중단한다. 기존 Sidekick 0 Replica와 Falco HTTP 출력 비활성화를 유지한다. 시험 파일은 Git 배포 경로 밖에서 준비한다.

1. #661의 `191013014e8d033ee8c383b2a8b673621a6be4d4`에서 `deploy/platform/base/falco-sidekick/relay.mjs`와 고정 이미지 두 개를 가져온다. Sidekick 2.32.0과 Node 24.24.0의 digest·보안 컨텍스트·자원 제한을 그대로 쓴다. 기존 Deployment를 적용하지 않는다.
2. falco Namespace에 이름 `po662-scrape-5c5d`로 네 리소스를 만든다. Pod 라벨과 임시 Service·정책의 Pod 선택자는 `app=po662-scrape-5c5d,team=team02`다. ClusterIP Service에만 기존 ServiceMonitor의 세 선택 라벨(`app.kubernetes.io/name=falcosidekick`, `instance=falco`, `component=core`, 모두 같은 접두사)을 추가하고 `http:2801`을 같은 이름의 Pod 포트에 연결한다. 기존 Service의 EndpointSlice에 임시 Pod IP가 없어야 한다.
3. NetworkPolicy는 `policyTypes: [Ingress, Egress]`, `egress: []`로 두고 monitoring의 `app=prometheus` Pod에만 TCP 2801 ingress를 허용한다. Egress 허용 정책이 추가로 선택되지 않는지와 CNI 집행 지원을 확인한다. Pod는 서비스 계정 토큰 자동 마운트를 끄고 재시작 Never, 실행 상한 1200초로 설정한다.
4. ConfigMap에 relay 원본과 시험 코드를 넣고 Node 컨테이너에 읽기 전용으로 마운트한다. Secret 없이 `receiver('Local', sender('http://127.0.0.1:9911/mock')).listen(9910, '127.0.0.1')`로 연결한다. 9911 모의 서버는 첫 embed의 Rule 필드가 `PO662-success`일 때만 200, 나머지는 400으로 응답한다. Sidekick의 `WEBHOOK_ADDRESS=http://127.0.0.1:9910/event`, `WEBHOOK_METHOD=POST`, `WEBHOOK_MINIMUMPRIORITY=warning`을 설정한다.
5. Pod 내부에서만 `http://127.0.0.1:2801/`로 JSON을 POST한다. `rule`은 순서대로 PO662-notice, PO662-success, PO662-failure, `priority`는 Notice, Warning, Warning이다. `source=syscall`, 현재 ISO 시각의 `time`, 가상 hostname·output·output_fields를 사용한다. 위 PromQL에서 임시 `service`와 `pod`를 지정하고 Sidekick의 `increase` 대신 원본 누적값을 읽는다. 초기 UP과 각 단계의 새 표본을 표와 대조한 뒤에만 다음 1건을 보낸다. 조회 지연 시 재전송하지 않는다.

시험 당시 임시 파일이 보존된 경우의 명령이다. `lab.mjs`는 위 모의 서버와 순서 제어를, `step.mjs`는 localhost 단계 호출을 담당한다. Prometheus 포트 전달을 유지하고 생성 오류나 단계 실패 시 중단한다.

```powershell
$lab = Join-Path $env:TEMP 'po662-audit/scrape'
$n = 'po662-scrape-5c5d'
foreach ($file in 'policy','code','service','pod') {
    kubectl --context $ctx create -f "$lab/$file.yaml"
    if ($LASTEXITCODE) { throw "생성 실패 $file" }
}
kubectl --context $ctx -n falco wait --for=condition=Ready "pod/$n" --timeout=180s
if ($LASTEXITCODE) { throw '임시 Pod 준비 실패' }
kubectl --context $ctx -n falco get endpointslice -o wide
foreach ($stage in 0..3) {
    if ($stage) {
        $step = @('notice','success','failure')[$stage-1]
        kubectl --context $ctx -n falco exec $n -c mock -- node /lab/step.mjs $step
        if ($LASTEXITCODE) { throw "입력 실패 $stage" }
    }
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$lab/query.ps1" -Stage $stage
    if ($LASTEXITCODE) { throw "표본 확인 실패 $stage" }
}
kubectl --context $ctx -n falco logs $n -c mock
```

성공·실패 모두 이번에 생성한 파일에 해당하는 리소스만 아래 순서로 제거한다. 기존 Monitor와 정책은 유지한다.

```powershell
foreach ($file in 'pod','service','code','policy') {
    kubectl --context $ctx delete -f "$lab/$file.yaml" --ignore-not-found --wait=true
    if ($LASTEXITCODE) { throw "제거 실패 $file" }
}
kubectl --context $ctx -n falco get pod,svc,cm,networkpolicy -l "app=$n"
kubectl --context $ctx -n falco get ds,deploy,pods
```

**센서 지표 전체 롤백이 필요한 경우에만** 다음 절차를 수행한다. 임시 시험 정리에는 사용하지 않는다.

복구 시 포트 전달을 종료하고 원래 셸에서 이번에 추가한 리소스만 제거한다. 센서가 복구된 뒤 8765 정책을 제거한다.

```powershell
kubectl --context $ctx delete -f "$dir/monitors.yaml" --ignore-not-found
kubectl --context $ctx apply -f "$dir/rollback.yaml"
kubectl --context $ctx -n falco rollout status ds/falco --timeout=5m
if ($LASTEXITCODE) { throw '센서 복구 확인 필요' }
kubectl --context $ctx delete -f "$l/metrics-ingress.yaml" --ignore-not-found
kubectl --context $ctx diff -f "$dir/rollback.yaml"
kubectl --context $ctx -n falco get ds,deploy,pods
```

복구본 diff 0, worker 2/2, Sidekick 0 및 기존 수집 상태를 다시 확인한다.

### 제거 및 이전 Helm 구성 복구

선택 제거는 Falco 워크로드 진입점만 대상으로 한다. 공통 Namespace 파일이나 `falco` Namespace를 삭제하지 않으므로 다른 Namespace와 보존한 Helm 이력 Secret에 영향을 주지 않는다.

```sh
kubectl --context kind-peakorder-local delete -k deploy/platform/local/falco
```

Kustomize 구성과 Helm upgrade/rollback/uninstall을 혼용하면 동일 리소스를 덮어쓰거나 삭제할 수 있다. 이전 Helm 구성으로 복구하려면 먼저 위 워크로드를 제거한 뒤, 보존한 history에서 실패한 규칙이 없는 정상 revision을 명시해 `helm rollback falco <확인한번호> --kube-context kind-peakorder-local -n falco --wait --timeout 5m`을 실행하고 기본 동작을 재검증한다. 실제 Helm 복구는 미검증이다. history가 없으면 저장한 정상 values와 고정 차트로 재설치해야 한다. 향후 Argo CD 관리 상태에서는 먼저 자동 Sync/자기 복구를 중지한다. 공통 구성 자체의 되돌리기는 이전 검증 Git revision의 Local 진입점을 빌드·적용한다.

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

제거할 때는 설치의 반대 순서로 지운다. 서비스에 sidecar가 붙어 있으면 편입을 먼저 해제한다.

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
