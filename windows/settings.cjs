const { ipcRenderer, contextBridge } = require("electron");
contextBridge.exposeInMainWorld("updates", {
  action: (name, value) => ipcRenderer.invoke("updates:action", name, value),
  subscribe: (callback) =>
    ipcRenderer.on("updates:status", (_, state) => callback(state)),
});
