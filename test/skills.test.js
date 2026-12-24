import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { SkillLibrary } from "../src/services/skill-library.js";
import { SkillSelector } from "../src/services/skill-selector.js";
import { createKahya, finished, tempDir } from "./support/kahya.js";

function seededLibrary() {
  const root = tempDir();
  const library = new SkillLibrary(root);
  library.seed();
  return { root, library, selector: new SkillSelector(library) };
}

test("a workspace skill is only visible there", () => {
  const { library } = seededLibrary();
  library.save({ scope: "workspace-1", name: "api-rules", description: "API work", body: "x" });
  const names = (workspace) => library.forWorkspace(workspace).map((skill) => skill.name);
  assert.ok(names("workspace-1").includes("api-rules"));
  assert.ok(!names("workspace-2").includes("api-rules"));
  assert.throws(() => library.save({ scope: "shared", name: "../x", description: "a" }));
  assert.throws(() => library.save({ scope: "shared", name: "x", description: " " }));
});

test("skills are chosen from the request, in English and in Turkish, without being named", () => {
  const { selector } = seededLibrary();
  const select = (prompt, kind = "") => selector.select({ workspaceId: "workspace-2", prompt, kind });
  assert.ok(select("fix the bug in the login form").includes("debugging"));
  assert.ok(select("Giriş formundaki hatayı düzelt").includes("debugging"));
  assert.ok(select("Veritabanı şemasına yeni bir tablo ekle").includes("database-changes"));
  assert.deepEqual(select("zzz qqq"), []);
});

test("every coding task gets the architecture and static analysis skills; other kinds do not", () => {
  const { selector } = seededLibrary();
  const select = (kind, wanted) => selector.select({ workspaceId: "workspace-1", prompt: "zzz", kind, wanted });
  assert.deepEqual(select("code"), ["software-architecture", "static-analysis"]);
  assert.deepEqual(select("research"), []);
  assert.deepEqual(select("code", ["debugging", "no-such-skill"]), [
    "debugging",
    "software-architecture",
    "static-analysis",
  ]);
});

test("editing a skill keeps what the automatic choice needs, and new defaults never overwrite a file", () => {
  const { root, library } = seededLibrary();
  const find = () => library.forWorkspace("x").find((skill) => skill.name === "software-architecture");
  library.save({ scope: "shared", name: "software-architecture", description: "Mine", body: "my rules" });
  assert.deepEqual([find().auto, find().description], ["code", "Mine"]);
  fs.rmSync(path.join(root, "shared", "debugging"), { recursive: true });
  library.seed();
  assert.match(find().text, /my rules/);
  assert.ok(!fs.existsSync(path.join(root, "shared", "debugging")), "a removed default does not come back");
});

test("a task in a project is sent with the coding skills and tells the agent to read them", async () => {
  const kahya = await createKahya();
  const { id, skills } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "fix the crash on start" });
  assert.deepEqual(skills, ["software-architecture", "static-analysis", "debugging"]);
  await finished(kahya, id);
  assert.match(kahya.runtime.calls.at(-1).prompt, /skills are installed for this task: software-architecture/);
});
