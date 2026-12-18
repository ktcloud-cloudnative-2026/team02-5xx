# PR 검사와 컨테이너 이미지 CI

[← README](../README.md) · [Issue #13](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/13) · [Issue #23](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/23)

## 실행 구조

```text
main 대상 PR
  → Service readiness
      → 공통 CI 자체 테스트
      → 서비스 등록·필수 파일 검사와 실행 요약
  → Java service CI / React service CI
      → 등록된 종류의 서비스 검사와 단계별 요약
  → 이미지 빌드 (main push에서는 빌드 후 GHCR 게시)
  → CI Final
      → 준비 검사와 Java·React 결과 집계
```

`pr-ci.yml`은 `main` 대상 PR의 생성, 코드 업데이트, 재개, 수정, 리뷰 준비 전환에 실행됩니다.
문서만 수정한 PR도 실행되어 고정된 최종 검사 결과를 제공합니다.
기본 권한은 `contents: read`입니다. main push의 게시 작업에만 `packages: write`를 부여하고 자동 제공되는 `GITHUB_TOKEN`을 사용합니다. PR 검사에는 별도 Secrets가 필요하지 않습니다.

실제 검사 대상은 `.github/ci/services.json`의 등록 목록을 따릅니다. Auth, Menu, Inventory, Order, Payment, Cooking, 프론트엔드 중 미등록 서비스는 `미구현·미등록`으로 표시합니다.
준비 검사 단계의 서비스 빌드와 테스트는 `미실행`으로 표시합니다. 실제 실행 상태는 서비스 검사와 최종 요약에서 확인합니다.
공통 CI 자체 테스트의 통과와 서비스 테스트의 실행 여부는 각각 보고합니다.

## 파일 역할

| 파일                            | 역할                                                            |
| ------------------------------- | --------------------------------------------------------------- |
| `.github/workflows/pr-ci.yml`   | PR 이벤트, 권한, 실행 순서, 고정 이름 `CI Final` 정의           |
| `.github/ci/services.json`      | CI에 등록할 서비스의 ID와 저장소 상대 경로                      |
| `.github/ci/check-services.mjs` | 등록 형식·필수 파일 검사, 준비 상태 요약, 후속 작업용 출력      |
| `.github/ci/final-check.mjs`    | 필수 선행 작업 결과를 최종 종료 코드에 반영                     |
| `.github/ci/ci.test.mjs`        | 임시 폴더에서 실제 검사 명령을 실행하는 재현 가능한 자체 테스트 |

두 검사 스크립트는 콘솔에 결과를 출력하고, GitHub Actions에서는 `GITHUB_STEP_SUMMARY` 파일에도
Markdown을 기록합니다. 이 파일의 내용이 실행 화면의 Summary에 나타납니다.

추가 모듈 `.github/ci/service-config.mjs`는 기존 서비스 등록·필수 파일·경로 검증을 공유합니다.
`.github/ci/run-services.mjs`는 서비스 명령을 실행하고 단계별 결과를 기록합니다.
서비스 종류별 작업 안에서는 등록된 서비스를 순서대로 검사합니다. 한 서비스가 실패해도 다음 서비스의 결과를 수집합니다.

## 서비스 등록

서비스 담당자와 실제 경로를 정하고 필요한 프로젝트 파일을 준비한 후
`.github/ci/services.json`의 `services` 배열에 항목을 추가합니다.

```json
{
  "services": [
    {
      "id": "auth",
      "path": "services/auth-service"
    }
  ]
}
```

위 경로는 등록 방법을 설명하는 예시입니다. 실제 서비스 코드 폴더명은 담당자와 정한 값을 사용합니다.
등록 항목은 `id`와 `path` 두 필드로 구성합니다.

- Java 서비스 ID는 `auth`, `menu`, `inventory`, `order`, `payment`, `cooking`입니다.
- 프론트엔드 ID는 `web-frontend`입니다.
- `path`에는 저장소 기준 상대 경로를 쓰며 구분자는 `/`를 사용합니다.
- ID와 경로는 중복 등록할 수 없습니다.
- 절대 경로, `..`, 빈 경로, 저장소 외부 파일을 가리키는 심볼릭 링크는 검사에 실패합니다.
- 등록 파일의 JSON·구조 오류와 등록 파일 누락도 실패합니다.
- 등록하지 않은 서비스는 폴더 존재 여부와 관계없이 `미구현·미등록`으로 표시합니다.
  실제 코드가 추가되면 서비스 등록도 함께 리뷰해야 합니다.

### 필수 파일

다음 목록은 이번 공통 CI의 파일 준비 검사 기준입니다.

| 서비스 종류                 | 등록 경로 아래의 필수 파일                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------ |
| Java / Gradle               | `gradlew`, `gradle/wrapper/gradle-wrapper.jar`, `gradle/wrapper/gradle-wrapper.properties` |
| Java / Gradle 빌드 정의     | `build.gradle` 또는 `build.gradle.kts`                                                     |
| Java / Gradle 프로젝트 정의 | `settings.gradle` 또는 `settings.gradle.kts`                                               |
| React / npm                 | `package.json`, `package-lock.json`                                                        |

등록 서비스에 필수 파일이 없거나 파일 위치에 디렉터리가 있으면 `설정 오류`와 누락 목록을 표시하고
종료 코드 `1`을 반환합니다. 필수 파일이 모두 있으면 `필수 파일 준비됨`으로 표시합니다.

파일 내용과 실제 프로그램 동작은 Java·React 서비스 검사에서 확인합니다.
Java 21·Spring Boot 4.1.2 설정, Gradle Wrapper의 호환 버전, Spotless 설정,
React·npm 스크립트·Prettier 설정은 서비스 담당자와 함께 검증할 항목입니다.
각 서비스의 기존 Gradle Wrapper, 빌드 정의, npm 스크립트, lockfile 및 포맷 설정을 사용합니다.

## Java·React 서비스 검사

준비 검사는 기존 `registered_count`, `ready_services`와 함께 `java_count`, `node_count`를 출력합니다.
`ready_services`는 `id`, `kind`, `path`를 가진 배열이며 Java는 `java`, React는 `node`입니다.
필수 파일 오류가 있으면 준비 검사가 실패하고 실행 대상 목록은 빈 배열이 됩니다.
서비스 실행기와 최종 집계도 현재 등록 파일과 경로를 다시 검증합니다.

### Java

GitHub의 `ubuntu-24.04` 실행기가 제공하는 `JAVA_HOME_21_X64`를 선택하고,
실제 Java specification version이 21인지 확인합니다. 준비에 실패하면 서비스 작업도 실패합니다.

서비스 등록 경로에서 다음 명령을 순서대로 실행합니다.

```sh
sh ./gradlew --no-daemon --console=plain spotlessCheck
sh ./gradlew --no-daemon --console=plain test
sh ./gradlew --no-daemon --console=plain build
```

각 프로젝트의 Wrapper가 해당 프로젝트에 기록된 Gradle 배포본을 사용합니다.
CI는 Gradle 버전, 빌드 정의 또는 Wrapper 파일을 변경하지 않습니다.
`sh ./gradlew` 실행은 Wrapper 파일의 실행 권한에 의존하지 않습니다.
`spotlessCheck`, `test`, `build`는 현재 확인한 서비스의 표준 작업명입니다.
Spotless는 집계 작업과 실제 하위 `spotless*Check` 작업의 결과를 함께 확인합니다. 하위 검사 기록 누락은 확인 불가, 하위 검사 전체 생략은 미실행으로 실패 처리합니다.
Spotless 작업이 없으면 설정 오류로 실패합니다. 다른 작업명·다중 모듈 구성이 필요한 서비스는 등록 전에 담당자와 실행 계약을 확인합니다.

단계 실패 시 해당 서비스의 나머지 단계는 미실행으로 기록됩니다.
Gradle `test`의 `NO-SOURCE`·`SKIPPED`는 미실행으로 기록하며 필수 검사 미완료로 실패합니다.
테스트 작업의 실행 로그를 확인할 수 없으면 `확인 불가`로 실패합니다.
`UP-TO-DATE`·`FROM-CACHE`는 `기존 결과 재사용`으로 구분하여 기록합니다.
Gradle `build`에 연결된 테스트·포맷 작업은 해당 프로젝트의 기존 의존 관계에 따라 실행됩니다.

#### Auth DB 통합 테스트용 PostgreSQL 서비스 컨테이너(#333)

`java_ci`는 `postgres:16.16-alpine` 서비스 컨테이너로 `auth_registration_test` DB를 준비합니다.
DB 환경 변수 누락으로 생략되던 Auth 회원가입·세션 PostgreSQL 통합 테스트 23개를 실행하기 위한 구성입니다.
`pg_isready` 헬스체크 후 `checks` 단계에 `AUTH_DB_TEST_URL`, `AUTH_DB_TEST_USERNAME`, `AUTH_DB_TEST_PASSWORD`를 전달하며,
URL은 `127.0.0.1`과 GitHub Actions가 할당한 임의 호스트 포트를 사용합니다. 서비스 실행기의 자식 Gradle 프로세스도 이 환경 변수를 상속합니다.

러너 안에서만 사용하는 일회용 테스트 DB이므로 `POSTGRES_HOST_AUTH_METHOD: trust`와 빈 테스트 비밀번호를 사용하고,
워크플로에 비밀번호를 기록하지 않습니다. 이 trust 인증은 해당 러너의 테스트 DB에만 한정하며 dev/prod DB에는 적용하지 않습니다.
Menu DB 통합 테스트는 #333의 범위 밖입니다.

### React

Node.js 24에서 서비스 등록 경로를 기준으로 실행합니다.

```sh
npm ci
npm run format:check
npm run build
```

실행 전 `package.json`의 `format:check`, `build` 스크립트가 비어 있지 않은지 확인합니다.
lockfile·의존성 불일치와 설치 실패는 `npm ci`의 실패로 반영합니다.
설치 또는 포맷 검사 실패 후 남은 단계는 미실행으로 기록합니다.
프론트엔드 테스트 단계는 `미실행 — 프론트엔드 테스트 단계 미설정`으로 표시합니다.
이번 React 검사 항목은 설치·포맷·빌드입니다.
npm의 세부 버전·프로젝트별 추가 설치 옵션은 서비스 설정과 담당자 합의를 확인합니다.

### 실행 결과와 최종 판정

각 서비스 작업은 `GITHUB_STEP_SUMMARY`에 준비·의존성 설치·포맷·테스트·빌드 상태와 미실행 사유를 기록합니다.
`service_results` 출력에는 서비스 ID·종류·경로와 각 단계의 `status`, `reason`이 들어갑니다.
성공, 실패, 미실행, 기존 결과 재사용, 확인 불가를 구분합니다.
Java 의존성 준비는 Wrapper 명령 안에서 진행되며 별도 설치 단계는 미실행으로 표시합니다.

`CI Final`은 `readiness`, `java_ci`, `react_ci`, `image_ci`, `image_publish`를 직접 `needs`로 연결합니다.
준비 검사 출력과 현재 등록 상태, 서비스 결과의 ID·종류·경로·개수·중복 여부 및 단계 상태를 확인합니다.

| 상황                                     | 서비스 검사 상태                       | 최종 판정                          |
| ---------------------------------------- | -------------------------------------- | ---------------------------------- |
| 준비 검사 성공, 해당 종류 등록 0개       | 대상 없음에 따른 정상 생략             | 통과 가능, 서비스 검사 미실행 표시 |
| 등록된 서비스의 필수 검사 완료           | 실제 성공 또는 Gradle 기존 결과 재사용 | 통과 가능                          |
| 등록된 서비스의 파일·필수 명령 누락      | 설정 오류                              | 실패                               |
| 필수 검사 실패·취소                      | 실패·취소                              | 실패                               |
| 등록 대상이 있는데 작업 생략             | 비정상 생략                            | 실패                               |
| 서비스 결과 누락·잘못된 JSON·단계 미실행 | 확인 불가 또는 미완료                  | 실패                               |
| 공통 CI 자체 테스트·준비 검사 실패       | 서비스 검사 미실행 가능                | 실패                               |

기본 권한 `contents: read`, PR 실행 조건, 고정 이름 `CI Final`을 유지합니다.
`if: always()`로 선행 작업 실패 후에도 최종 집계를 시도합니다.
워크플로 전체 취소나 GitHub 실행기 장애로 최종 작업 자체가 취소될 수 있습니다.
그 경우에도 해당 PR의 필수 검사가 성공으로 완료된 상태가 되지 않습니다.
준비·환경 설정 단계에서 실패하여 상세 결과가 없으면 실행 여부를 `확인 불가`로 보고합니다.

## 로컬 검증

Node.js 24에서 저장소 루트 기준으로 실행합니다.

```powershell
node --version
node --test .github/ci/ci.test.mjs .github/ci/image-ci.test.mjs .github/ci/dev-image-tags.test.mjs .github/ci/image-scope.test.mjs .github/ci/prod-promote.test.mjs
node .github/ci/check-services.mjs
```

기존 57개 검증 사례를 유지하고 서비스 조합·명령 누락·단계 실패·취소·정상/비정상 생략·결과 누락 테스트를 추가했습니다.
기존 최종 검사 테스트의 입력 준비에는 새 필수 작업 두 개와 준비 검사 출력을 추가했습니다.
기존 테스트 본문의 검증 조건은 유지합니다.

자체 테스트는 OS 임시 폴더에 등록 JSON과 필수 파일 모형을 만들고 종료 시 정리합니다.
서비스 실행 테스트는 명령 실행 함수를 대체하여 호출 명령·경로와 성공·실패 출력을 재현합니다.
실제 Node 자식 프로세스의 출력·종료 코드도 별도로 확인합니다.
이 결과는 CI 제어 로직의 로컬 검증이며 서비스 Gradle·npm 빌드 성공 여부는 GitHub의 실제 프로젝트 검사에서 확인합니다.

등록 0개의 전체 흐름은 다음 PowerShell 명령으로 재현합니다.
출력·요약 파일은 OS 임시 폴더에 생성합니다.

```powershell
$ciTemp = Join-Path ([System.IO.Path]::GetTempPath()) ("peakorder-ci-manual-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $ciTemp | Out-Null
$env:GITHUB_OUTPUT = Join-Path $ciTemp 'readiness-output.txt'
$env:GITHUB_STEP_SUMMARY = Join-Path $ciTemp 'summary.md'
try {
    node .github/ci/check-services.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Readiness failed' }
    $ciOutputs = @{}
    Get-Content -LiteralPath $env:GITHUB_OUTPUT | ForEach-Object {
        $ciParts = $_ -split '=', 2
        $ciOutputs[$ciParts[0]] = $ciParts[1]
    }
    if ($ciOutputs.registered_count -ne '0') { throw '등록 0개 상태에서 실행하세요' }
    $env:CI_NEEDS_JSON = @{
        readiness = @{ result = 'success'; outputs = $ciOutputs }
        java_ci = @{ result = 'skipped' }
        react_ci = @{ result = 'skipped' }
    } | ConvertTo-Json -Depth 8 -Compress
    node .github/ci/final-check.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Final check failed' }
    Get-Content -LiteralPath $env:GITHUB_STEP_SUMMARY
} finally {
    Remove-Item Env:GITHUB_OUTPUT, Env:GITHUB_STEP_SUMMARY, Env:CI_NEEDS_JSON -ErrorAction SilentlyContinue
    $ciResolvedTemp = [System.IO.Path]::GetFullPath($ciTemp)
    if ([System.IO.Path]::GetDirectoryName($ciResolvedTemp) -eq [System.IO.Path]::GetTempPath().TrimEnd('\', '/') -and
        [System.IO.Path]::GetFileName($ciResolvedTemp).StartsWith('peakorder-ci-manual-')) {
        Remove-Item -LiteralPath $ciResolvedTemp -Recurse -Force
    }
}
```

기존 GitHub Actions 환경 변수를 사용하는 셸에서는 별도 PowerShell 세션으로 수동 검증합니다.

## 외부 도구와 버전

Java는 GitHub 실행기의 사전 설치된 JDK 21을 사용합니다.
제공 환경 변수는 [공식 실행기 이미지 문서](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md#java)에서 확인할 수 있습니다.
런타임 라이브러리 추가 없이 아래 도구를 사용합니다. 외부 Action은 GitHub 공식 Action만 사용합니다.
실제 JDK 패치 버전은 GitHub 실행 로그에 기록됩니다.

Java 검사(`java_ci`)는 `actions/cache`로 Gradle 의존성(`~/.gradle/caches/modules-2`)과 Wrapper 배포판(`~/.gradle/wrapper/dists`)을 캐시합니다(#328).
GitHub 호스트 실행기는 IP를 공유하기 때문에, 매번 Maven Central에서 전부 내려받으면 `429 Too Many Requests`로 실패할 수 있습니다.
캐시 키는 서비스별 `build.gradle`·`settings.gradle`·`libs.versions.toml`·`gradle-wrapper.properties`의 해시입니다.
빌드 설정이 바뀌면 새 키로 저장하고, 그 전까지는 `restore-keys`로 가장 최근 캐시를 복원해 바뀐 의존성만 내려받습니다.
PR 실행은 main push 실행이 저장한 캐시를 읽을 수 있지만, PR 실행이 저장한 캐시는 해당 PR 안에서만 보이므로 main 캐시를 덮어쓰지 않습니다.
빌드 결과물과 테스트 결과는 캐시하지 않으므로 검사는 매번 새로 실행됩니다.
`modules-2`의 잠금 파일(`*.lock`)과 `gc.properties`는 Gradle 안내대로 캐시에서 제외합니다. 이전 실행의 잠금 파일이 복원되면 드물게 대기가 생길 수 있기 때문입니다.
이미지 빌드(Dockerfile 안의 Gradle)는 이 캐시를 사용하지 않습니다.

| 도구                 | 버전                                               | 사용 이유                                            |
| -------------------- | -------------------------------------------------- | ---------------------------------------------------- |
| `actions/checkout`   | 7.0.1 / `3d3c42e5aac5ba805825da76410c181273ba90b1` | 실행 대상 PR 코드 가져오기                           |
| `actions/setup-node` | 7.1.0 / `949feb2413d6458794dcd2491c4babbbce0c15c1` | 팀 기준 Node.js 24 실행 환경 설정                    |
| `actions/cache`      | 6.1.0 / `55cc8345863c7cc4c66a329aec7e433d2d1c52a9` | Java 검사의 Gradle 의존성·Wrapper 배포판 캐시        |
| Node.js              | CI는 24 계열, 로컬 검증은 24.22.3                  | 내장 파일 API·테스트 실행기 사용                     |
| actionlint           | 1.7.12                                             | 로컬에서 GitHub Actions YAML·표현식·작업 의존성 검사 |
| Prettier             | 3.10.1                                             | 새 JavaScript·JSON·YAML·문서의 로컬 포맷 검사        |

Actions는 버전 주석과 전체 커밋 SHA로 고정합니다.
actionlint는 검증할 때만 OS 임시 폴더에서 사용하고, Prettier는 버전을 지정해 npm 임시 실행으로 사용합니다.
검사 스크립트에는 외부 런타임 라이브러리가 없습니다.

공식 참고 자료는 [워크플로 문법](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax),
[needs 컨텍스트](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#needs-context),
[실행 요약](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#adding-a-job-summary),
[checkout 7.0.1](https://github.com/actions/checkout/releases/tag/v7.0.1),
[setup-node 7.1.0](https://github.com/actions/setup-node/releases/tag/v7.1.0)에서 확인할 수 있습니다.

## GitHub 게시 후 확인할 항목

로컬 검증과 함께 다음 항목을 실제 PR에서 확인해야 합니다.

- `main` 대상 PR 생성·코드 업데이트에 워크플로가 실행되는지
- Actions 허용 정책과 GitHub 실행 환경에서 고정한 Actions가 정상 실행되는지
- 등록 0개일 때 Summary에 미등록 상태와 서비스 빌드·테스트 미실행이 표시되는지
- 일시적인 검증 변경으로 필수 파일 누락을 만들었을 때 `Service readiness`와 `CI Final`이 함께 실패하는지
- 오류를 수정한 최신 PR 커밋에서 다시 통과하는지
- `CI Final`을 필수 검사로 지정할지 저장소 관리자가 확인했는지
- CI/CD 공통 인프라 변경으로 작성자 외 팀원 1명이 리뷰 승인했는지

이미지 CI의 실제 GitHub Actions 실행과 게시 검증은 아래 절차를 따릅니다. 서비스 코드 검사의 기존 검증 결과와 이미지 빌드·게시 검증을 각각 기록합니다.

## 컨테이너 이미지 CI — Issue #73

[Issue #73](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/73)의 현재 범위는 이미지 빌드와 GHCR 게시입니다.
제공된 Notion 원문의 `인프라 설계 초안` 6절은 GitHub Actions 검사·테스트·이미지 빌드 후 GHCR 게시를 확정 사항으로 명시합니다.
`피크오더 팀 공통 규칙` 6절은 버전 또는 커밋 해시 이미지 태그와 latest 금지를 명시하고, `Project Canvas · 프로젝트 기획서` 8절은 React·Nginx를 포함합니다.
원문에 명시되지 않은 Trivy 검사와 취약점 필수 차단은 사용자 요청에 따라 이번 구현 범위에서 제외했습니다. 이전 검사에서 발견한 취약점은 PR #79의 후속 검토 기록으로 관리합니다.

이미지는 실행에 필요한 프로그램과 라이브러리를 묶은 결과물이고, GHCR은 그 이미지를 저장하는 GitHub 저장소입니다.

### 실행 조건과 권한

| 이벤트          | 코드 검사                  | 이미지 빌드            | GHCR 게시                     |
| --------------- | -------------------------- | ---------------------- | ----------------------------- |
| main 대상 PR    | 등록된 Java·React 검사     | 코드 검사 통과 후 실행 | 미실행                        |
| main push       | 병합된 커밋으로 재검사     | 코드 검사 통과 후 실행 | 모든 이미지 빌드 통과 후 실행 |
| 등록 서비스 0개 | 공통 자체 테스트·준비 검사 | 대상 없음·미실행       | 대상 없음·미실행              |

PR의 `image_ci` 작업은 읽기 권한으로 실행합니다. main의 `image_publish`에만 `packages: write`를 부여합니다.
main 게시 작업은 코드 검사 상세 결과도 다시 집계한 뒤 이미지를 만듭니다.
이미지 빌드·Docker 준비 오류, 필수 단계 미실행, 비정상 생략은 `CI Final` 실패에 반영합니다.
이벤트에 해당하지 않는 이미지 작업 하나의 생략과 등록 0개인 경우의 생략은 정상 생략으로 구분합니다.

### 공통 컨테이너 빌드 정의

| 파일                                     | 역할                                                                       |
| ---------------------------------------- | -------------------------------------------------------------------------- |
| `.github/ci/image-ci.mjs`                | 등록 목록·경로 재검증, 컨텍스트 준비, 이미지 빌드·게시·결과 검증           |
| `.github/ci/image-ci.test.mjs`           | 임시 폴더와 모의 명령으로 이미지 단계·게시 조건·최종 판정 회귀 검증        |
| `.github/ci/docker/java.Dockerfile`      | Java 21에서 프로젝트의 Gradle Wrapper로 bootJar 생성, Java 21 JRE에서 실행 |
| `.github/ci/docker/react.Dockerfile`     | Node.js 24에서 npm ci·build 실행, Nginx로 dist 제공                        |
| `.github/ci/docker/nginx.conf`           | 8080 포트와 React 화면 경로 새로고침 처리                                  |
| `.github/ci/docker/context.dockerignore` | 빌드 결과·node_modules·.env 파일 등을 컨텍스트에서 제외                    |

CI가 공통 Dockerfile을 명시하여 사용합니다. Java 프로젝트의 기존 Gradle 버전·의존성을 따르며 표준 bootJar가 실행 가능한 JAR 하나를 만들어야 합니다.
Java의 테스트와 Spotless는 선행 서비스 CI에서 실행합니다.
React는 현재 Vite 프로젝트의 `dist` 결과물을 제공하고 `format:check`는 선행 React CI에서 실행합니다.
다중 모듈, 다른 출력 디렉터리, 특수 OS 의존성이 필요한 프로젝트는 등록 전에 담당자와 빌드 계약을 확인합니다.
Nginx의 `/api` 전달이나 런타임 환경 변수 주입은 이번 공통 정적 파일 제공 범위에서 제외합니다.

컨텍스트는 서비스 경로 아래의 Git 추적 파일만 임시 디렉터리에 복사합니다.
외부 경로·심볼릭 링크·일반 파일이 아닌 경로를 차단하고, 임시 디렉터리는 검사 종료 시 정리합니다.

### 도구와 이미지 버전

- Java 빌더·실행 이미지는 `eclipse-temurin:21-jdk-alpine`, `eclipse-temurin:21-jre-alpine`입니다.
- 프론트엔드 빌더는 `node:24-alpine`, 실행 이미지는 `nginx:1.30.6-alpine`입니다.
- Java·Node 베이스 태그는 같은 메이저 버전 안에서 갱신될 수 있습니다. 매번 `--pull`로 가져와 빌드합니다.
- Docker CLI는 GitHub Ubuntu 실행기의 제공 도구를 사용합니다.
- 기존 checkout·setup-node의 버전과 전체 고정 SHA를 유지합니다.

공식 자료는 [Nginx 공식 이미지](https://hub.docker.com/_/nginx),
[GitHub Packages 게시 권한](https://docs.github.com/en/packages/managing-github-packages-using-github-actions-workflows/publishing-and-installing-a-package-with-github-actions)을 참고했습니다.

### GHCR 이름·태그와 게시 조건

이미지 주소는 다음 규칙을 사용합니다. 저장소 경로는 소문자로 변환합니다.

```text
ghcr.io/ktcloud-cloudnative-2026/team02-5xx/<서비스 ID>:sha-<전체 40자리 커밋 SHA>
```

PR에서는 PR 병합 검증 커밋의 SHA를 로컬 이미지 태그로 사용합니다.
main push에서는 병합된 main 커밋의 SHA를 사용합니다.

모든 이미지의 빌드를 끝낸 뒤 게시 단계가 시작됩니다.
게시 직전에 모든 로컬 이미지 ID를 확인하여 빌드한 동일 이미지를 push합니다.
토큰은 게시 단계의 환경 변수와 Docker 표준 입력으로 전달합니다.
Docker 로그인 정보는 실행기 임시 DOCKER_CONFIG에 저장하고 게시 후 logout을 실행합니다.
소스 저장소·커밋을 OCI 라벨에 기록하여 GHCR 이미지의 출처를 연결합니다.

게시 중 네트워크·권한 오류가 나면 작업과 CI Final이 실패합니다. 앞서 성공한 이미지의 게시 상태도 Summary에 남습니다.
GHCR은 이미지를 하나씩 업로드하므로 중간 실패 시 일부 이미지가 먼저 게시될 수 있습니다.
실패 후 같은 main 실행을 재시도하면 새 빌드 결과로 게시합니다.

### 저장소 관리자가 확인할 설정

1. 조직이 이 저장소의 GitHub Actions에서 GHCR 패키지 생성을 허용하는지 확인합니다.
2. 기존 동명 GHCR 패키지가 있다면 해당 패키지의 Actions 접근 권한에 이 저장소가 쓰기 권한을 갖는지 확인합니다.
3. 기본 제공 GITHUB_TOKEN을 사용합니다. 패키지 공개 범위는 저장소 관리자와 확인합니다.
4. `CI Final`을 main의 필수 검사로 적용할지 저장소 관리자와 확인합니다.
5. 공통 인프라 변경이므로 작성자 외 팀원 1명의 승인을 받습니다.

### 검증 방법과 현재 한계

```sh
node --test .github/ci/ci.test.mjs .github/ci/image-ci.test.mjs .github/ci/dev-image-tags.test.mjs .github/ci/image-scope.test.mjs .github/ci/prod-promote.test.mjs
node .github/ci/check-services.mjs
```

새 자체 테스트는 Docker 명령을 모의 실행합니다. 실제 이미지 빌드·게시 결과는 GitHub에서 별도로 확인합니다.
Java만·React만·전체 7개·0개 등록, 빌드·Docker 준비 실패, 이미지 결과 누락·손상·ID 변경, 게시 권한·로그인·push 오류,
PR 게시 조건, 정상·비정상 생략, CI Final 실패 전파를 재현합니다.
기존 153개 자체 테스트를 유지하며 이미지 빌드·게시 검증 58개를 포함해 총 211개를 실행합니다.

실제 검증은 다음 순서로 기록합니다.

- PR의 등록 서비스별 이미지 빌드, Summary, GHCR 게시 정상 생략 및 CI Final 확인
- 승인·병합 후 main push에서 코드 재검사·이미지 빌드·GHCR 게시 확인
- 각 게시 이미지의 SHA 태그, 출처 라벨, 빌드 ImageID 및 게시 결과 확인
- 별도 검증 환경에서 이미지 기동·HTTP 응답 확인

로컬 PC에 Docker 엔진이 없으면 실제 이미지 검증은 미실행으로 기록합니다.
actionlint 1.7.12와 Prettier 3.10.1을 사용하며 ShellCheck는 별도로 실행하지 않았습니다.
현재 7개 서비스가 등록되어 있다. Inventory #70은 main에 포함됐으며 위 최초 CI 검증 수치와 당시 준비 상태는 역사적 기록으로 구분한다.

## dev 이미지 태그 갱신 PR 자동 생성 — Issue #281

main push에서 `Image build and GHCR`가 성공하면 `Dev image tag PR` 작업이 실행됩니다.
배포 경로(Git PR → Argo CD)와 `latest` 금지는 그대로이며, 사람이 만들던 dev 태그 PR 작성만 자동화합니다.

1. 이번 main 실행에서 게시에 성공한 이미지만 대상으로 합니다.
2. 서비스마다 현재 dev 태그의 커밋에서 새 main 커밋까지 `services/<서비스>/` 또는 공통 Dockerfile(`.github/ci/docker/`)이 바뀌었는지 비교합니다.
   main push마다 등록 이미지 전체를 다시 게시하므로, 둘 다 바뀌지 않은 서비스는 불필요한 Pod 재시작을 막기 위해 건너뜁니다.
   공통 Dockerfile을 넣은 것은 #598부터입니다. #583(베이스 패키지 갱신)은 Dockerfile만 바꿔서, 자동 PR #595에서 auth·web-frontend가 빠졌습니다. CI 스크립트·Trivy 예외 파일은 이미지 내용을 바꾸지 않아 비교하지 않습니다.
3. 바뀐 서비스의 `deploy/apps/<서비스>/overlays/dev/kustomization.yaml` `newTag`만 `sha-<main 커밋 전체 SHA>`로 바꿉니다. base·prod는 바꾸지 않습니다.
4. `infra/auto-dev-image-tags-<짧은 SHA>` 브랜치로 PR을 만들고, 이전에 열린 자동 PR은 대체 안내 후 닫습니다. 강제 push는 하지 않습니다.
5. PR 본문에 서비스별 이전·새 태그와 Argo CD 자동 Sync 여부를 적고 `Refs #281`로 추적 Issue를 연결합니다.

자동 PR도 일반 배포 PR과 같이 작성자 외 팀원 1명의 승인 후 Squash and merge합니다. 자동 병합은 하지 않습니다.
현재 Dev 서비스 Application 7개는 자동 Sync다(#291). 자동 생성 본문은 Application 설정을 읽어 Sync 방식을 표시하며 플랫폼/Prod는 수동 정책을 유지한다. 생성 PR도 사람 승인·병합이 필요하다.

### 토큰

기본 `GITHUB_TOKEN`은 이 저장소에서 PR을 만들 수 없고, 만들더라도 그 PR에서 CI가 실행되지 않습니다.
그래서 PR 생성과 브랜치 push에는 Actions Secret `PEAKORDER_DEV_TAG_TOKEN`만 사용합니다.

- 필요한 권한: 이 저장소의 Contents 읽기·쓰기, Pull requests 읽기·쓰기 (Fine-grained PAT 또는 GitHub App 설치 토큰)
- 토큰 값은 Git·문서·로그에 기록하지 않습니다.
- Secret이 없으면 PR을 만들지 않고, 바꿀 내용만 Job Summary에 남긴 뒤 성공으로 끝납니다.

워크플로 권한은 `contents: read`만 사용하고 `packages: write`는 기존 게시 작업에만 둡니다.
이 작업은 `CI Final`의 판정 대상이 아닙니다. 태그 PR 생성이 실패해도 이미 게시된 이미지와 main 검사 결과는 바뀌지 않습니다.

### 검증

`.github/ci/dev-image-tags.test.mjs`가 sha 태그 읽기·교체, `latest`·짧은 태그 거부, 게시 성공 이미지만 선택, 소스 변경 유무와
알 수 없는 이전 커밋 구분, 변경 없음 시 미수정, 토큰 없음 시 PR 미생성, 대체 PR 정리 범위, 워크플로 실행 조건과 권한을 재현합니다.
기존 211개와 함께 총 227개를 실행합니다. Issue #307의 `.github/ci/image-scope.test.mjs` 12개를 더해 총 239개입니다.

## prod 이미지 승격 PR — Issue #553

`Prod image promotion PR` 워크플로(`.github/workflows/prod-promote.yml`)는 Actions 화면에서 수동으로 실행합니다(main 기준만). dev overlay에서 검증 중인 이미지를 그대로 prod로 올리는 PR만 만들고, 배포 경로(Git PR → 승인 → Squash and merge → prod Argo CD 수동 Sync)는 바꾸지 않습니다.

| 입력 | 내용 |
| --- | --- |
| `services` | 승격할 서비스 id(쉼표 구분, 예: `auth,menu`) 또는 `all` |
| `require_signature` | 켜면 cosign 서명(#543)이 확인되지 않는 이미지에서 실패하고 PR을 만들지 않음. 기본값은 끔(보고만) |

1. 서비스마다 `overlays/dev/kustomization.yaml`의 `sha-<SHA>` 태그를 읽습니다.
2. GHCR에서 그 태그의 digest를 조회합니다(익명 pull 토큰, 매니페스트 HEAD).
3. `cosign verify`로 `pr-ci.yml@refs/heads/main` 서명 여부를 확인합니다.
4. `overlays/prod/kustomization.yaml` 이미지 항목을 `newTag`·`digest`로 바꿉니다. 렌더 결과는 `…:sha-<SHA>@sha256:…`이고 실행 이미지는 digest로 고정됩니다. 이전 승격 설명 주석은 지우고 근거는 PR에 남깁니다.
5. prod가 이미 같은 태그·digest인 서비스는 건너뜁니다. 태그가 같아도 digest가 없으면 digest를 추가하므로, Sync 시 해당 Deployment가 재시작됩니다.
6. `infra/auto-prod-promote-<실행 ID>` 브랜치로 PR을 만듭니다. 본문에 이전·새 태그, digest, 서명 여부, dev 실행 digest 대조 명령, 수동 Sync 안내를 적고 `Refs #553`으로 연결합니다.

- 토큰은 dev 태그 PR과 같은 `PEAKORDER_DEV_TAG_TOKEN`(Contents·Pull requests 읽기·쓰기)을 씁니다. 없으면 계획만 Summary에 남기고 PR은 만들지 않습니다.
- 워크플로 권한은 `contents: read`뿐이고, 입력값은 환경변수로만 스크립트에 넘깁니다.
- 태그 형식 오류, overlay·이미지 항목 없음, GHCR 조회 실패, 서명 필수인데 서명 없음은 실패로 끝나며 PR을 만들지 않습니다.
- 검증: `.github/ci/prod-promote.test.mjs` 7개(대상 선택, overlay 교체·CRLF, GHCR 조회, 계획·건너뜀, 서명 필수 실패, PR 본문, 워크플로 권한·입력 전달).

## 외부 다운로드 실패 줄이기 — Issue #307

Maven Central `429 Too Many Requests`와 Gradle 배포본 다운로드 timeout으로 코드와 무관한 CI 실패가 반복되어, 새 도구 없이 두 가지를 적용합니다.

### PR에서는 바뀐 서비스만 이미지 빌드

- PR의 `Image build`와 `CI Final`은 `CI_IMAGE_SCOPE=changed`로 실행합니다.
- PR 병합 검증 커밋(`HEAD`)과 첫 번째 부모(병합 대상 main) 사이에서 바뀐 파일을 보고, `services/<서비스>/` 아래가 바뀐 서비스만 빌드합니다. 이를 위해 두 작업은 `fetch-depth: 2`로 checkout합니다.
- 이미지 빌드 공통 파일(`.github/ci/docker/`, `image-ci.mjs`, `service-config.mjs`, `services.json`, `pr-ci.yml`)이 바뀌었거나, 병합 커밋이 아니어서 판단할 수 없으면 전체를 빌드합니다.
- 바뀐 서비스가 없으면(예: 배포 YAML·문서만 변경) Docker를 실행하지 않고 성공하며, Summary에 생략한 서비스를 표시합니다.
- **main push는 지금처럼 등록 서비스 전체를 빌드·게시합니다.** dev 태그 자동 PR(#281)이 해당 main SHA로 게시된 이미지를 기준으로 동작하기 때문입니다.
- Java·React 서비스 CI(코드 검사)는 이번 변경과 관계없이 지금처럼 전체를 실행합니다.

### 다운로드 대기·재시도

- 각 Java 서비스의 `gradle/wrapper/gradle-wrapper.properties` `networkTimeout`을 10초에서 60초로 늘렸습니다.
- Java 서비스 CI(코드 검사)와 Docker 이미지 빌드의 Gradle 실행에 `-Dorg.gradle.internal.repository.max.retries=5`, `-Dorg.gradle.internal.repository.initial.backoff=2000`을 지정해, 의존성 저장소의 일시적 네트워크 오류 재시도를 늘렸습니다(Gradle 기본값 3회·125ms). 429 응답이 재시도 대상인지는 실제 실행 결과로 확인합니다.

### 겹치는 실행 자동 취소

워크플로 수준 `concurrency`로 같은 PR의 이전 실행을 새 실행이 시작될 때 자동 취소합니다. 커밋 push, PR 본문 수정(`edited`), Ready 전환이 연달아 일어나도 마지막 실행 하나만 끝까지 돕니다. main push는 커밋마다 이미지를 게시해야 하므로 SHA별 그룹으로 두고 취소하지 않습니다. 취소된 실행에서도 `CI Final`은 `always()` 조건으로 실행되어 실패를 남기므로, 취소된 실행이 통과로 오인되지 않습니다.

### 로그 정리

이미지 빌드 컨텍스트를 만들 때 `git ls-files` 결과(서비스 파일 목록)를 로그에 그대로 출력하지 않고, 복사한 파일 개수만 남깁니다. 파일 목록은 전체 로그의 약 11~20%를 차지했고, 파일 이름(`ErrorCode.java` 등) 때문에 로그에서 `error`를 검색하면 실제 오류보다 먼저 걸렸습니다.

### Java 이미지 빌드의 Gradle 캐시 재사용 — Issue #520

이미지 빌드는 Docker 안에서 서비스마다 Gradle 의존성을 새로 내려받아, main push(7개 전체 빌드)나 공통 파일 변경 PR에서 Maven Central 429로 실패했다(2026-12-08 main 게시 실패, PR #515 3회 실패).

- 이미지 작업(`image_ci`·`image_publish`)이 `java_ci`와 같은 경로·키로 Gradle 캐시를 **복원만** 한다(`actions/cache/restore`, 저장 안 함).
- 복원한 `~/.gradle/caches`를 `docker build --build-context gradle-ro-cache=...`로 넘기고, Dockerfile이 Gradle 기본 기능 `GRADLE_RO_DEP_CACHE`로 읽기 전용 사용한다.
- 캐시가 없으면(첫 실행·로컬 빌드) 인자를 붙이지 않는다. Dockerfile의 빈 `gradle-ro-cache` 단계가 쓰여 지금처럼 내려받는다.
- 로컬 확인: Maven Central·Gradle 플러그인 포털 주소를 막은 상태에서 캐시를 넘긴 빌드는 성공, 캐시 없는 빌드는 다운로드를 시도했다.

### 다음 단계 후보

Gradle 의존성·Wrapper 캐시는 #329로 적용됐다(잠금 파일·gc.properties 제외). 이미지 빌드의 의존성 캐시 재사용은 #520으로 적용됐다. Java CI jar의 이미지 빌드 재사용과 Java·React 코드 CI의 변경 범위 실행은 후속 후보다.

## 이미지 취약점 검사(Trivy) — Issue #512

PR(`image_ci`)과 main(`image_publish`)에서 이미지를 빌드한 직후, 같은 작업 안에서 Trivy로 이미지마다 취약점을 검사한다. 검사를 통과하지 못하면 작업이 실패하므로 main에서는 GHCR 게시와 dev 태그 PR이 실행되지 않는다.

| 항목 | 내용 |
| --- | --- |
| 도구 | `aquasec/trivy:0.77.0`, digest 고정(`CI_TRIVY_IMAGE`). 빌드된 로컬 이미지를 Docker 소켓으로 검사(`--image-src docker --scanners vuln`) |
| 차단 | **수정 버전이 있는 CRITICAL 1건 이상** → 이미지 작업 실패, 게시 차단 |
| 보고 | HIGH 이하, 수정 버전이 없는 CRITICAL → 건수만 Summary에 표시(`CRITICAL / HIGH (수정 가능)`) |
| 누락 시 | 워크플로가 `CI_IMAGE_SCAN=required`를 주므로 Trivy 설정이 빠지거나 결과가 없으면 통과가 아니라 실패. GHCR 게시와 CI Final도 검사 결과가 없는 보고서를 거부 |
| DB | `$RUNNER_TEMP/trivy-cache`를 날짜 키(`trivy-db-YYYYMMDD`)로 캐시. 같은 날 재실행은 DB 내려받기 생략 |
| 이력 | 실행별 결과는 GitHub Actions Summary와 `image_results` 출력에 남는다. 예외 추가·해제 이력은 `trivyignore.yaml`의 Git 이력(PR)으로 남는다 |

### 예외 절차

1. 차단된 CVE를 당장 고칠 수 없으면(수정판 미배포 등) Issue를 만든다.
2. `.github/ci/trivyignore.yaml`에 `id`(CVE), `statement`(사유·대응 계획·Issue 번호), `expired_at`(만료일)을 적어 PR로 올린다. 이 파일 변경은 필수 리뷰 대상이다.
3. 만료일이 지나면 예외가 자동으로 풀려 다시 차단된다. 연장하려면 다시 PR로 사유를 남긴다.

### 도입 시 조치

- web-frontend 베이스를 `nginx:1.30.6-alpine` → `1.30.8-alpine`으로 올려 수정 가능한 CRITICAL 4건(nginx)을 없앴다. 1.30.8 기반 이미지 실측 결과 CRITICAL 0건.
- 도입 시점 7개 서비스 모두 차단 기준을 통과하므로 예외 목록은 비어 있다.
- HIGH(베이스 OS 패키지, order·payment `amqp-client`)는 차단하지 않고 보고만 한다. 차단 기준 상향은 후속으로 판단한다.

### HIGH 조치 — Issue #582

- 공통 Dockerfile의 실행 단계에서 `apk upgrade --no-cache`로 Alpine 패키지를 빌드 시점 최신 보안 수정판으로 갱신한다. 베이스 이미지가 다시 게시되기 전에도 수정판이 나온 OS 패키지 취약점이 빠진다.
  - 대가: 같은 커밋이라도 빌드 날짜에 따라 패키지 리비전이 달라질 수 있다(이미 `--pull`로 베이스 태그를 쓰고 있어 이전에도 같았다). 이미지 크기는 약 15MB 늘었다.
  - Java 실행 단계의 앱 사용자는 UID 100·GID 101로 고정하고 패키지 갱신보다 먼저 만든다. 갱신된 busybox가 `klogd` 사용자를 추가하면서 자동 번호가 101로 밀려 Deployment `runAsUser: 100`(#516)과 어긋나는 것을 Local 빌드에서 확인했다.
- order·payment·cooking은 `ext['rabbit-amqp-client.version'] = '5.34.0'`으로 Spring Boot 기본값(5.30.0)을 올렸다. Spring Boot가 이 버전 이상을 기본값으로 올리면 지운다.
- Local 실측(2026-12-09, Trivy 0.77.0, DB 12-09 01:22 UTC, 같은 소스로 변경 전후 빌드): 수정 가능한 HIGH auth 12 → 0, order 16 → 0, web-frontend 13 → 0. CRITICAL은 전후 0.

## 이미지 서명·SBOM(cosign keyless) — Issue #543

main(`image_publish`)에서 GHCR에 게시한 직후, 게시된 이미지의 **digest**에 cosign keyless 서명과 CycloneDX SBOM attestation을 붙인다. PR(`image_ci`)은 게시하지 않으므로 서명하지 않는다.

| 항목 | 내용 |
| --- | --- |
| 서명 방식 | GitHub OIDC 토큰으로 Sigstore(Fulcio·Rekor)에서 짧은 수명 인증서를 받는 keyless 방식. 저장소에 서명 키·비밀값을 두지 않는다 |
| 권한 | `image_publish` 작업에만 `id-token: write`. PR 작업·다른 작업에는 주지 않는다 |
| 도구 | `sigstore/cosign-installer` 커밋 SHA 고정(v4.1.4), cosign `v3.1.5` |
| 대상 | `docker push` 후 `RepoDigests`로 확인한 `ghcr.io/…/<서비스>@sha256:…`. 태그가 아니라 digest에 서명 |
| SBOM | 검사에 쓰는 같은 Trivy 이미지로 CycloneDX를 만들고 `cosign attest --type cyclonedx`로 첨부 |
| 누락 시 | 워크플로가 `CI_IMAGE_SIGN=required`를 주므로 서명·SBOM 중 하나라도 실패하면 게시 작업이 실패하고 dev 태그 PR이 만들어지지 않는다. CI Final도 서명 결과가 없는 main 게시 보고서를 거부 |
| 기록 | Summary 표에 `서명·SBOM`, `digest` 열이 추가된다. 서명 기록은 Rekor 공개 로그에 남는다 |

### 검증 방법

```bash
IMAGE=ghcr.io/ktcloud-cloudnative-2026/team02-5xx/auth@sha256:<digest>
cosign verify "$IMAGE" \
  --certificate-identity "https://github.com/ktcloud-cloudnative-2026/team02-5xx/.github/workflows/pr-ci.yml@refs/heads/main" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
cosign verify-attestation "$IMAGE" --type cyclonedx \
  --certificate-identity "https://github.com/ktcloud-cloudnative-2026/team02-5xx/.github/workflows/pr-ci.yml@refs/heads/main" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

- 서명은 이 변경이 main에 병합된 뒤 게시되는 이미지부터 붙는다. 이전에 게시된 이미지(현재 prod 태그 포함)는 서명이 없으므로, 클러스터에서 서명을 강제(Kyverno)하기 전에 서비스별로 서명된 이미지가 다시 게시돼야 한다.
- 클러스터의 서명 검증(Kyverno `verifyImages`)은 별도 작업에서 위 identity·issuer로 설정한다.

### Sigstore 장애로 서명이 실패할 때

- 서명·SBOM이 실패하면 게시 작업이 실패하고 dev 태그 PR이 만들어지지 않는다. 이미지는 GHCR에 올라갔을 수 있지만 서명이 없다.
- 서명을 건너뛰는 임시 경로는 두지 않는다. [Sigstore 상태](https://status.sigstore.dev)에서 장애가 풀린 것을 확인한 뒤, 실패한 main 실행을 다시 실행한다(Actions의 Re-run failed jobs).
  - 재실행은 이미지를 다시 빌드하므로 digest가 바뀔 수 있다. 서명은 새로 게시된 digest에 붙고, dev 태그 PR도 그 실행에서 만들어진다.
- 급한 수정이 있어도 서명 없는 이미지를 dev에 올리지 않는다. dev Kyverno는 Deny라 서명 없는 이미지는 거부된다(prod는 서명 이미지 승격 전까지 Audit).
- 클러스터 쪽 검증(Kyverno)도 Rekor 등 외부 서비스에 접근한다. webhook 실패 정책은 Fail(#703)이라 검증이 제한 시간(15초)을 넘기면 Pod 생성이 거부되고 Deployment가 다시 시도한다. Argo CD Sync로 Deployment를 바꿀 때도 같은 검증을 거쳐 거부될 수 있다([kyverno.md](advanced/kyverno.md#enforcedeny-전환)).

## 최종 동작·검증·잔여 범위 (2026-12-01)

기준 main `b14b0fc91842d406fe1a684a06d706c948aa7e27`의 workflow·스크립트를 대조했다. 기존 테스트 개수는 해당 PR의 실행 기록이며 이번 문서 작업에서 제품/CI 테스트를 다시 실행하지 않는다.

| 단계      | 실제 동작·근거                                                                                                                                                   |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR        | Java·React 코드 검사는 등록 서비스 전체. 이미지 빌드는 변경 서비스만, 공통 빌드 입력 변경/판정 불가면 전체. 문서/배포만 변경한 PR의 이미지 빌드 생략은 정상 분기 |
| main      | 코드 검사 뒤 등록된 7개 이미지를 전체 빌드·GHCR 게시. 고정 sha 태그, 일부 게시 후 실패 가능성을 결과 Summary와 구분                                              |
| Auth DB   | #334의 runner PostgreSQL 16 서비스에서 Auth 통합 테스트 실행. 다른 서비스 DB 시험이 자동으로 같은 범위 실행되는 뜻은 아님                                        |
| 자동 태그 | 게시 성공 이미지·현재 태그부터 services/<서비스>/ 또는 공통 Dockerfile(.github/ci/docker/, #600) 변경을 보고 Dev newTag PR 생성. 토큰 없으면 계획만 남김, CI Final 판정 대상 아님 |
| 배포      | 자동 PR도 외부 승인·병합 후 Dev Argo 자동 Sync. 이미지 게시만으로 배포되지 않음. Prod는 검증 이미지 승격 PR·순차 수동 Sync                                       |
| 실증      | [#415](integration-test/auth-cicd.md): 순차 배포·자동 태그 PR·GHCR 확인·CT-09 Frontend Dev 롤백61초/복원2분50초. 기존 결과 재사용 범위 보존                      |

[#281 최종 요청](https://github.com/ktcloud-cloudnative-2026/team02-5xx/issues/281#issuecomment-7302526747)은 Open이다. #282 구현·자동 PR/CI·실제 Dev Sync(#427 등) 사례와, 변경 없음 시 미생성·대체 브랜치 삭제의 실제 증거를 분리한다. 현재 판정은 런타임 입력만이 아니라 services 경로 전체여서 Menu Seed SQL/README로 #486~488이 반복 생성됐다. 런타임 빌드 입력 판정 개선·불필요 PR 방지는 후속이며 검증된 Dev 태그를 유지한다. 이번 문서 변경으로 자동화·토큰·배포를 변경하지 않는다.
