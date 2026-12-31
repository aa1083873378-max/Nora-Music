import { app, BrowserWindow, ipcMain, net, shell } from "electron";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { findRelease, releasesURL, TARGETS } from "./updates.mjs";
import { updateManager } from "./manager.mjs";

function resolveProfile(version) {
  if (process.platform === "win32") {
    const target = "win32-" + process.arch;
    return {
      target,
      platform: process.arch === "arm64" ? "Windows ARM64" : "Windows",
      installed: existsSync(
        join(dirname(process.execPath), "Uninstall Nora.exe"),
      ),
      autoInstall: true,
      currentInstallerName: TARGETS[target]?.file(version),
    };
  }
  if (process.platform === "linux" && process.env.APPIMAGE) {
    const target = "linux-" + process.arch + "-appimage";
    return {
      target,
      platform: process.arch === "arm64" ? "Linux ARM64" : "Linux",
      installed: true,
      autoInstall: true,
      currentInstallerName: TARGETS[target]?.file(version),
    };
  }
  if (process.platform === "linux") {
    const target = "linux-" + process.arch + "-deb";
    return {
      target,
      platform: process.arch === "arm64" ? "Linux ARM64" : "Linux",
      installed:
        process.execPath.startsWith("/opt/") ||
        process.execPath.startsWith("/usr/"),
      autoInstall: false,
      currentInstallerName: TARGETS[target]?.file(version),
    };
  }
  const target = "darwin-" + process.arch;
  return {
    target,
    platform: process.arch === "arm64" ? "macOS" : "macOS Intel",
    installed: !process.execPath.startsWith("/Volumes/"),
    autoInstall: false,
    currentInstallerName: TARGETS[target]?.file(version),
  };
}

export function startUpdates(getWindow, origin) {
  const version = app.getVersion();
  const profile = resolveProfile(version);
  const dir = join(app.getPath("userData"), "windows-updates");
  const mirror = join(dir, "mirror");
  const disabled = join(dir, "disabled");
  const page = join(app.getAppPath(), "dist", "windows", "settings.html");
  const { installed, autoInstall, target, platform, currentInstallerName } =
    profile;
  let settings,
    exiting = false;
  const manager = updateManager({
    version,
    folder: dir,
    enabled: installed && !existsSync(disabled),
    route: existsSync(mirror) ? "mirror" : "system",
    autoInstall,
    currentInstallerName,
    find: (current, route, signal) =>
      findRelease(
        current,
        route,
        signal,
        (url, options) => net.fetch(url, options),
        false,
        target,
      ),
    notify() {
      if (settings && !settings.isDestroyed())
        settings.webContents.send("updates:status", snapshot());
    },
    async launch(file, args, restart) {
      if (process.platform === "linux" && process.env.APPIMAGE) {
        const dest = process.env.APPIMAGE;
        const tmp = dest + "." + process.pid + ".tmp";
        try {
          copyFileSync(file, tmp);
          chmodSync(tmp, 0o755);
          renameSync(tmp, dest);
        } finally {
          rmSync(tmp, { force: true });
        }
        rmSync(file, { force: true });
        if (restart) {
          const child = spawn(dest, [], {
            detached: true,
            stdio: "ignore",
          });
          await once(child, "spawn");
          child.unref();
        }
        return;
      }
      const child = spawn(file, args, {
        cwd: dir,
        detached: true,
        windowsHide: true,
        stdio: "ignore",
      });
      await once(child, "spawn");
      child.unref();
    },
  });
  function snapshot() {
    return {
      ...manager.state,
      installed,
      platform,
      hasToken: existsSync(join(dir, "access.dat")),
    };
  }
  async function install(restart) {
    if (!autoInstall || exiting || manager.state.phase !== "ready") return;
    const started = await manager.install(restart);
    if (started || !restart) {
      exiting = true;
      app.quit();
    }
  }
  app.on("before-quit", (event) => {
    if (exiting || !autoInstall) return;
    if (manager.state.phase === "installing") event.preventDefault();
    if (manager.state.phase === "ready") {
      event.preventDefault();
      void install(false);
    }
  });
  app.on("will-quit", () => manager.stop());

  // Only the bundled settings document can change the update route or request installation.
  ipcMain.handle("updates:action", (event, action, value) => {
    if (
      !settings ||
      settings.isDestroyed() ||
      event.sender !== settings.webContents ||
      event.senderFrame !== settings.webContents.mainFrame ||
      event.senderFrame.url !== pathToFileURL(page).href
    )
      return;
    if (action === "website")
      void shell.openExternal(releasesURL + "/latest").catch(() => {});
    if (action === "download") {
      const update = manager.readyUpdate();
      if (update) {
        const prefix =
          manager.state.route === "mirror" ? "https://gh-proxy.org/" : "";
        void shell
          .openExternal(
            prefix + releasesURL + "/download/v" + update.version + "/" + update.name,
          )
          .catch(() => {});
      }
      return snapshot();
    }
    if (action === "status" || !installed) return snapshot();
    if (action === "pause") {
      manager.stop();
      return snapshot();
    }
    if (["checking", "downloading", "installing"].includes(manager.state.phase))
      return snapshot();
    try {
      mkdirSync(dir, { recursive: true });
      // Let upgraders explicitly remove the previous private-repository setting.
      if (action === "remove") rmSync(join(dir, "access.dat"), { force: true });
      if (action === "route" && ["mirror", "system"].includes(value)) {
        if (value === "mirror") writeFileSync(mirror, "");
        else rmSync(mirror, { force: true });
        manager.state.route = value;
        if (manager.state.enabled) void manager.check();
      }
      if (action === "toggle") {
        if (manager.state.enabled) writeFileSync(disabled, "");
        else rmSync(disabled, { force: true });
        manager.setEnabled(!manager.state.enabled);
      }
      if (action === "check") void manager.check();
      if (action === "install") void install(true);
      return snapshot();
    } catch {
      return { error: "无法保存更新设置，请检查本机存储权限" };
    }
  });
  ipcMain.on("updates:open", (event) => {
    const parent = getWindow();
    if (
      !parent ||
      parent.isDestroyed() ||
      event.sender !== parent.webContents ||
      event.senderFrame !== parent.webContents.mainFrame ||
      event.senderFrame.url !== origin
    )
      return;
    if (settings && !settings.isDestroyed()) return settings.focus();
    settings = new BrowserWindow({
      parent,
      modal: true,
      title: "Nora · 应用更新",
      width: 464,
      height: 392,
      frame: false,
      useContentSize: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      autoHideMenuBar: true,
      backgroundColor: "#101012",
      show: false,
      webPreferences: {
        preload: join(import.meta.dirname, "settings.cjs"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    settings.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    settings.webContents.on("will-navigate", (e) => e.preventDefault());
    settings.once("ready-to-show", () => settings?.show());
    settings.on("closed", () => {
      settings = undefined;
    });
    void settings.loadFile(page);
  });
  if (installed) void manager.start();
}
