import { app, shell } from "electron";
import electronUpdater from "electron-updater";

const { autoUpdater } = electronUpdater;
const RELEASES = "https://github.com/kadrab/kahya/releases/latest";
const CHECK_EVERY_MS = 6 * 3_600_000;
/** macOS installs an update only from an app that is signed; without a signature the user gets the download instead. */
const NEEDS_SIGNATURE = /code signature|not signed|could not get code signature/i;

/**
 * Updates from the project's GitHub releases. The page shows the state and asks for each step, so
 * nothing is downloaded or restarted behind the user's back.
 *
 * States: "idle", "checking", "none" (up to date), "available", "downloading", "ready" (restart
 * installs it), "manual" (this build cannot install it; `url` has the download), "error".
 */
export function createUpdates({ ipcMain, send }) {
  let state = { state: "idle", current: app.getVersion() };
  const set = (next) => {
    state = { current: app.getVersion(), ...next };
    send(state);
  };
  const fail = (error) =>
    NEEDS_SIGNATURE.test(error.message) && state.version
      ? set({ state: "manual", version: state.version, url: RELEASES })
      : set({ state: "error", message: error.message.split("\n")[0] });

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.on("checking-for-update", () => set({ state: "checking" }));
  autoUpdater.on("update-not-available", () => set({ state: "none" }));
  autoUpdater.on("update-available", ({ version }) => set({ state: "available", version }));
  autoUpdater.on("download-progress", ({ percent }) =>
    set({ state: "downloading", version: state.version, percent: Math.round(percent) }),
  );
  autoUpdater.on("update-downloaded", ({ version }) => set({ state: "ready", version }));
  autoUpdater.on("error", fail);

  /** From a checkout there is nothing to update: `git pull` is the update. */
  const check = () => (app.isPackaged ? autoUpdater.checkForUpdates().catch(fail) : set({ state: "none" }));
  ipcMain.handle("update:state", () => state);
  ipcMain.handle("update:check", check);
  ipcMain.handle("update:download", () => autoUpdater.downloadUpdate().catch(fail));
  ipcMain.handle("update:install", () => autoUpdater.quitAndInstall());
  ipcMain.handle("update:open", () => shell.openExternal(state.url || RELEASES));
  return {
    check,
    start() {
      check();
      setInterval(check, CHECK_EVERY_MS).unref();
    },
  };
}
