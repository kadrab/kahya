import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { UserError } from "../errors.js";
import { kahyaHome } from "./connection.js";

const LABEL = "dev.kahya.server";
const { version: VERSION } = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
const APP_NAME = "Kahya";
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const BROWSERS = ["Google Chrome", "Microsoft Edge", "Brave Browser", "Chromium"]; // can show a page as its own window
const ICON_SIZES = [16, 32, 128, 256, 512];
const START_TIMEOUT_MS = 20_000;
const SETTINGS = ["KAHYA_HOME", "KAHYA_PORT", "KAHYA_IMAGE", "KAHYA_PREFIX", "KAHYA_SEARCH_MODEL"];

const xml = (text) =>
  String(text).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);
const dict = (entries) =>
  `<dict>${Object.entries(entries)
    .map(([key, value]) => `<key>${xml(key)}</key>${value}`)
    .join("")}</dict>`;
const string = (text) => `<string>${xml(text)}</string>`;
const plist = (entries) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">${dict(entries)}</plist>\n`;

const port = (env) => Number(env.KAHYA_PORT || 4700);
const address = (env) => `http://127.0.0.1:${port(env)}`;
/** The settings this installation runs with, so the app starts the same Kahya later. */
const settings = (env) => Object.fromEntries(SETTINGS.filter((name) => env[name]).map((name) => [name, env[name]]));

/**
 * Kahya as a macOS app: a background service that starts the server at login, and an app bundle
 * whose only job is to open the window. Both point at this checkout; the data stays in KAHYA_HOME.
 *
 * @param {NodeJS.ProcessEnv} env
 * @param {{ home?: string, platform?: string, system?: (command: string, args: string[]) => void }} [host]
 *   `system` runs macOS tools; tests replace it.
 */
export function desktopApp(env, { home = os.homedir(), platform = process.platform, system = run } = {}) {
  const service = path.join(home, "Library/LaunchAgents", `${LABEL}.plist`);
  const bundle = path.join(home, "Applications", `${APP_NAME}.app`);
  const domain = `gui/${process.getuid?.() ?? 0}`;
  const requireMac = () => {
    if (platform !== "darwin")
      throw new UserError(
        'Installing as an app is only available on macOS so far. Use "kahya start" and "kahya open".',
      );
  };

  return {
    paths: { service, bundle },

    install(out) {
      requireMac();
      const log = path.join(kahyaHome(env), "server.log");
      fs.mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 });
      writeFile(service, servicePlist({ env, log }));
      writeFile(path.join(bundle, "Contents/Info.plist"), appPlist());
      writeFile(path.join(bundle, "Contents/MacOS", APP_NAME), launcher(env), 0o755);
      attempt(() => buildIcon(path.join(bundle, "Contents/Resources"), system));
      attempt(() => system("launchctl", ["bootout", `${domain}/${LABEL}`])); // an earlier installation
      system("launchctl", ["bootstrap", domain, service]);
      out(
        `Installed ${bundle}\nThe server now starts when you log in. Its output goes to ${log}\nOpen Kahya from Launchpad or Spotlight, or run: kahya open`,
      );
    },

    uninstall(out) {
      requireMac();
      attempt(() => system("launchctl", ["bootout", `${domain}/${LABEL}`]));
      fs.rmSync(service, { force: true });
      fs.rmSync(bundle, { recursive: true, force: true });
      out(`Removed the app and the background service. Your data in ${kahyaHome(env)} is untouched.`);
    },
  };
}

const servicePlist = ({ env, log }) =>
  plist({
    Label: string(LABEL),
    ProgramArguments: `<array>${[process.execPath, path.join(ROOT, "src/main.js")].map(string).join("")}</array>`,
    WorkingDirectory: string(ROOT),
    // launchd starts with a bare PATH, without docker and git.
    EnvironmentVariables: dict(
      Object.fromEntries(Object.entries({ PATH: env.PATH || "", ...settings(env) }).map(([k, v]) => [k, string(v)])),
    ),
    RunAtLoad: "<true/>",
    StandardOutPath: string(log),
    StandardErrorPath: string(log),
  });

const appPlist = () =>
  plist({
    CFBundleName: string(APP_NAME),
    CFBundleDisplayName: string(APP_NAME),
    CFBundleIdentifier: string("dev.kahya.app"),
    CFBundleExecutable: string(APP_NAME),
    CFBundleIconFile: string(APP_NAME),
    CFBundlePackageType: string("APPL"),
    CFBundleShortVersionString: string(VERSION),
    LSUIElement: "<true/>", // the window belongs to the browser; this bundle only opens it
  });

const quote = (text) => `'${String(text).replaceAll("'", `'\\''`)}'`;
const launcher = (env) =>
  `#!/bin/sh\n${Object.entries({ PATH: env.PATH || "", ...settings(env) })
    .map(([name, value]) => `export ${name}=${quote(value)}`)
    .join("\n")}\nexec ${quote(process.execPath)} ${quote(path.join(ROOT, "bin/kahya.js"))} open\n`;

/** macOS wants an icon in several sizes, packed by its own tools. */
function buildIcon(resources, system) {
  const set = path.join(resources, `${APP_NAME}.iconset`);
  fs.mkdirSync(set, { recursive: true });
  const source = path.join(ROOT, "public/icon-512.png");
  for (const size of ICON_SIZES)
    system("sips", ["-z", String(size), String(size), source, "--out", path.join(set, `icon_${size}x${size}.png`)]);
  system("iconutil", ["-c", "icns", set, "-o", path.join(resources, `${APP_NAME}.icns`)]);
  fs.rmSync(set, { recursive: true, force: true });
}

/** Opens the Kahya window; starts the server first when nothing answers. */
export async function openWindow(env, out) {
  if (!(await isUp(env))) {
    out("Starting Kahya...");
    const log = fs.openSync(path.join(kahyaHome(env), "server.log"), "a");
    spawn(process.execPath, [path.join(ROOT, "src/main.js")], {
      detached: true,
      stdio: ["ignore", log, log],
      env,
    }).unref();
    await waitUntilUp(env);
  }
  const token = fs.readFileSync(path.join(kahyaHome(env), "ui-token"), "utf8").trim();
  const url = `${address(env)}/?token=${token}`;
  const browser = process.platform === "darwin" && BROWSERS.find((name) => fs.existsSync(`/Applications/${name}.app`));
  if (browser) run("open", ["-na", browser, "--args", `--app=${url}`]);
  else run(process.platform === "darwin" ? "open" : "xdg-open", [url]);
}

const isUp = (env) =>
  new Promise((resolve) => {
    const request = http.get(address(env), (response) => resolve(response.resume() && true));
    request.on("error", () => resolve(false));
  });

async function waitUntilUp(env) {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await isUp(env)) return;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new UserError(`Kahya did not start. Look at ${path.join(kahyaHome(env), "server.log")}`);
}

function writeFile(file, content, mode = 0o644) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, { mode });
}

function run(command, args) {
  execFileSync(command, args, { stdio: "pipe" });
}

/** For steps that may fail without harm, such as removing something that is not there. */
function attempt(step) {
  try {
    step();
  } catch {
    // Nothing to undo.
  }
}
