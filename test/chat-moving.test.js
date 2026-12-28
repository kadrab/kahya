import assert from "node:assert/strict";
import test from "node:test";
import { CoordinatorTurn } from "../src/services/callers.js";
import { createKahya, eventually, finished } from "./support/kahya.js";
import { followedChat, people, written } from "./support/telegram.js";

/** A Kahya whose coordinator only talks, and a way to wait for its reply. */
async function talking(t, reply = async () => "hello") {
  const kahya = await createKahya({ script: reply });
  t.after(() => kahya.stop());
  kahya.registry.addAccount({ workspace_id: "coordinator", engine: "fake", name: "Main" });
  const idle = () => !kahya.coordinator.currentTurn;
  const calls = () => kahya.runtime.calls.filter((call) => call.command === "coordinate");
  const say = async (input) => {
    const before = calls().length;
    const sent = kahya.chats.send(input);
    await eventually(() => idle() && calls().length > before);
    return sent.thread;
  };
  const project = (area) => kahya.registry.projects(area)[0].id;
  return { kahya, say, calls, project, idle };
}

test("a chat that led to nothing moves to any project, and its memory stays behind", async (t) => {
  const { kahya, say, project } = await talking(t);
  const { chats, threads, coordinator, registry } = kahya;
  const { run } = kahya.engines.get("fake").coordinator;
  const sessions = [];
  kahya.engines.get("fake").coordinator.run = (input) => (sessions.push(input.session), run(input));
  t.after(() => (kahya.engines.get("fake").coordinator.run = run));

  const id = await say({ text: "Hello" });
  chats.move(id, { workspace: "workspace-1", project: project("workspace-1") });
  assert.deepEqual([threads.get(id).workspace_id, threads.get(id).project_id], ["workspace-1", project("workspace-1")]);
  await say({ thread: id, text: "Go on" });
  chats.move(id, { workspace: "workspace-2" });
  assert.deepEqual([threads.get(id).workspace_id, threads.get(id).project_id], ["workspace-2", null]);
  assert.match(chats.view(id).messages.at(-1).text, /Moved to Workspace 2/);
  await say({ thread: id, text: "And on" });
  const kept = "session-coordinator-main";
  assert.deepEqual(sessions, [undefined, kept, undefined], "what was seen in a workspace is not taken to the next");
  assert.equal(coordinator.currentTurn, null);

  assert.throws(() => chats.move(id, { workspace: "workspace-2", project: project("workspace-1") }), /no project/);
  const theirs = kahya.pins.addFolder({ workspace_id: "workspace-1", name: "Theirs" });
  assert.throws(() => chats.move(id, { workspace: "workspace-2", folder_id: theirs.id }), /another workspace/);
  assert.throws(() => chats.move(id, { workspace: "coordinator" }), /not found/);
  assert.ok(registry.workspace("workspace-2"));
});

test("a chat with work stays in its workspace, in the service and in the database", async () => {
  const kahya = await createKahya();
  const { chats, threads, db, board, registry } = kahya;
  const { thread, task } = chats.send({ text: "Fix it", workspace: "workspace-1", who: "default" });
  await finished(kahya, task);
  assert.throws(() => chats.move(thread, { workspace: "workspace-2" }), /has work in another workspace/);
  assert.throws(
    () => db.run("UPDATE threads SET workspace_id='workspace-2', project_id=NULL WHERE id=?", thread),
    /stays in its workspace/,
  );
  const [project] = registry.projects("workspace-1");
  chats.move(thread, { workspace: "workspace-1", project: project.id });
  assert.equal(threads.get(thread).project_id, project.id);

  // A card is work too: the decision on it goes back to the chat.
  const other = threads.create({ kind: "coordinator", title: "Asks" });
  board.add({ workspace: "workspace-1", title: "A card" }, new CoordinatorTurn({ threadId: other.id }));
  assert.throws(() => chats.move(other.id, { workspace: "workspace-2" }), /has work in another workspace/);
});

test("an archived chat can be read, restored and deleted; its task outlives it", async (t) => {
  const { kahya, say } = await talking(t);
  const { chats, threads, taskService, db } = kahya;
  const id = await say({ text: "Hello" });
  threads.archive(id);
  assert.deepEqual([threads.list().length, threads.archived().map((chat) => chat.id)], [0, [id]]);
  assert.throws(() => chats.send({ thread: id, text: "more" }), /archived/);
  threads.restore(id);
  assert.deepEqual([threads.list().length, threads.archived().length], [1, 0]);
  chats.remove(id);
  assert.throws(() => threads.get(id), /not found/);
  assert.equal(db.get("SELECT count(*) n FROM chat").n, 0);
  assert.equal(db.get("SELECT count(*) n FROM settings WHERE key LIKE 'coord-session:%'").n, 0);

  const sent = chats.send({ text: "Fix it", workspace: "workspace-1", who: "default" });
  assert.throws(() => chats.remove(sent.thread), /still running/);
  await finished(kahya, sent.task);
  db.run("UPDATE tasks SET changed=1 WHERE id=?", sent.task);
  assert.throws(() => chats.remove(sent.thread), /wait for your approval/);
  taskService.dismiss(sent.task);
  chats.remove(sent.thread);
  assert.equal(taskService.get(sent.task).thread_id, null);
  taskService.continue(sent.task, "go on");
  await finished(kahya, sent.task);
  assert.ok(taskService.get(sent.task).thread_id, "a task that goes on gets a chat again");
});

test("the user chooses who replies and who works, and that outranks the coordinator", async (t) => {
  const models = [];
  const { kahya, say } = await talking(t);
  const { chats, threads, taskService, tasks, registry } = kahya;
  const fake = kahya.engines.get("fake").coordinator;
  const { run } = fake;
  fake.run = (input) => (models.push(input.model), run(input));
  t.after(() => (fake.run = run));

  const id = await say({ text: "Hello", workspace: "workspace-1", model: "opus" });
  threads.choose(id, { model: "" });
  await say({ thread: id, text: "Again" });
  assert.deepEqual(models, ["opus", ""]);

  const second = registry.addAccount({ workspace_id: "workspace-1", engine: "fake", name: "Second" }).id;
  assert.throws(() => threads.choose(id, { work_account: "workspace-2-agent" }), /does not belong/);
  assert.throws(() => threads.choose(id, { model: "--dangerous" }), /not a model name/);
  threads.choose(id, { work_account: second, work_model: "haiku" });
  const { work, brief } = threads.conversation(`thread:${id}`);
  assert.match(brief, /The user chose who works in this chat: account "/);
  const turn = new CoordinatorTurn({ onlyWorkspace: "workspace-1", requestId: null, threadId: id, work });
  const task = taskService.dispatch(
    { workspace: "workspace-1", account: "workspace-1-agent", model: "opus", prompt: "x" },
    turn,
  );
  assert.deepEqual([task.account_id, tasks.lastTurn(task.id).model], [second, "haiku"]);
  await finished(kahya, task.id);
  taskService.setModel(task.id, "sonnet");
  taskService.continue(task.id, "more");
  assert.equal(tasks.lastTurn(task.id).model, "sonnet");
  await finished(kahya, task.id);
  taskService.setModel(task.id, "");
  registry.updateAccount(second, { model: "account-model" });
  taskService.continue(task.id, "more");
  assert.equal(tasks.lastTurn(task.id).model, "account-model");
  await finished(kahya, task.id);

  await kahya.accountRemoval.remove(second);
  assert.equal(threads.get(id).work_account_id, null);
  chats.move(id, { workspace: "workspace-1" });
});

test("the coordinator gets the workspaces its reply may use with the message", async (t) => {
  const { say, calls } = await talking(t);
  await say({ text: "Hello" });
  await say({ text: "Hello", workspace: "workspace-1" });
  const listed = calls().map(({ prompt }) => JSON.parse(prompt.split("[WORKSPACES]\n")[1].split("\n")[0]));
  assert.deepEqual(
    listed.map((areas) => areas.map((area) => area.id)),
    [["workspace-1", "workspace-2"], ["workspace-1"]],
  );
  assert.match(calls()[1].prompt, /\n\n\[USER\]\nHello$/);
});

test("a followed chat for one project starts work there and in no other project", async (t) => {
  const refused = [];
  const { kahya, telegramApi, id, idle, refusal } = await followedChat(t, {
    settings: { default_level: "command" },
    coordinate: async ({ prompt, tools }) => {
      if (prompt.includes("[SYSTEM]")) return "done";
      refused.push(await refusal(() => tools.dispatch({ workspace: "workspace-1", project: "second", prompt: "x" })));
      await tools.dispatch({ workspace: "workspace-1", prompt: "x" });
      return "sent";
    },
  });
  const { registry, telegramChannels, threads, folders, tasks, db } = kahya;
  const [api] = registry.projects("workspace-1");
  const { default: fs } = await import("node:fs");
  fs.cpSync(folders.api, `${kahya.home}/second`, { recursive: true });
  registry.addProject({ workspace_id: "workspace-1", path: `${kahya.home}/second` });
  const [theirs] = registry.projects("workspace-2");
  assert.throws(() => telegramChannels.update(id, { project_id: theirs.id }), /belongs to another workspace/);
  assert.throws(
    () => db.run("UPDATE telegram_channels SET project_id=? WHERE id=?", theirs.id, id),
    /works for a project of its workspace/,
  );
  telegramChannels.update(id, { project_id: api.id });
  assert.equal(threads.ofChannel(id).project_id, api.id, "the menu shows it under the project");

  telegramApi.push(written(people.ayse, "please fix"));
  await eventually(() => idle() && refused.length === 1 && tasks.list().length === 1);
  assert.match(refused[0], /works for one project/);
  assert.equal(tasks.list()[0].project_id, api.id);
  assert.throws(() => kahya.chats.move(threads.ofChannel(id).id, { workspace: "workspace-2" }), /cannot move/);
  await eventually(() => idle() && !kahya.tasks.live().length);
});

test("what ended is news until it was seen, for every window alike", async () => {
  const kahya = await createKahya();
  const { notifications, taskService } = kahya;
  await new Promise((resolve) => setTimeout(resolve, 5));
  const task = taskService.dispatch({ workspace: "workspace-1", prompt: "x" });
  await finished(kahya, task.id);
  assert.equal(notifications.unread(), 1);
  const [news] = notifications.list();
  assert.deepEqual([news.id, news.unread], [task.id, true]);
  notifications.markSeen(news.updated_at);
  assert.deepEqual([notifications.unread(), notifications.list()[0].unread], [0, false]);
});
