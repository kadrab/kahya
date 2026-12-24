import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { desktopApp } from "../src/cli/desktop-app.js";
import { tempDir } from "./support/kahya.js";

test("installing writes a login service and an app that opens the window; uninstalling removes both", () => {
  const home = tempDir();
  const commands = [];
  const env = { PATH: "/usr/bin:/opt/tools", KAHYA_HOME: path.join(home, "data & more"), KAHYA_PORT: "4790" };
  const system = (command, args) => commands.push([command, ...args]);
  const app = desktopApp(env, { home, platform: "darwin", system });
  app.install(() => {});

  const service = fs.readFileSync(app.paths.service, "utf8");
  assert.match(service, /<key>RunAtLoad<\/key><true\/>/);
  assert.match(service, /src\/main\.js<\/string>/);
  const escaped = "<key>KAHYA_HOME</key><string>" + path.join(home, "data &amp; more");
  assert.ok(service.includes(escaped), "values are escaped");
  assert.ok(
    service.includes("<key>PATH</key><string>/usr/bin:/opt/tools</string>"),
    "launchd has a bare PATH otherwise",
  );
  const launcher = path.join(app.paths.bundle, "Contents/MacOS/Kahya");
  assert.match(fs.readFileSync(launcher, "utf8"), /bin\/kahya\.js' open\n$/);
  assert.ok(fs.statSync(launcher).mode & 0o100);
  assert.ok(fs.existsSync(path.join(app.paths.bundle, "Contents/Info.plist")));
  assert.deepEqual(commands.at(-1).slice(0, 2), ["launchctl", "bootstrap"]);
  assert.equal(commands.at(-1).at(-1), app.paths.service);

  app.uninstall(() => {});
  assert.ok(!fs.existsSync(app.paths.service) && !fs.existsSync(app.paths.bundle));
  assert.deepEqual(fs.readdirSync(env.KAHYA_HOME), [], "nothing but the log folder was made, and the data stays");
});

test("other systems are told what to use instead", () => {
  const app = desktopApp({}, { home: tempDir(), platform: "linux", system: () => {} });
  assert.throws(() => app.install(() => {}), /only available on macOS/);
});
