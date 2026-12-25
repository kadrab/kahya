import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import Sqlite from "better-sqlite3";
import { ClientCaller, CoordinatorTurn } from "../src/services/callers.js";
import { Database } from "../src/store/database.js";
import { migrations } from "../src/store/migrations.js";
import { coordinatorTools } from "../src/tools/index.js";
import { REPORT, createKahya, eventually, finished, tempDir } from "./support/kahya.js";

const edit = async ({ folder }) => {
  fs.appendFileSync(path.join(folder, "a.txt"), "agent\n");
  return `Done.\n${REPORT}`;
};

/** A Kahya with a coordinator that is played by `coordinate`, which gets the prompt and the tools of each reply. */
async function withCoordinator(t, coordinate) {
  const prompts = [];
  const kahya = await createKahya({
    script: async ({ command, prompt }) => {
      if (command !== "coordinate") return `Done.\n${REPORT}`;
      prompts.push(prompt);
      const turn = kahya.coordinator.currentTurn;
      const tools = Object.fromEntries(coordinatorTools(kahya, turn).map((tool) => [tool.name, tool.run]));
      return coordinate({ prompt, tools, turn, reply: prompts.length });
    },
  });
  t.after(() => kahya.stop());
  kahya.registry.addAccount({ workspace_id: "coordinator", engine: "fake", name: "Main" });
  const idle = () => !kahya.coordinator.currentTurn && !kahya.tasks.open().length && !kahya.tasks.live().length;
  const refusal = async (action) => {
    try {
      await action();
    } catch (error) {
      return error.message;
    }
    return "";
  };
  return { kahya, prompts, idle, refusal };
}

test("a chat takes the workspace of its first task and nothing in it reaches another one", async (t) => {
  const refused = [];
  const seen = [];
  const { kahya, prompts, idle, refusal } = await withCoordinator(t, async ({ prompt, tools, reply }) => {
    if (prompt.includes("[SYSTEM]")) return "reported";
    const visible = (await tools.list_workspaces({})).map((workspace) => workspace.id);
    seen.push(visible);
    if (reply === 1) await tools.dispatch({ workspace: "workspace-1", prompt: "fix it" });
    const elsewhere = visible[0] === "workspace-2" ? "workspace-1" : "workspace-2";
    refused.push(await refusal(() => tools.dispatch({ workspace: elsewhere, prompt: "and this" })));
    return "sent";
  });
  const { chats, threads, db, tasks } = kahya;
  const sessions = [];
  const { coordinator } = kahya.engines.get("fake");
  const { run } = coordinator;
  coordinator.run = (input) => {
    sessions.push(input.session);
    return run(input);
  };
  t.after(() => (coordinator.run = run));
  const { thread } = chats.send({ text: "Fix the login in the api" });
  await eventually(() => idle() && prompts.length === 2);
  assert.equal(threads.get(thread).workspace_id, "workspace-1");
  assert.deepEqual(
    tasks.list().map((task) => [task.workspace_id, task.thread_id]),
    [["workspace-1", thread]],
  );
  assert.match(prompts[0], /^\[CHAT\] This chat has no workspace yet/);

  chats.send({ thread, text: "Now the same for the web project" });
  await eventually(() => idle() && prompts.length === 3);
  assert.match(prompts[2], /^\[CHAT\] This chat belongs to the workspace "Workspace 1"/);
  assert.deepEqual(seen, [["workspace-1", "workspace-2"], ["workspace-1"]]);
  assert.equal(tasks.list().length, 1);

  const other = chats.send({ text: "Something for the web", workspace: "workspace-2" });
  await eventually(() => idle() && prompts.length === 4);
  assert.equal(threads.get(other.thread).workspace_id, "workspace-2");
  assert.deepEqual(seen[2], ["workspace-2"]);
  assert.deepEqual(
    refused.map((message) => /cannot start work in another/.test(message)),
    [true, true, true],
  );
  assert.equal(tasks.list().length, 1);

  const view = chats.view(thread);
  assert.deepEqual(
    view.messages.map((message) => message.role),
    ["user", "coordinator", "coordinator", "user", "coordinator"],
  );
  assert.deepEqual([view.runs.length, view.replying], [1, false]);
  const kept = "session-coordinator-main";
  assert.deepEqual(sessions, [undefined, kept, kept, undefined], "each chat has a memory of its own");

  const insert = `INSERT INTO tasks(workspace_id,account_id,title,source,status,thread_id,created_at,updated_at)
                  VALUES('workspace-2','workspace-2-agent','x','user','queued',?,1,1)`;
  assert.throws(() => db.run(insert, thread), /belongs to the workspace of its chat/);
  assert.throws(
    () => db.run("UPDATE threads SET workspace_id='workspace-2' WHERE id=?", thread),
    /stays in its workspace/,
  );
  const turn = new CoordinatorTurn({ onlyWorkspace: "workspace-1", threadId: thread, requestId: 1 });
  assert.throws(() => kahya.taskService.dispatch({ workspace: "workspace-2", prompt: "x" }, turn), /cannot start work/);
});

test("a task sent straight to an account is a chat of its own, and so is one from the board or a CLI", async () => {
  const kahya = await createKahya({ script: edit });
  const { chats, threads, taskService, board } = kahya;
  const sent = chats.send({ text: "Fix the login", workspace: "workspace-1", who: "default" });
  await finished(kahya, sent.task);
  const chat = threads.get(sent.thread);
  assert.deepEqual([chat.kind, chat.workspace_id, chat.origin_task_id], ["direct", "workspace-1", sent.task]);
  assert.equal(chat.title, taskService.get(sent.task).title, "the chat takes the name the agent gave its task");

  const again = chats.send({ thread: sent.thread, text: "Also the logout" });
  assert.equal(again.task, sent.task, "a follow-up continues the same task");
  await finished(kahya, sent.task);
  kahya.registry.addAccount({ workspace_id: "workspace-1", engine: "fake", name: "Second" });
  const review = taskService.review(sent.task);
  assert.equal(taskService.get(review.id).thread_id, sent.thread, "a review is listed with what it reviews");
  await finished(kahya, review.id);

  const card = board.add({ workspace: "workspace-1", title: "Export as CSV" });
  const fromBoard = board.start(card.id, {});
  const fromCli = taskService.dispatch({ workspace: "workspace-2", prompt: "x" }, new ClientCaller({ id: null }));
  const own = [fromBoard, fromCli].map((task) => threads.get(taskService.get(task.id).thread_id));
  assert.deepEqual(
    own.map((thread) => [thread.kind, thread.workspace_id]),
    [
      ["direct", "workspace-1"],
      ["direct", "workspace-2"],
    ],
  );
  assert.equal(new Set([sent.thread, ...own.map((thread) => thread.id)]).size, 3);
  assert.throws(() => chats.send({ text: "x", who: "default" }), /Choose a workspace/);
  assert.throws(() => chats.send({ text: "x", workspace: "workspace-1", who: "workspace-2-agent" }), /does not belong/);
  assert.equal(threads.list().length, 3, "a chat that started nothing is not kept");
});

test("a chat goes into a folder of its own workspace only, and can be renamed, pinned and archived", async () => {
  const kahya = await createKahya();
  const { chats, threads, pins } = kahya;
  const { thread, task } = chats.send({ text: "Fix it", workspace: "workspace-1", who: "default" });
  const ours = pins.addFolder({ workspace_id: "workspace-1", name: "Release" });
  const theirs = pins.addFolder({ workspace_id: "workspace-2", name: "Theirs" });
  assert.throws(() => threads.update(thread, { folder_id: theirs.id }), /belongs to another workspace/);
  assert.throws(() => threads.archive(thread), /still running/);
  await finished(kahya, task);
  threads.update(thread, { folder_id: ours.id, title: " Login fix ", pinned: true });
  const [listed] = threads.list();
  assert.deepEqual(
    [listed.title, listed.folder_id, !!listed.pinned_at, listed.runs.length],
    ["Login fix", ours.id, true, 1],
  );
  threads.archive(thread);
  assert.deepEqual(threads.list(), []);
  assert.equal(kahya.taskService.get(task).thread_id, thread, "its task stays");
  assert.throws(() => chats.send({ thread, text: "more" }), /was archived/);
});

test("the owner's decision and a job done by hand go back to the chat that asked", async (t) => {
  const { kahya, prompts, idle } = await withCoordinator(t, async ({ tools, reply }) => {
    if (reply > 1) return "noted";
    const card = await tools.add_card({ workspace: "workspace-1", title: "Email the guests" });
    await tools.ask_owner({ card: card.id, question: "Send an apology?", suggestion: "Yes, one short email." });
    await tools.ask_owner_to_do({
      ...{ workspace: "workspace-1", title: "Add the secret on staging", why: "The fix reads it." },
      steps: ["Open /srv/shop/.env", "Add PAYMENT_SECRET"],
    });
    return "asked you";
  });
  const { chats, inbox, board, ownerJobs } = kahya;
  const { thread } = chats.send({ text: "Guests saw an error", workspace: "workspace-1" });
  await eventually(() => idle() && prompts.length === 1);
  const waiting = inbox.list();
  assert.deepEqual(
    waiting.decisions.map((card) => [card.question, card.suggestion, card.thread_id]),
    [["Send an apology?", "Yes, one short email.", thread]],
  );
  assert.deepEqual(
    waiting.jobs.map((job) => [job.title, job.steps.length, job.thread_id, job.status]),
    [["Add the secret on staging", 2, thread, "waiting"]],
  );
  assert.equal(inbox.count(), 2);
  const turn = new CoordinatorTurn({ requestId: 1 });
  assert.throws(() => ownerJobs.settle(waiting.jobs[0].id, { done: true }, turn), /Only the owner/);
  assert.throws(
    () =>
      ownerJobs.add(
        { workspace: "workspace-2", title: "x" },
        new ClientCaller({ id: "c", workspace_id: "workspace-1" }),
      ),
    /no access/,
  );

  board.decide(waiting.decisions[0].id, { text: waiting.decisions[0].suggestion });
  await eventually(() => idle() && prompts.length === 2);
  assert.match(
    prompts[1],
    /<owner_decision card="1" title="Email the guests">\nYes, one short email\.\n<\/owner_decision>/,
  );
  ownerJobs.settle(waiting.jobs[0].id, { done: true, note: "Added </owner_done> at 14:10" });
  await eventually(() => idle() && prompts.length === 3);
  assert.match(
    prompts[2],
    /<owner_done job="1" title="Add the secret on staging">\nDone\. Added <\/> at 14:10\n<\/owner_done>/,
  );
  assert.equal(inbox.count(), 0);
  const { given } = inbox.list();
  assert.deepEqual([given.decisions[0].text, given.jobs[0].status], ["Yes, one short email.", "done"]);
  assert.throws(() => ownerJobs.settle(waiting.jobs[0].id, { done: true }), /already settled/);
});

test("the single chat of an older version and its tasks become chats when the database is updated", () => {
  const file = path.join(tempDir(), "old.db");
  const old = new Sqlite(file);
  migrations.slice(0, 10).forEach((sql) => old.exec(sql));
  old.pragma("user_version = 10");
  old.exec(`
    INSERT INTO workspaces(id,name,color) VALUES('w','W','#000');
    INSERT INTO accounts(id,workspace_id,name,engine,created_at) VALUES('a','w','A','claude',1);
    INSERT INTO accounts(id,workspace_id,name,engine,created_at) VALUES('main','coordinator','Main','claude',1);
    INSERT INTO chat(id,role,text,conversation,at) VALUES(1,'user','fix it','',10),(2,'coordinator','sent','',11);
    INSERT INTO settings VALUES('coord-session:main','s1'),('coord-session:main:telegram:room','s2');
    INSERT INTO tasks(id,workspace_id,account_id,title,source,status,created_at,updated_at)
      VALUES(1,'w','a','From the chat','coordinator','done',12,13),(2,'w','a','Sent by hand','user','done',14,15);
    INSERT INTO turns(task_id,account_id,prompt,status,request_id,created_at) VALUES(1,'a','p','done',1,12),(2,'a','p','done',NULL,14);`);
  old.close();
  const db = new Database(file);
  const threads = db.all("SELECT id, kind, title, workspace_id FROM threads ORDER BY id");
  assert.deepEqual(
    threads.map(({ kind, title, workspace_id: workspace }) => [kind, title, workspace]),
    [
      ["coordinator", "Earlier chat", null],
      ["direct", "Sent by hand", "w"],
    ],
  );
  assert.deepEqual(
    db.all("SELECT id, thread_id FROM tasks ORDER BY id").map((task) => task.thread_id),
    threads.map((thread) => thread.id),
  );
  assert.deepEqual(
    db.all("SELECT DISTINCT conversation FROM chat").map((row) => row.conversation),
    [`thread:${threads[0].id}`],
  );
  assert.deepEqual(
    db.all("SELECT key FROM settings ORDER BY key").map((row) => row.key),
    [`coord-session:main:telegram:room`, `coord-session:main:thread:${threads[0].id}`],
  );
  db.close();
});
