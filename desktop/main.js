// The Kahya window for macOS, Windows and Linux. It starts the same server the command line starts,
// as a process of its own, shows its page, and keeps the app up to date from the GitHub releases.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BrowserWindow, Menu, app, dialog, ipcMain, shell } from "electron";
import { loadConfig } from "../src/config.js";
import { ensureServer, restartLimit, watchServer } from "./server-process.js";
import { createUpdates } from "./updates.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ICON = path.join(ROOT, "public", "icon-512.png");
const DOCK_ICON = path.join(ROOT, "public", "icon-dock.png"); // with the margin macOS icons have
const STOP_TIMEOUT_MS = 13_000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let server = null; // the process this app started; null when a Kahya was already running
let window = null;
let page = null; // Kahya's address once its server answers; until then the window says it is starting
let quitting = false;
const mayReload = restartLimit();
const mayRestart = restartLimit();

/**
 * In the packaged app the server runs on the app's own Node, for which the database module was
 * built; from a checkout it runs on the Node of the machine, and its output also goes to the terminal.
 */
const serverOf = (config) => ({
  port: config.port,
  command: app.isPackaged ? process.execPath : process.env.KAHYA_NODE || "node",
  args: [path.join(ROOT, "src", "main.js")],
  env: { ...process.env, ...(app.isPackaged && { ELECTRON_RUN_AS_NODE: "1" }) },
  logFile: path.join(config.home, "server.log"),
  echo: app.isPackaged ? undefined : (chunk) => process.stderr.write(chunk),
});

/**
 * A Kahya this app did not start may be older than the app, and then the page asks for things that
 * server does not have. The app does not stop what it did not start; it says so and lets the user choose.
 */
async function acceptsOther(version, port) {
  if (version === app.getVersion()) return true;
  const question = {
    type: "warning",
    message: version
      ? `Kahya ${version} is already running on port ${port}. This app is ${app.getVersion()}.`
      : `Something else already answers on port ${port}: an older Kahya, or another program.`,
    detail:
      "This app did not start it and will not stop it. Quit that Kahya (Ctrl+C in its terminal) and open the app again, so the app starts its own. If you go on, parts of the page may not work.",
    buttons: ["Quit", "Open anyway"],
    defaultId: 0,
    cancelId: 0,
  };
  // Asked on the window when there is one, so the question belongs to it and nothing else is held up.
  const { response } = await (window ? dialog.showMessageBox(window, question) : dialog.showMessageBox(question));
  return response === 1;
}

function openWindow() {
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 380,
    minHeight: 480,
    title: "Kahya",
    icon: ICON, // Windows and Linux; macOS takes the one of the Dock
    backgroundColor: "#1b1f2e",
    webPreferences: { preload: path.join(ROOT, "desktop", "preload.cjs"), contextIsolation: true, sandbox: true },
  });
  // Only Kahya's own page is shown in the window; any other link opens in the browser.
  const outside = (url) => !page || !url.startsWith(new URL(page).origin);
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (outside(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (!outside(url)) return;
    event.preventDefault();
    shell.openExternal(url);
  });
  window.webContents.on("render-process-gone", (event, details) => recover(details));
  window.on("closed", () => (window = null));
  showPage();
}

/** Notes what went wrong where the server's output is, because an app from the Dock has no terminal. */
function note(text) {
  const line = `${new Date().toISOString()} [desktop] ${text}\n`;
  process.stderr.write(line);
  fs.appendFile(path.join(loadConfig(process.env).home, "server.log"), line, { mode: 0o600 }, () => {});
}

/** The page's process ended, which leaves an empty window. The server and its tasks go on, so the page is loaded again. */
function recover({ reason, exitCode }) {
  if (quitting || reason === "clean-exit") return;
  note(`The page stopped: ${reason}, code ${exitCode}`);
  if (mayReload()) return showPage();
  dialog.showErrorBox(
    "Kahya's window keeps stopping",
    `The reason given was "${reason}". Quit the app and open it again.`,
  );
}

/** The system's folder window; the page gets the path, or null when the user cancels. */
async function chooseFolder() {
  const { filePaths } = await dialog.showOpenDialog(window, {
    defaultPath: app.getPath("home"),
    properties: ["openDirectory"],
  });
  return filePaths[0] ?? null;
}

const showPage = () => (page ? window?.loadURL(page) : window?.loadFile(path.join(ROOT, "desktop", "starting.html")));

/** The window comes first, so a start that takes long or fails is not a Dock icon with nothing behind it. */
async function start() {
  const config = loadConfig(process.env);
  app.dock?.setIcon(DOCK_ICON); // from a checkout the Dock would show Electron's own
  ipcMain.handle("folder:choose", chooseFolder);
  openWindow();
  app.on("activate", () => (window ? window.show() : openWindow()));
  if (!(await connect(config))) return app.quit();
  const updates = createUpdates({ ipcMain, send: (state) => window?.webContents.send("update:changed", state) });
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuOf(updates)));
  updates.start();
}

/** Shows the page of the Kahya on the port, starting one when there is none. False when the user does not want that one. */
async function connect(config) {
  const running = await ensureServer(serverOf(config));
  server = running.server;
  if (!server && !(await acceptsOther(running.version, config.port))) return false;
  page = `http://127.0.0.1:${config.port}/?token=${config.uiToken}`;
  showPage();
  watchServer({ port: config.port, onGone: () => reconnect(config).catch(failed) });
  return true;
}

/** The server is gone: it failed, or the terminal it ran in was closed. The app then runs its own. */
async function reconnect(config) {
  if (quitting) return;
  note("The server stopped answering");
  if (!mayRestart()) throw new Error("The server keeps stopping.");
  page = null;
  showPage();
  await stopServer(); // one that hangs still holds the port
  if (!(await connect(config))) app.quit();
}

function failed(error) {
  const log = path.join(loadConfig(process.env).home, "server.log");
  dialog.showErrorBox(
    "Kahya does not run",
    [error.message, error.detail, `The server's output is in ${log}`].filter(Boolean).join("\n\n"),
  );
  app.quit();
}

/** Lets running tasks end properly: the server stops them and then exits by itself. */
async function stopServer() {
  const over = () => server.exitCode !== null || server.signalCode !== null;
  if (!server || over()) return;
  const ended = new Promise((resolve) => server.once("exit", resolve));
  server.kill("SIGTERM");
  await Promise.race([ended, wait(STOP_TIMEOUT_MS)]);
  if (!over()) server.kill("SIGKILL");
}

app.setName("Kahya");
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => window?.show());
  app.whenReady().then(start).catch(failed);
  // On macOS an app stays in the Dock without a window; elsewhere closing the window ends it.
  app.on("window-all-closed", () => process.platform !== "darwin" && app.quit());
  let stopped = false;
  app.on("before-quit", (event) => {
    quitting = true;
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
