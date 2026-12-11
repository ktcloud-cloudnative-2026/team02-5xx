// #638: 사람이 실행하는 Local 갱신. Node 내장 모듈과 기존 kubectl Kustomize만 사용한다.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadServices } from "../../.github/ci/service-config.mjs";

export const CONTEXT = "kind-peakorder-local";
export const CLUSTER = "peakorder-local";
const STATE = "deploy/local/.update-state.json";
const PRIVATE = "deploy/local/.local-image-overrides";
const COMMON = "deploy/platform/base/network-policies";
const GATEWAY = "deploy/platform/gateway.yaml";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stable(value[key])]),
    );
  return value;
}
export function hash(value) {
  return createHash("sha256")
    .update(JSON.stringify(stable(value)) ?? "undefined")
    .digest("hex");
}

// kubectl create의 다중 문서 출력은 버전에 따라 List 또는 연속 JSON 객체다.
export function parseObjects(text) {
  const objects = [];
  let depth = 0,
    quoted = false,
    escaped = false,
    start = -1;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === "{") {
      if (depth++ === 0) start = i;
    } else if (char === "}") {
      if (--depth === 0) {
        const object = JSON.parse(text.slice(start, i + 1));
        objects.push(...(object.kind === "List" ? object.items : [object]));
        start = -1;
      }
    } else if (!depth && !/\s/.test(char))
      throw new Error("kubectl JSON 출력 형식이 잘못되었습니다.");
  }
  if (depth || quoted || !objects.length)
    throw new Error("kubectl JSON 출력이 비어 있거나 잘못되었습니다.");
  return objects;
}

// API 서버의 실행 상태는 비교/승인 해시에서 제외한다. 개인 필드의 값은 출력하지 않는다.
export function comparable(resource) {
  if (!resource) return null;
  const result = structuredClone(resource);
  delete result.status;
  const metadata = result.metadata ?? {};
  result.metadata = Object.fromEntries(
    [
      "name",
      "namespace",
      "labels",
      "annotations",
      "finalizers",
      "ownerReferences",
    ]
      .filter((key) => metadata[key] !== undefined)
      .map((key) => [key, metadata[key]]),
  );
  if (result.metadata.annotations) {
    delete result.metadata.annotations[
      "kubectl.kubernetes.io/last-applied-configuration"
    ];
    if (!Object.keys(result.metadata.annotations).length)
      delete result.metadata.annotations;
  }
  return result;
}

export function changedPaths(before, after, prefix = "") {
  if (hash(before) === hash(after)) return [];
  if (
    !before ||
    !after ||
    typeof before !== "object" ||
    typeof after !== "object"
  )
    return [prefix || "resource"];
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(
    (key) =>
      changedPaths(before[key], after[key], prefix ? `${prefix}.${key}` : key),
  );
}

export function execute(command, args, { cwd, input } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    input,
    encoding: "utf8",
    shell: false,
    windowsHide: true,
    timeout: 300_000,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, KUBECTL_EXTERNAL_DIFF: "" },
  });
  if (result.error || result.status !== 0) {
    // kubectl 오류에는 Secret/개인 설정 값이 포함될 수 있어 원문을 출력하지 않는다.
    const cause =
      result.error?.code ??
      result.stderr?.match(
        /Forbidden|Unauthorized|NotFound|Conflict|Invalid|connection refused|no matching manifest|manifest unknown|would be overwritten|not possible|Could not resolve host|cannot find the file specified|cannot connect to the Docker daemon|error during connect|no such image|authentication required|certificate|denied|timeout/i,
      )?.[0] ??
      "command failed";
    throw new Error(
      `${command} ${command === "kubectl" ? args.find((arg) => ["apply", "create", "get", "config", "kustomize", "rollout"].includes(arg)) : args[0]} 실패 (${result.status ?? cause}; ${cause}). 도구 설치·접속·권한·입력 및 이미지 아키텍처를 확인하세요.`,
    );
  }
  return result.stdout.trim();
}

export function parseArgs(args) {
  const options = {
    apply: false,
    worktreeTest: false,
    updateGit: false,
    approve: null,
    overlay: null,
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--apply") options.apply = true;
    else if (arg === "--plan") continue;
    else if (arg === "--worktree-test") options.worktreeTest = true;
    else if (arg === "--update-git") options.updateGit = true;
    else if (["--approve", "--overlay", "--context"].includes(arg)) {
      const value = args[++i];
      if (!value || value.startsWith("--"))
        throw new Error(`${arg} 값이 필요합니다.`);
      if (arg === "--context" && value !== CONTEXT)
        throw new Error(`허용된 Context는 ${CONTEXT}뿐입니다.`);
      if (arg === "--approve") options.approve = value;
      if (arg === "--overlay") options.overlay = value;
    } else throw new Error(`알 수 없는 옵션: ${arg}`);
  }
  if (options.worktreeTest && options.updateGit)
    throw new Error("시험 모드에서는 Git을 업데이트하지 않습니다.");
  if (options.apply && !/^[a-f0-9]{64}$/.test(options.approve ?? ""))
    throw new Error(
      "먼저 계획을 확인한 뒤 --apply --approve <계획 해시>로 실행하세요.",
    );
  return options;
}

export function checkGit(root, options, run) {
  const git = (...args) => run("git", args, { cwd: root });
  if (realpathSync(git("rev-parse", "--show-toplevel")) !== realpathSync(root))
    throw new Error("저장소 루트가 일치하지 않습니다.");
  const branch = git("branch", "--show-current");
  const dirty = git("status", "--porcelain");
  if (!options.worktreeTest && (branch !== "main" || dirty))
    throw new Error(
      "일반 모드는 변경 없는 main에서 실행하세요. 미커밋 시험은 --worktree-test를 명시하세요. 자동 stash·reset·rebase는 하지 않습니다.",
    );
  git("fetch", "origin", "main");
  const head = git("rev-parse", "HEAD");
  const latest = git("rev-parse", "refs/remotes/origin/main");
  if (options.updateGit && head !== latest) {
    if (git("merge-base", "HEAD", latest) !== head)
      throw new Error("main이 분기되어 fast-forward할 수 없습니다.");
    git("merge", "--no-overwrite-ignore", "--ff-only", latest);
    throw Object.assign(
      new Error(
        "Git fast-forward 완료. 새 스크립트와 구성을 읽도록 같은 명령을 다시 실행하세요.",
      ),
      { code: "GIT_UPDATED" },
    );
  }
  if (!options.worktreeTest && head !== latest)
    throw new Error(
      "최신 origin/main과 다릅니다. --update-git --plan으로 안전한 fast-forward 후 재실행하세요.",
    );
  return {
    head,
    latest,
    branch,
    worktreeTest: options.worktreeTest,
    dirty: Boolean(dirty),
  };
}

export function validateCluster(run) {
  const kube = (...args) => run("kubectl", ["--context", CONTEXT, ...args]);
  if (kube("config", "current-context") !== CONTEXT)
    throw new Error(
      `현재 Context가 ${CONTEXT}가 아닙니다. 먼저 명시적으로 전환하세요.`,
    );
  if (!run("kind", ["get", "clusters"]).split(/\r?\n/).includes(CLUSTER))
    throw new Error(`${CLUSTER} kind 클러스터가 없습니다.`);
  const names = run("kind", ["get", "nodes", "--name", CLUSTER])
    .split(/\r?\n/)
    .sort();
  const config = JSON.parse(kube("config", "view", "--minify", "-o", "json"));
  const server = new URL(config.clusters[0].cluster.server);
  const ports = JSON.parse(
    run("docker", [
      "inspect",
      `${CLUSTER}-control-plane`,
      "--format",
      "{{json .NetworkSettings.Ports}}",
    ]),
  );
  if (
    server.protocol !== "https:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(server.hostname) ||
    !ports["6443/tcp"]?.some((port) => port.HostPort === server.port)
  )
    throw new Error(
      "Context의 API 서버가 해당 Local kind 포트와 일치하지 않습니다.",
    );
  const nodes = JSON.parse(kube("get", "nodes", "-o", "json")).items;
  if (
    hash(nodes.map((node) => node.metadata.name).sort()) !== hash(names) ||
    nodes.some(
      (node) =>
        !node.status.conditions.some(
          (condition) =>
            condition.type === "Ready" && condition.status === "True",
        ),
    )
  )
    throw new Error("kind 노드 목록 또는 Ready 상태가 일치하지 않습니다.");
  const platforms = [
    ...new Set(
      nodes.map(
        (node) =>
          `${node.status.nodeInfo.operatingSystem}/${node.status.nodeInfo.architecture}`,
      ),
    ),
  ];
  if (platforms.length !== 1 || !/^linux\/(amd64|arm64)$/.test(platforms[0]))
    throw new Error("동일한 Linux AMD64/ARM64 노드 구성이 필요합니다.");
  const uid = JSON.parse(kube("get", "namespace", "kube-system", "-o", "json"))
    .metadata.uid;
  return { uid, server: server.origin, platform: platforms[0], nodes: names };
}

export function validateResource(resource, names) {
  const { kind, apiVersion, metadata } = resource;
  const app =
    metadata?.namespace === "peakorder" &&
    [
      "Deployment",
      "Service",
      "ServiceAccount",
      "ConfigMap",
      "HTTPRoute",
      "SecurityPolicy",
    ].includes(kind);
  const policy =
    kind === "NetworkPolicy" && metadata?.namespace === "peakorder";
  const gateway =
    (kind === "GatewayClass" &&
      metadata?.name === "envoy" &&
      !metadata.namespace) ||
    (kind === "Gateway" &&
      metadata?.name === "peakorder-gateway" &&
      metadata.namespace === "envoy-gateway-system") ||
    (kind === "EnvoyProxy" &&
      metadata?.name === "peakorder-proxy" &&
      metadata.namespace === "envoy-gateway-system");
  if (
    !/^[a-z0-9][a-z0-9.-]*(?:\/[a-z0-9]+)?$/.test(apiVersion ?? "") ||
    !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(metadata?.name ?? "") ||
    metadata.generateName ||
    !(app || policy || gateway) ||
    (["Deployment", "Service", "ServiceAccount"].includes(kind) &&
      !names.includes(metadata.name))
  )
    throw new Error(
      `자동 적용 범위 밖의 리소스: ${kind ?? "unknown"}/${metadata?.name ?? "unknown"}. Secret·DB·PVC·플랫폼은 별도 절차를 사용하세요.`,
    );
  if (kind === "Gateway" && resource.spec?.addresses)
    throw new Error("Gateway의 개인 IP는 자동 관리하지 않습니다.");
}

function identity(resource) {
  return {
    apiVersion: resource.apiVersion,
    kind: resource.kind,
    metadata: {
      name: resource.metadata.name,
      ...(resource.metadata.namespace
        ? { namespace: resource.metadata.namespace }
        : {}),
    },
  };
}
export function resourceId(resource) {
  return `${resource.apiVersion}/${resource.kind}/${resource.metadata.namespace ?? "_"}/${resource.metadata.name}`;
}
function kubeArgs(resource) {
  const group = resource.apiVersion.includes("/")
    ? `.${resource.apiVersion.split("/")[0]}`
    : "";
  return [
    ...(resource.metadata.namespace ? ["-n", resource.metadata.namespace] : []),
    `${resource.kind.toLowerCase()}${group}`,
    resource.metadata.name,
  ];
}

export function selectOverlay(root, option) {
  const selected =
    option ??
    (existsSync(join(root, PRIVATE, "kustomization.yaml"))
      ? PRIVATE
      : "deploy/local/apps");
  const full = realpathSync(resolve(root, selected));
  const privateRoot = resolve(root, PRIVATE);
  const inPrivate = full === privateRoot || full.startsWith(privateRoot + sep);
  if (full !== realpathSync(join(root, "deploy/local/apps")) && !inPrivate)
    throw new Error(
      "앱 진입점은 deploy/local/apps 또는 deploy/local/.local-image-overrides 내부여야 합니다.",
    );
  return relative(root, full).split(sep).join("/");
}

// 플랫폼/개인 IP/DB 구성의 Git 변경은 경로만 안내하고 적용하지 않는다.
export function manualFiles(root, run) {
  const files = run(
    "git",
    [
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "-z",
      "deploy/platform",
      "deploy/local",
    ],
    { cwd: root },
  )
    .split("\0")
    .filter(Boolean);
  return Object.fromEntries(
    files
      .filter(
        (file) =>
          !file.startsWith(COMMON + "/") &&
          file !== GATEWAY &&
          !file.startsWith("deploy/local/apps/") &&
          !/\.(md|mjs)$/.test(file),
      )
      .map((file) => [
        file,
        existsSync(join(root, file))
          ? hash(readFileSync(join(root, file), "utf8").replace(/\r\n/g, "\n"))
          : null,
      ]),
  );
}

function images(resource) {
  const spec = resource?.spec?.template?.spec;
  return [...(spec?.initContainers ?? []), ...(spec?.containers ?? [])].map(
    (container) => container.image,
  );
}

export function buildPlan({ root, options, run = execute }) {
  const git = checkGit(root, options, run);
  const cluster = validateCluster(run);
  const overlay = selectOverlay(root, options.overlay);
  const names = loadServices(root).map((service) =>
    service.path.split("/").pop(),
  );
  const kube = (args, input) =>
    run(
      "kubectl",
      ["--context", CONTEXT, "--server", cluster.server, ...args],
      { cwd: root, input },
    );
  const convert = (yaml) =>
    parseObjects(
      kube(
        [
          "create",
          "--dry-run=client",
          "--validate=false",
          "-f",
          "-",
          "-o",
          "json",
        ],
        yaml,
      ),
    );
  const desired = [
    ...convert(kube(["kustomize", overlay])),
    ...convert(kube(["kustomize", COMMON])),
    ...convert(readFileSync(join(root, GATEWAY), "utf8")),
  ];
  const seen = new Set();
  for (const resource of desired) {
    validateResource(resource, names);
    for (const image of images(resource)) {
      if (
        !/^[a-zA-Z0-9./_:@-]+$/.test(image ?? "") ||
        !/(:[A-Za-z0-9_.-]+|@sha256:[a-f0-9]{64})$/.test(
          image.split("/").at(-1),
        ) ||
        /:latest$/.test(image)
      )
        throw new Error("명시적 태그/digest의 이미지가 필요합니다.");
    }
    const id = resourceId(resource);
    if (seen.has(id)) throw new Error(`중복 리소스: ${id}`);
    seen.add(id);
  }
  if (
    hash(
      desired
        .filter((resource) => resource.kind === "Deployment")
        .map((resource) => resource.metadata.name)
        .sort(),
    ) !== hash([...names].sort())
  )
    throw new Error(
      "앱 Deployment 목록이 서비스 등록 목록과 다릅니다. 누락/삭제 대상과 개인 Overlay를 수동 검토하세요. Deployment를 자동 삭제하지 않습니다.",
    );
  // ConfigMap을 참조하는 앱만 내용 변경 시 순차 롤링한다. 동일 내용이면 해시도 같다.
  for (const resource of desired.filter((item) => item.kind === "Deployment")) {
    const references = new Set();
    const visit = (value) => {
      if (!value || typeof value !== "object") return;
      for (const [key, child] of Object.entries(value)) {
        if (
          ["configMapKeyRef", "configMapRef", "configMap"].includes(key) &&
          child?.name
        )
          references.add(child.name);
        visit(child);
      }
    };
    visit(resource.spec.template.spec);
    const configs = desired.filter(
      (item) => item.kind === "ConfigMap" && references.has(item.metadata.name),
    );
    if (configs.length) {
      resource.spec.template.metadata ??= {};
      resource.spec.template.metadata.annotations ??= {};
      resource.spec.template.metadata.annotations[
        "peakorder.local/config-hash"
      ] = hash(configs);
    }
  }
  const statePath = join(root, STATE);
  const previous = existsSync(statePath)
    ? JSON.parse(readFileSync(statePath, "utf8"))
    : null;
  if (
    previous &&
    (previous.version !== 1 || previous.clusterUid !== cluster.uid)
  )
    throw new Error(
      "갱신 기록의 버전/클러스터 UID가 다릅니다. 기존 기록과 현재 클러스터를 수동 확인하세요.",
    );
  const getLive = (resource) => {
    const args = kubeArgs(resource);
    const result = kube(["get", ...args, "--ignore-not-found", "-o", "json"]);
    return result ? JSON.parse(result) : null;
  };
  const items = desired.map((resource) => {
    const live = getLive(resource);
    if (
      resource.kind === "Service" &&
      live?.spec?.type &&
      live.spec.type !== "ClusterIP" &&
      (resource.spec?.type ?? "ClusterIP") !== live.spec.type
    )
      throw new Error(
        `${resource.metadata.name}: 개인 Service 유형을 Overlay에 명시해야 합니다.`,
      );
    // 직접 set image로 넣은 개인 이미지를 GHCR 기준으로 덮어쓰지 않는다.
    if (resource.kind === "Deployment") {
      const oldContainers = [
        ...(live?.spec?.template?.spec?.containers ?? []),
        ...(live?.spec?.template?.spec?.initContainers ?? []),
      ];
      const newContainers = [
        ...(resource.spec.template.spec.containers ?? []),
        ...(resource.spec.template.spec.initContainers ?? []),
      ];
      for (const container of newContainers) {
        const old = oldContainers.find((item) => item.name === container.name);
        if (
          old &&
          old.image !== container.image &&
          !old.image.startsWith(
            "ghcr.io/ktcloud-cloudnative-2026/team02-5xx/",
          ) &&
          container.image.startsWith(
            "ghcr.io/ktcloud-cloudnative-2026/team02-5xx/",
          )
        )
          throw new Error(
            `${resource.metadata.name}: 개인 이미지가 있습니다. .local-image-overrides에 기존 이미지를 명시하세요.`,
          );
      }
    }
    // 서버의 개인 IP 설정은 apply의 이전 구성에도 있었는지와 관계없이 유지한다.
    const ipFields =
      resource.kind === "Service"
        ? ["externalIPs", "loadBalancerIP", "loadBalancerSourceRanges"]
        : resource.kind === "Gateway"
          ? ["addresses"]
          : [];
    for (const field of ipFields) {
      if (live?.spec?.[field] !== undefined) {
        resource.spec ??= {};
        resource.spec[field] = structuredClone(live.spec[field]);
      }
    }
    const applied = JSON.parse(
      kube(
        [
          "apply",
          "--dry-run=server",
          "--validate=strict",
          "-f",
          "-",
          "-o",
          "json",
        ],
        JSON.stringify(resource),
      ),
    );
    return {
      resource,
      live,
      changed: hash(comparable(live)) !== hash(comparable(applied)),
      paths: changedPaths(comparable(live), comparable(applied)),
    };
  });
  const removed = [];
  for (const resource of previous?.resources ?? []) {
    validateResource(resource, names);
    if (!seen.has(resourceId(resource)) && getLive(resource))
      removed.push(resource);
  }
  const manual = manualFiles(root, run);
  const manualChanges = previous
    ? [
        ...new Set([...Object.keys(previous.manual), ...Object.keys(manual)]),
      ].filter((file) => previous.manual[file] !== manual[file])
    : [];
  const changed = items.filter((item) => item.changed);
  const imageSet = new Set();
  for (const { resource, live } of changed.filter(
    (item) => item.resource.kind === "Deployment",
  )) {
    for (const image of images(resource)) {
      if (!images(live).includes(image)) imageSet.add(image);
    }
  }
  const plan = {
    git,
    cluster,
    overlay,
    items,
    changed,
    images: [...imageSet],
    removed,
    manual,
    manualChanges,
    firstRun: !previous,
  };
  plan.approval = hash({
    git,
    cluster,
    overlay,
    desired,
    live: items.map((item) => comparable(item.live)),
    removed,
    manual,
    previous,
    script: hash(readFileSync(join(root, "deploy/local/update.mjs"), "utf8")),
  });
  return plan;
}

export function printPlan(plan, log = console.log) {
  log(
    `Git ${plan.git.head.slice(0, 12)} / origin/main ${plan.git.latest.slice(0, 12)}${plan.git.worktreeTest ? " [미커밋 Worktree 시험: Git 통합 안 함]" : ""}`,
  );
  log(
    `Context ${CONTEXT}, kind ${CLUSTER}, ${plan.cluster.platform}, Overlay ${plan.overlay}`,
  );
  for (const item of plan.changed)
    log(
      `변경: ${resourceId(item.resource)} [${item.paths.slice(0, 16).join(", ")}]`,
    );
  for (const image of plan.images)
    log(
      `이미지 준비: ${image}${image.startsWith("ghcr.io/ktcloud-cloudnative-2026/team02-5xx/") ? " (pull + kind load)" : " (개인 Docker 이미지 inspect + kind load, pull 안 함)"}`,
    );
  for (const resource of plan.removed)
    log(`수동 삭제 검토(자동 삭제 안 함): ${resourceId(resource)}`);
  for (const file of plan.manualChanges)
    log(`수동 플랫폼/DB/IP 검토(자동 적용 안 함): ${file}`);
  if (plan.firstRun)
    log(
      "최초 실행: 이전 갱신 기록이 없어 삭제/플랫폼 버전의 과거 변경은 판정하지 않습니다. 기존 README의 설치 버전·개인 IP를 확인하세요.",
    );
  log(
    `변경 리소스 ${plan.changed.length}개 / 이미지 ${plan.images.length}개. 삭제·플랫폼 설치/업그레이드·Secret·DB·PVC 변경 없음.`,
  );
  log(`계획 해시: ${plan.approval}`);
}

export function applyPlan({
  root,
  plan,
  options,
  run = execute,
  log = console.log,
}) {
  if (!options.apply || options.approve !== plan.approval)
    throw new Error(
      "계획 해시가 다릅니다. 새 계획을 확인하세요. 적용하지 않았습니다.",
    );
  // 모든 이미지 준비가 끝나기 전에는 매니페스트를 적용하지 않는다.
  for (const [index, image] of plan.images.entries()) {
    const progress = `[이미지 ${index + 1}/${plan.images.length}]`;
    log(`${progress} 준비 시작: ${image}`);
    if (image.startsWith("ghcr.io/ktcloud-cloudnative-2026/team02-5xx/")) {
      log(`${progress} 다운로드 중 (${plan.cluster.platform}): ${image}`);
      run("docker", ["pull", "--platform", plan.cluster.platform, image]);
    }
    log(`${progress} 아키텍처 확인 중: ${image}`);
    const platform = run("docker", [
      "image",
      "inspect",
      image,
      "--format",
      "{{.Os}}/{{.Architecture}}",
    ]);
    if (platform !== plan.cluster.platform)
      throw new Error(
        `${image}: 노드와 이미지 아키텍처 불일치. 개인 Overlay와 로컬 빌드를 확인하세요.`,
      );
    log(`${progress} kind 로드 중: ${image}`);
    run("kind", ["load", "docker-image", image, "--name", CLUSTER]);
    log(`${progress} 준비 완료: ${image}`);
  }
  const names = loadServices(root).map((service) =>
    service.path.split("/").pop(),
  );
  if (plan.changed.length && hash(validateCluster(run)) !== hash(plan.cluster))
    throw new Error(
      "이미지 준비 중 Local 클러스터가 바뀌었습니다. 적용하지 않았습니다.",
    );
  const ordered = [...plan.changed].sort((a, b) => {
    const order = (item) =>
      item.resource.kind === "Deployment"
        ? names.indexOf(item.resource.metadata.name) + 1
        : 0;
    return order(a) - order(b);
  });
  const workloads = ordered.filter(
    (item) => item.resource.kind === "Deployment",
  ).length;
  let workloadIndex = 0;
  for (const [index, { resource }] of ordered.entries()) {
    log(
      `[리소스 ${index + 1}/${ordered.length}] 적용 중: ${resourceId(resource)}`,
    );
    run(
      "kubectl",
      [
        "--context",
        CONTEXT,
        "--server",
        plan.cluster.server,
        "apply",
        "--validate=strict",
        "-f",
        "-",
      ],
      { cwd: root, input: JSON.stringify(resource) },
    );
    if (resource.kind === "Deployment") {
      const progress = `[배포 ${++workloadIndex}/${workloads}]`;
      log(
        `${progress} 기동 대기 중 (최대 300초): deployment/${resource.metadata.name}`,
      );
      run("kubectl", [
        "--context",
        CONTEXT,
        "--server",
        plan.cluster.server,
        "-n",
        "peakorder",
        "rollout",
        "status",
        `deployment/${resource.metadata.name}`,
        "--timeout=300s",
      ]);
      log(`${progress} 기동 확인 완료: deployment/${resource.metadata.name}`);
    }
    log(
      `[리소스 ${index + 1}/${ordered.length}] 적용 완료: ${resourceId(resource)}`,
    );
  }
  const state = {
    version: 1,
    clusterUid: plan.cluster.uid,
    reviewedCommit: plan.git.head,
    overlay: plan.overlay,
    resources: [
      ...plan.items.map((item) => identity(item.resource)),
      ...plan.removed.map(identity),
    ],
    manual: plan.manual,
  };
  const statePath = join(root, STATE);
  const pending = statePath + ".tmp";
  writeFileSync(pending, JSON.stringify(state, null, 2) + "\n", {
    mode: 0o600,
  });
  renameSync(pending, statePath);
  log(
    plan.changed.length
      ? "Local 갱신 완료. 애플리케이션 HTTP·DB 연결·Flyway 결과는 README 절차로 확인하세요."
      : "변경 없음. apply·rollout·이미지 준비를 실행하지 않았습니다.",
  );
}

export function main(
  args = process.argv.slice(2),
  { root = ROOT, run = execute, log = console.log } = {},
) {
  const options = parseArgs(args);
  let lock;
  const lockPath = join(root, "deploy/local/.update.lock");
  try {
    if (options.apply) {
      mkdirSync(dirname(lockPath), { recursive: true });
      lock = openSync(lockPath, "wx", 0o600);
    }
    const plan = buildPlan({ root, options, run });
    printPlan(plan, log);
    if (options.apply) applyPlan({ root, plan, options, run, log });
    else
      log(
        "계획만 확인했습니다. 같은 옵션에 --apply --approve <계획 해시>를 추가하면 적용합니다.",
      );
    return plan;
  } finally {
    if (lock !== undefined) {
      closeSync(lock);
      unlinkSync(lockPath);
    }
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    main();
  } catch (error) {
    if (error.code === "GIT_UPDATED") console.log(error.message);
    else {
      console.error(`Local 갱신 중단: ${error.message}`);
      process.exitCode = 1;
    }
  }
}
