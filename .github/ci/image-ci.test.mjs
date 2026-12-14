import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import {
  checkImages,
  countVulnerabilities,
  evaluateImageJobs,
  gradleCacheArgs,
  imagePlan,
  imageSummary,
  prepareContext,
  publishImages,
  registryDigest,
  signRequired,
  validateImageResults,
} from "./image-ci.mjs";

const imageId = "sha256:" + "a".repeat(64);
const registryDigestValue = "sha256:" + "e".repeat(64);
const env = {
  GITHUB_REPOSITORY: "ktcloud-cloudnative-2026/team02-5xx",
  GITHUB_SHA: "b".repeat(40),
  GITHUB_EVENT_NAME: "pull_request",
  GITHUB_REF: "refs/pull/1/merge",
};
const finalChecker = fileURLToPath(
  new URL("./final-check.mjs", import.meta.url),
);

function write(root, path, body = "") {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, body);
}

function fixture(t, ids = ["auth"]) {
  const root = mkdtempSync(join(tmpdir(), "peakorder-image-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const services = ids.map((id) => ({ id, path: "services/" + id }));
  write(root, ".github/ci/services.json", JSON.stringify({ services }));
  const files = [];
  for (const service of services) {
    const names =
      service.id === "web-frontend"
        ? ["package.json", "package-lock.json", "src/App.jsx"]
        : [
            "gradlew",
            "gradle/wrapper/gradle-wrapper.jar",
            "gradle/wrapper/gradle-wrapper.properties",
            "build.gradle",
            "settings.gradle",
            "src/Application.java",
          ];
    for (const name of names) {
      const file = service.path + "/" + name;
      files.push(file);
      write(root, file, name.endsWith(".json") ? "{}" : "fixture source");
    }
  }
  return { root, services, files };
}

// These commands simulate Docker. They do not build or publish real images.
function commands(fixture, options = {}) {
  const calls = [];
  const execute = (command, args, settings = {}) => {
    calls.push({ command, args, settings });
    const ok = { status: 0, stdout: "", stderr: "" };
    if (command === "git")
      return {
        ...ok,
        stdout:
          fixture.files
            .filter((file) => file.startsWith(args.at(-1)))
            .join("\0") + "\0",
      };
    if (command === "docker") {
      if (args[0] === "version" && options.engineFailure) return { status: 1 };
      if (args[0] === "build")
        return { ...ok, status: options.buildFailure ? 1 : 0 };
      if (args[0] === "image" && args.includes("{{json .RepoDigests}}")) {
        if (options.digestMissing) return { ...ok, stdout: "[]" };
        const image = args.at(-1);
        return {
          ...ok,
          stdout: JSON.stringify([
            image.slice(0, image.lastIndexOf(":")) + "@" + registryDigestValue,
          ]),
        };
      }
      if (args[0] === "image") {
        const inspectedId = options.changedId
          ? "sha256:" + "c".repeat(64)
          : imageId;
        return { ...ok, stdout: options.invalidId ? "invalid" : inspectedId };
      }
      if (args[0] === "run") {
        if (options.scanFailure) return { status: 1 };
        return {
          ...ok,
          stdout:
            options.trivyOutput ??
            JSON.stringify(options.trivy ?? { Results: [] }),
        };
      }
      if (args[0] === "login" && options.loginFailure) return { status: 1 };
      if (args[0] === "push")
        return { ...ok, status: options.pushFailure ? 1 : 0 };
      return ok;
    }
    if (command === "cosign") {
      if (args[0] === "sign" && options.signFailure) return { status: 1 };
      if (args[0] === "attest" && options.attestFailure) return { status: 1 };
      return ok;
    }
    throw new Error("Unexpected command " + command);
  };
  return { execute, calls };
}

function successfulReport(services) {
  return {
    failed: false,
    error: "",
    results: services.map((service) => ({
      ...service,
      imageId,
      build: { status: "success", reason: "모의 빌드" },
      publish: { status: "not_run", reason: "PR" },
    })),
  };
}

function needsFor(plan, report, mode = "pr") {
  const registered = plan.map(({ id, kind, path }) => ({ id, kind, path }));
  const needs = {
    readiness: {
      result: "success",
      outputs: {
        registered_count: String(plan.length),
        ready_services: JSON.stringify(registered),
        java_count: String(
          plan.filter((service) => service.kind === "java").length,
        ),
        node_count: String(
          plan.filter((service) => service.kind === "node").length,
        ),
      },
    },
  };
  for (const [kind, job] of [
    ["java", "java_ci"],
    ["node", "react_ci"],
  ]) {
    const results = registered
      .filter((service) => service.kind === kind)
      .map((service) => ({
        ...service,
        ...Object.fromEntries(
          ["setup", "install", "format", "test", "build"].map((name) => [
            name,
            { status: "success", reason: "모의 검사" },
          ]),
        ),
      }));
    needs[job] = {
      result: results.length ? "success" : "skipped",
      outputs: { service_results: JSON.stringify(results) },
    };
  }
  needs.image_ci = { result: "skipped" };
  needs.image_publish = { result: "skipped" };
  if (plan.length)
    needs[mode === "pr" ? "image_ci" : "image_publish"] = {
      result: "success",
      outputs: { image_results: JSON.stringify(report.results) },
    };
  return needs;
}

function finalCheck(root, needs, mode = "pr") {
  return spawnSync(process.execPath, [finalChecker, root], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...env,
      CI_IMAGE_MODE: mode,
      CI_NEEDS_JSON: JSON.stringify(needs),
      GITHUB_STEP_SUMMARY: join(root, "summary.md"),
    },
  });
}

test("이미지 대상 0개는 Docker를 실행하지 않고 미실행으로 요약한다", (t) => {
  const f = fixture(t, []);
  const mock = commands(f);
  const report = checkImages(f.root, env, mock.execute);
  assert.equal(report.failed, false);
  assert.equal(mock.calls.length, 0);
  assert.match(imageSummary(report), /대상 없음·미실행/);
  assert.equal(finalCheck(f.root, needsFor([], report)).status, 0);
});

test("Java·React 및 전체 7개 등록 조합의 이미지 빌드 명령을 유지한다", async (t) => {
  for (const ids of [
    ["auth"],
    ["web-frontend"],
    ["auth", "web-frontend"],
    [
      "auth",
      "menu",
      "inventory",
      "order",
      "payment",
      "cooking",
      "web-frontend",
    ],
  ]) {
    await t.test(ids.join("+"), (t) => {
      const f = fixture(t, ids);
      const mock = commands(f);
      const report = checkImages(f.root, env, mock.execute);
      assert.equal(report.failed, false, JSON.stringify(report));
      assert.equal(report.results.length, ids.length);
      assert.equal(
        mock.calls.filter((call) => call.args[0] === "build").length,
        ids.length,
      );
      assert.equal(
        finalCheck(f.root, needsFor(imagePlan(f.root, env), report)).status,
        0,
      );
      assert.equal(
        existsSync(
          mock.calls.find((call) => call.args[0] === "build").args.at(-1),
        ),
        false,
      );
      assert.equal(
        readFileSync(join(f.root, f.files[0]), "utf8"),
        f.files[0].endsWith(".json") ? "{}" : "fixture source",
      );
    });
  }
});

test("이미지 태그는 저장소·서비스·전체 SHA를 사용하고 잘못된 입력은 차단한다", (t) => {
  const f = fixture(t);
  assert.equal(
    imagePlan(f.root, { ...env, GITHUB_REPOSITORY: "Org/Repo" })[0].image,
    `ghcr.io/org/repo/auth:sha-${env.GITHUB_SHA}`,
  );
  for (const patch of [
    { GITHUB_SHA: "latest" },
    { GITHUB_SHA: "123" },
    { GITHUB_REPOSITORY: "../repo" },
    { GITHUB_REPOSITORY: "org/repo --push" },
  ])
    assert.throws(() => imagePlan(f.root, { ...env, ...patch }));
});

test("이미지 빌드·Docker 준비 오류는 실패한다", async (t) => {
  for (const [name, options] of Object.entries({
    build: { buildFailure: true },
    docker: { engineFailure: true },
    identity: { invalidId: true },
  })) {
    await t.test(name, (t) => {
      const f = fixture(t);
      const mock = commands(f, options);
      const report = checkImages(f.root, env, mock.execute);
      assert.equal(report.failed, true);
      assert.equal(
        mock.calls.some((call) => ["login", "push"].includes(call.args[0])),
        false,
      );
    });
  }
});

test("빌드 실패 후에도 다른 서비스의 결과는 계속 수집한다", (t) => {
  const f = fixture(t, ["auth", "menu"]);
  const mock = commands(f, { buildFailure: true });
  const report = checkImages(f.root, env, mock.execute);
  assert.equal(report.results.length, 2);
  assert.ok(
    report.results.every((result) => result.build.status === "failure"),
  );
  assert.equal(
    mock.calls.filter(
      (call) => call.command === "docker" && call.args[0] === "build",
    ).length,
    2,
  );
});

test("추적하지 않는 파일은 컨텍스트에 넣지 않으며 저장소 소스를 보존한다", (t) => {
  const f = fixture(t);
  write(f.root, "services/auth/.env", "local-only-placeholder");
  const destination = join(f.root, "context");
  mkdirSync(destination);
  prepareContext(
    f.root,
    imagePlan(f.root, env)[0],
    destination,
    commands(f).execute,
  );
  assert.equal(existsSync(join(destination, ".env")), false);
  assert.match(
    readFileSync(join(destination, ".dockerignore"), "utf8"),
    /\.env\*/,
  );
  assert.equal(
    readFileSync(join(destination, "gradlew"), "utf8"),
    "fixture source",
  );
});

test("외부 파일·잘못된 추적 경로·중복 서비스 등록을 차단한다", (t) => {
  const f = fixture(t);
  const outside = fixture(t);
  mkdirSync(join(f.root, "linked"));
  symlinkSync(
    outside.root,
    join(f.root, "linked/external"),
    process.platform === "win32" ? "junction" : "dir",
  );
  const service = imagePlan(f.root, env)[0];
  for (const file of [
    "../outside",
    "services/auth/../../linked/external/services/auth/gradlew",
    "services/auth/missing",
  ]) {
    assert.throws(() =>
      prepareContext(f.root, service, join(f.root, "context"), () => ({
        status: 0,
        stdout: file + "\0",
      })),
    );
  }
  write(
    f.root,
    ".github/ci/services.json",
    JSON.stringify({ services: [f.services[0], f.services[0]] }),
  );
  assert.throws(() => imagePlan(f.root, env));
});

test("GHCR 게시는 main push에서 빌드한 이미지 ID를 확인한 뒤에만 실행한다", (t) => {
  const f = fixture(t, ["auth", "web-frontend"]);
  const plan = imagePlan(f.root, env);
  const report = successfulReport(plan);
  const mock = commands(f);
  const published = publishImages(
    f.root,
    {
      ...env,
      GITHUB_EVENT_NAME: "push",
      GITHUB_REF: "refs/heads/main",
      GITHUB_ACTOR: "lth1202",
      GHCR_TOKEN: "unit-test-token",
    },
    report,
    mock.execute,
  );
  assert.equal(published.failed, false);
  assert.ok(
    published.results.every((result) => result.publish.status === "success"),
  );
  const login = mock.calls.find((call) => call.args[0] === "login");
  assert.equal(login.settings.input, "unit-test-token");
  assert.equal(login.args.includes("unit-test-token"), false);
  assert.ok(
    mock.calls.findIndex((call) => call.args[0] === "login") >
      mock.calls.findIndex((call) => call.args[0] === "image"),
  );
  assert.equal(mock.calls.filter((call) => call.args[0] === "push").length, 2);
  assert.equal(
    finalCheck(f.root, needsFor(plan, published, "main"), "main").status,
    0,
  );
});

test("PR·다른 브랜치·검사 실패·이미지 교체·권한 오류는 게시를 막는다", async (t) => {
  for (const name of [
    "pr",
    "branch",
    "build",
    "changed-id",
    "token",
    "login",
    "push",
  ]) {
    await t.test(name, (t) => {
      const f = fixture(t);
      const report = successfulReport(imagePlan(f.root, env));
      const settings = {
        ...env,
        GITHUB_EVENT_NAME: "push",
        GITHUB_REF: "refs/heads/main",
        GITHUB_ACTOR: "lth1202",
        GHCR_TOKEN: "unit-test-token",
      };
      if (name === "pr") settings.GITHUB_EVENT_NAME = "pull_request";
      if (name === "branch") settings.GITHUB_REF = "refs/heads/feature";
      if (name === "token") delete settings.GHCR_TOKEN;
      if (name === "build") report.results[0].build.status = "failure";
      const mock = commands(f, {
        changedId: name === "changed-id",
        loginFailure: name === "login",
        pushFailure: name === "push",
      });
      assert.equal(
        publishImages(f.root, settings, report, mock.execute).failed,
        true,
      );
      if (name !== "push")
        assert.equal(
          mock.calls.some((call) => call.args[0] === "push"),
          false,
        );
    });
  }
});

test("이미지 결과의 개수·중복·경로·태그·단계 누락을 차단한다", (t) => {
  const f = fixture(t, ["auth", "menu"]);
  const plan = imagePlan(f.root, env);
  const original = successfulReport(plan).results;
  for (const mutate of [
    (rows) => rows.pop(),
    (rows) => rows.push(rows[0]),
    (rows) => {
      rows[1] = rows[0];
    },
    (rows) => {
      rows[0].path = "outside";
    },
    (rows) => {
      rows[0].image = "ghcr.io/other/image:latest";
    },
    (rows) => {
      rows[0].build.status = "not_run";
    },
    (rows) => {
      rows[0].build.status = "failure";
    },
    (rows) => {
      rows[0].imageId = "";
    },
    (rows) => {
      delete rows[0].publish;
    },
  ]) {
    const rows = structuredClone(original);
    mutate(rows);
    assert.throws(() => validateImageResults(plan, rows, false));
  }
});

test("CI Final은 이미지 작업 실패·취소·비정상 생략·결과 오류를 반영한다", async (t) => {
  for (const mode of ["pr", "main"]) {
    for (const state of [
      "failure",
      "cancelled",
      "skipped",
      "missing",
      "bad-json",
      "not-run",
      "unexpected-publish",
    ]) {
      await t.test(mode + "/" + state, (t) => {
        const f = fixture(t);
        const plan = imagePlan(f.root, env);
        const report = successfulReport(plan);
        if (mode === "main") report.results[0].publish.status = "success";
        const needs = needsFor(plan, report, mode);
        const active = mode === "pr" ? "image_ci" : "image_publish";
        if (["failure", "cancelled", "skipped"].includes(state))
          needs[active].result = state;
        if (state === "missing") delete needs[active];
        if (state === "bad-json") needs[active].outputs.image_results = "{";
        if (state === "not-run") {
          report.results[0].build.status = "not_run";
          needs[active].outputs.image_results = JSON.stringify(report.results);
        }
        if (state === "unexpected-publish")
          needs[mode === "pr" ? "image_publish" : "image_ci"].result =
            "success";
        const result = finalCheck(f.root, needs, mode);
        assert.equal(result.status, 1, result.stdout);
      });
    }
  }
});

test("0개일 때 두 이벤트의 이미지 정상 생략을 유지하고 코드 실패는 최종 실패다", (t) => {
  const f = fixture(t, []);
  const report = successfulReport([]);
  for (const mode of ["pr", "main"]) {
    const needs = needsFor([], report, mode);
    assert.equal(finalCheck(f.root, needs, mode).status, 0);
    needs.readiness.result = "failure";
    assert.equal(finalCheck(f.root, needs, mode).status, 1);
  }
});

test("이미지 성공이어도 Java·React 코드 검사 실패는 최종 실패다", (t) => {
  const f = fixture(t, ["auth", "web-frontend"]);
  const plan = imagePlan(f.root, env);
  for (const job of ["java_ci", "react_ci"]) {
    const needs = needsFor(plan, successfulReport(plan));
    needs[job].result = "failure";
    assert.equal(finalCheck(f.root, needs).status, 1);
  }
});

test("워크플로는 PR 권한을 제한하고 main에서만 게시하며 선행 검사 생략을 구분한다", async (t) => {
  const workflow = readFileSync(
    new URL("../workflows/pr-ci.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /push:\s+branches: \[main\]/);
  assert.match(
    workflow,
    /needs: \[readiness, java_ci, react_ci, image_ci, image_publish\]/,
  );
  assert.equal((workflow.match(/packages: write/g) ?? []).length, 1);
  for (const id of ["image_ci", "image_publish"]) {
    const job = workflow.split("\n  " + id + ":")[1].split(/\n {2}(?=\S)/)[0];
    const expression = job.match(/if: \$\{\{([\s\S]+?)\}\}/)[1];
    if (id === "image_ci")
      assert.doesNotMatch(
        job,
        /GHCR_TOKEN|packages: write|image-ci.mjs publish/,
      );
    if (id === "image_publish") {
      assert.ok(
        job.indexOf("Verify all code checks before image publication") <
          job.indexOf("Build all registered service images"),
      );
      assert.match(job, /CI_NEEDS_JSON: \$\{\{ toJSON\(needs\) \}\}/);
      const publicationStep = job
        .split("- name: Publish the built images to GHCR")[1]
        .split("- name: Report image results")[0];
      assert.match(
        publicationStep,
        /GHCR_TOKEN: \$\{\{ secrets.GITHUB_TOKEN \}\}/,
      );
      assert.doesNotMatch(publicationStep, /if:/);
    }
    const cases = [
      ["pull_request", "success", "skipped", "0", id === "image_ci"],
      ["push", "success", "skipped", "0", id === "image_publish"],
      ["push", "failure", "skipped", "0", false],
      ["push", "cancelled", "skipped", "0", false],
      ["push", "success", "skipped", "1", false],
      ["push", "success", "success", "1", id === "image_publish"],
    ];
    for (const [event, java, react, nodeCount, expected] of cases) {
      await t.test(id + "/" + [event, java, react, nodeCount].join("/"), () => {
        const actual = runInNewContext(expression, {
          always: () => true,
          cancelled: () => false,
          github: { event_name: event, ref: "refs/heads/main" },
          needs: {
            readiness: {
              result: "success",
              outputs: {
                registered_count: "1",
                java_count: "1",
                node_count: nodeCount,
              },
            },
            java_ci: { result: java },
            react_ci: { result: react },
          },
        });
        assert.equal(actual, expected);
      });
    }
  }
});

test("저장소 내부를 가리키는 중간 디렉터리 링크도 컨텍스트 복사에서 차단한다", (t) => {
  const f = fixture(t, ["auth", "menu"]);
  symlinkSync(
    join(f.root, "services/menu"),
    join(f.root, "services/auth/alias"),
    process.platform === "win32" ? "junction" : "dir",
  );
  const source = "services/auth/alias/gradlew";
  assert.throws(() =>
    prepareContext(
      f.root,
      imagePlan(f.root, env)[0],
      join(f.root, "context"),
      () => ({ status: 0, stdout: source + "\0" }),
    ),
  );
});

test("중간 게시 실패는 앞선 성공과 뒤의 미실행을 보존하고 최종 실패한다", (t) => {
  const f = fixture(t, ["auth", "menu", "order"]);
  const plan = imagePlan(f.root, env);
  const mock = commands(f);
  let pushes = 0;
  const execute = (command, args, options) => {
    if (command === "docker" && args[0] === "push" && ++pushes === 2)
      return { status: 1 };
    return mock.execute(command, args, options);
  };
  const report = publishImages(
    f.root,
    {
      ...env,
      GITHUB_EVENT_NAME: "push",
      GITHUB_REF: "refs/heads/main",
      GITHUB_ACTOR: "lth1202",
      GHCR_TOKEN: "unit-test-token",
    },
    successfulReport(plan),
    execute,
  );
  assert.equal(report.failed, true);
  assert.deepEqual(
    report.results.map((result) => result.publish.status),
    ["success", "failure", "not_run"],
  );
  assert.equal(pushes, 2);
  const needs = needsFor(plan, report, "main");
  needs.image_publish.result = "failure";
  assert.equal(finalCheck(f.root, needs, "main").status, 1);
});

test("실제 CLI는 Docker 준비 실패와 보고서 누락을 실패·미실행으로 기록한다", (t) => {
  const f = fixture(t);
  const checker = fileURLToPath(new URL("./image-ci.mjs", import.meta.url));
  const childEnv = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) => key.toLowerCase() !== "path",
      ),
    ),
    ...env,
    PATH: join(f.root, "empty-path"),
    CI_IMAGE_REPORT: join(f.root, "images.json"),
    GITHUB_STEP_SUMMARY: join(f.root, "image-summary.md"),
    GITHUB_OUTPUT: join(f.root, "image-outputs.txt"),
  };
  const run = (mode) =>
    spawnSync(process.execPath, [checker, mode], {
      cwd: f.root,
      env: childEnv,
      encoding: "utf8",
    });
  const missing = run("report");
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /보고서 확인 불가/);
  assert.match(missing.stdout, /미실행/);
  assert.doesNotMatch(missing.stdout, /등록된 서비스 0개/);
  const check = run("check");
  assert.equal(check.status, 1);
  const report = JSON.parse(readFileSync(childEnv.CI_IMAGE_REPORT, "utf8"));
  assert.equal(report.failed, true);
  assert.match(report.error, /Docker 엔진 준비 실패/);
  assert.equal(report.results[0].build.status, "not_run");
  assert.equal(run("report").status, 1);
  assert.match(
    readFileSync(childEnv.GITHUB_STEP_SUMMARY, "utf8"),
    /Docker 엔진 준비 실패/,
  );
});

// Issue #512: 빌드한 이미지마다 Trivy 검사를 실행하고 수정 가능한 CRITICAL만 차단한다.
const scanEnv = {
  ...env,
  CI_IMAGE_SCAN: "required",
  CI_TRIVY_IMAGE: "aquasec/trivy:0.77.0@sha256:" + "d".repeat(64),
  CI_TRIVY_CACHE: "/tmp/trivy-cache",
};
const vulnerability = (Severity, FixedVersion = "") => ({
  VulnerabilityID: "CVE-0000-" + Severity,
  Severity,
  FixedVersion,
});

test("Trivy 결과는 심각도별 건수와 수정 가능한 CRITICAL·HIGH를 센다", () => {
  assert.deepEqual(
    countVulnerabilities({
      Results: [
        {
          Vulnerabilities: [
            vulnerability("CRITICAL", "1.0.1"),
            vulnerability("CRITICAL"),
            vulnerability("HIGH", "2.0.0"),
            vulnerability("MEDIUM"),
          ],
        },
        {
          Vulnerabilities: [vulnerability("LOW"), vulnerability("NEGLIGIBLE")],
        },
        {},
      ],
    }),
    {
      CRITICAL: 2,
      HIGH: 1,
      MEDIUM: 1,
      LOW: 1,
      UNKNOWN: 1,
      criticalFixable: 1,
      highFixable: 1,
    },
  );
  assert.equal(countVulnerabilities({}).CRITICAL, 0);
  assert.throws(() => countVulnerabilities(null), /Trivy 결과 형식 오류/);
  assert.throws(
    () => countVulnerabilities({ Results: {} }),
    /Trivy 결과 형식 오류/,
  );
});

test("검사 필수 설정이면 빌드한 이미지마다 고정된 Trivy로 검사하고 HIGH만 있으면 통과한다", (t) => {
  const f = fixture(t, ["auth", "web-frontend"]);
  const mock = commands(f, {
    trivy: {
      Results: [
        {
          Vulnerabilities: [
            vulnerability("HIGH", "5.32.0"),
            vulnerability("CRITICAL"),
          ],
        },
      ],
    },
  });
  const report = checkImages(f.root, scanEnv, mock.execute);
  assert.equal(report.failed, false);
  const scans = mock.calls.filter(
    (call) => call.command === "docker" && call.args[0] === "run",
  );
  assert.equal(scans.length, 2);
  for (const [index, call] of scans.entries()) {
    assert.equal(call.settings.quietStdout, true);
    assert.ok(call.args.includes(scanEnv.CI_TRIVY_IMAGE));
    assert.ok(call.args.includes("/tmp/trivy-cache:/root/.cache/trivy"));
    assert.equal(call.args.at(-1), report.results[index].image);
    const from = call.args.indexOf("--image-src");
    assert.deepEqual(call.args.slice(from, from + 4), [
      "--image-src",
      "docker",
      "--scanners",
      "vuln",
    ]);
  }
  for (const result of report.results) {
    assert.equal(result.scan.status, "success");
    assert.equal(result.vulnerabilities.HIGH, 1);
    assert.equal(result.vulnerabilities.criticalFixable, 0);
  }
  validateImageResults(
    imagePlan(f.root, scanEnv),
    report.results,
    false,
    true,
  );
  const summary = imageSummary(report);
  assert.match(summary, /취약점 검사/);
  assert.match(summary, /1 \(0\) \/ 1 \(1\)/);
});

test("수정 가능한 CRITICAL·검사 오류·설정 누락은 실패하고 게시와 최종 통과를 막는다", (t) => {
  const f = fixture(t, ["auth", "web-frontend"]);
  const blocked = checkImages(
    f.root,
    scanEnv,
    commands(f, {
      trivy: {
        Results: [{ Vulnerabilities: [vulnerability("CRITICAL", "1.2.3")] }],
      },
    }).execute,
  );
  assert.equal(blocked.failed, true);
  assert.equal(blocked.results[0].scan.status, "failure");
  assert.match(blocked.results[0].scan.reason, /수정 가능한 CRITICAL 1건/);
  assert.throws(
    () =>
      validateImageResults(
        imagePlan(f.root, scanEnv),
        blocked.results,
        false,
      ),
    /이미지 취약점 검사 미통과/,
  );
  assert.match(imageSummary(blocked), /게시 차단/);

  const cases = [
    [{ scanFailure: true }, scanEnv, /취약점 검사 실패/],
    [{ trivyOutput: "not json" }, scanEnv, /Trivy 결과 해석 불가/],
    [{}, { ...scanEnv, CI_TRIVY_IMAGE: "" }, /취약점 검사 설정 누락/],
    [{}, { ...scanEnv, CI_TRIVY_CACHE: "" }, /취약점 검사 설정 누락/],
  ];
  for (const [options, caseEnv, reason] of cases) {
    const report = checkImages(f.root, caseEnv, commands(f, options).execute);
    assert.equal(report.failed, true);
    assert.match(report.results[0].scan.reason, reason);
  }

  const failedBuild = checkImages(
    f.root,
    scanEnv,
    commands(f, { buildFailure: true }).execute,
  );
  assert.equal(failedBuild.results[0].scan.status, "not_run");
  assert.ok(!failedBuild.results.some((result) => result.vulnerabilities));
});

test("검사 필수 설정에서는 검사 결과가 없는 보고서를 게시·최종 판정에서 거부한다", (t) => {
  const f = fixture(t);
  const plan = imagePlan(f.root, scanEnv);
  const unscanned = successfulReport(plan);
  assert.doesNotThrow(() =>
    validateImageResults(plan, unscanned.results, false),
  );
  assert.throws(
    () => validateImageResults(plan, unscanned.results, false, true),
    /이미지 취약점 검사 미통과/,
  );
  const mainEnv = {
    ...scanEnv,
    GITHUB_EVENT_NAME: "push",
    GITHUB_REF: "refs/heads/main",
  };
  const mock = commands(f);
  const published = publishImages(f.root, mainEnv, unscanned, mock.execute);
  assert.equal(published.failed, true);
  assert.ok(
    !mock.calls.some((call) => ["login", "push"].includes(call.args[0])),
  );
  const needs = needsFor(plan, unscanned);
  assert.throws(
    () => evaluateImageJobs(needs, plan, "pr", { scanRequired: true }),
    /이미지 취약점 검사 미통과/,
  );
  assert.doesNotThrow(() => evaluateImageJobs(needs, plan, "pr"));
});

test("워크플로의 이미지 작업·최종 판정은 Trivy 검사를 필수로 설정하고 DB를 캐시한다", () => {
  const workflow = readFileSync(
    new URL("../workflows/pr-ci.yml", import.meta.url),
    "utf8",
  ).replace(/\r\n/g, "\n");
  for (const id of ["image_ci", "image_publish", "final"]) {
    const job = workflow.split("\n  " + id + ":")[1].split(/\n {2}(?=\S)/)[0];
    assert.match(job, /CI_IMAGE_SCAN: required/);
    if (id === "final") continue;
    assert.match(
      job,
      /CI_TRIVY_IMAGE: aquasec\/trivy:\d+\.\d+\.\d+@sha256:[a-f0-9]{64}/,
    );
    assert.match(job, /CI_TRIVY_CACHE=\$RUNNER_TEMP\/trivy-cache/);
    assert.match(
      job,
      /key: trivy-db-\$\{\{ steps\.workspace\.outputs\.day \}\}/,
    );
    // Issue #603: root가 만든 fanal(0700)은 runner가 읽지 못해 저장이 실패하므로 DB 디렉터리만 캐시한다.
    assert.match(job, /\$\{\{ runner\.temp \}\}\/trivy-cache\/db\n/);
    assert.match(job, /\$\{\{ runner\.temp \}\}\/trivy-cache\/java-db\n/);
    assert.doesNotMatch(job, /path: \$\{\{ runner\.temp \}\}\/trivy-cache\n/);
    assert.ok(
      job.indexOf("Restore Trivy vulnerability DB cache") <
        job.indexOf("image-ci.mjs check"),
    );
  }
  const ignore = readFileSync(
    new URL("./trivyignore.yaml", import.meta.url),
    "utf8",
  );
  assert.match(ignore, /^vulnerabilities:/m);
  assert.match(ignore, /expired_at/);
});

// Issue #520: java_ci의 Gradle 의존성 캐시를 Java 이미지 빌드에 읽기 전용으로 넘긴다.
test("Gradle 캐시가 있으면 Java 이미지 빌드에만 읽기 전용 빌드 컨텍스트를 붙인다", (t) => {
  const f = fixture(t, ["auth", "web-frontend"]);
  const caches = join(f.root, "gradle-caches");
  assert.deepEqual(gradleCacheArgs({ CI_GRADLE_RO_CACHE: caches }, "java"), []);
  mkdirSync(join(caches, "modules-2"), { recursive: true });
  assert.deepEqual(gradleCacheArgs({ CI_GRADLE_RO_CACHE: caches }, "java"), [
    "--build-context",
    "gradle-ro-cache=" + caches,
  ]);
  assert.deepEqual(gradleCacheArgs({ CI_GRADLE_RO_CACHE: caches }, "node"), []);
  assert.deepEqual(gradleCacheArgs({}, "java"), []);

  const mock = commands(f);
  const report = checkImages(
    f.root,
    { ...env, CI_GRADLE_RO_CACHE: caches },
    mock.execute,
  );
  assert.equal(report.failed, false);
  const builds = mock.calls.filter((call) => call.args[0] === "build");
  const java = builds.find((call) => call.args.includes(report.results[0].image));
  const node = builds.find((call) => call.args.includes(report.results[1].image));
  assert.ok(java.args.includes("gradle-ro-cache=" + caches));
  assert.ok(!node.args.includes("--build-context"));
  // 빌드 컨텍스트 경로는 항상 마지막 인자로 유지한다.
  assert.equal(java.args.at(-1), node.args.at(-1).replace("web-frontend", "auth"));
});

test("이미지 작업은 java_ci와 같은 Gradle 캐시를 복원만 하고 Dockerfile은 캐시 없이도 빌드된다", () => {
  const workflow = readFileSync(
    new URL("../workflows/pr-ci.yml", import.meta.url),
    "utf8",
  ).replace(/\r\n/g, "\n");
  const jobOf = (id) =>
    workflow.split("\n  " + id + ":")[1].split(/\n {2}(?=\S)/)[0];
  const cacheBlock = (job, step) =>
    job.split("- name: " + step)[1].split("\n\n")[0].split("with:")[1];
  const saved = cacheBlock(jobOf("java_ci"), "Restore Gradle dependency cache");
  for (const id of ["image_ci", "image_publish"]) {
    const job = jobOf(id);
    assert.match(job, /CI_GRADLE_RO_CACHE=\$HOME\/\.gradle\/caches/);
    const step = "Restore Gradle dependency cache for image builds";
    assert.match(job, /uses: actions\/cache\/restore@[a-f0-9]{40} # v/);
    assert.equal(cacheBlock(job, step), saved);
    assert.ok(job.indexOf(step) < job.indexOf("image-ci.mjs check"));
  }
  const dockerfile = readFileSync(
    new URL("./docker/java.Dockerfile", import.meta.url),
    "utf8",
  );
  assert.match(dockerfile, /^FROM scratch AS gradle-ro-cache$/m);
  assert.match(
    dockerfile,
    /--mount=type=bind,from=gradle-ro-cache,target=\/gradle-ro-cache/,
  );
  assert.match(dockerfile, /GRADLE_RO_DEP_CACHE=\/gradle-ro-cache/);
});

const signEnv = {
  ...env,
  GITHUB_EVENT_NAME: "push",
  GITHUB_REF: "refs/heads/main",
  GITHUB_ACTOR: "lth1202",
  GHCR_TOKEN: "unit-test-token",
  CI_IMAGE_SIGN: "required",
  CI_TRIVY_IMAGE: "aquasec/trivy:0.77.0@sha256:" + "d".repeat(64),
  CI_TRIVY_CACHE: "/tmp/trivy-cache",
};

test("서명 필수 설정이면 게시한 digest에 cosign 서명과 CycloneDX SBOM을 붙인다", (t) => {
  const f = fixture(t, ["auth", "web-frontend"]);
  const plan = imagePlan(f.root, signEnv);
  const mock = commands(f);
  const published = publishImages(
    f.root,
    signEnv,
    successfulReport(plan),
    mock.execute,
  );
  assert.equal(published.failed, false, published.error);
  for (const result of published.results) {
    assert.equal(result.sign.status, "success");
    assert.equal(result.digest, registryDigestValue);
    const reference =
      result.image.slice(0, result.image.lastIndexOf(":")) +
      "@" +
      registryDigestValue;
    const order = [
      mock.calls.findIndex(
        (call) => call.args[0] === "push" && call.args[1] === result.image,
      ),
      mock.calls.findIndex(
        (call) =>
          call.args.includes("{{json .RepoDigests}}") &&
          call.args.at(-1) === result.image,
      ),
      mock.calls.findIndex(
        (call) =>
          call.command === "cosign" &&
          call.args.join(" ") === "sign --yes " + reference,
      ),
      mock.calls.findIndex(
        (call) =>
          call.args[0] === "run" &&
          call.args.includes("cyclonedx") &&
          call.args.at(-1) === result.image,
      ),
      mock.calls.findIndex(
        (call) =>
          call.command === "cosign" &&
          call.args[0] === "attest" &&
          call.args.includes("cyclonedx") &&
          call.args.at(-1) === reference,
      ),
    ];
    assert.ok(order.every((index) => index >= 0), JSON.stringify(order));
    assert.deepEqual(
      order,
      [...order].sort((a, b) => a - b),
    );
  }
  assert.ok(
    !mock.calls.some(
      (call) => call.command === "cosign" && call.args.includes(signEnv.GHCR_TOKEN),
    ),
  );
  assert.doesNotThrow(() =>
    validateImageResults(plan, published.results, true, false, true),
  );
  const needs = needsFor(plan, published, "main");
  assert.doesNotThrow(() =>
    evaluateImageJobs(needs, plan, "main", { signRequired: true }),
  );
  const summary = imageSummary(published);
  assert.match(summary, /서명·SBOM/);
  assert.match(summary, new RegExp(registryDigestValue));
  assert.doesNotMatch(imageSummary(successfulReport(plan)), /서명·SBOM/);
});

test("digest 확인·서명·SBOM 첨부 실패와 설정 누락은 게시 실패로 남기고 최종 통과를 막는다", (t) => {
  for (const [options, overrides, reason] of [
    [{ digestMissing: true }, {}, /digest 확인 불가/],
    [{ signFailure: true }, {}, /이미지 서명/],
    [{ attestFailure: true }, {}, /SBOM 첨부/],
    [{}, { CI_TRIVY_IMAGE: "" }, /SBOM 생성 설정 누락/],
  ]) {
    const f = fixture(t, ["auth", "web-frontend"]);
    const plan = imagePlan(f.root, signEnv);
    const mock = commands(f, options);
    const published = publishImages(
      f.root,
      { ...signEnv, ...overrides },
      successfulReport(plan),
      mock.execute,
    );
    assert.equal(published.failed, true);
    assert.match(published.error, reason);
    assert.equal(published.results[0].publish.status, "success");
    assert.equal(published.results[0].sign.status, "failure");
    assert.equal(published.results[1].sign.status, "not_run");
    assert.equal(
      mock.calls.filter((call) => call.args[0] === "push").length,
      1,
    );
    assert.throws(
      () => validateImageResults(plan, published.results, true, false, true),
      /이미지 서명·SBOM 미완료|게시/,
    );
  }
});

test("서명 필수 설정에서는 서명 결과가 없는 main 게시 보고서를 최종 판정에서 거부한다", (t) => {
  const f = fixture(t);
  const plan = imagePlan(f.root, env);
  const mock = commands(f);
  const published = publishImages(
    f.root,
    { ...signEnv, CI_IMAGE_SIGN: "" },
    successfulReport(plan),
    mock.execute,
  );
  assert.equal(published.failed, false);
  assert.equal(published.results[0].sign, undefined);
  assert.ok(!mock.calls.some((call) => call.command === "cosign"));
  assert.doesNotThrow(() =>
    validateImageResults(plan, published.results, true),
  );
  assert.throws(
    () => validateImageResults(plan, published.results, true, false, true),
    /이미지 서명·SBOM 미완료/,
  );
  const needs = needsFor(plan, published, "main");
  assert.throws(
    () => evaluateImageJobs(needs, plan, "main", { signRequired: true }),
    /이미지 서명·SBOM 미완료/,
  );
  assert.equal(signRequired({ CI_IMAGE_SIGN: "required" }), true);
  assert.equal(signRequired({}), false);
  assert.throws(
    () =>
      registryDigest(
        () => ({ status: 0, stdout: '["other/repo@' + registryDigestValue + '"]' }),
        "ghcr.io/x/auth:" + "b".repeat(40),
      ),
    /digest 확인 불가/,
  );
});

test("워크플로는 main 게시 작업에만 OIDC 권한과 고정된 cosign을 두고 서명을 필수로 판정한다", () => {
  const workflow = readFileSync(
    new URL("../workflows/pr-ci.yml", import.meta.url),
    "utf8",
  ).replace(/\r\n/g, "\n");
  const job = (id) =>
    workflow.split("\n  " + id + ":")[1].split(/\n {2}(?=\S)/)[0];
  assert.equal(workflow.match(/id-token: write/g)?.length, 1);
  const publish = job("image_publish");
  assert.match(publish, /id-token: write/);
  assert.match(publish, /CI_IMAGE_SIGN: required/);
  assert.match(
    publish,
    /uses: sigstore\/cosign-installer@[a-f0-9]{40} # v\d+\.\d+\.\d+\n\s+with:\n\s+cosign-release: v\d+\.\d+\.\d+/,
  );
  assert.ok(
    publish.indexOf("Install cosign") < publish.indexOf("image-ci.mjs publish"),
  );
  assert.match(job("final"), /CI_IMAGE_SIGN: required/);
  assert.doesNotMatch(job("image_ci"), /CI_IMAGE_SIGN|id-token/);
});
