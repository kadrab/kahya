import assert from "node:assert/strict";
import test from "node:test";
import { readableStep } from "../public/js/steps.js";
import { parseProcesses } from "../src/runtime/process-list.js";
import { CoordinatorTurn } from "../src/services/callers.js";
import { delegationTools } from "../src/tools/delegation.js";
import { createKahya } from "./support/kahya.js";

test("the CLI of a task is not listed as a process it left running", () => {
  const out = `    1     0  900 sleep infinity
   20     0  180 setsid -w bash -c echo $$ > "/tmp/kahya-$0.pid"; exec "$@" t1 claude -p İşi yap
   21    20  180 claude -p İşi yap
   40    21   60 node server.js --name çağrı
   50     0    0 ps -eo pid=,ppid=,etimes=,args=`;
  assert.deepEqual(parseProcesses(out), [{ pid: 40, seconds: 60, command: "node server.js --name çağrı" }]);
});

test("a tool call reads like a line in a console, also when its input was cut", () => {
  assert.equal(readableStep('Bash {"command":"grep -rn \\"a\\" .","description":"Search"}'), '$ grep -rn "a" .');
  assert.equal(readableStep('Bash {"command":"cd /work && np'), "$ cd /work && np…");
  assert.equal(readableStep('Read {"file_path":"/work/task-1/src/app.js"}'), "Read src/app.js");
  assert.equal(readableStep('Other {"count":3}'), 'Other {"count":3}');
  assert.equal(readableStep("plain words"), "plain words");
});

test("a task is named after the work: by its title, else by its card, else by the request", async () => {
  const kahya = await createKahya();
  const caller = new CoordinatorTurn({});
  const dispatch = delegationTools(kahya, caller).find((tool) => tool.name === "dispatch");
  const prompt = "Somebody's request (in their own words):\nmake a design";
  const card = kahya.board.add({ workspace: "workspace-1", title: "Design for the portal", hold: true });
  const base = { workspace: "workspace-1", prompt };
  assert.equal(dispatch.run({ ...base, title: "Write the design file" }).title, "Write the design file");
  assert.equal(dispatch.run({ ...base, card: card.id }).title, "Design for the portal");
  assert.match(dispatch.run(base).title, /^Somebody's request/);
});
