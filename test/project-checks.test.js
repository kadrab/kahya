import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { suggestProjectCommands } from "../src/runtime/project-checks.js";
import { createKahya, tempDir } from "./support/kahya.js";

function project(files) {
  const folder = tempDir();
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), content);
  return folder;
}

test("the checks of a project are found in its own files", () => {
  const scripts = { lint: "eslint .", typecheck: "tsc --noEmit", test: "node --test", build: "x" };
  const node = project({ "package.json": JSON.stringify({ scripts }), "pnpm-lock.yaml": "" });
  assert.deepEqual(suggestProjectCommands(node), {
    setup: "pnpm install --frozen-lockfile",
    check: "pnpm run lint && pnpm run typecheck && pnpm run test",
  });
  const python = project({ "pyproject.toml": "[tool.ruff]\n[tool.mypy]\n[tool.pytest.ini_options]\n" });
  assert.equal(suggestProjectCommands(python).check, "ruff check . && mypy . && pytest");
  assert.equal(suggestProjectCommands(project({ "go.mod": "module x" })).check, "go vet ./... && go test ./...");
  const make = project({ Makefile: "build:\n\tcc\nlint:\n\tshellcheck *.sh\n" });
  assert.deepEqual(suggestProjectCommands(make), { setup: "", check: "make lint" });
});

test("a project that says nothing, or says it badly, gets no suggestion", () => {
  assert.deepEqual(suggestProjectCommands(project({})), { setup: "", check: "" });
  assert.deepEqual(suggestProjectCommands(project({ "package.json": "{ not json" })), { setup: "", check: "" });
});

test("a suggestion is never applied on its own: the project's commands stay as the user set them", async () => {
  const kahya = await createKahya();
  const [api] = kahya.registry.projects("workspace-1");
  fs.writeFileSync(path.join(api.path, "package.json"), JSON.stringify({ scripts: { lint: "eslint ." } }));
  assert.equal(kahya.registry.suggestedCommands(api.id).check, "npm run lint");
  assert.equal(kahya.registry.project(api.id).check_command, "");
});
