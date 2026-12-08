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
| API Server | 127.0.0.1 |
| Envoy Gateway | v1.9.3 |
| MetalLB | v0.16.1 (L2) |
| Host Access | localhost:8080 (port-forward) |
| Storage Provisioner | Local Path Provisioner v0.0.37 |
| StorageClass | local-path (default) |
| PostgreSQL | 16.16-alpine (외부 Docker 컨테이너) |
| RabbitMQ | 4.3.7-management |

## 시스템 요구사항 후보

| 항목 | 최소 | 권장 |
| --- | --- | --- |
| Host RAM | 16GB | 32GB |
| Virtual CPU | 4 vCPU | 8 vCPU 이상 |
| Virtual RAM | 8GB | 16GB |
| Disk | 50GB | 80GB 이상 |

실제 환경 구축 및 리소스 측정 후 확정한다.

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
