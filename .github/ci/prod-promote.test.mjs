import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { imageName } from "./dev-image-tags.mjs";
import {
  SIGNER_IDENTITY,
  SIGNER_ISSUER,
  planPromotion,
  prBody,
  prTitle,
  readProdImage,
  replaceProdImage,
  resolveDigest,
  selectServices,
} from "./prod-promote.mjs";

const repository = "ktcloud-cloudnative-2026/team02-5xx";
const shaA = "a".repeat(40);
const shaB = "b".repeat(40);
const digestA = "sha256:" + "1".repeat(64);
const digestB = "sha256:" + "2".repeat(64);

function devOverlay(id, sha) {
  return [
    "resources:",
    "  - ../../base",
    "images:",
    `  - name: ghcr.io/${repository}/${id}`,
    `    newTag: sha-${sha}`,
    "",
  ].join("\n");
}

function prodOverlay(id, sha, { comment = true, digest = null } = {}) {
  return [
    "apiVersion: kustomize.config.k8s.io/v1beta1",
    "kind: Kustomization",
    "resources:",
    "  - ../../base",
    "images:",
    `  - name: ghcr.io/${repository}/${id}`,
    ...(comment ? ["    # 이전 승격 근거(#470)"] : []),
    `    newTag: sha-${sha}`,
    ...(digest ? [`    digest: ${digest}`] : []),
    "patches:",
    "  - path: hikari-patch.yaml",
    "",
  ].join("\n");
}

function write(root, path, content) {
  const destination = join(root, path);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, content, "utf8");
}

const services = [
  { id: "auth", dir: "auth-service" },
  { id: "menu", dir: "menu-service" },
  { id: "web-frontend", dir: "web-frontend" },
];

function fixture(t, prod = {}) {
  const root = mkdtempSync(join(tmpdir(), "peakorder-promote-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  write(
    root,
    ".github/ci/services.json",
    JSON.stringify({
      services: services.map(({ id, dir }) => ({ id, path: `services/${dir}` })),
    }),
  );
  for (const { id, dir } of services) {
    write(root, `services/${dir}/src.txt`, "v1\n");
    write(root, `deploy/apps/${dir}/overlays/dev/kustomization.yaml`, devOverlay(id, shaB));
    write(
      root,
      `deploy/apps/${dir}/overlays/prod/kustomization.yaml`,
      prod[id] ?? prodOverlay(id, shaA),
    );
  }
  return root;
}

function registry({ digests = {}, missing = [], badDigest = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.startsWith("https://ghcr.io/token"))
      return { ok: true, status: 200, json: async () => ({ token: "anon" }) };
    const id = url.split("/manifests/")[0].split("/").at(-1);
    if (missing.includes(id)) return { ok: false, status: 404, headers: new Map() };
    return {
      ok: true,
      status: 200,
      headers: new Map([
        ["docker-content-digest", badDigest ? "sha256:bad" : (digests[id] ?? digestB)],
      ]),
    };
  };
  return { fetchImpl, calls };
}

function cosign(signed = []) {
  const calls = [];
  const execute = (command, args) => {
    calls.push({ command, args });
    return { status: signed.some((id) => args[1].includes(`/${id}@`)) ? 0 : 1 };
  };
  return { execute, calls };
}

test("승격 대상은 쉼표 목록 또는 all이며 등록되지 않은 서비스와 빈 입력은 거부한다", () => {
  assert.deepEqual(selectServices("all", services), ["auth", "menu", "web-frontend"]);
  assert.deepEqual(selectServices(" menu, auth ,menu", services), ["menu", "auth"]);
  assert.throws(() => selectServices("", services), /승격할 서비스/);
  assert.throws(() => selectServices("auth,billing", services), /billing/);
});

test("prod 이미지 항목의 태그와 digest만 바꾸고 이전 주석·다른 설정은 보존 범위를 지킨다", () => {
  const image = imageName(repository, "auth");
  const content = prodOverlay("auth", shaA);
  assert.deepEqual(readProdImage(content, image), { tag: `sha-${shaA}`, digest: null });
  const next = replaceProdImage(content, image, `sha-${shaB}`, digestB);
  assert.deepEqual(readProdImage(next, image), { tag: `sha-${shaB}`, digest: digestB });
  assert.doesNotMatch(next, /이전 승격 근거/);
  assert.equal(
    next,
    prodOverlay("auth", shaB, { comment: false, digest: digestB }),
  );
  const pinned = replaceProdImage(next, image, `sha-${shaA}`, digestA);
  assert.equal(pinned.match(/digest:/g).length, 1);
  const crlf = replaceProdImage(content.replace(/\n/g, "\r\n"), image, `sha-${shaB}`, digestB);
  assert.equal(crlf, next.replace(/\n/g, "\r\n"));
  assert.throws(() => replaceProdImage(content, image, "latest", digestB), /sha-/);
  assert.throws(() => replaceProdImage(content, image, `sha-${shaB}`, "sha256:x"), /digest/);
  assert.throws(
    () => readProdImage(content, imageName(repository, "menu")),
    /찾을 수 없습니다/,
  );
  assert.throws(
    () =>
      readProdImage(
        content.replace("    newTag:", "    newName: other\n    newTag:"),
        image,
      ),
    /지원하지 않는 설정/,
  );
});

test("GHCR digest는 익명 pull 토큰으로 매니페스트 HEAD에서 읽고 없거나 형식이 틀리면 실패한다", async () => {
  const image = imageName(repository, "auth");
  const ok = registry({ digests: { auth: digestA } });
  assert.equal(await resolveDigest(ok.fetchImpl, image, `sha-${shaB}`), digestA);
  assert.match(ok.calls[0].url, /scope=repository:ktcloud-cloudnative-2026\/team02-5xx\/auth:pull/);
  assert.equal(ok.calls[1].options.method, "HEAD");
  assert.match(ok.calls[1].url, new RegExp(`/manifests/sha-${shaB}$`));
  assert.match(ok.calls[1].options.headers.Accept, /oci\.image\.index/);
  await assert.rejects(
    resolveDigest(registry({ missing: ["auth"] }).fetchImpl, image, `sha-${shaB}`),
    /없습니다/,
  );
  await assert.rejects(
    resolveDigest(registry({ badDigest: true }).fetchImpl, image, `sha-${shaB}`),
    /digest 확인 불가/,
  );
});

test("dev 태그를 digest로 확정해 prod overlay만 바꾸고 서명 여부를 기록한다", async (t) => {
  const root = fixture(t, {
    menu: prodOverlay("menu", shaB, { comment: false, digest: digestB }),
  });
  const reg = registry();
  const sign = cosign(["auth"]);
  const { updates, skipped } = await planPromotion({
    root,
    repository,
    services: "all",
    requireSignature: false,
    fetchImpl: reg.fetchImpl,
    execute: sign.execute,
  });
  assert.deepEqual(
    updates.map((update) => [update.id, update.signed]),
    [
      ["auth", true],
      ["web-frontend", false],
    ],
  );
  assert.deepEqual(skipped, [{ id: "menu", reason: "prod가 이미 같은 태그·digest" }]);
  assert.equal(updates[0].overlay, "deploy/apps/auth-service/overlays/prod/kustomization.yaml");
  assert.deepEqual(updates[0].before, { tag: `sha-${shaA}`, digest: null });
  assert.match(updates[0].content, new RegExp(`newTag: sha-${shaB}\\n    digest: ${digestB}`));
  assert.deepEqual(sign.calls[0].args, [
    "verify",
    `ghcr.io/${repository}/auth@${digestB}`,
    "--certificate-identity",
    SIGNER_IDENTITY,
    "--certificate-oidc-issuer",
    SIGNER_ISSUER,
  ]);
  assert.equal(sign.calls.length, 2);
  // plan 단계는 파일을 직접 쓰지 않는다(쓰기는 CLI plan 모드에서만).
  assert.match(
    readFileSync(join(root, updates[0].overlay), "utf8"),
    new RegExp(`newTag: sha-${shaA}`),
  );
});

test("서명 필수이면 서명 없는 이미지에서 실패하고 GHCR 조회 실패도 PR을 만들지 않는다", async (t) => {
  const root = fixture(t);
  await assert.rejects(
    planPromotion({
      root,
      repository,
      services: "auth,menu",
      requireSignature: true,
      fetchImpl: registry().fetchImpl,
      execute: cosign(["auth"]).execute,
    }),
    /menu: .*서명 검증 실패/,
  );
  await assert.rejects(
    planPromotion({
      root,
      repository,
      services: "auth",
      requireSignature: false,
      fetchImpl: registry({ missing: ["auth"] }).fetchImpl,
      execute: cosign().execute,
    }),
    /GHCR에 .*auth:sha-/,
  );
});

test("PR 제목·본문은 서비스·digest·서명·dev 대조 명령·수동 Sync·필수 리뷰를 담는다", async (t) => {
  const root = fixture(t);
  const { updates, skipped } = await planPromotion({
    root,
    repository,
    services: "auth,web-frontend",
    requireSignature: false,
    fetchImpl: registry().fetchImpl,
    execute: cosign(["auth"]).execute,
  });
  assert.equal(prTitle(updates), "infra: prod 이미지 승격 (auth, web-frontend)");
  const body = prBody({ updates, skipped, requireSignature: false });
  assert.match(body, new RegExp(`\\| auth \\| \`sha-${"a".repeat(11)}…\` \\| \`sha-${"b".repeat(11)}…\` \\| \`${digestB}\` \\| 확인 \\|`));
  assert.match(body, /\| web-frontend .*\*\*없음\*\* \|/);
  assert.match(body, /kubectl -n peakorder get pods -l app=auth-service/);
  assert.match(body, /kubectl -n peakorder get pods -l app=web-frontend/);
  assert.match(body, /Refs #553/);
  assert.match(body, /필수 리뷰 대상/);
  assert.match(body, /수동 Sync/);
  assert.match(body, /보고만 했습니다/);
  assert.match(prBody({ updates, skipped, requireSignature: true }), /필수로 실행했습니다/);
});

test("워크플로는 main에서 수동 실행만 하고 읽기 권한·고정 도구·입력 환경변수 전달을 지킨다", () => {
  const workflow = readFileSync(
    new URL("../workflows/prod-promote.yml", import.meta.url),
    "utf8",
  ).replace(/\r\n/g, "\n");
  assert.match(workflow, /^on:\n {2}workflow_dispatch:/m);
  assert.doesNotMatch(workflow, /^\s+(push|pull_request|schedule):/m);
  assert.match(workflow, /^permissions:\n {2}contents: read\n/m);
  assert.doesNotMatch(workflow, /write/);
  assert.match(workflow, /if: \$\{\{ github\.ref == 'refs\/heads\/main' \}\}/);
  assert.match(workflow, /persist-credentials: false/);
  for (const uses of workflow.match(/uses: \S+/g))
    assert.match(uses, /@[a-f0-9]{40}$/);
  assert.match(workflow, /cosign-release: v\d+\.\d+\.\d+/);
  assert.match(workflow, /PROMOTE_SERVICES: \$\{\{ inputs\.services \}\}/);
  assert.match(workflow, /PROMOTE_TOKEN: \$\{\{ secrets\.PEAKORDER_DEV_TAG_TOKEN \}\}/);
  // 입력값을 run 스크립트에 직접 넣지 않는다(셸 주입 방지).
  for (const run of workflow.match(/run: .+/g))
    assert.doesNotMatch(run, /\$\{\{/);
  const pr = readFileSync(new URL("../workflows/pr-ci.yml", import.meta.url), "utf8");
  assert.match(pr, /prod-promote\.test\.mjs/);
});
