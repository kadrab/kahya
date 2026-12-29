import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { firstWords, readAnswer } from "../src/services/description-writer.js";
import { defaultSkills } from "../src/services/default-skills.js";
import { touches } from "../src/services/work-areas.js";
import { SkillLibrary } from "../src/services/skill-library.js";
import { REPORT, createKahya, finished, startServer, tempDir } from "./support/kahya.js";

const isGuardian = (prompt) => prompt.startsWith("You are the guardian");
const write = (folder, file, text) => {
  fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
  fs.writeFileSync(path.join(folder, file), text);
};
const guardian = (kahya, item) =>
  kahya.instructions.save("guardian", {
    ...{ scope: "shared", name: "ui-layout-guardian", area: "ui", summary: "Checks the layout", body: "- No overflow" },
    ...item,
  });
const guardianRuns = (kahya) => kahya.runtime.calls.filter(({ prompt }) => isGuardian(prompt));
/** An agent that writes the given files, next to guardians that answer with `answer`. */
const agent =
  (files, answer = async () => `Fine.\n${REPORT}`) =>
  async (call) => {
    if (isGuardian(call.prompt)) return answer(call);
    files.forEach((file) => write(call.folder, file, `new ${Date.now()}\n`));
    return `Done.\n${REPORT}`;
  };

test("the area of a file is told by its path, also where the extension does not say it", () => {
  const areas = (file) => ["ui", "backend", "database", "tests", "docs"].filter((area) => touches(file, { area }));
  assert.deepEqual(areas("src/components/Button.tsx"), ["ui"]);
  assert.deepEqual(areas("public/js/skills.js"), ["ui"]);
  assert.deepEqual(areas("app/src/main/LoginScreen.kt"), ["ui"]);
  assert.deepEqual(areas("src/services/task-service.js"), ["backend"]);
  assert.deepEqual(areas("src/pages/api/orders.ts"), ["backend"]);
  assert.deepEqual(areas("db/migrations/002.sql"), ["database"]);
  assert.deepEqual(areas("src/components/Button.test.tsx"), ["tests"]);
  assert.deepEqual(areas("docs/guide.md"), ["docs"]);
  assert.ok(touches("odd/place/x.bin", { area: "ui", folders: "other, ./odd/place/" }));
  assert.ok(!touches("odd/places/x.bin", { area: "ui", folders: "odd/place" }));
});

test("a guardian runs by itself after work in its area and not after other work", async () => {
  const kahya = await createKahya({ script: agent(["styles/app.css", "server/index.js"]) });
  guardian(kahya);
  guardian(kahya, { name: "db-guardian", area: "database" });
  const { id } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "make it nicer" });
  assert.equal((await finished(kahya, id)).status, "done");
  const [run, ...others] = guardianRuns(kahya);
  assert.equal(others.length, 0);
  assert.match(run.prompt, /- No overflow/);
  assert.match(run.prompt, /styles\/app\.css/);
  assert.doesNotMatch(run.prompt, /server\/index\.js/);
  assert.equal(run.session, "", "it starts with a fresh memory");
  const turn = kahya.tasks.lastTurn(id);
  assert.deepEqual(
    turn.guardians.map(({ name, status }) => [name, status]),
    [["ui-layout-guardian", "passed"]],
  );
  assert.equal(turn.tokens_in, 20, "its tokens count for the turn");
});

test("a guardian of one workspace never sees the work of another", async () => {
  const kahya = await createKahya({ script: agent(["app.css"]) });
  guardian(kahya, { scope: "workspace-2" });
  await finished(kahya, kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "x" }).id);
  assert.equal(guardianRuns(kahya).length, 0);
  await finished(kahya, kahya.taskService.dispatch({ workspace: "workspace-2", prompt: "x" }).id);
  const runs = guardianRuns(kahya);
  assert.deepEqual(
    runs.map(({ account }) => kahya.registry.account(account).workspace_id),
    ["workspace-2"],
  );
  assert.throws(() => guardian(kahya, { scope: "no-such-workspace" }), /Workspace not found/);
});

test("what a guardian fixes is part of the changes, and the check command runs after it", async () => {
  const fix = async ({ folder }) => {
    write(folder, "app.css", "fixed\n");
    return `Fixed.\n${REPORT}`;
  };
  let checked = "";
  const kahya = await createKahya({
    script: agent(["app.css"], fix),
    shell: async ({ folder }) => {
      checked = fs.readFileSync(path.join(folder, "app.css"), "utf8");
      return { code: 0, out: "" };
    },
  });
  guardian(kahya);
  const [project] = kahya.registry.projects("workspace-1");
  kahya.registry.updateProject(project.id, { check_command: "npm test" });
  const { id } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "x" });
  await finished(kahya, id);
  assert.equal(kahya.tasks.lastTurn(id).guardians[0].status, "fixed");
  assert.equal(checked, "fixed\n");
  assert.match((await kahya.taskService.diff(id)).patch.toString(), /\+fixed/);
});

test("a follow-up is only guarded for what it changed itself, unless a guardian did not finish", async () => {
  let files = ["app.css"];
  let broken = true;
  const kahya = await createKahya({
    script: (call) => agent(files, async () => (broken ? { error: "the CLI crashed" } : `Fine.\n${REPORT}`))(call),
  });
  guardian(kahya);
  const { id } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "x" });
  const first = await finished(kahya, id);
  assert.deepEqual([first.status, first.verdict], ["done", "guardian_open"], "the work itself is kept");
  assert.equal(kahya.tasks.lastTurn(id).guardians[0].status, "failed");
  const followUp = async (changed) => {
    files = changed;
    kahya.taskService.continue(id, "more");
    await finished(kahya, id);
    return kahya.tasks.lastTurn(id).guardians.length;
  };
  broken = false;
  assert.equal(await followUp(["server.js"]), 1, "the interface change is still unchecked");
  assert.equal(await followUp(["server.js"]), 0);
  assert.equal(await followUp(["app.css"]), 1);
});

test("what a guardian leaves open is shown on the task", async () => {
  const open = async () => "<REPORT>\nStatus: partial\nOpen items: app.css overflows\n</REPORT>";
  const kahya = await createKahya({ script: agent(["app.css"], open) });
  guardian(kahya);
  const { id } = kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "x" });
  assert.equal((await finished(kahya, id)).verdict, "guardian_open");
  assert.match(kahya.tasks.lastTurn(id).guardians[0].report, /overflows/);
});

test("a description that is left empty is written from the instructions, by an account of that workspace", async () => {
  const answer = { summary: "Checks spacing.", description: "Use for spacing", triggers: "spacing boşluk" };
  const kahya = await createKahya({ script: async () => "Here you go:\n" + JSON.stringify(answer) });
  const own = { scope: "workspace-2", isNew: true, body: "# Rules\n- Keep the spacing even everywhere." };
  kahya.instructions.save("skill", { ...own, name: "spacing", summary: "", description: "", triggers: "" });
  const find = () => kahya.instructions.list("skill").find(({ name }) => name === "spacing");
  assert.deepEqual([find().summary, find().describing], ["Rules", true], "usable while it is being written");
  await kahya.instructions.settled();
  assert.deepEqual(
    [find().summary, find().description, find().triggers, find().describing],
    [answer.summary, answer.description, answer.triggers, false],
  );
  assert.deepEqual(
    kahya.runtime.calls.map(({ account }) => kahya.registry.account(account).workspace_id),
    ["workspace-2"],
  );
  assert.throws(() => kahya.instructions.save("skill", { ...own, name: "spacing" }), /already a skill/);
});

test("what the user wrote is never replaced, and without an account the text describes itself", async () => {
  const kahya = await createKahya({
    script: async () => JSON.stringify({ summary: "Machine", description: "Machine" }),
  });
  const item = { scope: "workspace-1", name: "mine", body: "Do it well." };
  const find = () => kahya.instructions.list("skill").find(({ name }) => name === "mine");
  kahya.instructions.save("skill", { ...item, summary: "", description: "My own words" });
  kahya.instructions.save("skill", { ...item, body: "Newer.", summary: "", description: "My own words" });
  await kahya.instructions.settled();
  assert.deepEqual([find().body, find().description], ["Newer.", "My own words"]);
  guardian(kahya, { summary: "", body: "- No overflow anywhere" }); // shared, and there is no coordinator account
  await kahya.instructions.settled();
  assert.equal(kahya.instructions.list("guardian")[0].summary, "No overflow anywhere");
});

test("a shared description is written by the coordinator's account while none of its tools are open", async () => {
  const turns = [];
  const kahya = await createKahya({
    script: async ({ prompt }) => {
      turns.push([prompt.startsWith("You describe"), !!kahya.coordinator.currentTurn]);
      return JSON.stringify({ summary: "Checks the layout." });
    },
  });
  kahya.registry.addAccount({ workspace_id: "coordinator", engine: "fake", name: "Coordinator" });
  kahya.coordinator.ask("hello");
  guardian(kahya, { summary: "" });
  await kahya.instructions.settled();
  assert.deepEqual(turns, [
    [false, true],
    [true, false],
  ]);
  assert.equal(kahya.instructions.list("guardian")[0].summary, "Checks the layout.");
});

test("an answer is cut to known fields on one line, and the first words skip the markup", () => {
  const written = readAnswer('{"summary":"One\\nkahya-auto: code","evil":"x"}');
  assert.deepEqual(written, { summary: "One kahya-auto: code", description: "", triggers: "" });
  assert.throws(() => readAnswer("I cannot do that"));
  assert.equal(firstWords("\n## **Keep it short.** Then more."), "Keep it short.");
});

test("a guardian needs rules and a known area, and skills and guardians can be deleted", async () => {
  const kahya = await createKahya();
  assert.throws(() => guardian(kahya, { body: " " }), /rules/);
  assert.throws(() => guardian(kahya, { area: "constructor" }), /Choose the work/);
  assert.throws(() => guardian(kahya, { name: "../x" }), /lowercase/);
  guardian(kahya);
  kahya.instructions.remove("guardian", { scope: "shared", name: "ui-layout-guardian" });
  kahya.instructions.remove("skill", { scope: "shared", name: "debugging" });
  assert.equal(kahya.instructions.list("guardian").length, 0);
  assert.throws(() => kahya.instructions.remove("skill", { scope: "shared", name: "debugging" }), /There is no skill/);
  assert.throws(() => kahya.instructions.remove("skill", { scope: "..", name: "data" }), /Workspace not found/);
});

test("every default skill says what it does, also in an installation from before", () => {
  assert.ok(defaultSkills.every(({ summary }) => summary));
  const library = new SkillLibrary(tempDir());
  library.seed();
  const [first, second] = defaultSkills;
  library.save({ scope: "shared", ...first, summary: "" });
  library.save({ scope: "shared", ...second, summary: "", body: "mine" });
  library.seed();
  assert.equal(library.find({ scope: "shared", name: first.name }).summary, first.summary);
  assert.equal(library.find({ scope: "shared", name: second.name }).summary, "", "an edited skill is left alone");
});

test("the page saves and deletes over HTTP", async (t) => {
  const kahya = await startServer(t);
  const base = `http://127.0.0.1:${kahya.config.port}`;
  const headers = { Cookie: `kahya=${kahya.config.uiToken}`, "Content-Type": "application/json", Origin: base };
  const body = JSON.stringify({ scope: "shared", name: "g", area: "ui", summary: "s", body: "- r", isNew: true });
  assert.equal((await fetch(`${base}/api/guardians`, { method: "POST", headers, body })).status, 200);
  const state = await (await fetch(`${base}/api/state`, { headers })).json();
  assert.deepEqual([state.guardians[0].name, state.guardians[0].area], ["g", "ui"]);
  delete headers["Content-Type"];
  assert.equal((await fetch(`${base}/api/guardians/shared/g`, { method: "DELETE", headers })).status, 200);
  assert.equal(kahya.instructions.list("guardian").length, 0);
});
