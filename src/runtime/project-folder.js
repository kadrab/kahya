import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { UserError } from "../errors.js";

const isHidden = (name) => name.startsWith(".");
const isSystem = (name) => name === "Library"; // directly in the home folder

/** Resolves to a real folder; rejects anything outside the home folder and hidden or system folders. */
export function resolveProjectFolder(input, root = os.homedir()) {
  const expanded = String(input || "").replace(/^~(?=\/)/, root);
  if (!path.isAbsolute(expanded)) throw new UserError("A full folder path is required (example: ~/code/project)");
  let real;
  try {
    real = fs.realpathSync(expanded);
  } catch {
    throw new UserError("Folder not found: " + input);
  }
  if (!fs.statSync(real).isDirectory()) throw new UserError("Not a folder: " + input);
  const relative = path.relative(fs.realpathSync(root), real);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative))
    throw new UserError("The folder must be inside your home folder and cannot be the home folder itself");
  const [top] = relative.split(path.sep);
  if (isHidden(top) || isSystem(top)) throw new UserError("Hidden and system folders cannot be added");
  return real;
}

/**
 * The folders inside one, for choosing a project in a browser. Nothing is shown that could not be
 * added: it starts at the home folder and leaves out files, links and hidden or system folders.
 */
export function listFolders(input, root = os.homedir()) {
  const home = fs.realpathSync(root);
  const asked = String(input || "").replace(/\/+$/, "");
  const isHome = !asked || asked === "~" || asked === home || asked === root;
  const here = isHome ? home : resolveProjectFolder(asked, root);
  let entries;
  try {
    entries = fs.readdirSync(here, { withFileTypes: true });
  } catch {
    throw new UserError("This folder cannot be read: " + here);
  }
  const folders = entries
    .filter((entry) => entry.isDirectory() && !isHidden(entry.name) && !(isHome && isSystem(entry.name)))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
  return { path: here, parent: isHome ? null : path.dirname(here), folders };
}

export const foldersOverlap = (a, b) => a === b || a.startsWith(b + path.sep) || b.startsWith(a + path.sep);
