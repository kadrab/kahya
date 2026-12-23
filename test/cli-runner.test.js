import assert from "node:assert/strict";
import test from "node:test";
import { claude } from "../src/engines/claude.js";
import { codex } from "../src/engines/codex.js";
import { CliRunner } from "../src/services/cli-runner.js";
import { REPORT_SCHEMA, formatReport, reportVerdict, withReportRequest } from "../src/services/prompts.js";

/** Plays the output of a CLI. */
function play(engine, events, { code = 0, stderr = [] } = {}) {
  const runtime = {
    kill() {},
    async run(account, argv, { onLine, onErrorLine }) {
      stderr.forEach(onErrorLine);
      events.forEach((event) => onLine(JSON.stringify(event)));
      return { code };
    },
  };
  return new CliRunner(runtime).run({}, engine, [], { minutes: 1, onSession() {} });
}

const answer = { type: "item.completed", item: { type: "agent_message", text: "fixed" } };
const temporary = { type: "error", message: "stream disconnected, retrying" };

test("an error the CLI recovered from does not fail the task", async () => {
  const recovered = await play(codex, [temporary, answer, { type: "turn.completed", usage: {} }]);
  assert.deepEqual([recovered.status, recovered.error], ["done", ""]);
  assert.equal((await play(codex, [answer, temporary])).status, "failed");
  assert.equal((await play(codex, [temporary, { type: "turn.completed" }], { code: 1 })).status, "failed");
});

test("a reached limit still counts when the CLI ends normally", async () => {
  const stderr = ["ERROR usage limit reached"];
  assert.equal((await play(codex, [answer, { type: "turn.completed" }], { stderr })).status, "limit");
});

test("Claude returns the report as fields and keeps its reply", async () => {
  const report = { status: "not completed", changes: "none", tests: "none ran", open_items: "a key" };
  const outcome = await play(claude, [
    { type: "assistant", message: { content: [{ type: "text", text: "I could not finish." }] } },
    { type: "result", result: JSON.stringify(report), structured_output: report },
  ]);
  assert.deepEqual([outcome.status, outcome.output], ["done", "I could not finish."]);
  const text = formatReport(outcome.structuredReport);
  assert.equal(text, "Status: not completed\nChanges: none\nTests: none ran\nOpen items: a key");
  assert.equal(reportVerdict(text), "not_completed");

  const argv = claude.run({ prompt: "x", reportSchema: REPORT_SCHEMA });
  assert.deepEqual(JSON.parse(argv[argv.indexOf("--json-schema") + 1]), REPORT_SCHEMA);
  assert.ok(!claude.coordinator.run({ prompt: "x" }, "rules").includes("--json-schema"));
});

test("only tasks with a project are told that they work in a copy", () => {
  assert.match(withReportRequest("x", { inCopy: true }), /copy of the project[\s\S]*\.env/);
  assert.doesNotMatch(withReportRequest("x", { inCopy: false }), /copy of the project/);
});
