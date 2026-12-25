import assert from "node:assert/strict";
import test from "node:test";
import { userCaller } from "../src/services/callers.js";
import { createKahya, eventually, finished } from "./support/kahya.js";

const shape = ({ folders, pins }) => ({
  folders: folders.map((folder) => [folder.workspace_id, folder.name]),
  pins: pins.map((pin) => [pin.workspace_id, pin.kind, pin.title, pin.folder_id, pin.gone]),
});

test("a task, a card and a chat are pinned under their own workspace and sorted into its folders", async () => {
  const kahya = await createKahya();
  const { pins, board, taskService, audit } = kahya;
  const task = taskService.dispatch({ workspace: "workspace-1", prompt: "Fix the login" });
  await finished(kahya, task.id);
  const card = board.add({ workspace: "workspace-1", title: "Export as CSV" });
  const [chat] = audit.chats(userCaller, 5);

  const pinned = pins.pin({ kind: "task", ref: task.id });
  assert.equal(pins.pin({ kind: "task", ref: String(task.id) }).id, pinned.id, "pinning twice is one pin");
  pins.pin({ kind: "card", ref: card.id });
  pins.pin({ kind: "chat", ref: chat.id });
  const folder = pins.addFolder({ workspace_id: "workspace-1", name: "  Release 2.4 " });
  pins.move(pinned.id, folder.id);
  board.update(card.id, { title: "Export orders as CSV" });
  assert.deepEqual(shape(pins.list()), {
    folders: [["workspace-1", "Release 2.4"]],
    pins: [
      ["workspace-1", "task", kahya.tasks.find(task.id).title, folder.id, false],
      ["workspace-1", "card", "Export orders as CSV", null, false],
      ["workspace-1", "chat", chat.title, null, false],
    ],
  });

  pins.updateFolder(folder.id, { name: "Release 2.5" });
  pins.removeFolder(folder.id);
  pins.unpin(pins.list().pins[2].id);
  assert.deepEqual(shape(pins.list()), {
    folders: [],
    pins: [
      ["workspace-1", "task", kahya.tasks.find(task.id).title, null, false],
      ["workspace-1", "card", "Export orders as CSV", null, false],
    ],
  });
  assert.throws(() => pins.addFolder({ workspace_id: "workspace-1", name: " " }), /Enter a name/);
  assert.throws(() => pins.move(999, null), /Pin not found/);
});

test("a pin stays in its workspace: no folder of another one, in the service or in the database", async (t) => {
  const kahya = await createKahya();
  t.after(() => kahya.stop());
  const { pins, board, db, coordinator, registry, audit } = kahya;
  const ours = pins.pin({ kind: "card", ref: board.add({ workspace: "workspace-1", title: "Ours" }).id });
  const theirs = pins.addFolder({ workspace_id: "workspace-2", name: "Theirs" });
  assert.throws(() => pins.move(ours.id, theirs.id), /belongs to another workspace/);
  const other = board.add({ workspace: "workspace-1", title: "Other" });
  assert.throws(() => pins.pin({ kind: "card", ref: other.id, folder_id: theirs.id }), /belongs to another workspace/);
  assert.throws(() => db.run("UPDATE pins SET folder_id=? WHERE id=?", theirs.id, ours.id), /FOREIGN KEY/);
  assert.equal(pins.list().pins[0].folder_id, null);

  assert.throws(() => pins.addFolder({ workspace_id: "coordinator", name: "x" }), /Workspace not found/);
  const [web] = registry.projects("workspace-2");
  assert.throws(
    () => pins.addFolder({ workspace_id: "workspace-1", name: "Web", project_id: web.id }),
    /belongs to another workspace/,
  );
  assert.throws(
    () => pins.updateFolder(theirs.id, { project_id: registry.projects("workspace-1")[0].id }),
    /another workspace/,
  );
  pins.updateFolder(theirs.id, { project_id: web.id });
  assert.deepEqual(
    pins.list().folders.map((folder) => [folder.name, folder.project_id]),
    [["Theirs", web.id]],
  );
  assert.throws(() => pins.pin({ kind: "card", ref: 999 }), /nothing to pin/);
  assert.throws(() => pins.pin({ kind: "secret", ref: 1 }), /nothing to pin/);

  registry.addAccount({ workspace_id: "coordinator", engine: "fake", name: "Main" });
  coordinator.ask("hello");
  const withCoordinator = await eventually(() =>
    audit.chats(userCaller, 5).find((chat) => chat.kind === "coordinator"),
  );
  assert.throws(() => pins.pin({ kind: "chat", ref: withCoordinator.id }), /belongs to no workspace/);
});

test("a pin whose thing is gone keeps its last name and says so", async () => {
  const { pins, board, db } = await createKahya();
  const card = board.add({ workspace: "workspace-1", title: "Short lived" });
  const pin = pins.pin({ kind: "card", ref: card.id });
  db.run("DELETE FROM board_cards WHERE id=?", card.id);
  assert.deepEqual(shape(pins.list()).pins, [["workspace-1", "card", "Short lived", null, true]]);
  pins.unpin(pin.id);
  assert.deepEqual(pins.list().pins, []);
});
