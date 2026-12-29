// Opens the desktop app from a checkout. macOS takes the name in the Dock from the bundle of the program
// that runs, and ignores the one the app gives itself, so there Electron runs from a copy named Kahya.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import electron from "electron"; // outside Electron, this is the path of its program
import { namedBundle } from "./named-bundle.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function program() {
  if (process.platform !== "darwin") return electron;
  const bundle = path.resolve(electron, "../../..");
  return path.join(namedBundle(bundle, path.join(ROOT, "node_modules", ".cache", "kahya")), "Contents/MacOS/Electron");
}

const child = spawn(program(), [ROOT, ...process.argv.slice(2)], { stdio: "inherit" });
// The app ends its tasks properly before it exits, so this waits for it.
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 1));
