import { EventEmitter } from "node:events";
import { CodeSandbox } from "../runtime/code-sandbox.js";
import { NgramEmbedder } from "../runtime/embedder.js";
import { reachFromContainer } from "../runtime/egress/address.js";
import { TelegramApi } from "../runtime/telegram-api.js";
import { builtinEngines } from "../engines/index.js";
import { auditMigrations } from "../store/audit-migrations.js";
import { AuditStore } from "../store/audit-store.js";
import { BoardStore } from "../store/board-store.js";
import { PinStore } from "../store/pin-store.js";
import { ChatStore } from "../store/chat-store.js";
import { Database } from "../store/database.js";
import { SettingsStore } from "../store/settings-store.js";
import { TaskStore } from "../store/task-store.js";
import { TelegramStore } from "../store/telegram-store.js";
import { AccountRemoval } from "./account-removal.js";
import { AccountService } from "./account-service.js";
import { AuditLog } from "./audit-log.js";
import { BoardProgress } from "./board-progress.js";
import { BoardService } from "./board-service.js";
import { WorkspaceOverview } from "./workspace-overview.js";
import { ClientService } from "./client-service.js";
import { CliRunner } from "./cli-runner.js";
import { Coordinator } from "./coordinator.js";
import { EngineCatalog } from "./engine-catalog.js";
import { FleetView } from "./fleet-view.js";
import { ProjectCommands } from "./project-commands.js";
import { TurnExecutor } from "./turn-executor.js";
import { UsageLimits } from "./usage-limits.js";
import { NetworkService } from "./network-service.js";
import { PinService } from "./pin-service.js";
import { pinTargets } from "./pin-targets.js";
import { Registry } from "./registry.js";
import { ScriptRunner } from "./script-runner.js";
import { SkillInstaller } from "./skill-installer.js";
import { SkillLibrary } from "./skill-library.js";
import { SkillSelector } from "./skill-selector.js";
import { TaskRunner } from "./task-runner.js";
import { TaskService } from "./task-service.js";
import { TelegramBridge } from "./telegram-bridge.js";
import { TelegramChannels } from "./telegram-channels.js";
import { TelegramPoller } from "./telegram-poller.js";

/**
 * The only place where services are wired together. The runtime, the CLI list, what turns text
 * into vectors for the search and the way to Telegram are passed in.
 *
 * Events: `change` and `event` go to the UI; `task-queued`, `task-finished`, `chat-message`,
 * `channel-message`, `telegram-changed`, `card-decided`, `account-updated`, `account-removed` and
 * `account-resumed` let services talk without knowing each other.
 */
export function createServices({
  config,
  runtime,
  builtin = builtinEngines,
  embedder = new NgramEmbedder(),
  telegramApi = new TelegramApi(),
}) {
  const bus = new EventEmitter().setMaxListeners(200);
  const db = new Database(config.database);
  const tasks = new TaskStore(db);
  const chat = new ChatStore(db);
  const settings = new SettingsStore(db);
  const engines = new EngineCatalog(db, builtin);
  const registry = new Registry({ db, engines, bus });
  const skills = new SkillLibrary(config.dirs.skills);
  const cli = new CliRunner(runtime);
  const url = `http://127.0.0.1:${config.port}`;
  const mcpUrl = `${url}/mcp`;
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
    url,
    home: config.userHome,
    cli: [process.execPath, config.cli],
  });
  const skillInstaller = new SkillInstaller({ runtime, library: skills, workDir: config.accountWorkDir });
  const skillSelector = new SkillSelector(skills);
  const taskService = new TaskService({ tasks, registry, engines, skillSelector, bus, config });
  const limits = new UsageLimits({ registry, accounts, bus });
  const executor = new TurnExecutor({
    ...{ tasks, taskService, registry, engines, accounts, skillInstaller, cli, bus },
    projectCommands: new ProjectCommands(runtime),
  });
  const runner = new TaskRunner({ tasks, taskService, registry, engines, accounts, limits, executor, bus });
  const boardStore = new BoardStore(db);
  const board = new BoardService({ store: boardStore, registry, taskService, bus });
  new BoardProgress({ store: boardStore, tasks, bus });
  const telegramStore = new TelegramStore(db);
  const telegramChannels = new TelegramChannels({
    ...{ store: telegramStore, tasks, registry, api: telegramApi, bus },
    dir: config.dirs.telegram,
  });
  const coordinator = new Coordinator({
    ...{ registry, engines, accounts, cli, tasks, chat, settings, bus },
    outside: telegramChannels,
  });
  const accountRemoval = new AccountRemoval({ registry, tasks, taskService, runtime, coordinator, bus });
  const telegram = new TelegramBridge({
    ...{ store: telegramStore, channels: telegramChannels, coordinator, api: telegramApi, bus },
  });
  const telegramPoller = new TelegramPoller({
    ...{ channels: telegramChannels, bridge: telegram, api: telegramApi, settings, bus },
  });
  const overview = new WorkspaceOverview({ registry, tasks, skills, runner });
  const fleet = new FleetView({ tasks, registry });
  const auditDb = new Database(config.auditDatabase, auditMigrations);
  const audit = new AuditLog({ store: new AuditStore(auditDb), embedder, registry, tasks, clients, bus });
  const scripts = new ScriptRunner({ sandbox: new CodeSandbox() });
  const pins = new PinService({
    ...{ store: new PinStore(db), registry, bus },
    targets: pinTargets({ tasks, board, audit, telegramChannels }),
  });

  const start = async () => {
    skills.seed();
    tasks.failInterrupted("Kahya was restarted");
    registry.allWorkspaces().forEach((workspace) => network.sync(workspace.id));
    await Promise.all(registry.accounts().map((account) => runtime.reap(account)));
    runner.start();
    telegramPoller.start();
  };
  const stop = () => {
    telegramPoller.stop();
    return Promise.all([runner.shutdown(), coordinator.shutdown()]);
  };
  return {
    ...{ config, runtime, bus, db, tasks, chat, engines, registry, skills, accounts, clients, network, limits },
    ...{ taskService, runner, coordinator, overview, fleet, audit, scripts, start, stop },
    ...{ telegramChannels, telegram, telegramPoller, board, accountRemoval, pins },
  };
}
