import fs from "node:fs";
import path from "node:path";

const STAGE = ".kahya-skills";
const SYNC = `d="$HOME/$1"; mkdir -p "$d"
while read -r n; do [ -n "$n" ] && rm -rf -- "$d/$n"; done < <(cat "$d/.kahya-managed" 2>/dev/null)
ls /work/${STAGE} > "$d/.kahya-managed"
cp -R /work/${STAGE}/. "$d/"`;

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
    const stage = path.join(this.#workDir(account), STAGE);
    const clear = () => fs.rmSync(stage, { recursive: true, force: true });
    clear();
    fs.mkdirSync(stage, { recursive: true });
    try {
      for (const skill of this.#library.forWorkspace(account.workspace_id))
        if (names.includes(skill.name))
          fs.cpSync(this.#library.folder(skill), path.join(stage, skill.name), { recursive: true });
      const result = await this.#runtime.run(account, ["bash", "-c", SYNC, "_", engine.skillsDir]);
      if (result.code !== 0) throw new Error("Could not install the skills: " + result.err);
    } finally {
      clear();
    }
  }
}
