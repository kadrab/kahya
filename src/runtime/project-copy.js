import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { UserError } from "../errors.js";
import { listCopyFolder, readCopyFile } from "./copy-files.js";
import { git, splitNul } from "./git.js";
import { copyProject, hasCommits, projectIdentity, withoutInheritedIgnores } from "./project-source.js";

const BASE_FILE = "kahya-base";
const APPLIED_FILE = "kahya-applied";
const APPLIED_PATCH = "kahya-applied.patch";
const GUARDED_FILE = "kahya-guarded"; // the state the guardians last finished with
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
  #withHistory;

  /** @param {{ work: string, gitDir: string, project?: string|null, withHistory?: boolean }} options */
  constructor({ work, gitDir, project = null, withHistory = true }) {
    this.#work = work;
    this.#gitDir = gitDir;
    this.#project = project;
    this.#withHistory = withHistory;
  }

  /**
   * Creates the copy unless a finished one exists. One that was cut off halfway is made again.
   * With `reviewed`, it holds the changes of that copy as uncommitted work. What `setUp` leaves behind
   * belongs to the starting state; if it fails, the copy counts as unfinished.
   *
   * @param {{ reviewed?: ProjectCopy|null, setUp?: (() => Promise<void>)|null }} [options]
   */
  async prepare({ reviewed = null, setUp = null } = {}) {
    if (!this.#project) return void fs.mkdirSync(this.#work, { recursive: true });
    if (fs.existsSync(this.#stateFile(BASE_FILE))) return;
    for (const folder of [this.#work, this.#gitDir]) {
      fs.rmSync(folder, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(folder), { recursive: true });
    }
    if (reviewed) await reviewed.#exportTo(this.#work, this);
    else {
      await copyProject(this.#project, this.#work, { withHistory: this.#withHistory });
      await this.#commitStart();
    }
    await git(["init", "--quiet", "--bare", this.#gitDir]);
    let base = await this.#snapshot();
    if (setUp) {
      await setUp();
      base = await this.#snapshot(base);
    }
    // Written last: its presence means that the copy is complete.
    fs.writeFileSync(this.#stateFile(BASE_FILE), base);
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

  /**
   * The files that are different from when the guardians last finished, or from the start. A turn that
   * was cut off left its changes unguarded, so they are in here until someone looked at them.
   */
  async changedSinceGuarded() {
    const { tree, files } = await this.diff();
    const guarded = this.#stateFile(GUARDED_FILE);
    if (!tree || !fs.existsSync(guarded)) return files.map(({ file }) => file);
    const since = await this.#trusted([...DIFF, "--name-only", "-z", fs.readFileSync(guarded, "utf8"), tree]);
    return splitNul(since);
  }

  async markGuarded() {
    const { tree } = await this.diff();
    if (tree) fs.writeFileSync(this.#stateFile(GUARDED_FILE), tree);
  }

  /** Applies the changes the user reviewed. If the copy is no longer in that state, nothing is applied. */
  async apply(reviewedTree) {
    const { tree, patch, files } = await this.diff();
    if (!patch.length) throw new UserError("There are no changes to apply");
    if (tree !== reviewedTree)
      throw new UserError("The changes are different from the ones you reviewed. Review them again.", 409);
    await this.#patchProject(patch);
    fs.writeFileSync(this.#stateFile(APPLIED_PATCH), patch);
    fs.writeFileSync(this.#stateFile(APPLIED_FILE), tree);
    return files;
  }

  /** Takes the last applied changes out of the project again. They stay in the copy. */
  async undo() {
    const file = this.#stateFile(APPLIED_PATCH);
    if (!fs.existsSync(file))
      throw new UserError("These changes were applied by an older version and cannot be undone");
    await this.#patchProject(fs.readFileSync(file), ["--reverse"]);
    for (const name of [APPLIED_PATCH, APPLIED_FILE]) fs.rmSync(this.#stateFile(name), { force: true });
  }

  /** All or nothing: the whole patch is checked before the first file is written. */
  async #patchProject(patch, options = []) {
    const context = {
      cwd: this.#project,
      input: patch,
      env: { GIT_CEILING_DIRECTORIES: path.dirname(this.#project) },
    };
    const command = ["apply", "--whitespace=nowarn", ...options];
    try {
      await git([...command, "--check", "-"], context);
    } catch (error) {
      throw new UserError(
        "The project has changed in the meantime and the patch does not apply cleanly. No file was touched.\n" +
          error.message,
        409,
      );
    }
    await git([...command, "-"], context);
  }

  /** What is in a folder of the copy, for reading along. */
  list(relative) {
    return listCopyFolder(this.#work, relative);
  }

  /** One file of the copy, as text. */
  read(relative) {
    return readCopyFile(this.#work, relative);
  }

  /** Deletes the copy and what git kept about it. Changes that were not applied are gone. */
  discard() {
    for (const folder of [this.#work, this.#gitDir]) fs.rmSync(folder, { recursive: true, force: true });
  }

  /** Before a follow-up: applied changes become the new base, so the next patch holds only new ones. */
  startNextRound() {
    const applied = this.#stateFile(APPLIED_FILE);
    if (fs.existsSync(applied)) fs.renameSync(applied, this.#stateFile(BASE_FILE));
  }

  /** Rebuilds this copy in another folder: the base as a commit, the current state as uncommitted work. */
  async #exportTo(folder, target) {
    const base = this.#baseTree();
    const tree = await this.#snapshot(base);
    fs.mkdirSync(folder, { recursive: true });
    await this.#checkout(base, folder);
    await git(["init", "--quiet"], { cwd: folder });
    await target.#commitStart(["--force"]); // the base may hold files that .gitignore matches
    for (const name of fs.readdirSync(folder))
      if (name !== ".git") fs.rmSync(path.join(folder, name), { recursive: true });
    await this.#checkout(tree, folder);
    await git(["add", "--intent-to-add", "--force", "."], { cwd: folder }); // new files show up in `git diff`
  }

  async #checkout(tree, folder) {
    const index = this.#stateFile(`index-${crypto.randomUUID()}`);
    const options = { env: { GIT_INDEX_FILE: index } };
    try {
      await this.#trusted(["read-tree", tree], options);
      await this.#trusted(["checkout-index", "--all", "--force", `--prefix=${folder}/`], options);
    } finally {
      fs.rmSync(index, { force: true });
    }
  }

  async #commitStart(addOptions = []) {
    const { name, email } = await projectIdentity(this.#project);
    const options = { cwd: this.#work };
    await git(["config", "user.name", name], options);
    await git(["config", "user.email", email], options);
    await git(["add", "-A", ...addOptions], options);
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
      const added = base
        ? await withoutInheritedIgnores(this.#project, await this.#newFiles(options))
        : await this.#allFiles();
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

const parseNumstat = (text) =>
  text
    .split("\0")
    .filter(Boolean)
    .map((line) => {
      const [add, del, ...file] = line.split("\t");
      return { file: file.join("\t"), add: Number(add) || 0, del: Number(del) || 0 };
    });
