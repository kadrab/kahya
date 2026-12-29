import fs from "node:fs";
import path from "node:path";
import { GUARDIAN_FILE } from "./guardian-library.js";

const STAGE = ".kahya-skills";
const SYNC = `d="$HOME/$1"; mkdir -p "$d"
while read -r n; do [ -n "$n" ] && rm -rf -- "$d/$n"; done < <(cat "$d/.kahya-managed" 2>/dev/null)
ls /work/${STAGE} > "$d/.kahya-managed"
cp -R /work/${STAGE}/. "$d/"`;

const HOME = "/home/node";

/** Copies a task's skills into the account's CLI. Only skills placed there by Kahya are replaced. */
export class SkillInstaller {
  #runtime;
  #library;
  #workDir;

  constructor({ runtime, library, workDir }) {
    this.#runtime = runtime;
    this.#library = library;
    this.#workDir = workDir;
  }

  async install(account, engine, names) {
    const wanted = this.#library.forWorkspace(account.workspace_id).filter((skill) => names.includes(skill.name));
    await this.#place(account, engine, (stage) => {
      for (const skill of wanted)
        fs.cpSync(this.#library.folder(skill), path.join(stage, skill.name), { recursive: true });
    });
  }

  /**
   * A guardian with scripts or references is installed as a skill for as long as it works, in place of
   * those of the task. Returns the folder it is in, inside the container.
   */
  async installGuardian(account, engine, { name, folder }) {
    await this.#place(account, engine, (stage) => {
      const target = path.join(stage, name);
      fs.cpSync(folder, target, { recursive: true });
      fs.renameSync(path.join(target, GUARDIAN_FILE), path.join(target, "SKILL.md"));
    });
    return `${HOME}/${engine.skillsDir}/${name}`;
  }

  async #place(account, engine, fill) {
    const stage = path.join(this.#workDir(account), STAGE);
    const clear = () => fs.rmSync(stage, { recursive: true, force: true });
    clear();
    fs.mkdirSync(stage, { recursive: true });
    try {
      fill(stage);
      const result = await this.#runtime.run(account, ["bash", "-c", SYNC, "_", engine.skillsDir]);
      if (result.code !== 0) throw new Error("Could not install the skills: " + result.err);
    } finally {
      clear();
    }
  }
}
