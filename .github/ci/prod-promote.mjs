// Issue #553: dev overlay에서 검증한 이미지 태그를 GHCR digest로 확정해 prod overlay 승격 PR을 만든다.
// 승인·Squash and merge·prod Argo CD 수동 Sync는 사람이 한다. base·dev overlay는 변경하지 않는다.
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { githubRequest, imageName, readDevTag } from "./dev-image-tags.mjs";
import { loadServices } from "./service-config.mjs";

export const BRANCH_PREFIX = "infra/auto-prod-promote-";
export const TRACKING_ISSUE = 553;
export const SIGNER_IDENTITY =
  "https://github.com/ktcloud-cloudnative-2026/team02-5xx/.github/workflows/pr-ci.yml@refs/heads/main";
export const SIGNER_ISSUER = "https://token.actions.githubusercontent.com";
const TAG = /^sha-[a-f0-9]{40}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const BOT_NAME = "github-actions[bot]";
const BOT_EMAIL = "41898282+github-actions[bot]@users.noreply.github.com";
const MANIFEST_TYPES = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");

export function selectServices(input, registered) {
  const ids = registered.map((service) => service.id);
  const raw = String(input ?? "").trim();
  if (raw === "all") return [...ids];
  const picked = [
    ...new Set(
      raw
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ];
  if (!picked.length)
    throw new Error("승격할 서비스를 입력하세요(쉼표 구분 또는 all).");
  const unknown = picked.filter((id) => !ids.includes(id));
  if (unknown.length)
    throw new Error(`등록되지 않은 서비스: ${unknown.join(", ")}`);
  return picked;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// prod overlay의 images 항목 하나(- name: <image> 부터 다음 항목 전까지)를 찾는다.
function imageEntry(content, image) {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const head = new RegExp(`^(\\s*)-\\s+name:\\s+${escapeRegExp(image)}\\s*$`);
  const start = lines.findIndex((line) => head.test(line));
  if (start < 0)
    throw new Error(`prod overlay에서 ${image} 항목을 찾을 수 없습니다.`);
  const indent = lines[start].match(head)[1].length;
  let end = start + 1;
  while (
    end < lines.length &&
    lines[end].trim() !== "" &&
    lines[end].search(/\S/) > indent
  )
    end += 1;
  const fields = {};
  for (const line of lines.slice(start + 1, end)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("#")) continue;
    const match = trimmed.match(/^(newTag|digest):\s+(\S+)$/);
    if (!match)
      throw new Error(`prod overlay ${image}에 지원하지 않는 설정: ${trimmed}`);
    fields[match[1]] = match[2];
  }
  return { eol, lines, start, end, indent, fields };
}

export function readProdImage(content, image) {
  const { fields } = imageEntry(content, image);
  return { tag: fields.newTag ?? null, digest: fields.digest ?? null };
}

export function replaceProdImage(content, image, tag, digest) {
  if (!TAG.test(tag))
    throw new Error("태그는 sha-<전체 40자리 커밋 SHA> 형식이어야 합니다.");
  if (!DIGEST.test(digest))
    throw new Error("digest는 sha256:<64자리> 형식이어야 합니다.");
  const { eol, lines, start, end, indent } = imageEntry(content, image);
  const pad = " ".repeat(indent + 2);
  // 이전 이미지 설명 주석은 새 이미지와 맞지 않으므로 지우고, 근거는 승격 PR에 남긴다.
  const entry = [
    lines[start],
    `${pad}newTag: ${tag}`,
    `${pad}digest: ${digest}`,
  ];
  return [...lines.slice(0, start), ...entry, ...lines.slice(end)].join(eol);
}

export async function resolveDigest(fetchImpl, image, tag) {
  const repository = image.replace(/^ghcr\.io\//, "");
  const tokenResponse = await fetchImpl(
    `https://ghcr.io/token?scope=repository:${repository}:pull`,
  );
  if (!tokenResponse.ok)
    throw new Error(`GHCR 토큰 발급 실패(${image}): ${tokenResponse.status}`);
  const { token } = await tokenResponse.json();
  const response = await fetchImpl(
    `https://ghcr.io/v2/${repository}/manifests/${tag}`,
    {
      method: "HEAD",
      headers: { Authorization: `Bearer ${token}`, Accept: MANIFEST_TYPES },
    },
  );
  if (!response.ok)
    throw new Error(`GHCR에 ${image}:${tag}가 없습니다(${response.status}).`);
  const digest = response.headers.get("docker-content-digest") ?? "";
  if (!DIGEST.test(digest))
    throw new Error(`GHCR digest 확인 불가: ${image}:${tag}`);
  return digest;
}

export function verifySignature(execute, image, digest) {
  const result = execute("cosign", [
    "verify",
    `${image}@${digest}`,
    "--certificate-identity",
    SIGNER_IDENTITY,
    "--certificate-oidc-issuer",
    SIGNER_ISSUER,
  ]);
  return result.status === 0 && !result.error;
}

export async function planPromotion({
  root,
  repository,
  services,
  requireSignature,
  fetchImpl,
  execute,
}) {
  const registered = loadServices(root);
  const updates = [];
  const skipped = [];
  for (const id of selectServices(services, registered)) {
    const service = registered.find((item) => item.id === id);
    const deployName = basename(service.path);
    const devOverlay = `deploy/apps/${deployName}/overlays/dev/kustomization.yaml`;
    const prodOverlay = `deploy/apps/${deployName}/overlays/prod/kustomization.yaml`;
    if (!existsSync(join(root, devOverlay)) || !existsSync(join(root, prodOverlay)))
      throw new Error(`${id}: dev 또는 prod overlay가 없습니다.`);
    const image = imageName(repository, id);
    const tag = readDevTag(readFileSync(join(root, devOverlay), "utf8"), image);
    if (!tag) throw new Error(`${id}: dev overlay에서 sha 태그를 찾지 못했습니다.`);
    const content = readFileSync(join(root, prodOverlay), "utf8");
    const before = readProdImage(content, image);
    const digest = await resolveDigest(fetchImpl, image, tag);
    if (before.tag === tag && before.digest === digest) {
      skipped.push({ id, reason: "prod가 이미 같은 태그·digest" });
      continue;
    }
    const signed = verifySignature(execute, image, digest);
    if (requireSignature && !signed)
      throw new Error(`${id}: ${tag}@${digest} 서명 검증 실패`);
    updates.push({
      id,
      deployName,
      overlay: prodOverlay,
      image,
      before,
      tag,
      digest,
      signed,
      content: replaceProdImage(content, image, tag, digest),
    });
  }
  return { updates, skipped };
}

export function prTitle(updates) {
  return `infra: prod 이미지 승격 (${updates.map((update) => update.id).join(", ")})`;
}

export function prBody({ updates, skipped, requireSignature }) {
  const short = (value) => (value ? "`" + value.slice(0, 15) + "…`" : "없음");
  const lines = [
    "## 무엇을 바꿨나",
    "",
    "dev overlay에서 검증 중인 이미지 태그를 GHCR에서 digest로 확정해 prod overlay에 고정합니다. 수동 실행한 CI 작업이 만든 PR입니다.",
    "",
    "| 서비스 | 이전 prod | 새 태그 | digest | 서명 |",
    "| --- | --- | --- | --- | --- |",
    ...updates.map(
      (update) =>
        `| ${update.id} | ${short(update.before.tag)} | ${short(update.tag)} | \`${update.digest}\` | ${
          update.signed ? "확인" : "**없음**"
        } |`,
    ),
    "",
    "- 변경 범위: 각 서비스의 `overlays/prod/kustomization.yaml` 이미지 항목(`newTag`·`digest`). base·dev는 변경하지 않습니다.",
    "- 렌더 결과 이미지는 `…:sha-<SHA>@sha256:…`이며, 실행 이미지는 digest로 고정됩니다.",
    `- 서명: ${
      requireSignature ? "필수로 실행했습니다." : "보고만 했습니다(서명 없는 기존 이미지 허용)."
    } 검증 identity는 \`pr-ci.yml@refs/heads/main\`입니다.`,
  ];
  if (skipped.length) {
    lines.push(
      "",
      "<details><summary>바꾸지 않은 서비스</summary>",
      "",
      ...skipped.map((item) => `- ${item.id}: ${item.reason}`),
      "",
      "</details>",
    );
  }
  lines.push(
    "",
    "## 리뷰 전 확인",
    "",
    "dev에서 실제로 실행 중인 digest가 위 표와 같은지 확인합니다.",
    "",
    "```bash",
    ...updates.map(
      (update) =>
        `kubectl -n peakorder get pods -l app=${update.deployName} -o jsonpath='{range .items[*]}{.status.containerStatuses[0].imageID}{"\\n"}{end}'`,
    ),
    "```",
    "",
    "## 관련",
    "",
    `- Refs #${TRACKING_ISSUE}`,
    "",
    "## 리뷰 · 병합 · 배포",
    "",
    "- 필수 리뷰 대상 여부 및 근거: **필수 리뷰 대상** — Kubernetes·Argo CD prod 배포(공통 인프라)",
    "- [ ] 작성자 외 팀원 1명 승인",
    "- [ ] GitHub Actions 검사 통과 확인",
    "- 병합은 Squash and merge. 병합 후 prod Argo CD Application을 **수동 Sync**하고 Pod 이미지 digest를 확인합니다.",
  );
  return lines.join("\n") + "\n";
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

function summary(text) {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options });
  if (result.status !== 0)
    throw new Error(
      `${command} ${args[0]} 실패: ${(result.stderr || "").trim() || result.status}`,
    );
  return result.stdout.trim();
}

function quietExecute(command, args) {
  return spawnSync(command, args, { encoding: "utf8", stdio: "ignore" });
}

async function plan(root, env, fetchImpl = fetch, execute = quietExecute) {
  if (!env.GITHUB_REPOSITORY) throw new Error("저장소 이름이 필요합니다.");
  const requireSignature = env.PROMOTE_REQUIRE_SIGNATURE === "true";
  const result = await planPromotion({
    root,
    repository: env.GITHUB_REPOSITORY,
    services: env.PROMOTE_SERVICES,
    requireSignature,
    fetchImpl,
    execute,
  });
  for (const update of result.updates)
    writeFileSync(join(root, update.overlay), update.content, "utf8");
  const body = prBody({
    requireSignature,
    ...result,
  });
  if (env.RUNNER_TEMP) {
    writeFileSync(join(env.RUNNER_TEMP, "prod-promote-body.md"), body);
    writeFileSync(
      join(env.RUNNER_TEMP, "prod-promote-title.txt"),
      result.updates.length ? prTitle(result.updates) : "",
    );
  }
  summary("## prod 이미지 승격 계획\n");
  summary(
    result.updates.length
      ? body
      : "바꿀 서비스가 없습니다.\n\n" +
          result.skipped.map((item) => `- ${item.id}: ${item.reason}`).join("\n"),
  );
  output("changed", result.updates.length ? "true" : "false");
  output("files", result.updates.map((update) => update.overlay).join(" "));
  return result;
}

async function open(root, env, fetchImpl = fetch) {
  const token = env.PROMOTE_TOKEN;
  if (!token) {
    summary(
      "\n> PR 생성 토큰(`PEAKORDER_DEV_TAG_TOKEN`)이 없어 PR을 만들지 않았습니다. 위 계획은 기록용입니다.",
    );
    return null;
  }
  const files = (env.PROMOTE_FILES ?? "").split(" ").filter(Boolean);
  if (!files.length) throw new Error("커밋할 overlay 파일 목록이 없습니다.");
  for (const file of files)
    if (!/^deploy\/apps\/[a-z-]+\/overlays\/prod\/kustomization\.yaml$/.test(file))
      throw new Error(`prod overlay가 아닌 파일은 커밋하지 않습니다: ${file}`);
  const runId = String(env.GITHUB_RUN_ID ?? "");
  if (!/^\d+$/.test(runId)) throw new Error("GITHUB_RUN_ID가 필요합니다.");
  const branch = BRANCH_PREFIX + runId;
  const title = readFileSync(
    join(env.RUNNER_TEMP, "prod-promote-title.txt"),
    "utf8",
  ).trim();
  const body = readFileSync(join(env.RUNNER_TEMP, "prod-promote-body.md"), "utf8");
  run("git", ["switch", "-c", branch], { cwd: root });
  run("git", ["add", "--", ...files], { cwd: root });
  run(
    "git",
    ["-c", `user.name=${BOT_NAME}`, "-c", `user.email=${BOT_EMAIL}`, "commit", "-m", title],
    { cwd: root },
  );
  run(
    "git",
    [
      "-c",
      `http.https://github.com/.extraheader=AUTHORIZATION: basic ${Buffer.from(
        `x-access-token:${token}`,
      ).toString("base64")}`,
      "push",
      "origin",
      `HEAD:refs/heads/${branch}`,
    ],
    { cwd: root },
  );
  const pull = await githubRequest(
    fetchImpl,
    token,
    "POST",
    `/repos/${env.GITHUB_REPOSITORY}/pulls`,
    { title, head: branch, base: "main", body },
  );
  summary(`\nPR #${pull.number}를 만들었습니다.`);
  return pull.number;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const mode = process.argv[2];
  try {
    if (mode === "plan") await plan(process.cwd(), process.env);
    else if (mode === "open") await open(process.cwd(), process.env);
    else throw new Error("plan 또는 open 중 하나를 지정하세요.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
