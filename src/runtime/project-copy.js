import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { UserError } from "../errors.js";
import { git, gitText } from "./git.js";

const SKIPPED = new Set([".git", "node_modules", ".venv", "venv", ".DS_Store", ".env"]);
const BASE_FILE = "kahya-base";
const APPLIED_FILE = "kahya-applied";
const DIFF = ["diff", "--no-ext-diff", "--no-textconv", "--no-renames"];

/**
 * @typedef {object} Changes
 * @property {string|null} tree  Identifies exactly this state of the copy; `apply` asks for it.
 * @property {Buffer} patch
 * @property {{ file: string, add: number, del: number }[]} files
 */

/**
 * A copy of the project for one task. The original folder is only read; `apply` is what changes it.
 * The agent can modify .git inside its copy, so git on the host uses a separate git directory the
 * agent cannot write to, and never reads the .git settings in the copy.
 */
export class ProjectCopy {
  #work;
  #gitDir;
  #project;

  /** @param {{ work: string, gitDir: string, project?: string|null }} folders */
  constructor({ work, gitDir, project = null }) {
    this.#work = work;
    this.#gitDir = gitDir;
    this.#project = project;
  }

  /** Creates the copy unless a finished one exists. One that was cut off halfway is made again. */
  async prepare() {
    if (!this.#project) return void fs.mkdirSync(this.#work, { recursive: true });
    if (fs.existsSync(this.#stateFile(BASE_FILE))) return;
    for (const folder of [this.#work, this.#gitDir]) {
      fs.rmSync(folder, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(folder), { recursive: true });
    }
    await this.#copyProject();
    await this.#commitStart(await projectIdentity(this.#project));
    await git(["init", "--quiet", "--bare", this.#gitDir]);
    // Written last: its presence means that the copy is complete.
    fs.writeFileSync(this.#stateFile(BASE_FILE), await this.#snapshot());
  }

  /** @returns {Promise<Changes>} */
  async diff() {
    if (!fs.existsSync(this.#stateFile(BASE_FILE))) return { tree: null, patch: Buffer.alloc(0), files: [] };
    const base = this.#baseTree();
    const tree = await this.#snapshot(base);
    const [patch, stat] = await Promise.all([
      this.#trusted([...DIFF, "--binary", base, tree]),
      this.#trusted([...DIFF, "--numstat", "-z", base, tree]),
    ]);
    return { tree, patch, files: parseNumstat(stat.toString()) };
  }

  /** Applies the changes the user reviewed. If the copy is no longer in that state, nothing is applied. */
  async apply(reviewedTree) {
    const { tree, patch, files } = await this.diff();
    if (!patch.length) throw new UserError("There are no changes to apply");
    if (tree !== reviewedTree)
      throw new UserError("The changes are different from the ones you reviewed. Review them again.", 409);
    const options = {
      cwd: this.#project,
      input: patch,
      env: { GIT_CEILING_DIRECTORIES: path.dirname(this.#project) },
    };
    try {
      await git(["apply", "--check", "--whitespace=nowarn", "-"], options);
    } catch (error) {
      throw new UserError(
        "The project has changed in the meantime and the patch does not apply cleanly. No file was touched.\n" +
          error.message,
        409,
      );
    }
    await git(["apply", "--whitespace=nowarn", "-"], options);
    fs.writeFileSync(this.#stateFile(APPLIED_FILE), tree);
    return files;
  }

  /** Before a follow-up: applied changes become the new base, so the next patch holds only new ones. */
  startNextRound() {
    const applied = this.#stateFile(APPLIED_FILE);
    if (fs.existsSync(applied)) fs.renameSync(applied, this.#stateFile(BASE_FILE));
  }

  async #copyProject() {
    const repository = await enclosingRepository(this.#project);
    if (repository === this.#project && (await hasCommits(repository))) return this.#cloneRepository();
    if (repository) await this.#copyFiles(await listFiles(this.#project, ["--cached", "--others"]));
    else
      await copyTree(
        this.#project,
        this.#work,
        (source) => source === this.#project || !SKIPPED.has(path.basename(source)),
      );
    await git(["init", "--quiet"], { cwd: this.#work });
  }

  async #cloneRepository() {
    const project = { cwd: this.#project };
    await git(["clone", "--quiet", "--no-hardlinks", "--", this.#project, this.#work]);
    const uncommitted = await git(["diff", "HEAD", "--binary", "--no-ext-diff", "--no-textconv"], project);
    if (uncommitted.length) await git(["apply", "--whitespace=nowarn", "-"], { cwd: this.#work, input: uncommitted });
    await this.#copyFiles(await listFiles(this.#project, ["--others"]));
    await git(["remote", "remove", "origin"], { cwd: this.#work });
  }

  async #copyFiles(files) {
    fs.mkdirSync(this.#work, { recursive: true });
    for (const file of files) {
      const source = path.join(this.#project, file);
      const stat = fs.lstatSync(source, { throwIfNoEntry: false });
      if (stat && !stat.isDirectory()) await copyTree(source, path.join(this.#work, file));
    }
  }

  async #commitStart({ name, email }) {
    const options = { cwd: this.#work };
    await git(["config", "user.name", name], options);
    await git(["config", "user.email", email], options);
    await git(["add", "-A"], options);
    const dirty = (await git(["status", "--porcelain"], options)).length > 0;
    if (dirty || !(await hasCommits(this.#work)))
      await git(["commit", "--quiet", "--allow-empty", "--no-verify", "-m", "Starting point"], options);
  }

  /**
   * Records the current state of the copy as a tree. Files of the base are always compared; new files
   * unless they are ignored. Without a base everything counts, so a file that is both tracked and
   * ignored is part of the base. Each call has its own index and can run next to others.
   */
  async #snapshot(base = null) {
    const index = this.#stateFile("index");
    const ownIndex = this.#stateFile(`index-${crypto.randomUUID()}`);
    const options = { env: { GIT_INDEX_FILE: ownIndex } };
    try {
      if (base) {
        if (fs.existsSync(index)) fs.copyFileSync(index, ownIndex); // keeps cached file times, so it stays fast
        await this.#trusted(["read-tree", "--reset", base], options);
        await this.#trusted(["add", "--update"], options);
      } else await this.#trusted(["read-tree", "--empty"], options);
      const added = base ? await this.#withoutInheritedIgnores(await this.#newFiles(options)) : await this.#allFiles();
      const input = added.join("\0");
      await this.#trusted(["update-index", "-z", "--add", "--remove", "--stdin"], { ...options, input });
      const tree = (await this.#trusted(["write-tree"], options)).toString().trim();
      fs.renameSync(ownIndex, index);
      return tree;
    } finally {
      fs.rmSync(ownIndex, { force: true });
    }
  }

  async #allFiles() {
    return splitNul(await this.#trusted(["ls-files", "--others", "-z"]));
  }

  /** New files that are not ignored. A repository the agent created inside the copy counts as a normal folder. */
  async #newFiles(options, folder = "") {
    const listed = splitNul(
      await this.#trusted(["ls-files", "--others", "--exclude-standard", "-z"], { ...options, folder }),
    );
    const emptyIndex = { env: { GIT_INDEX_FILE: this.#stateFile("no-index") } };
    const files = [];
    for (const name of listed) {
      const file = path.join(folder, name);
      if (name.endsWith("/")) files.push(...(await this.#newFiles(emptyIndex, file)));
      else files.push(file);
    }
    return files;
  }

  /** The copy of a subfolder lacks the .gitignore files above it, so the original repository is asked. */
  async #withoutInheritedIgnores(files) {
    const repository = files.length > 0 && (await enclosingRepository(this.#project));
    if (!repository) return files;
    const ignored = await ignoredFromOutside(repository, this.#project, files);
    return files.filter((file) => !ignored.has(file));
  }

  #baseTree() {
    return fs.readFileSync(this.#stateFile(BASE_FILE), "utf8");
  }

  #stateFile(name) {
    return path.join(this.#gitDir, name);
  }

  #trusted(args, { folder = "", ...options } = {}) {
    const work = path.join(this.#work, folder);
    const location = [`--git-dir=${this.#gitDir}`, `--work-tree=${work}`, "-c", "core.bare=false"];
    return git([...location, ...args], { cwd: work, ...options });
  }
}

const copyTree = (from, to, filter) =>
  fs.promises.cp(from, to, { recursive: true, verbatimSymlinks: true, ...(filter && { filter }) });

const splitNul = (buffer) => buffer.toString().split("\0").filter(Boolean);

const parseNumstat = (text) =>
  text
    .split("\0")
    .filter(Boolean)
    .map((line) => {
      const [add, del, ...file] = line.split("\t");
      return { file: file.join("\t"), add: Number(add) || 0, del: Number(del) || 0 };
    });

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

async function hasCommits(repository) {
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
async function projectIdentity(project) {
  const read = (key) =>
    new Promise((resolve) =>
      execFile("git", ["config", key], { cwd: project }, (error, out) => resolve(error ? "" : out.trim())),
    );
  const [name, email] = await Promise.all([read("user.name"), read("user.email")]);
  return { name: name || "AI", email: email || "ai@localhost" };
}
