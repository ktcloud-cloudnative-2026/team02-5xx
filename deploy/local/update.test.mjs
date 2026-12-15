import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import {
  applyPlan,
  buildPlan,
  checkGit,
  comparable,
  CONTEXT,
  execute,
  hash,
  main,
  parseArgs,
  parseObjects,
  resourceId,
  selectOverlay,
  validateResource,
} from "./update.mjs";

const image = (name, tag = "new") =>
  `ghcr.io/ktcloud-cloudnative-2026/team02-5xx/${name}:sha-${tag}`;
const object = (kind, name, spec = {}, namespace = "peakorder") => ({
  apiVersion: kind === "Deployment" ? "apps/v1" : "v1",
  kind,
  metadata: { name, ...(namespace ? { namespace } : {}) },
  spec,
});
const pdb = (name, namespace) => ({
  ...object("PodDisruptionBudget", name, { maxUnavailable: 1 }, namespace),
  apiVersion: "policy/v1",
});
const deployment = (name, tag = "new") =>
  object("Deployment", `${name}-service`, {
    replicas: 1,
    template: {
      metadata: { labels: { app: `${name}-service` } },
      spec: {
        containers: [
          {
            name,
            image: image(name, tag),
            envFrom: [{ secretRef: { name: `${name}-service-db` } }],
          },
        ],
      },
    },
  });
function write(root, file, content) {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), content);
}
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "peakorder-update-"));
  t.after(() => {
    assert.equal(dirname(root), tmpdir());
    rmSync(root, { recursive: true, force: true });
  });
  write(
    root,
    ".github/ci/services.json",
    JSON.stringify({
      services: ["auth", "menu"].map((id) => ({
        id,
        path: `services/${id}-service`,
      })),
    }),
  );
  write(root, "deploy/local/apps/kustomization.yaml", "apps");
  write(root, "deploy/local/update.mjs", "script snapshot");
  write(root, "deploy/platform/gateway.yaml", "gateway");
  write(
    root,
    "deploy/platform/local/rabbitmq/kustomization.yaml",
    "platform-v1",
  );
  const apps = [
    deployment("auth"),
    deployment("menu"),
    object("Service", "auth-service", { ports: [{ port: 8080 }] }),
  ];
  const common = [object("NetworkPolicy", "default-deny-ingress")];
  const gateways = [
    object("GatewayClass", "envoy", {}, null),
    object("Gateway", "peakorder-gateway", {}, "envoy-gateway-system"),
  ];
  const calls = [],
    live = new Map(
      [...apps, ...common, ...gateways].map((resource) => [
        resourceId(resource),
        structuredClone(resource),
      ]),
    );
  const settings = {
    context: CONTEXT,
    cluster: "peakorder-local",
    ready: true,
    port: "16443",
    arch: "linux/amd64",
    dirty: false,
    branch: "main",
    head: "a".repeat(40),
    latest: "a".repeat(40),
    diverged: false,
    fail: null,
  };
  const run = (command, args, options = {}) => {
    calls.push({ command, args, input: options.input });
    if (settings.fail?.(command, args, options))
      throw new Error("simulated failure");
    if (command === "git") {
      if (args[0] === "rev-parse" && args[1] === "--show-toplevel") return root;
      if (args[0] === "branch") return settings.branch;
      if (args[0] === "status")
        return settings.dirty ? " M services/auth-service/source" : "";
      if (args[0] === "fetch") return "";
      if (args[0] === "rev-parse")
        return args[1] === "HEAD" ? settings.head : settings.latest;
      if (args[0] === "merge-base")
        return settings.diverged ? "c".repeat(40) : settings.head;
      if (args[0] === "merge") {
        settings.head = settings.latest;
        return "";
      }
      if (args[0] === "ls-files")
        return "deploy/platform/local/rabbitmq/kustomization.yaml\0";
    }
    if (command === "kind") {
      if (args[1] === "clusters") return settings.cluster;
      if (args[1] === "nodes")
        return "peakorder-local-control-plane\npeakorder-local-worker";
      if (args[0] === "load") return "";
    }
    if (command === "docker") {
      if (args[0] === "inspect")
        return JSON.stringify({ "6443/tcp": [{ HostPort: "16443" }] });
      if (args[0] === "pull") return "";
      if (args[0] === "image") return settings.arch;
    }
    if (command === "kubectl") {
      assert.deepEqual(args.slice(0, 2), ["--context", CONTEXT]);
      const a = args[2] === "--server" ? args.slice(4) : args.slice(2);
      if (a[0] === "config" && a[1] === "current-context")
        return settings.context;
      if (a[0] === "config")
        return JSON.stringify({
          clusters: [
            { cluster: { server: `https://127.0.0.1:${settings.port}` } },
          ],
        });
      if (a[0] === "get" && a[1] === "nodes")
        return JSON.stringify({
          items: [
            "peakorder-local-control-plane",
            "peakorder-local-worker",
          ].map((name) => ({
            metadata: { name },
            status: {
              conditions: [
                { type: "Ready", status: settings.ready ? "True" : "False" },
              ],
              nodeInfo: { operatingSystem: "linux", architecture: "amd64" },
            },
          })),
        });
      if (a[0] === "get" && a[1] === "namespace")
        return JSON.stringify({ metadata: { uid: "cluster-uid" } });
      if (a[0] === "get") {
        const offset = a[1] === "-n" ? 3 : 1;
        const kind = a[offset].split(".")[0];
        const name = a[offset + 1];
        const resource = [...live.values()].find(
          (item) =>
            item.kind.toLowerCase() === kind &&
            item.metadata.name === name &&
            (item.metadata.namespace ?? "") === (offset === 3 ? a[2] : ""),
        );
        return resource ? JSON.stringify(resource) : "";
      }
      if (a[0] === "kustomize")
        return a[1].includes("network-policies") ? "common" : "apps";
      if (a[0] === "create")
        return (
          options.input === "gateway"
            ? gateways
            : options.input === "common"
              ? common
              : apps
        )
          .map((item) => JSON.stringify(item))
          .join("\n");
      if (a[0] === "apply") {
        const resource = JSON.parse(options.input);
        if (!a.includes("--dry-run=server"))
          live.set(resourceId(resource), structuredClone(resource));
        return JSON.stringify(resource);
      }
      if (a.includes("rollout")) return "success";
    }
    throw new Error(`Unexpected ${command} ${args.join(" ")}`);
  };
  const options = parseArgs([]);
  const plan = () => buildPlan({ root, options, run });
  const apply = (p) =>
    applyPlan({
      root,
      plan: p,
      options: { ...options, apply: true, approve: p.approval },
      run,
      log: () => {},
    });
  return {
    root,
    apps,
    common,
    calls,
    live,
    settings,
    run,
    options,
    plan,
    apply,
  };
}
const mutations = (calls) =>
  calls.filter(
    ({ command, args }) =>
      (command === "kubectl" &&
        args.includes("apply") &&
        !args.includes("--dry-run=server")) ||
      args.includes("load") ||
      args.includes("pull") ||
      args.includes("rollout"),
  );

test("옵션은 기본 계획 모드이고 잘못된 Context·승인·시험 Git 갱신을 차단한다", () => {
  assert.equal(parseArgs([]).apply, false);
  for (const args of [
    ["--context", "prod"],
    ["--apply"],
    ["--worktree-test", "--update-git"],
    ["--overlay"],
    ["--unknown"],
  ])
    assert.throws(() => parseArgs(args));
});
test("kubectl List·연속 JSON 문서를 문자열의 괄호/따옴표와 함께 해석한다", () => {
  const a = { kind: "ConfigMap", data: { text: '} { " \\ ' } };
  assert.deepEqual(
    parseObjects(JSON.stringify(a) + "\r\n" + JSON.stringify(a)),
    [a, a],
  );
  assert.deepEqual(parseObjects(JSON.stringify({ kind: "List", items: [a] })), [
    a,
  ]);
  for (const text of ["", "{", "oops", "{} garbage"])
    assert.throws(() => parseObjects(text));
});
test("계획만 확인하면 클러스터/이미지/상태 파일을 바꾸지 않는다", (t) => {
  const f = fixture(t);
  f.live.set(resourceId(f.apps[0]), deployment("auth", "old"));
  const p = main([], { root: f.root, run: f.run, log: () => {} });
  assert.equal(p.changed.length, 1);
  assert.deepEqual(p.images, [image("auth")]);
  assert.equal(mutations(f.calls).length, 0);
  assert.equal(
    existsSync(join(f.root, "deploy/local/.update-state.json")),
    false,
  );
});
test("미커밋·다른 브랜치에서는 일반 모드를 차단하고 명시 시험 모드는 보존한다", (t) => {
  const f = fixture(t);
  f.settings.dirty = true;
  f.settings.branch = "infra/638-local-sync";
  assert.throws(f.plan, /변경 없는 main/);
  f.options.worktreeTest = true;
  assert.equal(f.plan().git.dirty, true);
  assert.equal(
    f.calls.some(({ args }) =>
      ["stash", "reset", "merge", "rebase", "switch"].includes(args[0]),
    ),
    false,
  );
});
test("뒤처진 main은 명시적 fast-forward만 허용하고 재실행을 요구한다", (t) => {
  const f = fixture(t);
  f.settings.latest = "b".repeat(40);
  assert.throws(f.plan, /최신 origin/);
  f.options.updateGit = true;
  f.settings.diverged = true;
  assert.throws(f.plan, /분기/);
  f.settings.diverged = false;
  assert.throws(f.plan, /fast-forward 완료/);
  assert.equal(
    f.calls.some(
      ({ args }) =>
        args[0] === "merge" &&
        args.includes("--ff-only") &&
        args.includes("--no-overwrite-ignore"),
    ),
    true,
  );
  assert.equal(mutations(f.calls).length, 0);
});
for (const [setting, value, reason] of [
  ["context", "prod", /Context/],
  ["cluster", "other", /클러스터/],
  ["port", "9999", /API 서버/],
  ["ready", false, /Ready/],
]) {
  test(`잘못된 클러스터를 렌더링 전에 차단: ${setting}`, (t) => {
    const f = fixture(t);
    f.settings[setting] = value;
    assert.throws(f.plan, reason);
    assert.equal(
      f.calls.some(({ args }) => args.includes("kustomize")),
      false,
    );
  });
}
test("ServiceAccount는 peakorder의 등록된 서비스 이름만 허용한다 (#651)", () => {
  const names = ["auth-service", "menu-service"];
  for (const name of names)
    assert.doesNotThrow(() =>
      validateResource(object("ServiceAccount", name), names),
    );
  for (const name of ["default", "rabbitmq", "unregistered-service"])
    assert.throws(
      () => validateResource(object("ServiceAccount", name), names),
      /자동 적용 범위 밖/,
    );
  for (const namespace of ["default", "prod", "envoy-gateway-system", null])
    assert.throws(
      () =>
        validateResource(object("ServiceAccount", names[0], {}, namespace), names),
      /자동 적용 범위 밖/,
    );
});

test("PDB는 peakorder의 등록된 서비스 이름만 허용한다 (#632)", () => {
  const names = ["auth-service", "web-frontend"];
  for (const name of names)
    assert.doesNotThrow(() => validateResource(pdb(name), names));
  for (const name of ["default", "auth-service-pdb", "unregistered-service"])
    assert.throws(() => validateResource(pdb(name), names), /자동 적용 범위 밖/);
  for (const namespace of ["default", "prod", "envoy-gateway-system", null])
    assert.throws(
      () => validateResource(pdb(names[0], namespace), names),
      /자동 적용 범위 밖/,
    );
});

test("EnvoyProxy는 envoy-gateway-system의 peakorder-proxy만 허용한다 (#650)", () => {
  const names = ["auth-service", "other-proxy"];
  const proxy = (name, namespace) => ({
    ...object("EnvoyProxy", name, {}, namespace),
    apiVersion: "gateway.envoyproxy.io/v1alpha1",
  });
  assert.doesNotThrow(() =>
    validateResource(proxy("peakorder-proxy", "envoy-gateway-system"), names),
  );
  for (const name of ["envoy", "other-proxy", "auth-service"])
    assert.throws(
      () => validateResource(proxy(name, "envoy-gateway-system"), names),
      /자동 적용 범위 밖/,
    );
  for (const namespace of ["peakorder", "prod", "default", null])
    assert.throws(
      () => validateResource(proxy("peakorder-proxy", namespace), names),
      /자동 적용 범위 밖/,
    );
});

test("Secret·PVC·DB·플랫폼 워크로드·다른 네임스페이스·개인 IP 자동 적용 차단", () => {
  for (const resource of [
    object("Secret", "secret"),
    object("PersistentVolumeClaim", "db"),
    object("Deployment", "rabbitmq"),
    object("Service", "postgresql"),
    object("ConfigMap", "--server=other"),
    object("Service", "auth-service", {}, "prod"),
    object(
      "Gateway",
      "peakorder-gateway",
      { addresses: [{ value: "192.168.1.1" }] },
      "envoy-gateway-system",
    ),
  ])
    assert.throws(() =>
      validateResource(resource, ["auth-service", "menu-service"]),
    );
});
test("중복/앱 누락/Secret 렌더링은 서버 dry-run 전에 거부한다", (t) => {
  for (const mode of ["duplicate", "missing", "secret"]) {
    const f = fixture(t);
    if (mode === "duplicate") f.apps.push(f.apps[0]);
    if (mode === "missing") f.apps.shift();
    if (mode === "secret") f.apps.push(object("Secret", "personal"));
    assert.throws(f.plan);
    assert.equal(
      f.calls.some(({ args }) => args.includes("--dry-run=server")),
      false,
    );
  }
});
test("개인 Overlay를 자동 선택하고 이미지/파일·개인 설정을 보존한다", (t) => {
  const f = fixture(t);
  const file = "deploy/local/.local-image-overrides/kustomization.yaml";
  write(f.root, file, "personal IP and image configuration");
  f.apps[0].spec.template.spec.containers[0].image =
    "peakorder/auth-service:local-01";
  const original = readFileSync(join(f.root, file), "utf8");
  const p = f.plan();
  assert.equal(p.overlay, "deploy/local/.local-image-overrides");
  f.apply(p);
  assert.equal(
    f.calls.some(({ args }) => args[0] === "pull"),
    false,
  );
  assert.equal(
    f.calls.some(
      ({ args }) =>
        args.includes("peakorder/auth-service:local-01") && args[0] === "load",
    ),
    true,
  );
  assert.equal(readFileSync(join(f.root, file), "utf8"), original);
  assert.throws(() => selectOverlay(f.root, "deploy/platform"), /진입점/);
});
for (const failure of ["pull", "inspect", "load"]) {
  test(`이미지 준비 실패(${failure}) 후 매니페스트 적용 및 상태 저장 없음`, (t) => {
    const f = fixture(t);
    f.live.set(resourceId(f.apps[0]), deployment("auth", "old"));
    const p = f.plan();
    f.settings.fail = (command, args) =>
      failure === "inspect"
        ? command === "docker" && args[0] === "image"
        : args[0] === failure;
    assert.throws(() => f.apply(p), /simulated failure/);
    assert.equal(
      f.calls.some(
        ({ command, args }) =>
          command === "kubectl" &&
          args.includes("apply") &&
          !args.includes("--dry-run=server"),
      ),
      false,
    );
    assert.equal(
      existsSync(join(f.root, "deploy/local/.update-state.json")),
      false,
    );
  });
}
test("이미지 아키텍처가 다르면 kind load 및 apply 전에 중단한다", (t) => {
  const f = fixture(t);
  f.live.set(resourceId(f.apps[0]), deployment("auth", "old"));
  const p = f.plan();
  f.settings.arch = "linux/arm64";
  assert.throws(() => f.apply(p), /아키텍처/);
  assert.equal(
    f.calls.some(({ args }) => args[0] === "load"),
    false,
  );
});
test("모든 이미지를 먼저 준비하고 변경 앱만 하나씩 적용·rollout한다", (t) => {
  const f = fixture(t);
  f.live.set(resourceId(f.apps[0]), deployment("auth", "old"));
  f.live.set(resourceId(f.apps[1]), deployment("menu", "old"));
  const p = f.plan();
  f.calls.length = 0;
  f.apply(p);
  const operations = mutations(f.calls);
  assert.deepEqual(
    operations.map(({ args }) =>
      args.includes("pull")
        ? "pull"
        : args.includes("load")
          ? "load"
          : args.includes("rollout")
            ? "rollout"
            : "apply",
    ),
    ["pull", "load", "pull", "load", "apply", "rollout", "apply", "rollout"],
  );
  assert.match(operations[4].input, /auth-service/);
  assert.match(operations[6].input, /menu-service/);
});

test("ServiceAccount·PDB·EnvoyProxy를 먼저 적용하고 Deployment는 순차 배포한다", (t) => {
  const f = fixture(t);
  for (const name of ["auth", "menu"]) {
    f.apps.push(object("ServiceAccount", `${name}-service`));
    f.apps.push(pdb(`${name}-service`));
    const app = f.apps.find(
      (resource) =>
        resource.kind === "Deployment" &&
        resource.metadata.name === `${name}-service`,
    );
    app.spec.template.spec.serviceAccountName = `${name}-service`;
    f.live.set(resourceId(app), deployment(name, "old"));
  }
  f.common.push({
    ...object("EnvoyProxy", "peakorder-proxy", {}, "envoy-gateway-system"),
    apiVersion: "gateway.envoyproxy.io/v1alpha1",
  });
  const plan = f.plan();
  f.calls.length = 0;
  f.apply(plan);
  const operations = mutations(f.calls).filter(
    ({ command }) => command === "kubectl",
  );
  assert.deepEqual(
    operations.map(({ args, input }) => {
      if (args.includes("rollout"))
        return args.find((arg) => arg.startsWith("deployment/"));
      const resource = JSON.parse(input);
      return `${resource.kind}/${resource.metadata.name}`;
    }),
    [
      "ServiceAccount/auth-service",
      "PodDisruptionBudget/auth-service",
      "ServiceAccount/menu-service",
      "PodDisruptionBudget/menu-service",
      "EnvoyProxy/peakorder-proxy",
      "Deployment/auth-service",
      "deployment/auth-service",
      "Deployment/menu-service",
      "deployment/menu-service",
    ],
  );
});

test("진행 메시지는 준비·대기·완료 순서를 표시하고 실패/무변경에 완료를 꾸미지 않는다", (t) => {
  for (const scenario of ["success", "failure", "unchanged"]) {
    const f = fixture(t);
    if (scenario !== "unchanged") {
      f.live.set(resourceId(f.apps[0]), deployment("auth", "old"));
      f.live.set(resourceId(f.apps[1]), deployment("menu", "old"));
    }
    const p = f.plan();
    const events = [];
    const apply = () =>
      applyPlan({
        root: f.root,
        plan: p,
        options: { apply: true, approve: p.approval },
        log: (message) => events.push(message),
        run: (command, args, options) => {
          if (command === "docker" && args[0] === "pull")
            events.push("docker pull");
          if (args.includes("rollout")) events.push("rollout status");
          return f.run(command, args, options);
        },
      });
    if (scenario === "failure") {
      f.settings.fail = (_, args) => args.includes("rollout");
      assert.throws(apply, /simulated failure/);
      assert.equal(
        events.some((message) => /기동 확인 완료/.test(message)),
        false,
      );
      assert.equal(
        events.some((message) => /\[배포 2\/2\]/.test(message)),
        false,
      );
    } else apply();
    if (scenario === "unchanged") {
      assert.equal(
        events.some((message) => /^\[(이미지|리소스|배포)/.test(message)),
        false,
      );
      assert.match(events.at(-1), /변경 없음/);
      continue;
    }
    const index = (pattern) =>
      events.findIndex((message) => pattern.test(message));
    assert.ok(index(/\[이미지 1\/2\] 다운로드 중/) < index(/^docker pull$/));
    assert.ok(
      index(/\[이미지 2\/2\] 준비 완료/) <
        index(/\[배포 1\/2\] 기동 대기 중 \(최대 300초\)/),
    );
    assert.ok(index(/\[배포 1\/2\] 기동 대기 중/) < index(/^rollout status$/));
    if (scenario === "success") {
      assert.ok(
        index(/^rollout status$/) < index(/\[배포 1\/2\] 기동 확인 완료/),
      );
      assert.ok(
        index(/\[배포 1\/2\] 기동 확인 완료/) <
          index(/\[배포 2\/2\] 기동 대기 중/),
      );
      assert.match(events.at(-2), /\[리소스 2\/2\] 적용 완료/);
    }
  }
});
test("rollout 실패 뒤 다음 앱을 적용하지 않고 실패 전 기록을 보존한다", (t) => {
  const f = fixture(t);
  f.apply(f.plan());
  const state = readFileSync(
    join(f.root, "deploy/local/.update-state.json"),
    "utf8",
  );
  f.live.set(resourceId(f.apps[0]), deployment("auth", "old"));
  f.live.set(resourceId(f.apps[1]), deployment("menu", "old"));
  const p = f.plan();
  f.calls.length = 0;
  f.settings.fail = (_, args) => args.includes("rollout");
  assert.throws(() => f.apply(p), /simulated failure/);
  assert.equal(
    f.calls.filter(
      ({ args }) =>
        args.includes("apply") && !args.includes("--dry-run=server"),
    ).length,
    1,
  );
  assert.equal(
    readFileSync(join(f.root, "deploy/local/.update-state.json"), "utf8"),
    state,
  );
});
test("동일 구성을 다시 실행하면 pull·load·apply·rollout이 모두 없다", (t) => {
  const f = fixture(t);
  f.live.set(resourceId(f.apps[0]), deployment("auth", "old"));
  f.apply(f.plan());
  f.calls.length = 0;
  const p = f.plan();
  f.apply(p);
  assert.equal(p.changed.length, 0);
  assert.equal(mutations(f.calls).length, 0);
});
test("공통 매니페스트 변경만 있으면 앱을 재배포하지 않는다", (t) => {
  const f = fixture(t);
  f.common[0].spec.policyTypes = ["Ingress"];
  const p = f.plan();
  f.calls.length = 0;
  f.apply(p);
  assert.equal(p.changed.length, 1);
  assert.equal(mutations(f.calls).length, 1);
  assert.match(mutations(f.calls)[0].input, /NetworkPolicy/);
});
test("제거된 리소스·플랫폼 버전 변경은 별도로 보고하고 삭제/업그레이드하지 않는다", (t) => {
  const f = fixture(t);
  f.apply(f.plan());
  f.apps.pop();
  write(
    f.root,
    "deploy/platform/local/rabbitmq/kustomization.yaml",
    "platform-v2",
  );
  const p = f.plan();
  assert.equal(p.removed[0].kind, "Service");
  assert.deepEqual(p.manualChanges, [
    "deploy/platform/local/rabbitmq/kustomization.yaml",
  ]);
  f.calls.length = 0;
  f.apply(p);
  assert.equal(mutations(f.calls).length, 0);
  assert.equal(f.live.has(resourceId(p.removed[0])), true);
  assert.equal(f.plan().removed.length, 1);
});
test("ConfigMap 내용 변경은 참조 앱에만 안정적인 템플릿 해시를 넣는다", (t) => {
  const f = fixture(t);
  f.apps[0].spec.template.spec.containers[0].envFrom.push({
    configMapRef: { name: "app-config" },
  });
  f.apps.push({ ...object("ConfigMap", "app-config"), data: { mode: "v1" } });
  f.apply(f.plan());
  f.calls.length = 0;
  assert.equal(f.plan().changed.length, 0);
  f.apps.at(-1).data.mode = "v2";
  const p = f.plan();
  f.apply(p);
  assert.deepEqual(
    p.changed.map(({ resource }) => resource.kind),
    ["Deployment", "ConfigMap"],
  );
  assert.equal(
    f.calls.filter(({ args }) => args.includes("rollout")).length,
    1,
  );
});
test("계획 후 live 변경은 승인 해시를 바꾸고 오래된 승인으로 적용을 차단한다", (t) => {
  const f = fixture(t);
  const old = f.plan();
  f.live.get(resourceId(f.apps[0])).spec.replicas = 2;
  const next = f.plan();
  assert.notEqual(next.approval, old.approval);
  assert.throws(
    () =>
      applyPlan({
        root: f.root,
        plan: next,
        options: { apply: true, approve: old.approval },
        run: f.run,
      }),
    /해시/,
  );
  assert.equal(mutations(f.calls).length, 0);
});
test("상태·resourceVersion 변화는 변경/승인 비교에서 제외한다", () => {
  const resource = deployment("auth");
  const changed = structuredClone(resource);
  changed.metadata.resourceVersion = "100";
  changed.metadata.generation = 20;
  changed.status = { availableReplicas: 1 };
  changed.metadata.annotations = {
    "kubectl.kubernetes.io/last-applied-configuration": "not printed",
  };
  assert.equal(hash(comparable(resource)), hash(comparable(changed)));
});
test("동시 실행 잠금과 클러스터 UID가 다른 기록을 차단한다", (t) => {
  const f = fixture(t);
  write(f.root, "deploy/local/.update.lock", "in progress");
  assert.throws(
    () =>
      main(["--apply", "--approve", "a".repeat(64)], {
        root: f.root,
        run: f.run,
      }),
    /EEXIST/,
  );
  write(
    f.root,
    "deploy/local/.update-state.json",
    JSON.stringify({ version: 1, clusterUid: "other" }),
  );
  assert.throws(f.plan, /UID/);
});
test("외부 명령 실패는 비밀 값 원문을 출력하지 않고 원인을 요약한다", () => {
  assert.throws(
    () =>
      execute(process.execPath, [
        "-e",
        "process.stderr.write('Forbidden secret-value');process.exit(1)",
      ]),
    (error) =>
      /Forbidden/.test(error.message) &&
      !error.message.includes("secret-value"),
  );
});

test("라이브의 개인 set image를 GHCR로 덮어쓰지 않는다", (t) => {
  const f = fixture(t);
  f.live.get(resourceId(f.apps[0])).spec.template.spec.containers[0].image =
    "peakorder/auth-service:personal";
  assert.throws(f.plan, /개인 이미지/);
  assert.equal(mutations(f.calls).length, 0);
});

test("이미지 준비 중 Context가 바뀌면 매니페스트 적용 전에 중단한다", (t) => {
  const f = fixture(t);
  f.live.set(resourceId(f.apps[0]), deployment("auth", "old"));
  const p = f.plan();
  assert.throws(
    () =>
      applyPlan({
        root: f.root,
        plan: p,
        options: { apply: true, approve: p.approval },
        log: () => {},
        run: (command, args, options) => {
          const output = f.run(command, args, options);
          if (command === "docker" && args[0] === "pull")
            f.settings.context = "prod";
          return output;
        },
      }),
    /Context/,
  );
  assert.equal(
    f.calls.some(
      ({ args }) =>
        args.includes("apply") && !args.includes("--dry-run=server"),
    ),
    false,
  );
});

test("기존 외부 IP·Gateway 주소를 보존하고 기록 파일에 값을 남기지 않는다", (t) => {
  const f = fixture(t);
  f.live.get(resourceId(f.apps[2])).spec.externalIPs = ["192.0.2.22"];
  const gateway = [...f.live.values()].find(
    (resource) => resource.kind === "Gateway",
  );
  gateway.spec.addresses = [{ type: "IPAddress", value: "192.0.2.23" }];
  f.apps[2].spec.ports[0].port = 8081;
  const p = f.plan();
  f.apply(p);
  assert.deepEqual(f.live.get(resourceId(f.apps[2])).spec.externalIPs, [
    "192.0.2.22",
  ]);
  assert.equal(gateway.spec.addresses[0].value, "192.0.2.23");
  assert.doesNotMatch(
    readFileSync(join(f.root, "deploy/local/.update-state.json"), "utf8"),
    /192\.0\.2/,
  );
  assert.equal(f.plan().changed.length, 0);
});

test("latest·레지스트리 포트만 있는 이미지와 개인 Service 유형 변경을 차단한다", (t) => {
  for (const badImage of ["image:latest", "localhost:5000/image"]) {
    const f = fixture(t);
    f.apps[0].spec.template.spec.containers[0].image = badImage;
    assert.throws(f.plan, /태그/);
  }
  const f = fixture(t);
  f.live.get(resourceId(f.apps[2])).spec.type = "LoadBalancer";
  assert.throws(f.plan, /Service 유형/);
});

test("시험 모드도 같은 계획 승인 후에만 적용하고 잠금을 정리한다", (t) => {
  const f = fixture(t);
  f.settings.dirty = true;
  f.settings.branch = "infra/638-local-sync";
  const p = main(["--worktree-test", "--plan"], {
    root: f.root,
    run: f.run,
    log: () => {},
  });
  main(["--worktree-test", "--apply", "--approve", p.approval], {
    root: f.root,
    run: f.run,
    log: () => {},
  });
  assert.equal(
    existsSync(join(f.root, "deploy/local/.update-state.json")),
    true,
  );
  assert.equal(existsSync(join(f.root, "deploy/local/.update.lock")), false);
});

for (const collision of [false, true]) {
  test(`실제 Git 저장소: fast-forward ${collision ? "개인 무시 파일 충돌 보존" : "성공 및 dirty 차단"}`, (t) => {
    const f = fixture(t);
    const source = join(f.root, "source"),
      checkout = join(f.root, "checkout");
    mkdirSync(source);
    const git = (cwd, ...args) => {
      const result = spawnSync(
        "git",
        [
          "-c",
          "user.name=Local Update Test",
          "-c",
          "user.email=local-test@example.invalid",
          "-c",
          "commit.gpgsign=false",
          "-c",
          "core.autocrlf=false",
          "-c",
          `core.hooksPath=${join(f.root, "no-hooks")}`,
          ...args,
        ],
        { cwd, encoding: "utf8" },
      );
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    git(source, "init", "-q", "-b", "main");
    write(source, ".gitignore", "deploy/local/.local-image-overrides/\n");
    write(source, "common.txt", "v1\n");
    git(source, "add", ".");
    git(source, "commit", "-q", "-m", "fixture initial");
    git(f.root, "clone", "-q", source, checkout);
    const before = git(checkout, "rev-parse", "HEAD");
    if (collision) {
      const personal = "deploy/local/.local-image-overrides/private.yaml";
      write(checkout, personal, "keep personal IP\n");
      write(source, personal, "upstream collision\n");
      git(source, "add", "-f", personal);
    } else {
      write(source, "common.txt", "v2\n");
      git(source, "add", ".");
    }
    git(source, "commit", "-q", "-m", "fixture update");
    assert.throws(
      () => checkGit(checkout, parseArgs(["--update-git"]), execute),
      collision ? /실패/ : /fast-forward 완료/,
    );
    if (collision) {
      assert.equal(git(checkout, "rev-parse", "HEAD"), before);
      assert.equal(
        readFileSync(
          join(checkout, "deploy/local/.local-image-overrides/private.yaml"),
          "utf8",
        ),
        "keep personal IP\n",
      );
    } else {
      assert.equal(
        git(checkout, "rev-parse", "HEAD"),
        git(source, "rev-parse", "HEAD"),
      );
      write(checkout, "common.txt", "keep uncommitted work\n");
      assert.throws(
        () => checkGit(checkout, parseArgs([]), execute),
        /변경 없는 main/,
      );
      assert.equal(
        readFileSync(join(checkout, "common.txt"), "utf8"),
        "keep uncommitted work\n",
      );
    }
  });
}
