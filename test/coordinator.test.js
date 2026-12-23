import assert from "node:assert/strict";
import test from "node:test";
import { MAX_STARTS_PER_REQUEST } from "../src/services/callers.js";
import { createKahya, eventually } from "./support/kahya.js";

/** A coordinator that answers every message and report by starting `starts` more tasks. */
async function eagerCoordinator(starts) {
  const refusals = [];
  const kahya = await createKahya({
    script: async ({ command }) => {
      if (command !== "coordinate") return "ok";
      for (let i = 0; i < starts; i++)
        try {
          kahya.taskService.dispatch({ workspace: "notes", prompt: "more" }, kahya.coordinator.currentTurn);
        } catch (error) {
          refusals.push(error.message);
        }
      return "sent";
    },
  });
  // Without a project there is nothing to copy, so many tasks run quickly.
  kahya.registry.addWorkspace({ name: "Notes" });
  kahya.registry.addAccount({ workspace_id: "notes", engine: "fake", name: "Writer" });
  kahya.registry.addAccount({ workspace_id: "coordinator", engine: "fake", name: "Main" });
  const idle = () => !kahya.coordinator.currentTurn && !kahya.tasks.open().length;
  const replies = () => kahya.chat.recent().filter((message) => message.role === "coordinator").length;
  return { kahya, refusals, idle, replies };
}

test("one message cannot lead to an endless chain of tasks", async () => {
  const { kahya, refusals, idle, replies } = await eagerCoordinator(1);
  kahya.coordinator.ask("go");
  await eventually(() => idle() && replies() === MAX_STARTS_PER_REQUEST + 1);
  assert.equal(kahya.tasks.list().length, MAX_STARTS_PER_REQUEST);
  assert.match(refusals[0], /ask whether to go on/);

  kahya.coordinator.ask("go on");
  await eventually(() => kahya.tasks.list().length > MAX_STARTS_PER_REQUEST);
});

test("a report on work without a known request cannot start more work", async () => {
  const { kahya, refusals, idle, replies } = await eagerCoordinator(1);
  const legacy = { source: "coordinator", clientId: null, authorizeStart() {}, recordStart() {} };
  kahya.taskService.dispatch({ workspace: "notes", prompt: "old" }, { ...legacy, canSee: () => true });
  await eventually(() => idle() && replies() === 1);
  assert.equal(kahya.tasks.list().length, 1);
  assert.equal(refusals.length, 1);
});

test("a new conversation forgets the session and keeps the messages", async () => {
  const sessions = [];
  const { kahya, idle, replies } = await eagerCoordinator(0);
  const engine = kahya.engines.get("fake");
  const { run } = engine.coordinator;
  engine.coordinator.run = (input) => {
    sessions.push(input.session);
    return run(input);
  };
  const say = async (text) => {
    const before = replies();
    kahya.coordinator.ask(text);
    assert.throws(() => kahya.coordinator.startNewConversation(), /still replying/);
    await eventually(() => idle() && replies() > before);
  };
  await say("one");
  await say("two");
  kahya.coordinator.startNewConversation();
  await say("three");
  engine.coordinator.run = run;
  assert.deepEqual(sessions, [undefined, "session-coordinator-main", undefined]);
  assert.ok(kahya.chat.recent().some((message) => message.text === "one"));
});
