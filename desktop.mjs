import { app, BrowserWindow, dialog, Menu } from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { startService } from "./server.mjs";
import { startUpdates } from "./windows/desktop-updates.mjs";

const testing = process.argv.includes("--nora-test-session");
const updates =
  app.isPackaged &&
  !testing &&
  process.platform === "win32" &&
  process.arch === "x64";
// Reuse the pre-rename Chromium profile on upgrade, respecting explicit profiles.
const oldProfile = join(app.getPath("appData"), "Nidal");
if (
  !testing &&
  !app.commandLine.hasSwitch("user-data-dir") &&
  existsSync(oldProfile)
) {
  app.setPath("userData", oldProfile);
}
let window, server, service, url, closeTimer;

async function start() {
  app.setAppUserModelId("music.nidal.desktop");
  Menu.setApplicationMenu(null);
  ({ server, service, url } = await startService(testing));
  if (updates) startUpdates(() => window, url);
  await openWindow();
}
async function openWindow() {
  clearTimeout(closeTimer);
  window = new BrowserWindow({
    title: "Nora",
    icon: app.isPackaged ? undefined : join(app.getAppPath(), "build/icon.ico"),
    width: 1440,
    height: 920,
    minWidth: 820,
    minHeight: 580,
    ...(process.platform === "win32" && {
      titleBarStyle: "hidden",
      titleBarOverlay: {
        color: "#00000000",
        symbolColor: "#e6e6e8",
        height: 64,
      },
    }),
    backgroundColor: "#000000",
    show: false,
    webPreferences: {
      ...(updates && { preload: join(app.getAppPath(), "windows/open.cjs") }),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(({ url: target, frameName }) => {
    if (
      target !== "about:blank" ||
      !["nora-mini", "nora-lyrics"].includes(frameName) ||
      window.webContents.getURL() !== url
    )
      return { action: "deny" };
    const mini = frameName === "nora-mini";
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        width: mini ? 410 : 720,
        height: mini ? 100 : 124,
        minWidth: mini ? 345 : 380,
        minHeight: 86,
        frame: false,
        alwaysOnTop: true,
        backgroundColor: "#141416",
        skipTaskbar: true,
        fullscreenable: false,
      },
    };
  });
  window.webContents.on("did-create-window", (child) => {
    child.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    child.webContents.on("will-navigate", (event) => event.preventDefault());
  });
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler(
    (_web, _permission, respond) => respond(false),
  );
  window.once("ready-to-show", () => window.show());
  await window.loadURL(url);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!window) return;
    if (window.isDestroyed()) {
      void openWindow();
      return;
    }
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
  app.on("window-all-closed", () => {
    if (!server) return app.quit();
    function quitWhenUnused() {
      if (!window?.isDestroyed()) return;
      if (!service.locals.clients.size) app.quit();
      else closeTimer = setTimeout(quitWhenUnused, 2000);
    }
    closeTimer = setTimeout(quitWhenUnused, 1500);
  });
  app.on("will-quit", () => server?.close());
  app
    .whenReady()
    .then(start)
    .catch((error) => {
      dialog.showErrorBox(
        "Nora 启动失败",
        error.code === "EADDRINUSE"
          ? "本机端口 17321 和 17322 已被其他程序占用。"
          : error.message,
      );
      app.quit();
    });
}
