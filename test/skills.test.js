import assert from "node:assert/strict";
import test from "node:test";
import { SkillLibrary } from "../src/services/skill-library.js";
import { tempDir } from "./support/kahya.js";

test("a workspace skill is only visible there, and skills are suggested by text", () => {
  const library = new SkillLibrary(tempDir());
  library.seed();
  library.save({ scope: "workspace-1", name: "api-rules", description: "API work", body: "x" });
  const names = (workspace) => library.forWorkspace(workspace).map((skill) => skill.name);
  assert.ok(names("workspace-1").includes("api-rules"));
  assert.ok(!names("workspace-2").includes("api-rules"));
  assert.ok(library.suggest("fix the bug in the login form", "workspace-2").includes("debugging"));
  assert.deepEqual(library.suggest("Fix the add function", "workspace-2"), ["debugging"]);
  assert.throws(() => library.save({ scope: "shared", name: "../x", description: "a" }));
  assert.throws(() => library.save({ scope: "shared", name: "x", description: " " }));
});
