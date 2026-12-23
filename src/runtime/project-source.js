import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { git, gitText, splitNul } from "./git.js";

const SKIPPED = new Set([".git", "node_modules", ".venv", "venv", ".DS_Store", ".env"]);

/** Copies a project folder, including uncommitted changes. The original is only read. */
export async function copyProject(project, target, { withHistory = true } = {}) {
  const repository = await enclosingRepository(project);
  if (withHistory && repository === project && (await hasCommits(repository))) return cloneRepository(project, target);
  if (repository) await copyFiles(project, target, await listFiles(project, ["--cached", "--others"]));
  else await copyTree(project, target, (source) => source === project || !SKIPPED.has(path.basename(source)));
  await git(["init", "--quiet"], { cwd: target });
}

async function cloneRepository(project, target) {
  await git(["clone", "--quiet", "--no-hardlinks", "--", project, target]);
  const uncommitted = await git(["diff", "HEAD", "--binary", "--no-ext-diff", "--no-textconv"], { cwd: project });
  if (uncommitted.length) await git(["apply", "--whitespace=nowarn", "-"], { cwd: target, input: uncommitted });
  await copyFiles(project, target, await listFiles(project, ["--others"]));
  await git(["remote", "remove", "origin"], { cwd: target });
}

async function copyFiles(project, target, files) {
  fs.mkdirSync(target, { recursive: true });
  for (const file of files) {
    const source = path.join(project, file);
    const stat = fs.lstatSync(source, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) await copyTree(source, path.join(target, file));
  }
}

const copyTree = (from, to, filter) =>
  fs.promises.cp(from, to, { recursive: true, verbatimSymlinks: true, ...(filter && { filter }) });

/** Leaves out files that a rule above the project folder ignores; a copy does not contain those rules. */
export async function withoutInheritedIgnores(project, files) {
  const repository = files.length > 0 && (await enclosingRepository(project));
  if (!repository) return files;
  const ignored = await ignoredFromOutside(repository, project, files);
  return files.filter((file) => !ignored.has(file));
}

/** Files git knows about in this folder, without ignored ones. An .env file only counts when git tracks it. */
async function listFiles(folder, kinds) {
  const list = async (kind) => splitNul(await git(["ls-files", kind, "--exclude-standard", "-z"], { cwd: folder }));
  const lists = await Promise.all(
    kinds.map(async (kind) =>
      kind === "--others" ? (await list(kind)).filter((file) => path.basename(file) !== ".env") : list(kind),
    ),
  );
  return lists.flat();
}

/** The root of the repository this folder belongs to, or null. A folder ignored by the repository does not belong. */
async function enclosingRepository(folder) {
  try {
    const root = fs.realpathSync(await gitText(["rev-parse", "--show-toplevel"], { cwd: folder }));
    const real = fs.realpathSync(folder);
    if (root === real) return folder;
    return (await ignoreMatches(root, [path.relative(root, real)])).length ? null : root;
  } catch {
    return null;
  }
}

export async function hasCommits(repository) {
  return git(["rev-parse", "--verify", "HEAD"], { cwd: repository }).then(
    () => true,
    () => false,
  );
}

/** Which of these files are ignored by a rule that lives outside the project folder? */
async function ignoredFromOutside(repository, project, files) {
  const root = fs.realpathSync(repository);
  const prefix = path.relative(root, fs.realpathSync(project));
  const matches = await ignoreMatches(
    root,
    files.map((file) => path.join(prefix, file)),
  );
  const isInside = (source) => !path.relative(prefix, source).startsWith("..") && !source.startsWith(".git/");
  return new Set(matches.filter(({ source }) => !isInside(source)).map(({ file }) => path.relative(prefix, file)));
}

/** Asks git which rule ignores each path. Paths and rule sources are relative to the repository root. */
async function ignoreMatches(root, files) {
  const args = ["check-ignore", "--no-index", "--verbose", "-z", "--stdin"];
  const fields = splitFields(await git(args, { cwd: root, input: files.join("\0"), okCodes: [0, 1] }));
  const matches = [];
  for (let i = 0; i + 3 < fields.length; i += 4)
    matches.push({ source: fields[i], pattern: fields[i + 2], file: fields[i + 3] });
  return matches.filter(({ pattern }) => !pattern.startsWith("!"));
}
const splitFields = (buffer) => buffer.toString().split("\0");

/** The project's own git identity; the user's real git settings must be read here. */
export async function projectIdentity(project) {
  const read = (key) =>
    new Promise((resolve) =>
      execFile("git", ["config", key], { cwd: project }, (error, out) => resolve(error ? "" : out.trim())),
    );
  const [name, email] = await Promise.all([read("user.name"), read("user.email")]);
  return { name: name || "AI", email: email || "ai@localhost" };
}
