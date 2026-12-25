// Runs in the window before Kahya's page. It gives the page a few named calls to the app around
// it, for updates, and nothing else of Electron or Node.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("kahyaDesktop", {
  updateState: () => ipcRenderer.invoke("update:state"),
  checkForUpdate: () => ipcRenderer.invoke("update:check"),
  downloadUpdate: () => ipcRenderer.invoke("update:download"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  openDownload: () => ipcRenderer.invoke("update:open"),
  onUpdateChange: (listener) => ipcRenderer.on("update:changed", (event, state) => listener(state)),
});
