const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("openNoraUpdates", () =>
  ipcRenderer.send("updates:open"),
);
