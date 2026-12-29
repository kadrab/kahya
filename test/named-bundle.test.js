import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { namedBundle } from "../dev/named-bundle.js";
import { tempDir } from "./support/kahya.js";

test("from a checkout, Electron runs from a copy named Kahya that follows Electron's version", () => {
  const home = tempDir();
  const source = path.join(home, "Electron.app");
  const plistOf = (bundle) => path.join(bundle, "Contents/Info.plist");
  const electron = (version) =>
    `<dict>\n<key>CFBundleName</key>\n\t<string>Electron</string>\n<key>CFBundleVersion</key>\n\t<string>${version}</string>\n</dict>`;
  fs.mkdirSync(path.join(source, "Contents"), { recursive: true });
  fs.writeFileSync(plistOf(source), electron("1.0"));

  const copy = namedBundle(source, path.join(home, "cache"));
  assert.equal(path.basename(copy), "Kahya.app");
  assert.match(fs.readFileSync(plistOf(copy), "utf8"), /<key>CFBundleName<\/key>\s*<string>Kahya</);
  assert.equal(fs.readFileSync(plistOf(source), "utf8"), electron("1.0"), "Electron's own bundle stays as it is");

  fs.writeFileSync(path.join(copy, "kept"), "");
  namedBundle(source, path.join(home, "cache"));
  assert.ok(fs.existsSync(path.join(copy, "kept")), "the copy is used again");

  fs.writeFileSync(plistOf(source), electron("2.0"));
  namedBundle(source, path.join(home, "cache"));
  assert.match(fs.readFileSync(plistOf(copy), "utf8"), /2\.0/);
  assert.ok(!fs.existsSync(path.join(copy, "kept")), "a new Electron makes a new copy");
});
