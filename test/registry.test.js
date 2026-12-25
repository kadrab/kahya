import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import Sqlite from "better-sqlite3";
import { Database } from "../src/store/database.js";
import { migrations } from "../src/store/migrations.js";
import { createKahya, createRepo, finished, tempDir } from "./support/kahya.js";

const edit = async ({ folder }) => {
  fs.appendFileSync(path.join(folder, "a.txt"), "agent\n");
  return "ok";
};

test("project names are unique within a workspace", async () => {
  const { registry, home } = await createKahya();
  const other = path.join(home, "other");
  fs.mkdirSync(other);
  const add = (workspace_id, name) => registry.addProject({ workspace_id, path: createRepo(other, name), name: "api" });
  assert.throws(() => add("workspace-1", "one"), /already has a project named "api"/);
  assert.ok(add("workspace-2", "two").id);
  const [web] = registry.projects("workspace-2").filter((project) => project.name === "web");
  assert.throws(() => registry.updateProject(web.id, { name: "api" }), /already has a project/);
  registry.updateProject(web.id, { name: "site" });
  assert.equal(registry.project(web.id).name, "site");
});

test("an ambiguous project name from an older version is refused instead of guessed", async () => {
  const { registry, taskService, db, home } = await createKahya();
  const { id } = registry.addProject({ workspace_id: "workspace-1", path: createRepo(home, "copy") });
  db.run("UPDATE projects SET name='api' WHERE id=?", id);
  const send = (project) => taskService.dispatch({ workspace: "workspace-1", prompt: "x", project });
  assert.throws(() => send("api"), /several projects named/);
  assert.equal(send(id).project_id, id);
});

test("a project with past tasks can move to another workspace", async () => {
  const kahya = await createKahya({ script: edit });
  const { registry, taskService, folders } = kahya;
  const [api] = registry.projects("workspace-1");
  const { id } = taskService.dispatch({ workspace: "workspace-1", prompt: "x" });
  assert.throws(() => registry.removeProject(api.id), /running or wait for approval/);
  await finished(kahya, id);
  assert.throws(() => registry.removeProject(api.id), /running or wait for approval/);
  taskService.dismiss(id);
  const { tree } = await taskService.diff(id);

  registry.removeProject(api.id);
  const moved = registry.addProject({ workspace_id: "workspace-2", path: folders.api });
  assert.notEqual(moved.id, api.id);
  assert.deepEqual(registry.projects("workspace-1"), []);
  assert.throws(() => registry.removeProject(api.id), /not found/);

  assert.equal((await taskService.diff(id)).files.length, 1, "the history stays readable");
  await assert.rejects(taskService.apply(id, tree), /removed from the workspace/);
  assert.throws(() => taskService.continue(id, "more"), /removed from the workspace/);
  assert.equal(fs.readFileSync(path.join(folders.api, "a.txt"), "utf8"), "one\n");
  assert.throws(() => taskService.dispatch({ workspace: "workspace-1", project: "api", prompt: "x" }), /no project/);
});

test("adding an account twice does not create a second one unnoticed", async () => {
  const { registry } = await createKahya();
  const add = (name) => registry.addAccount({ workspace_id: "workspace-1", engine: "fake", name });
  assert.throws(() => add("Agent"), /already has an account named "Agent"/);
  const names = [add(""), add("")].map(({ id }) => registry.account(id).name);
  assert.deepEqual(names, ["Fake CLI", "Fake CLI 2"]);
  assert.throws(() => registry.updateAccount("workspace-1-agent", { name: "Fake CLI" }), /already has an account/);
});

test("an existing database keeps its projects and tasks when it is updated", () => {
  const file = path.join(tempDir(), "old.db");
  const old = new Sqlite(file);
  migrations.slice(0, 3).forEach((sql) => old.exec(sql));
  old.pragma("user_version = 3");
  old.exec(`
    INSERT INTO workspaces(id,name,color) VALUES('w','W','#000');
    INSERT INTO accounts(id,workspace_id,name,engine,created_at) VALUES('a','w','A','claude',1);
    INSERT INTO projects(id,workspace_id,name,path,check_command) VALUES(7,'w','P','/p','npm test');
    INSERT INTO tasks(workspace_id,account_id,project_id,title,source,status,created_at,updated_at)
      VALUES('w','a',7,'T','user','done',1,1);`);
  old.close();
  const db = new Database(file);
  assert.equal(db.get("SELECT p.check_command c FROM tasks t JOIN projects p ON p.id=t.project_id").c, "npm test");
  assert.throws(() => db.run("DELETE FROM projects WHERE id=7"), /FOREIGN KEY/);
  assert.throws(() => db.run("INSERT INTO projects(workspace_id,name,path) VALUES('w','Q','/p')"), /UNIQUE/);
  db.close();
});

test("a connection that ran scripts under its earlier name keeps doing so after the update", () => {
  const file = path.join(tempDir(), "old.db");
  const old = new Sqlite(file);
  migrations.slice(0, 5).forEach((sql) => old.exec(sql));
  old.pragma("user_version = 5");
  old.exec(`
    INSERT INTO clients(id,name,engine,token_hash,mode,created_at) VALUES('desk','Desk','claude','h1','code',1);
    INSERT INTO clients(id,name,engine,token_hash,mode,created_at) VALUES('folder','Folder','claude','h2','mcp',1);`);
  old.close();
  const db = new Database(file);
  assert.deepEqual(
    db.all("SELECT id, mode FROM clients ORDER BY id").map(({ id, mode }) => [id, mode]),
    [
      ["desk", "script"],
      ["folder", "mcp"],
    ],
  );
  db.close();
});
