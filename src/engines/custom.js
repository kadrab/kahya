import { UserError } from "../errors.js";
import { splitWords } from "../text.js";
import { authFromExitCode } from "./engine.js";

const PACKAGE = /^(@[a-z0-9._-]+\/)?[a-z0-9._-]+(@[\w.-]+)?$/i;

/** Validates a definition coming from the UI and prepares it for storage. */
export function validateCustomSpec({ package: pkg = "", login = "", status = "", run = "", tui = "" }) {
  if (pkg && !PACKAGE.test(pkg)) throw new UserError("Invalid npm package name");
  if (!run.includes("{prompt}")) throw new UserError("The run command must contain {prompt}");
  return { package: pkg, login, status, run, tui };
}

/**
 * A CLI defined in the UI. The template is split on spaces; {prompt} stays a single argument.
 * @returns {import("./engine.js").Engine}
 */
export function customEngine(id, name, spec) {
  const template = splitWords(spec.run);
  const status = splitWords(spec.status);
  const fill = (word, { prompt, model }) =>
    word.replaceAll("{model}", model || "").replaceAll("{prompt}", () => prompt);
  return {
    id,
    name,
    login: splitWords(spec.login),
    tui: splitWords(spec.tui || spec.login),
    skillsDir: ".agents/skills",
    run: (input) => template.filter((word) => word !== "{model}" || input.model).map((word) => fill(word, input)),
    parse: (line) => [{ kind: "text", text: line + "\n", continues: true }],
    ...(status.length && { auth: { command: status, parse: authFromExitCode } }),
    ...(spec.package && {
      install: ["npm", "install", "-g", "--prefix", "/home/node/.local", "--no-fund", "--no-audit", spec.package],
    }),
  };
}
