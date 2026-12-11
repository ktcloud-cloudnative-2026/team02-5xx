# Issue #520: CI가 --build-context gradle-ro-cache=<Gradle caches 경로>를 주면 그 의존성 캐시를 읽기 전용으로 쓴다.
# 주지 않으면(첫 실행·로컬 빌드) 아래 빈 단계가 쓰이고 지금처럼 내려받는다.
FROM scratch AS gradle-ro-cache

FROM eclipse-temurin:21-jdk-alpine AS build
WORKDIR /workspace
COPY . .
# Issue #307: 외부 저장소의 일시적 네트워크 오류에 대비해 의존성 다운로드 재시도를 늘린다.
# (Gradle 기본값: 3회, 첫 대기 125ms → 5회, 첫 대기 2초부터 지수 증가)
RUN --mount=type=bind,from=gradle-ro-cache,target=/gradle-ro-cache \
    GRADLE_RO_DEP_CACHE=/gradle-ro-cache sh ./gradlew --no-daemon --console=plain \
      -Dorg.gradle.internal.repository.max.retries=5 \
      -Dorg.gradle.internal.repository.initial.backoff=2000 \
      bootJar \
    && find build/libs -maxdepth 1 -type f -name '*.jar' ! -name '*-plain.jar' > /tmp/jars \
    && test "$(wc -l < /tmp/jars)" -eq 1 \
    && cp "$(cat /tmp/jars)" /app.jar

FROM eclipse-temurin:21-jre-alpine
WORKDIR /app
# 앱 사용자 UID 100·GID 101은 Deployment의 runAsUser·runAsGroup(#516)과 같아야 한다. 번호를 고정하고 패키지 갱신보다 먼저 만든다.
# (갱신된 busybox가 klogd 사용자를 만들면서 자동 번호가 밀린 사례가 있다, #582)
RUN addgroup -S -g 101 app && adduser -S -u 100 -G app app
# Issue #582: 베이스 이미지 안의 Alpine 패키지는 베이스가 다시 게시될 때까지 갱신되지 않는다.
# 빌드할 때 보안 수정이 나온 패키지를 갱신해 수정 가능한 취약점을 줄인다.
RUN apk upgrade --no-cache
COPY --from=build --chown=app:app /app.jar app.jar
USER app
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "app.jar"]
