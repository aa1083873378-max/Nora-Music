import { createHash, createPrivateKey, sign } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { repo, signedBytes, selectUpdate, TARGETS } from "./updates.mjs";

const ghBin =
  process.platform === "win32" &&
  existsSync("C:\\Program Files\\GitHub CLI\\gh.exe")
    ? "C:\\Program Files\\GitHub CLI\\gh.exe"
    : "gh";
const run = (cmd, ...args) =>
  execFileSync(cmd, args, { encoding: "utf8", windowsHide: true }).trim();
const gh = (...args) => run(ghBin, ...args);
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const tag = "v" + version;
const prepareOnly = process.argv.includes("--prepare-only");
const winOnly = process.argv.includes("--win-only");
const useCI = process.argv.includes("--ci");
const selectedTargets = winOnly
  ? ["win32-x64", "web"]
  : Object.keys(TARGETS);

const sha = run("git", "rev-parse", "HEAD");
if (!prepareOnly) {
  const remote = JSON.parse(
    gh("repo", "view", repo, "--json", "visibility,defaultBranchRef"),
  );
  const originUrl = run("git", "remote", "get-url", "origin").replace(
    /\.git$/,
    "",
  );
  if (
    !["PRIVATE", "PUBLIC"].includes(remote.visibility) ||
    originUrl !== "https://github.com/" + repo ||
    run("git", "status", "--porcelain") ||
    gh(
      "api",
      "repos/" + repo + "/commits/" + remote.defaultBranchRef.name,
      "--jq",
      ".sha",
    ) !== sha
  )
    throw Error("请先提交并推送到 Nora-Music 主分支");
}

function loadSigningKey() {
  if (process.env.NORA_RELEASE_KEY) {
    return createPrivateKey({
      key: Buffer.from(process.env.NORA_RELEASE_KEY, "base64"),
      type: "pkcs8",
      format: "der",
    });
  }
  const { Dpapi } = createRequire(import.meta.url)("@primno/dpapi");
  return createPrivateKey({
    key: Buffer.from(
      Dpapi.unprotectData(
        readFileSync(join(homedir(), ".nora", "windows-release-key.dpapi")),
        Buffer.from("Nora/Windows/release/v1"),
        "CurrentUser",
      ),
    ),
    type: "pkcs8",
    format: "der",
  });
}

function collectFiles(dir, out = new Map()) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, out);
    else if (entry.isFile()) out.set(entry.name, full);
  }
  return out;
}

async function fetchCIArtifacts(commitSha) {
  const listRuns = (limit = 20) =>
    JSON.parse(
      gh(
        "run",
        "list",
        "--workflow",
        "build.yml",
        "--repo",
        repo,
        "--limit",
        String(limit),
        "--json",
        "databaseId,headSha,status,conclusion,event",
      ),
    );
  let targetRun = listRuns().find(
    (r) =>
      r.headSha === commitSha &&
      r.event === "workflow_dispatch" &&
      r.status === "completed" &&
      r.conclusion === "success",
  );
  if (!targetRun) {
    console.log("Triggering GitHub Actions build.yml for", commitSha);
    gh("workflow", "run", "build.yml", "--ref", "main", "--repo", repo);
    for (let attempt = 0; attempt < 20; attempt++) {
      await delay(3000);
      targetRun = listRuns(10).find(
        (r) => r.headSha === commitSha && r.event === "workflow_dispatch",
      );
      if (targetRun) break;
    }
    if (!targetRun) throw Error("Timed out waiting for build.yml run");
  }
  const runId = String(targetRun.databaseId);
  if (targetRun.status !== "completed") {
    console.log("Watching GitHub Actions run", runId);
    execFileSync(
      ghBin,
      ["run", "watch", runId, "--exit-status", "--repo", repo],
      { stdio: "inherit", windowsHide: true },
    );
  }
  mkdirSync(".local", { recursive: true });
  const stageDir = mkdtempSync(resolve(".local", "ci-artifacts-"));
  try {
    mkdirSync("release", { recursive: true });
    execFileSync(
      ghBin,
      ["run", "download", runId, "--dir", stageDir, "--repo", repo],
      { stdio: "inherit", windowsHide: true },
    );
    const found = collectFiles(stageDir);
    for (const kind of selectedTargets) {
      const fileName = TARGETS[kind].file(version);
      const src = found.get(fileName);
      if (!src) throw Error("Missing CI artifact: " + fileName);
      copyFileSync(src, join("release", fileName));
    }
  } finally {
    rmSync(stageDir, { recursive: true, force: true });
  }
}

if (useCI) await fetchCIArtifacts(sha);

const key = loadSigningKey();

function metadata(name, id) {
  const binary = readFileSync(join("release", name));
  const digest = "sha256:" + createHash("sha256").update(binary).digest("hex");
  const asset = { name, size: binary.length, digest, id, state: "uploaded" };
  return {
    asset,
    signature: sign(null, signedBytes(asset), key).toString("base64"),
  };
}

const entries = selectedTargets.map((kind, i) => ({
  kind,
  spec: TARGETS[kind],
  ...metadata(TARGETS[kind].file(version), i + 1),
}));

function defaultNotes() {
  if (winOnly) {
    return "Nora " + version + " · Windows x64 / Web";
  }
  return [
    "### 下载",
    "",
    "- **Windows x64**　下载并运行 `Nora-Setup-" + version + "-x64.exe`。",
    "- **Windows ARM64**　下载并运行 `Nora-Setup-" + version + "-arm64.exe`。",
    "- **macOS Apple Silicon (M 系列)**　下载 `Nora-" + version + "-mac-arm64.dmg`，拖入「应用程序」。首次打开如提示无法验证或已损坏，请在终端执行 `xattr -cr /Applications/Nora.app`。",
    "- **macOS Intel**　下载 `Nora-" + version + "-mac-x64.dmg`，安装方式同上。",
    "- **Linux x64 / ARM64（AppImage）**　下载对应架构的 `.AppImage`，执行 `chmod +x` 后直接运行。",
    "- **Linux x64 / ARM64（deb）**　Debian / Ubuntu 用户下载对应 `.deb`，执行 `sudo apt install ./Nora-" + version + "-linux-*.deb`。",
    "- **本地网页（Windows / macOS / Linux）**　下载 `Nora-Web-" + version + ".zip`，完整解压后按系统运行 `Nora.cmd`、`Nora.command` 或 `./nora.sh`（需要 Node.js 24.2+）。",
    "- `nora-release.json` 供应用内更新器读取。正常使用无需下载源码。",
    "",
    "### " + version,
    "",
    "- 新增 Windows ARM64、macOS（Apple Silicon / Intel）和 Linux（x64 / ARM64，AppImage 与 deb）桌面构建。",
    "- 跨平台本地数据目录与登录加密存储：Windows 保持原有 DPAPI 与路径兼容，macOS / Linux 采用 AES-256-GCM 加密并优先接入系统密钥环。",
    "- 桌面端完善 macOS 原生菜单快捷键、Dock 唤醒和三端深色外观，Linux / macOS 启用应用更新检查（AppImage 支持自更新，macOS / deb 支持一键打开下载页）。",
    "- 独立网页版支持 Windows、macOS 与 Linux 启动脚本和自动解压更新。",
    "- 新增 GitHub Actions 多平台构建与测试工作流（覆盖 Windows x64/ARM64、macOS、Linux x64/ARM64）。",
    "",
    "以下校验信息用于应用内更新。Windows 与 macOS 安装包暂未使用商业代码签名证书签名。",
  ].join("\n");
}

const notesArg = process.argv.find((a) => a.startsWith("--notes="))?.slice(8);
const body = [
  notesArg ? readFileSync(notesArg, "utf8").trim() : defaultNotes(),
  ...entries.flatMap(({ spec, asset, signature }) => [
    spec.shaLabel + ": " + asset.digest.slice(7),
    spec.header + ": " + signature,
  ]),
].join("\n\n");

const manifest = [
  { tag_name: tag, body, assets: entries.map((e) => e.asset) },
];
for (const { kind } of entries) {
  if (!selectUpdate(manifest, "0.0.0", undefined, kind === "web", kind))
    throw Error("Invalid version or signature for " + kind);
}
const json = "release/nora-release.json";
writeFileSync(json, JSON.stringify(manifest));
if (prepareOnly) {
  console.log("Verified release metadata", tag, "(" + entries.length + " assets)");
  process.exit(0);
}

const title = winOnly
  ? "Nora " + version + " · Windows x64 / Web"
  : "Nora " + version + " · Windows / macOS / Linux / Web";
const release = (...args) => gh("release", ...args, "--repo", repo);
mkdirSync(".local", { recursive: true });
const notesFile = resolve(".local", "release-notes-" + version + ".md");
writeFileSync(notesFile, body, "utf8");
try {
  release(
    "create",
    tag,
    "--draft",
    "--target",
    sha,
    "--title",
    title,
    "--notes-file",
    notesFile,
  );
} finally {
  rmSync(notesFile, { force: true });
}
for (const file of [
  ...entries.map((e) => join("release", e.asset.name)),
  json,
])
  release("upload", tag, file);

const uploaded = JSON.parse(release("view", tag, "--json", "assets,body"));
for (const a of uploaded.assets)
  a.id = Number(new URL(a.apiUrl).pathname.split("/").pop());
for (const { kind, asset } of entries) {
  const actual = selectUpdate(
    [{ tag_name: tag, ...uploaded }],
    "0.0.0",
    undefined,
    kind === "web",
    kind,
  );
  if (actual?.digest !== asset.digest) throw Error("Upload mismatch: " + kind);
}
const expected =
  "sha256:" + createHash("sha256").update(readFileSync(json)).digest("hex");
if (
  !uploaded.assets.some(
    (a) => a.name === "nora-release.json" && a.digest === expected,
  )
)
  throw Error("Manifest mismatch");
if (!process.argv.includes("--draft"))
  release("edit", tag, "--draft=false", "--latest");
console.log("https://github.com/" + repo + "/releases/tag/" + tag);
