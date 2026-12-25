// The Kahya window for macOS, Windows and Linux. It starts the same server the command line starts,
// as a process of its own, shows its page, and keeps the app up to date from the GitHub releases.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BrowserWindow, Menu, app, dialog, ipcMain, shell } from "electron";
import { loadConfig } from "../src/config.js";
import { createUpdates } from "./updates.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const START_TIMEOUT_MS = 40_000;
const STOP_TIMEOUT_MS = 13_000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let server = null; // the process this app started; null when a Kahya was already running
let window = null;

/** Whether a Kahya answers on this port. It refuses a request without its token, which is answer enough. */
const answers = (port) =>
  fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500) }).then(
    (response) => response.status === 401 || response.ok,
    () => false,
  );

/**
 * Starts the server unless one runs already. In the packaged app it runs on the app's own Node,
 * for which the database module was built; from a checkout it runs on the Node of the machine.
 */
async function ensureServer(config) {
  if (await answers(config.port)) return;
  const node = app.isPackaged ? process.execPath : process.env.KAHYA_NODE || "node";
  server = spawn(node, [path.join(ROOT, "src", "main.js")], {
    env: { ...process.env, ...(app.isPackaged && { ELECTRON_RUN_AS_NODE: "1" }) },
    stdio: ["ignore", "inherit", "inherit"],
  });
  const ended = new Promise((resolve) => server.once("exit", (code) => resolve(code ?? 1)));
  for (const started = Date.now(); Date.now() - started < START_TIMEOUT_MS; await wait(300)) {
    if (await answers(config.port)) return;
    if (server.exitCode !== null) throw new Error(`The Kahya server stopped while starting (code ${await ended}).`);
  }
  throw new Error("The Kahya server did not start in time.");
}

function openWindow(config) {
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 380,
    minHeight: 480,
    title: "Kahya",
    backgroundColor: "#1b1f2e",
    webPreferences: { preload: path.join(ROOT, "desktop", "preload.cjs"), contextIsolation: true, sandbox: true },
  });
  // Only Kahya's own page is shown in the window; any other link opens in the browser.
  const own = `http://127.0.0.1:${config.port}`;
  const outside = (url) => !url.startsWith(own);
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (outside(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (!outside(url)) return;
    event.preventDefault();
    shell.openExternal(url);
  });
  window.on("closed", () => (window = null));
  window.loadURL(`${own}/?token=${config.uiToken}`);
}

/** Lets running tasks end properly: the server stops them and then exits by itself. */
async function stopServer() {
  if (!server || server.exitCode !== null) return;
  const ended = new Promise((resolve) => server.once("exit", resolve));
  server.kill("SIGTERM");
  await Promise.race([ended, wait(STOP_TIMEOUT_MS)]);
  if (server.exitCode === null) server.kill("SIGKILL");
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => window?.show());
  app.whenReady().then(async () => {
    const config = loadConfig(process.env);
    try {
      await ensureServer(config);
    } catch (error) {
      dialog.showErrorBox("Kahya could not start", error.message);
      return app.quit();
    }
    const updates = createUpdates({ ipcMain, send: (state) => window?.webContents.send("update:changed", state) });
    Menu.setApplicationMenu(Menu.buildFromTemplate(menuOf(updates)));
    openWindow(config);
    app.on("activate", () => (window ? window.show() : openWindow(config)));
    updates.start();
  });
  // On macOS an app stays in the Dock without a window; elsewhere closing the window ends it.
  app.on("window-all-closed", () => process.platform !== "darwin" && app.quit());
  let stopped = false;
  app.on("before-quit", (event) => {
    if (stopped) return;
    event.preventDefault();
    stopServer().finally(() => {
      stopped = true;
      app.quit();
    });
  });
}

const menuOf = (updates) => [
  ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
  { role: "editMenu" },
  { role: "viewMenu" },
  { role: "windowMenu" },
  { label: "Help", submenu: [{ label: "Check for Updates…", click: () => updates.check() }] },
];
