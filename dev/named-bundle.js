import fs from "node:fs";
import path from "node:path";

const NAMES = { CFBundleName: "Kahya", CFBundleDisplayName: "Kahya", CFBundleIdentifier: "dev.kahya.checkout" };

const plistOf = (bundle) => path.join(bundle, "Contents", "Info.plist");

function renamed(plist) {
  for (const [key, value] of Object.entries(NAMES))
    plist = plist.replace(new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*`), `$1${value}`);
  return plist;
}

/**
 * A copy of Electron's macOS bundle that carries Kahya's name, made again when Electron changes.
 * @returns {string} The path of the copy.
 */
export function namedBundle(source, folder) {
  const target = path.join(folder, "Kahya.app");
  const plist = renamed(fs.readFileSync(plistOf(source), "utf8")); // holds Electron's version too
  if (fs.existsSync(plistOf(target)) && fs.readFileSync(plistOf(target), "utf8") === plist) return target;
  fs.rmSync(target, { recursive: true, force: true });
  // A clone takes no extra room on the disk where the file system can make one.
  fs.cpSync(source, target, { recursive: true, verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE });
  fs.writeFileSync(plistOf(target), plist); // last, so an interrupted copy is not taken for a finished one
  return target;
}
