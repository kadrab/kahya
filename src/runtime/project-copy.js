import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { UserError } from "../errors.js";
import { git, gitText } from "./git.js";

const SKIPPED = new Set([".git", "node_modules", ".venv", "venv", ".DS_Store", ".env"]);
const BASE_FILE = "kahya-base";
const APPLIED_FILE = "kahya-applied";
const DIFF = ["diff", "--no-ext-diff", "--no-textconv", "--no-renames"];

/**
 * A copy of the project for one task. The original folder is only read; `applyTo` is what changes it.
 * The agent can modify .git inside its copy, so git on the host uses a separate git directory the
 * agent cannot write to, and never reads the .git settings in the copy.
 */
export class ProjectCopy {
  #work;
  #gitDir;

  constructor(work, gitDir) {
    this.#work = work;
    this.#gitDir = gitDir;
  }

  get exists() {
    return fs.existsSync(this.#work);
  }

  createEmpty() {
    fs.mkdirSync(this.#work, { recursive: true });
  }

  async createFrom(project) {
    fs.mkdirSync(path.dirname(this.#work), { recursive: true });
    fs.mkdirSync(path.dirname(this.#gitDir), { recursive: true });
    if (await isRepositoryRoot(project)) await this.#cloneRepository(project);
    else await this.#copyFolder(project);
    await this.#commitStart(await projectIdentity(project));
    await this.#recordTrustedBase();
  }

  /** @returns {Promise<{ patch: Buffer, files: { file: string, add: number, del: number }[] }>} */
  async diff() {
    const { patch, files } = await this.#compare();
    return { patch, files };
  }

  async applyTo(project) {
    const { patch, files, tree } = await this.#compare();
    if (!patch.length) throw new UserError("There are no changes to apply");
    const options = { cwd: project, input: patch, env: { GIT_CEILING_DIRECTORIES: path.dirname(project) } };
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

  /** Compares the recorded base with a snapshot of the copy as it is now. */
  async #compare() {
    const baseFile = this.#stateFile(BASE_FILE);
    if (!fs.existsSync(baseFile)) return { patch: Buffer.alloc(0), files: [], tree: null };
    const base = fs.readFileSync(baseFile, "utf8");
    const tree = await this.#snapshot();
    const [patch, stat] = await Promise.all([
      this.#trusted([...DIFF, "--binary", base, tree]),
      this.#trusted([...DIFF, "--numstat", "-z", base, tree]),
    ]);
    return { patch, files: parseNumstat(stat.toString()), tree };
  }

  async #cloneRepository(project) {
    await git(["clone", "--quiet", "--no-hardlinks", "--", project, this.#work]);
    const uncommitted = await git(["diff", "HEAD", "--binary", "--no-ext-diff", "--no-textconv"], { cwd: project });
    if (uncommitted.length) await git(["apply", "--whitespace=nowarn", "-"], { cwd: this.#work, input: uncommitted });
    const untracked = (await git(["ls-files", "-o", "--exclude-standard", "-z"], { cwd: project }))
      .toString()
      .split("\0");
    for (const file of untracked) {
      if (!file || file.endsWith("/") || path.basename(file) === ".env") continue;
      await copyTree(path.join(project, file), path.join(this.#work, file));
    }
    await git(["remote", "remove", "origin"], { cwd: this.#work });
  }

  async #copyFolder(project) {
    await copyTree(project, this.#work, (source) => source === project || !SKIPPED.has(path.basename(source)));
    await git(["init", "--quiet"], { cwd: this.#work });
  }

  async #commitStart({ name, email }) {
    const options = { cwd: this.#work };
    await git(["config", "user.name", name], options);
    await git(["config", "user.email", email], options);
    await git(["add", "-A"], options);
    const dirty = (await git(["status", "--porcelain"], options)).length > 0;
    if (dirty || !(await isRepositoryRoot(this.#work)))
      await git(["commit", "--quiet", "--allow-empty", "--no-verify", "-m", "Starting point"], options);
  }

  /** The trusted base, recorded before the agent runs. */
  async #recordTrustedBase() {
    await git(["init", "--quiet", "--bare", this.#gitDir]);
    fs.writeFileSync(this.#stateFile(BASE_FILE), await this.#snapshot());
  }

  async #snapshot() {
    await this.#trusted(["add", "-A"]);
    return (await this.#trusted(["write-tree"])).toString().trim();
  }

  #stateFile(name) {
    return path.join(this.#gitDir, name);
  }

  #trusted(args) {
    const location = [`--git-dir=${this.#gitDir}`, `--work-tree=${this.#work}`, "-c", "core.bare=false"];
    return git([...location, ...args], { cwd: this.#work });
  }
}

const copyTree = (from, to, filter) =>
  fs.promises.cp(from, to, { recursive: true, verbatimSymlinks: true, ...(filter && { filter }) });

const parseNumstat = (text) =>
  text
    .split("\0")
    .filter(Boolean)
    .map((line) => {
      const [add, del, ...file] = line.split("\t");
      return { file: file.join("\t"), add: Number(add) || 0, del: Number(del) || 0 };
    });

async function isRepositoryRoot(folder) {
  try {
    const root = await gitText(["rev-parse", "--show-toplevel"], { cwd: folder });
    await git(["rev-parse", "--verify", "HEAD"], { cwd: folder });
    return fs.realpathSync(root) === fs.realpathSync(folder);
  } catch {
    return false;
  }
}

/** The project's own git identity; the user's real git settings must be read here. */
async function projectIdentity(project) {
  const read = (key) =>
    new Promise((resolve) =>
      execFile("git", ["config", key], { cwd: project }, (error, out) => resolve(error ? "" : out.trim())),
    );
  const [name, email] = await Promise.all([read("user.name"), read("user.email")]);
  return { name: name || "AI", email: email || "ai@localhost" };
}
