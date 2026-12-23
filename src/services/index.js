import { EventEmitter } from "node:events";
import { reachFromContainer } from "../runtime/egress/address.js";
import { builtinEngines } from "../engines/index.js";
import { ChatStore } from "../store/chat-store.js";
import { Database } from "../store/database.js";
import { SettingsStore } from "../store/settings-store.js";
import { TaskStore } from "../store/task-store.js";
import { AccountService } from "./account-service.js";
import { WorkspaceOverview } from "./workspace-overview.js";
import { ClientService } from "./client-service.js";
import { CliRunner } from "./cli-runner.js";
import { Coordinator } from "./coordinator.js";
import { EngineCatalog } from "./engine-catalog.js";
import { ProjectCommands } from "./project-commands.js";
import { TurnExecutor } from "./turn-executor.js";
import { UsageLimits } from "./usage-limits.js";
import { NetworkService } from "./network-service.js";
import { Registry } from "./registry.js";
import { SkillInstaller } from "./skill-installer.js";
import { SkillLibrary } from "./skill-library.js";
import { TaskRunner } from "./task-runner.js";
import { TaskService } from "./task-service.js";

/**
 * The only place where services are wired together. The runtime and the CLI list are passed in.
 *
 * Events: `change` and `event` go to the UI; `task-queued`, `task-finished`, `account-updated` and
 * `account-resumed` let services talk without knowing each other.
 */
export function createServices({ config, runtime, builtin = builtinEngines }) {
  const bus = new EventEmitter().setMaxListeners(200);
  const db = new Database(config.database);
  const tasks = new TaskStore(db);
  const chat = new ChatStore(db);
  const settings = new SettingsStore(db);
  const engines = new EngineCatalog(db, builtin);
  const registry = new Registry({ db, engines, bus });
  const skills = new SkillLibrary(config.dirs.skills);
  const cli = new CliRunner(runtime);
  const mcpUrl = `http://127.0.0.1:${config.port}/mcp`;
  const network = new NetworkService({ registry, engines, runtime, coordinatorUrl: mcpUrl });
  const accounts = new AccountService({
    ...{ registry, engines, runtime, network, bus },
    coordinatorEndpoint: {
      url: reachFromContainer(mcpUrl).url,
      token: config.coordinatorToken,
    },
  });
  const clients = new ClientService({
    ...{ db, engines, registry, bus },
    root: config.dirs.clients,
    url: mcpUrl,
  });
  const skillInstaller = new SkillInstaller({ runtime, library: skills, workDir: config.accountWorkDir });
  const taskService = new TaskService({ tasks, registry, engines, skills, bus, config });
  const limits = new UsageLimits({ registry, accounts, bus });
  const executor = new TurnExecutor({
    ...{ tasks, taskService, registry, engines, accounts, skillInstaller, cli, bus },
    projectCommands: new ProjectCommands(runtime),
  });
  const runner = new TaskRunner({ tasks, taskService, registry, engines, accounts, limits, executor, bus });
  const coordinator = new Coordinator({ registry, engines, accounts, cli, tasks, chat, settings, bus });
  const overview = new WorkspaceOverview({ registry, tasks, skills, runner });

  const start = async () => {
    skills.seed();
    tasks.failInterrupted("Kahya was restarted");
    registry.allWorkspaces().forEach((workspace) => network.sync(workspace.id));
    await Promise.all(registry.accounts().map((account) => runtime.reap(account)));
    runner.start();
  };
  const stop = () => Promise.all([runner.shutdown(), coordinator.shutdown()]);
  return {
    ...{ config, runtime, bus, db, tasks, chat, engines, registry, skills, accounts, clients, network, limits },
    ...{ taskService, runner, coordinator, overview, start, stop },
  };
}
