import { EventEmitter } from "node:events";
import { CodeSandbox } from "../runtime/code-sandbox.js";
import { NgramEmbedder } from "../runtime/embedder.js";
import { reachFromContainer } from "../runtime/egress/address.js";
import { TelegramApi } from "../runtime/telegram-api.js";
import { builtinEngines } from "../engines/index.js";
import { auditMigrations } from "../store/audit-migrations.js";
import { AuditStore } from "../store/audit-store.js";
import { BoardStore } from "../store/board-store.js";
import { OwnerStore } from "../store/owner-store.js";
import { PinStore } from "../store/pin-store.js";
import { ChatStore } from "../store/chat-store.js";
import { Database } from "../store/database.js";
import { SettingsStore } from "../store/settings-store.js";
import { TaskStore } from "../store/task-store.js";
import { TelegramStore } from "../store/telegram-store.js";
import { ThemeStore } from "../store/theme-store.js";
import { ThreadStore } from "../store/thread-store.js";
import { AccountRemoval } from "./account-removal.js";
import { AccountService } from "./account-service.js";
import { AgentImage } from "./agent-image.js";
import { AuditLog } from "./audit-log.js";
import { BoardFlow } from "./board-flow.js";
import { BoardProgress } from "./board-progress.js";
import { BoardService } from "./board-service.js";
import { WorkspaceOverview } from "./workspace-overview.js";
import { ClientService } from "./client-service.js";
import { CardChats } from "./card-chats.js";
import { CardOrigin } from "./card-origin.js";
import { ChatService } from "./chat-service.js";
import { CliRunner } from "./cli-runner.js";
import { Coordinator } from "./coordinator.js";
import { EngineCatalog } from "./engine-catalog.js";
import { DescriptionWriter } from "./description-writer.js";
import { FleetView } from "./fleet-view.js";
import { GuardianLibrary } from "./guardian-library.js";
import { GuardianRunner } from "./guardian-runner.js";
import { GuestService } from "./guest-service.js";
import { InstructionService } from "./instruction-service.js";
import { OwnerInbox } from "./owner-inbox.js";
import { OwnerJobs } from "./owner-jobs.js";
import { ProjectCommands } from "./project-commands.js";
import { TurnExecutor } from "./turn-executor.js";
import { UsageLimits } from "./usage-limits.js";
import { NetworkService } from "./network-service.js";
import { Notifications } from "./notifications.js";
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
import { ThemeService } from "./theme-service.js";
import { ThreadService } from "./thread-service.js";

/**
 * The only place where services are wired together. The runtime, the CLI list, what turns text
 * into vectors for the search and the way to Telegram are passed in.
 *
 * Events: `change` and `event` go to the UI; `task-queued`, `task-finished`, `chat-message`,
 * `channel-message`, `telegram-changed`, `card-added`, `card-decided`, `job-settled`, `account-updated`,
 * `account-removed` and `account-resumed` let services talk without knowing each other.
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
  const guardians = new GuardianLibrary(config.dirs.guardians);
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
    guardians: new GuardianRunner({ library: guardians, cli, installer: skillInstaller }),
  });
  const runner = new TaskRunner({ tasks, taskService, registry, engines, accounts, limits, executor, bus });
  const boardStore = new BoardStore(db);
  const threadStore = new ThreadStore(db);
  const cardChats = new CardChats({ store: threadStore, registry, bus });
  const board = new BoardService({ store: boardStore, registry, taskService, cardChats, bus });
  new BoardProgress({ store: boardStore, tasks, bus });
  const telegramStore = new TelegramStore(db);
  const telegramChannels = new TelegramChannels({
    ...{ store: telegramStore, tasks, registry, api: telegramApi, bus },
    dir: config.dirs.telegram,
  });
  const threads = new ThreadService({
    ...{ store: threadStore, registry, tasks, channels: telegramChannels, bus },
  });
  /** A conversation is a Telegram chat that is followed, a card on a board or one of the user's chats, each with its limits. */
  const conversations = {
    conversation: (id) => {
      const outside = telegramChannels.conversation(id);
      if (!outside) return boardFlow.conversation(id) || threads.conversation(id);
      return { ...outside, ...threads.ofFollowed(outside.channelId) };
    },
    placeOfNote: (note) => cardChats.placeOfNote(note),
  };
  const overview = new WorkspaceOverview({ registry, tasks, skills, guardians, runner, accounts });
  const coordinator = new Coordinator({
    ...{ registry, engines, accounts, cli, tasks, chat, settings, overview, bus },
    outside: conversations,
  });
  const instructions = new InstructionService({
    ...{ skills, guardians, registry, bus },
    writer: new DescriptionWriter({ registry, engines, accounts, cli, coordinator }),
  });
  const cardOrigin = new CardOrigin({ chat, threads });
  const boardFlow = new BoardFlow({ board, registry, coordinator, cardChats, cardOrigin, chat, bus });
  const chats = new ChatService({ threads, coordinator, taskService, chat, bus });
  const ownerStore = new OwnerStore(db);
  const ownerJobs = new OwnerJobs({ store: ownerStore, registry, bus });
  const guests = new GuestService({ store: ownerStore, registry, bus });
  const inbox = new OwnerInbox({ board, jobs: ownerJobs, guests, tasks });
  const accountRemoval = new AccountRemoval({ registry, tasks, taskService, runtime, coordinator, bus });
  const telegram = new TelegramBridge({
    ...{ store: telegramStore, channels: telegramChannels, coordinator, api: telegramApi, bus },
  });
  const telegramPoller = new TelegramPoller({
    ...{ channels: telegramChannels, bridge: telegram, api: telegramApi, settings, bus },
  });
  const notifications = new Notifications({ tasks, settings, bus });
  const fleet = new FleetView({ tasks, registry });
  const auditDb = new Database(config.auditDatabase, auditMigrations);
  const audit = new AuditLog({ store: new AuditStore(auditDb), embedder, registry, tasks, clients, bus });
  const scripts = new ScriptRunner({ sandbox: new CodeSandbox() });
  const agentImage = new AgentImage({ runtime, bus });
  const pins = new PinService({
    ...{ store: new PinStore(db), registry, bus },
    targets: pinTargets({ tasks, board, audit, telegramChannels }),
  });
  const themes = new ThemeService({ store: new ThemeStore(db), settings, bus });

  const start = async () => {
    skills.seed();
    tasks.failInterrupted("Kahya was restarted");
    registry.allWorkspaces().forEach((workspace) => network.sync(workspace.id));
    await Promise.all(registry.accounts().map((account) => runtime.reap(account)));
    runner.start();
    threads.syncChannels();
    telegramPoller.start();
    warmUp();
  };
  /** Starts the coordinator's container ahead of the first message, which would otherwise wait for it. */
  const warmUp = () => {
    const account = registry.coordinatorAccount();
    if (account) accounts.prepare(account).catch((error) => console.error("Coordinator", error.message));
  };
  const stop = () => {
    telegramPoller.stop();
    return Promise.all([runner.shutdown(), coordinator.shutdown()]);
  };
  return {
    ...{ config, runtime, bus, db, tasks, chat, engines, registry, instructions, accounts, clients, network, limits },
    ...{ taskService, runner, coordinator, overview, fleet, audit, scripts, start, stop },
    ...{ telegramChannels, telegram, telegramPoller, board, cardOrigin, accountRemoval, pins },
    ...{ threads, chats, ownerJobs, guests, inbox, agentImage, themes, notifications },
  };
}
