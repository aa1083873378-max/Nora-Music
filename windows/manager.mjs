import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { findRelease, prepareUpdate, matches } from "./updates.mjs";

export function updateManager({
  version,
  folder,
  enabled,
  route = "system",
  notify,
  launch,
  find = findRelease,
  autoInstall = true,
  currentInstallerName = "Nora-Setup-" + version + "-x64.exe",
}) {
  let ready,
    checking,
    installing = false;
  const state = {
    version,
    enabled,
    route,
    phase: "idle",
    source: "",
    percent: 0,
  };
  function publish(phase, changes = {}) {
    Object.assign(state, { phase }, changes);
    notify({ ...state });
  }
  async function check() {
    if (checking || installing || ready || !state.enabled) return;
    const controller = new AbortController();
    checking = controller;
    publish("checking", { source: "", percent: 0 });
    try {
      const result = await find(version, state.route, controller.signal);
      controller.signal.throwIfAborted();
      const { update, source, download } = result;
      if (!update) return publish("current", { source });
      if (!autoInstall) {
        ready = { update };
        return publish("available", { source, next: update.version });
      }
      publish("downloading", { source, next: update.version });
      const file = await prepareUpdate(folder, update, download, (percent) => {
        if (state.percent !== percent) publish("downloading", { percent });
      });
      controller.signal.throwIfAborted();
      ready = { file, update };
      publish("ready", { percent: 100 });
    } catch (e) {
      if (controller.signal.aborted) publish("paused");
      else
        publish(
          ["access", "signature", "integrity"].includes(e.message)
            ? e.message
            : "error",
        );
    } finally {
      checking = undefined;
    }
  }
  return {
    state,
    check,
    readyUpdate: () => ready?.update,
    async start() {
      // Remove completed installers only after the installed version catches up.
      for (const name of await readdir(folder).catch(() => [])) {
        if (name === currentInstallerName)
          await rm(join(folder, name), { force: true }).catch(() => {});
      }
      if (state.enabled) await check();
    },
    stop() {
      checking?.abort();
    },
    setEnabled(value) {
      if (installing || checking) return;
      state.enabled = value;
      if (!value) {
        ready = undefined;
        publish("idle");
      } else return check();
    },
    async install(restart) {
      if (!autoInstall || !ready || !state.enabled || installing) return false;
      installing = true;
      publish("installing");
      try {
        if (!(await matches(ready.file, ready.update)))
          throw Error("integrity");
        const args = ["/S", "--updated"];
        if (restart) args.push("--force-run");
        await launch(ready.file, args, restart);
        return true;
      } catch (e) {
        installing = false;
        ready = undefined;
        publish(e.message === "integrity" ? "integrity" : "error");
        return false;
      }
    },
  };
}
