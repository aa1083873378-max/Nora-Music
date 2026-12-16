import { Dpapi } from "@primno/dpapi";
import { createHash, createPrivateKey, sign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { repo, signedBytes, selectUpdate } from "./updates.mjs";

const run = (cmd, ...args) =>
  execFileSync(cmd, args, { encoding: "utf8", windowsHide: true }).trim();
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const tag = "v" + version;

const sha = run("git", "rev-parse", "HEAD");
const remote = JSON.parse(
  run("gh", "repo", "view", repo, "--json", "visibility,defaultBranchRef"),
);
if (
  !["PRIVATE", "PUBLIC"].includes(remote.visibility) ||
  run("git", "remote", "get-url", "origin") !==
    "https://github.com/" + repo + ".git" ||
  run("git", "status", "--porcelain") ||
  run(
    "gh",
    "api",
    "repos/" + repo + "/commits/" + remote.defaultBranchRef.name,
    "--jq",
    ".sha",
  ) !== sha
)
  throw Error("请先提交并推送到 Nora-Music 主分支");
const key = createPrivateKey({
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

function metadata(name, id) {
  const binary = readFileSync("release/" + name);
  const digest = "sha256:" + createHash("sha256").update(binary).digest("hex");
  const asset = { name, size: binary.length, digest, id, state: "uploaded" };
  return {
    asset,
    signature: sign(null, signedBytes(asset), key).toString("base64"),
  };
}
const win = metadata("Nora-Setup-" + version + "-x64.exe", 1);
const web = metadata("Nora-Web-" + version + ".zip", 2);
const notes = process.argv.find((a) => a.startsWith("--notes="))?.slice(8);
const body = [
  notes
    ? readFileSync(notes, "utf8").trim()
    : "Nora " + version + " · Windows x64 / Web",
  "Windows SHA-256: " + win.asset.digest.slice(7),
  "Nora-Windows-Ed25519: " + win.signature,
  "Web SHA-256: " + web.asset.digest.slice(7),
  "Nora-Web-Ed25519: " + web.signature,
].join("\n\n");
const manifest = [{ tag_name: tag, body, assets: [win.asset, web.asset] }];
for (const isWeb of [false, true])
  if (!selectUpdate(manifest, "0.0.0", undefined, isWeb))
    throw Error("Invalid version");
const json = "release/nora-release.json";
writeFileSync(json, JSON.stringify(manifest));
if (process.argv.includes("--prepare-only")) {
  console.log("Verified release metadata", tag);
  process.exit(0);
}
const release = (...args) => run("gh", "release", ...args, "--repo", repo);
release(
  "create",
  tag,
  "--draft",
  "--target",
  sha,
  "--title",
  "Nora " + version + " · Windows x64 / Web",
  "--notes",
  body,
);
for (const file of [
  "release/" + win.asset.name,
  "release/" + web.asset.name,
  json,
])
  release("upload", tag, file);
const uploaded = JSON.parse(release("view", tag, "--json", "assets,body"));
for (const a of uploaded.assets)
  a.id = Number(new URL(a.apiUrl).pathname.split("/").pop());
for (const isWeb of [false, true]) {
  const actual = selectUpdate(
    [{ tag_name: tag, ...uploaded }],
    "0.0.0",
    undefined,
    isWeb,
  );
  if (actual?.digest !== (isWeb ? web : win).asset.digest)
    throw Error("Upload mismatch");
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
