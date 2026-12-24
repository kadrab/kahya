import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { userCaller } from "../src/services/callers.js";
import { clientTools } from "../src/tools/index.js";
import { createKahya, finished } from "./support/kahya.js";

const FINDINGS = "# Vector stores\n**Short answer.** Use SQLite.\n## Sources\n1. sqlite.org";
const answer = `${FINDINGS}\n<REPORT>\nTitle: Vector store comparison\nStatus: completed\nChanges: Use SQLite.\n</REPORT>`;

test("the research agent works alone in an empty folder and its answer is the result", async () => {
  let workFolder;
  const kahya = await createKahya({
    script: async ({ folder }) => {
      workFolder = folder;
      return answer;
    },
  });
  const sent = kahya.taskService.dispatch({
    workspace: "workspace-1",
    prompt: "Which vector store should we use?",
    profile: "research",
  });
  assert.deepEqual([sent.profile, sent.project_id, sent.skills], ["research", null, []]);
  const task = await finished(kahya, sent.id);
  assert.deepEqual([task.status, task.changed, task.title], ["done", 0, "Vector store comparison"]);
  assert.deepEqual(fs.readdirSync(workFolder), []);
  const { prompt } = kahya.runtime.calls.at(-1);
  assert.match(prompt, /^You are a research agent\.[\s\S]*The request:\nWhich vector store should we use\?/);
  assert.match(prompt, /Never invent a source/);

  const tools = clientTools(kahya, userCaller, { maxWaitSeconds: 1 });
  const result = await tools.find((tool) => tool.name === "get_task").run({ task_id: sent.id });
  assert.ok(result.answer.startsWith(FINDINGS));
  assert.equal(result.profile, "research");
});

test("research can be pointed at a project, and an unknown profile is refused", async () => {
  const kahya = await createKahya();
  const send = (extra) => kahya.taskService.dispatch({ workspace: "workspace-1", prompt: "study this", ...extra });
  assert.ok(send({ profile: "research", project: "api" }).project_id);
  assert.throws(() => send({ profile: "wizard" }), /no agent profile "wizard"/);
  assert.equal(kahya.tasks.list().length, 1);
});
