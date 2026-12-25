import fs from "node:fs";
import path from "node:path";
import { UserError } from "../errors.js";

const MAX_ENTRIES = 2000;
const MAX_TEXT_BYTES = 300_000;
const PROBE_BYTES = 8000;
const HIDDEN = new Set([".git"]);

/**
 * The real path of `relative` inside `root`. An agent can put anything into its copy, also a link
 * that points outside of it, so the path is resolved first and has to end up inside the copy.
 */
function inside(root, relative) {
  if (!fs.existsSync(root)) throw new UserError("This task has no folder", 404);
  const base = fs.realpathSync(root);
  const wanted = path.resolve(base, String(relative ?? ""));
  if (!fs.existsSync(wanted)) throw new UserError("Not found in the copy", 404);
  const real = fs.realpathSync(wanted);
  if (real !== base && !real.startsWith(base + path.sep)) throw new UserError("That path leads out of the copy", 403);
  return real;
}

/** The entries of a folder in a task's copy, folders first. Links are named, never followed. */
export function listCopyFolder(root, relative = "") {
  const folder = inside(root, relative);
  if (!fs.statSync(folder).isDirectory()) throw new UserError("That is a file, not a folder");
  return fs
    .readdirSync(folder, { withFileTypes: true })
    .filter((entry) => !HIDDEN.has(entry.name))
    .slice(0, MAX_ENTRIES)
    .map((entry) => ({
      name: entry.name,
      path: path.posix.join(String(relative).split(path.sep).join("/"), entry.name),
      kind: entry.isSymbolicLink() ? "link" : entry.isDirectory() ? "folder" : "file",
    }))
    .sort((a, b) => (b.kind === "folder") - (a.kind === "folder") || a.name.localeCompare(b.name));
}

/** A file of a task's copy as text. A file that is not text, or too long, says so instead. */
export function readCopyFile(root, relative) {
  const file = inside(root, relative);
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw new UserError("That is not a file");
  const bytes = Buffer.alloc(Math.min(stat.size, MAX_TEXT_BYTES));
  const handle = fs.openSync(file, "r");
  try {
    fs.readSync(handle, bytes, 0, bytes.length, 0);
  } finally {
    fs.closeSync(handle);
  }
  const binary = bytes.subarray(0, PROBE_BYTES).includes(0);
  return {
    path: String(relative),
    size: stat.size,
    binary,
    truncated: !binary && stat.size > MAX_TEXT_BYTES,
    text: binary ? "" : bytes.toString("utf8"),
  };
}
