import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { _electron as electron } from "playwright-core";
mkdirSync(".local", { recursive: true });
const profile = mkdtempSync(resolve(".local", "login-roundtrip-"));
const file = resolve(profile, "login.dat");
async function run(step) {
  const instance = await electron.launch({
    executablePath: resolve("release/win-unpacked/Nora.exe"),
    args: ["--mute-audio", "--nora-test-session", "--user-data-dir=" + profile],
    timeout: 15000,
  });
  try {
    const page = await instance.firstWindow();
    page.setDefaultTimeout(8000);
    await page.waitForSelector(".brand");
    await page.waitForLoadState("load");
    const url = await instance.evaluate(async ({ app }, dir) => {
      const require = process
        .getBuiltinModule("node:module")
        .createRequire(app.getAppPath() + "/desktop.mjs");
      const vm = require("node:vm");
      const load = vm.runInThisContext("(url) => import(url)", {
        importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
      });
      const { createApp } = await load(
        require("node:url").pathToFileURL(require.resolve("./server.mjs")).href,
      );
      const { loginStore } = require("./login-store.mjs");
      const http = require("node:http");
      const wrap = (body) => ({ body });
      let handler;
      const server = http.createServer((req, res) => handler(req, res));
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      const host = "127.0.0.1:" + server.address().port;
      handler = createApp(
        {
          login_qr_key: () => wrap({ data: { unikey: "mock" } }),
          login_qr_create: () =>
            wrap({ data: { qrurl: "https://example.invalid/test" } }),
          login_qr_check: () =>
            wrap({ code: 803, cookie: "MUSIC_U=nora-fake-login" }),
          login_status: ({ cookie }) =>
            wrap({
              data: {
                profile:
                  cookie === "MUSIC_U=nora-fake-login"
                    ? { nickname: "Mock Nora", userId: 42, vipType: 0 }
                    : null,
              },
            }),
          top_playlist: () => wrap({ playlists: [] }),
          song_detail: () => wrap({ songs: [] }),
          user_playlist: () =>
            wrap({
              playlist: [
                {
                  id: 11,
                  name: "Mock Library",
                  trackCount: 1,
                  coverImgUrl: "data:,",
                },
              ],
            }),
        },
        host,
        ":memory:",
        loginStore(dir),
      );
      return "http://" + host + "/";
    }, profile);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await step(page);
  } finally {
    await instance.close();
  }
}
await run(async (page) => {
  await page.getByRole("button", { name: "扫码登录" }).click();
  await page.getByText("Mock Nora", { exact: true }).waitFor();
  assert.ok(existsSync(file));
  assert.ok(!readFileSync(file).includes("nora-fake-login"));
  console.log("1. Simulated QR login stored with packaged DPAPI");
});
await run(async (page) => {
  await page.getByText("Mock Library", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Mock Nora" }).click();
  await page.getByText("退出登录").click();
  await page.getByRole("button", { name: "扫码登录" }).waitFor();
  assert.ok(!existsSync(file));
  console.log(
    "2. Fresh process restored profile and library, logout removed storage",
  );
});
await run(async (page) => {
  await page.getByRole("button", { name: "扫码登录" }).waitFor();
  assert.equal(await page.getByText("Mock Nora", { exact: true }).count(), 0);
  console.log("3. Fresh process after logout stayed signed out");
});
