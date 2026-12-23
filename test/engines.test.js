import assert from "node:assert/strict";
import test from "node:test";
import { customEngine, validateCustomSpec } from "../src/engines/custom.js";
import { builtinEngines } from "../src/engines/index.js";
import { isLimitError, permanentLimit } from "../src/engines/limits.js";
import { parseRule } from "../src/runtime/egress/policy.mjs";
import { extractReport } from "../src/services/prompts.js";

const engine = (id) => builtinEngines.find((e) => e.id === id);
const parse = (id, event) => engine(id).parse(JSON.stringify(event));

for (const adapter of builtinEngines) {
  test(`${adapter.id} follows the adapter contract`, () => {
    for (const command of [adapter.login, adapter.tui]) assert.ok(command.length);
    assert.ok(adapter.skillsDir);
    assert.ok(adapter.name);
    assert.ok(adapter.hosts.length && adapter.hosts.every(parseRule), "hosts must be valid network rules");
    const prompt = "two words; rm -rf $(x)";
    const argv = adapter.run({ prompt, model: "m1", session: "s1" });
    assert.ok(argv.includes(prompt), "the prompt must be a single argument");
    assert.ok(argv.includes("m1") && argv.includes("s1"));
    assert.ok(argv.every((part) => typeof part === "string"));
    assert.deepEqual(
      adapter.parse(""),
      adapter.parse("").filter((event) => event.text !== undefined),
    );
    assert.doesNotThrow(() => adapter.parse('{"type":"unknown"}'));
  });

  if (adapter.client)
    test(`${adapter.id} connection files carry the address, token and instructions`, () => {
      const files = adapter.client.files({ url: "http://127.0.0.1:1/mcp", token: "TOKEN" }, "INSTRUCTIONS");
      const all = files.map((file) => file.content).join("\n");
      for (const part of ["http://127.0.0.1:1/mcp", "Bearer TOKEN", "INSTRUCTIONS"])
        assert.ok(all.includes(part), part);
      assert.ok(files.every((file) => !file.path.startsWith("/") && !file.path.includes("..")));
    });
}

test("Claude output and errors are parsed", () => {
  const usage = { input_tokens: 1, cache_read_input_tokens: 2, output_tokens: 3 };
  assert.deepEqual(parse("claude", { type: "result", result: "ok", session_id: "s", usage }), [
    { kind: "session", text: "s" },
    { kind: "usage", in: 3, out: 3 },
    { kind: "completed" },
    { kind: "final", text: "ok" },
  ]);
  assert.ok(parse("claude", { type: "result", is_error: true, result: "x" }).some((e) => e.kind === "error"));
  const content = [
    { type: "text", text: "a" },
    { type: "tool_use", name: "Bash", input: { command: "ls" } },
  ];
  assert.deepEqual(
    parse("claude", { type: "assistant", message: { content } }).map((e) => e.kind),
    ["text", "tool"],
  );
});

test("Codex and OpenCode output is parsed", () => {
  const item = { type: "agent_message", text: "ok" };
  assert.deepEqual(parse("codex", { type: "item.completed", item }), [{ kind: "text", text: "ok" }]);
  assert.deepEqual(parse("codex", { type: "turn.failed", error: { message: "x" } }), [{ kind: "error", text: "x" }]);
  const part = { tokens: { input: 5, output: 1, cache: { read: 2 } } };
  assert.deepEqual(parse("opencode", { type: "step_finish", part }), [{ kind: "usage", in: 7, out: 1 }]);
});

test("quota replies become percentages", () => {
  const primary = { usedPercent: 40, windowDurationMins: 300, resetsAt: 10 };
  const out = JSON.stringify({ id: 2, result: { rateLimits: { primary } } });
  assert.deepEqual(engine("codex").quota.parse({ out }).rows, [{ label: "5 hours", percent: 40, resets: 10_000 }]);
  assert.deepEqual(engine("claude").quota.parse({ out: "broken" }).rows, []);
});

test("DeepSeek lists only its own models and requires one", () => {
  const deepseek = engine("deepseek");
  assert.deepEqual(deepseek.modelList.parse("a/gpt\ndeepseek/v4\n"), ["deepseek/v4"]);
  assert.equal(deepseek.requiresModel, true);
});

test("a custom CLI template does not split the prompt", () => {
  const spec = validateCustomSpec({ run: "x -m {model} ask {prompt}" });
  const custom = customEngine("x", "X", spec);
  assert.deepEqual(custom.run({ prompt: "two words; rm", model: "m" }), ["x", "-m", "m", "ask", "two words; rm"]);
  assert.throws(() => validateCustomSpec({ run: "x" }), /prompt/);
  assert.throws(() => validateCustomSpec({ run: "{prompt}", package: "a; rm" }), /package/);
});

test("limit errors are recognised", () => {
  assert.match(permanentLimit('level=ERROR error.error="Free usage limit reached. x"'), /Free usage/);
  assert.equal(permanentLimit("error: file not found"), "");
  assert.ok(isLimitError("You've hit your session limit"));
});

test("the last report block is used; none is invented for unfinished work", () => {
  assert.equal(extractReport("a<REPORT>1</REPORT>b<REPORT>\n2\n</REPORT>", true), "2");
  assert.equal(extractReport("plain text", true), "plain text");
  assert.equal(extractReport("half", false), "");
});
