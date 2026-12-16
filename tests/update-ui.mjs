import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { startService } from "../server.mjs";
import { mkdirSync } from "node:fs";

mkdirSync(".local", { recursive: true });
const { url, server } = await startService(true);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const p = await browser.newPage({ viewport: { width: 464, height: 392 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(5000);
  await p.addInitScript(() => {
    const snapshot = {
      installed: true,
      enabled: true,
      phase: "current",
      version: "0.2.0",
      percent: 0,
      route: "system",
      source: "GitHub",
      hasToken: true,
    };
    window.updates = {
      subscribe(fn) {
        window.display = (patch) => fn({ ...snapshot, ...patch });
      },
      action(name, value) {
        if (name === "route") snapshot.route = value;
        if (name === "toggle") snapshot.enabled = !snapshot.enabled;
        return Promise.resolve({ ...snapshot });
      },
    };
  });
  await p.goto(url + "windows/settings.html");
  await p.getByText("已是最新版本").waitFor();
  await p.evaluate(() => document.fonts.ready);
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const root = (await cdp.send("DOM.getDocument")).root.nodeId;
  for (const selector of ["#status", "strong", "#check", "#route"]) {
    const { nodeId } = await cdp.send("DOM.querySelector", {
      nodeId: root,
      selector,
    });
    const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
    console.log(
      selector,
      fonts.map((f) => f.familyName),
    );
    if (selector !== "#route")
      assert.ok(fonts.length && fonts.every((f) => f.isCustomFont));
  }
  await p.screenshot({ path: ".local/updates.png" });
  await p.selectOption("#route", "mirror");
  assert.equal(await p.inputValue("#route"), "mirror");
  for (const phase of [
    "checking",
    "downloading",
    "ready",
    "paused",
    "access",
    "integrity",
    "signature",
    "error",
    "installing",
    "idle",
  ]) {
    await p.evaluate(
      (phase) => window.display({ phase, percent: 46, next: "0.2.1" }),
      phase,
    );
    assert.equal(
      await p.evaluate(
        () => document.documentElement.scrollHeight <= innerHeight,
      ),
      true,
      phase,
    );
    if (phase === "downloading")
      await p.screenshot({ path: ".local/downloading.png" });
  }
  assert.deepEqual(errors, []);
  console.log("Updater layouts, route and web fonts passed");
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
