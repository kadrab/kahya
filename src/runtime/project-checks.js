import fs from "node:fs";
import path from "node:path";

const read = (folder, file) => {
  try {
    return fs.readFileSync(path.join(folder, file), "utf8");
  } catch {
    return "";
  }
};
const has = (folder, file) => fs.existsSync(path.join(folder, file));
const all = (commands) => commands.filter(Boolean).join(" && ");

/** How each kind of project installs what it needs and checks itself; the first that fits is used. */
const DETECTORS = [
  (folder) => {
    const manifest = read(folder, "package.json");
    if (!manifest) return null;
    const scripts = JSON.parse(manifest).scripts || {};
    const [runner, install] = [
      ["pnpm-lock.yaml", "pnpm", "pnpm install --frozen-lockfile"],
      ["yarn.lock", "yarn", "yarn install --frozen-lockfile"],
      ["package-lock.json", "npm", "npm ci"],
    ]
      .filter(([lock]) => has(folder, lock))
      .map(([, name, command]) => [name, command])[0] || ["npm", "npm install"];
    const run = (name) => scripts[name] && `${runner} run ${name}`;
    return { setup: install, check: all([run("lint"), run("typecheck") || run("type-check"), run("test")]) };
  },
  (folder) => {
    const config = read(folder, "pyproject.toml");
    if (!config && !has(folder, "ruff.toml")) return null;
    const uses = (tool) => config.includes(tool);
    const lint = uses("ruff") || has(folder, "ruff.toml") ? "ruff check ." : uses("flake8") && "flake8";
    return { setup: "", check: all([lint, uses("mypy") && "mypy .", uses("pytest") && "pytest"]) };
  },
  (folder) => has(folder, "go.mod") && { setup: "go mod download", check: "go vet ./... && go test ./..." },
  (folder) => has(folder, "Cargo.toml") && { setup: "cargo fetch", check: "cargo clippy -- -D warnings && cargo test" },
  (folder) => {
    const targets = [...read(folder, "Makefile").matchAll(/^([a-z][\w-]*):/gm)].map((match) => match[1]);
    const make = (name) => targets.includes(name) && `make ${name}`;
    return targets.length ? { setup: "", check: all([make("lint"), make("test")]) } : null;
  },
];

/**
 * Commands that would prepare a copy of this project and check it with its own linters, type checker
 * and tests. Only a suggestion: the folder's content is not trusted to choose what Kahya runs, so the
 * user decides in the project settings.
 * @returns {{ setup: string, check: string }}
 */
export function suggestProjectCommands(folder) {
  for (const detect of DETECTORS) {
    try {
      const found = detect(folder);
      if (found) return found;
    } catch {
      // A broken manifest is no reason to fail; the next kind may still fit.
    }
  }
  return { setup: "", check: "" };
}
