import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, readdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  selectUpdate,
  signedBytes,
  prepareUpdate,
  findRelease,
  rangedDownload,
  TARGETS,
} from "../windows/updates.mjs";
import { updateManager } from "../windows/manager.mjs";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const content = Buffer.from("simulated download");
function release(v) {
  const asset = {
    id: 14,
    name: "Nora-Setup-" + v + "-x64.exe",
    size: content.length,
    state: "uploaded",
    digest: "sha256:" + createHash("sha256").update(content).digest("hex"),
  };
  return {
    tag_name: "v" + v,
    assets: [asset],
    body:
      "Notes\r\nNora-Windows-Ed25519: " +
      sign(null, signedBytes(asset), privateKey).toString("base64") +
      "\r\n",
  };
}
const info = selectUpdate([release("0.1.5")], "0.1.4", publicKey);
async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), "nora-win-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
test("Windows selects the highest newer signed stable release and rejects tampering", () => {
  const releases = [
    release("0.1.9"),
    release("0.1.10"),
    { ...release("0.1.12"), draft: true },
    { ...release("0.1.13"), prerelease: true },
    { ...release("3.0.0"), tag_name: "android-v3.0.0" },
  ];
  assert.equal(selectUpdate(releases, "0.1.4", publicKey).version, "0.1.10");
  assert.equal(selectUpdate(releases, "0.1.10", publicKey), undefined);
  assert.throws(() => selectUpdate(releases, "0.1.4"), /signature/);
  const fake = release("0.1.5");
  fake.assets[0].digest = "sha256:" + "f".repeat(64);
  assert.throws(() => selectUpdate([fake], "0.1.4", publicKey), /signature/);
  fake.assets[0].name = "../Nora-Setup-0.1.5-x64.exe";
  assert.equal(selectUpdate([fake], "0.1.4", publicKey), undefined);
});
test("Incomplete, oversized or corrupt downloads never get an executable name", async (t) => {
  const dir = await folder(t);
  for (const invalid of [
    content.subarray(2),
    Buffer.alloc(160),
    Buffer.alloc(content.length),
  ]) {
    await assert.rejects(
      prepareUpdate(
        dir,
        info,
        () => [invalid],
        () => {},
      ),
    );
    assert.deepEqual(await readdir(dir), []);
  }
});
test("Windows checks once, reuses verified download and rechecks bytes before unattended installation", async (t) => {
  const dir = await folder(t);
  let checks = 0,
    downloads = 0;
  const launched = [];
  const manager = updateManager({
    version: "0.1.4",
    folder: dir,
    enabled: true,
    notify() {},
    async find() {
      checks++;
      return {
        update: info,
        source: "test",
        download: () => {
          downloads++;
          return [content];
        },
      };
    },
    launch: (file, args) => launched.push([file, args]),
  });
  await Promise.all([manager.check(), manager.check()]);
  assert.equal(checks, 1);
  assert.equal(manager.state.phase, "ready");
  assert.deepEqual(launched, []);
  manager.setEnabled(false);
  assert.equal(await manager.install(false), false);
  await manager.setEnabled(true);
  assert.equal(downloads, 1);
  const file = join(dir, info.name);
  await writeFile(file, Buffer.alloc(content.length));
  assert.equal(await manager.install(false), false);
  assert.equal(manager.state.phase, "integrity");
  assert.deepEqual(launched, []);
  await manager.check();
  assert.equal(await manager.install(false), true);
  assert.equal(await manager.install(true), false);
  assert.deepEqual(launched, [[file, ["/S", "--updated"]]]);
});
test("public metadata needs no account and respects the user's route", async () => {
  for (const route of ["system", "mirror"]) {
    const seen = [];
    const read = async (url, opts) => {
      assert.equal(opts.credentials, "omit");
      assert.equal(opts.headers, undefined);
      seen.push(url);
      return Response.json([release("0.1.5")]);
    };
    const result = await findRelease(
      "0.1.5",
      route,
      new AbortController().signal,
      read,
    );
    assert.equal(result.update, undefined);
    assert.equal(seen.length, 1);
    assert.equal(
      new URL(seen[0]).host,
      route === "mirror" ? "gh-proxy.org" : "api.github.com",
    );
  }
});
test("parallel download preserves a contiguous prefix, resumes, and rejects forged ranges", async (t) => {
  const dir = await folder(t);
  const signal = new AbortController().signal;
  const seen = [];
  let fail = true;
  const request = async (url, { headers, credentials }) => {
    assert.equal(credentials, "omit");
    const [start, end] = headers.Range.slice(6).split("-").map(Number);
    seen.push(start);
    if (start === 8 && fail) throw Error("offline");
    return new Response(content.subarray(start, end + 1), {
      status: 206,
      headers: {
        "Content-Range": "bytes " + start + "-" + end + "/" + content.length,
      },
    });
  };
  const read = rangedDownload(
    "https://example.test",
    content.length,
    signal,
    request,
    4,
  );
  await assert.rejects(prepareUpdate(dir, info, read), /offline/);
  assert.match((await readdir(dir))[0], /[.]part$/);
  fail = false;
  seen.length = 0;
  const file = await prepareUpdate(dir, info, read);
  assert.equal(seen[0], 8);
  assert.deepEqual(await readdir(dir), [info.name]);
  await rm(file);
  const forged = rangedDownload(
    "https://example.test",
    content.length,
    signal,
    async () => new Response(content, { status: 206 }),
    4,
  );
  await assert.rejects(prepareUpdate(dir, info, forged), /range/);
  const plain = rangedDownload(
    "https://example.test",
    content.length,
    signal,
    async () => new Response(content),
  );
  assert.equal(await prepareUpdate(dir, info, plain), file);
});

test("Windows checks once at startup, respects opt-out and allows manual updates", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const dir = await folder(t);
  let checks = 0;
  const launched = [];
  const manager = updateManager({
    version: "0.1.4",
    folder: dir,
    enabled: true,
    notify() {},
    async find() {
      checks++;
      return checks <= 2
        ? { source: "test" }
        : { source: "test", update: info, download: () => [content] };
    },
    launch: (_, args) => launched.push(args),
  });
  t.after(() => manager.stop());
  await manager.start();
  assert.equal(manager.state.phase, "current");
  assert.equal(checks, 1);
  t.mock.timers.tick(24 * 60 * 60 * 1000);
  assert.equal(checks, 1);
  await manager.check();
  assert.equal(checks, 2);
  manager.setEnabled(false);
  await manager.check();
  assert.equal(checks, 2);
  await manager.setEnabled(true);
  assert.equal(await manager.install(true), true);
  assert.deepEqual(launched, [["/S", "--updated", "--force-run"]]);
});

test("All release targets verify signatures and reject cross-target substitution", () => {
  const digest = "sha256:" + createHash("sha256").update(content).digest("hex");
  const allTargets = Object.entries(TARGETS);
  const assets = allTargets.map(([, spec], i) => ({
    id: i + 1,
    name: spec.file("0.3.0"),
    size: content.length,
    state: "uploaded",
    digest,
  }));
  const body = allTargets
    .map(
      ([, spec], i) =>
        spec.header +
        ": " +
        sign(null, signedBytes(assets[i]), privateKey).toString("base64"),
    )
    .join("\n");
  const releases = [{ tag_name: "v0.3.0", assets, body }];
  for (const [kind, spec] of allTargets) {
    const picked = selectUpdate(
      releases,
      "0.2.0",
      publicKey,
      kind === "web",
      kind,
    );
    assert.equal(picked?.name, spec.file("0.3.0"));
    assert.equal(picked?.version, "0.3.0");
  }
  // Substitute Windows x64 signature onto macOS arm64 header and ensure rejection.
  const winSig = sign(null, signedBytes(assets[0]), privateKey).toString(
    "base64",
  );
  const badBody = body.replace(
    new RegExp(TARGETS["darwin-arm64"].header + ": .*"),
    TARGETS["darwin-arm64"].header + ": " + winSig,
  );
  assert.throws(
    () =>
      selectUpdate(
        [{ tag_name: "v0.3.0", assets, body: badBody }],
        "0.2.0",
        publicKey,
        false,
        "darwin-arm64",
      ),
    /signature/,
  );
});

test("Manual-install targets report available without downloading bytes", async (t) => {
  const dir = await folder(t);
  let downloads = 0;
  const manager = updateManager({
    version: "0.2.0",
    folder: dir,
    enabled: true,
    autoInstall: false,
    notify() {},
    async find() {
      return {
        update: info,
        source: "test",
        download: () => {
          downloads++;
          return [content];
        },
      };
    },
    launch() {
      throw Error("should not launch");
    },
  });
  await manager.check();
  assert.equal(manager.state.phase, "available");
  assert.equal(manager.state.next, info.version);
  assert.equal(manager.readyUpdate()?.name, info.name);
  assert.equal(downloads, 0);
  assert.equal(await manager.install(true), false);
});
