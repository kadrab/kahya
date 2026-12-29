import { UserError } from "../errors.js";
import { agentProfiles } from "../services/agent-profiles.js";
import { userCaller } from "../services/callers.js";
import { diffView } from "./diff-view.js";

const parseOrNull = (text) => text && JSON.parse(text);
const MAX_ZIP = 20_000_000;
const HISTORY_CHATS = 300;
const HISTORY_RESULTS = 30;

/** JSON endpoints for the UI. No business rules here, only calls to services. */
export function apiRoutes(app, services) {
  registryRoutes(app, services);
  networkRoutes(app, services);
  accountRoutes(app, services);
  taskRoutes(app, services);
  chatRoutes(app, services);
  historyRoutes(app, services);
  clientRoutes(app, services);
  telegramRoutes(app, services);
  boardRoutes(app, services);
  pinRoutes(app, services);
  inboxRoutes(app, services);
  instructionRoutes(app, services);
  themeRoutes(app, services);
}

const done = (action) => async (request) => {
  await action(request);
  return {};
};

function registryRoutes(app, { registry, engines, ...services }) {
  app.get("/api/state", () => describeState({ registry, engines, ...services }));
  app.post("/api/workspaces", async ({ body }) => registry.addWorkspace(body));
  app.patch(
    "/api/workspaces/:id",
    done(({ params, body }) => registry.updateWorkspace(params.id, body)),
  );
  app.get("/api/folders", async ({ query }) => registry.browseFolders(query.path));
  app.post("/api/projects", async ({ body }) => registry.addProject(body));
  app.patch(
    "/api/projects/:id",
    done(({ params, body }) => registry.updateProject(params.id, body)),
  );
  app.get("/api/projects/:id/suggestions", async ({ params }) => registry.suggestedCommands(Number(params.id)));
  app.delete(
    "/api/projects/:id",
    done(({ params }) => registry.removeProject(params.id)),
  );
  app.post("/api/engines", async ({ body }) => engines.addCustom(body));
}

/** Skills and guardians are handled alike; the page decides which fields each one has. */
function instructionRoutes(app, { instructions }) {
  for (const [folder, kind] of [
    ["skills", "skill"],
    ["guardians", "guardian"],
  ]) {
    app.post(
      `/api/${folder}`,
      done(({ body }) => instructions.save(kind, body)),
    );
    app.post(`/api/${folder}/import`, { bodyLimit: MAX_ZIP }, async ({ body, query }) => {
      if (!Buffer.isBuffer(body)) throw new UserError("Choose a zip file");
      return instructions.add(kind, body, { ...query, replace: query.replace === "yes" });
    });
    app.post(
      `/api/${folder}/:scope/:name/describe`,
      done(({ params }) => instructions.describe(kind, params)),
    );
    app.delete(
      `/api/${folder}/:scope/:name`,
      done(({ params }) => instructions.remove(kind, params)),
    );
  }
}

function networkRoutes(app, { network }) {
  app.get("/api/workspaces/:id/network", async ({ params }) => network.describe(params.id));
  app.patch(
    "/api/workspaces/:id/network",
    done(({ params, body }) => network.update(params.id, body)),
  );
}

function accountRoutes(app, { registry, accounts, accountRemoval, limits, runtime, runner, bus }) {
  const changed = () => bus.emit("change", { what: "accounts" });
  app.post("/api/accounts", async ({ body }) => registry.addAccount(body));
  app.delete(
    "/api/accounts/:id",
    done(({ params }) => accountRemoval.remove(params.id)),
  );
  app.patch(
    "/api/accounts/:id",
    done(({ params, body }) => registry.updateAccount(params.id, body)),
  );
  app.post(
    "/api/accounts/:id/start",
    done(async ({ params }) => {
      await accounts.prepare(registry.account(params.id));
      changed();
    }),
  );
  app.post(
    "/api/accounts/:id/stop",
    done(async ({ params }) => {
      if (runner.isBusy(params.id)) throw new UserError("A task is running on this account");
      await runtime.stop(registry.account(params.id));
      changed();
    }),
  );
  app.post(
    "/api/accounts/:id/resume",
    done(({ params }) => limits.resume(params.id)),
  );
  app.post("/api/accounts/:id/auth", async ({ params }) => accounts.checkAuth(params.id));
  app.post("/api/accounts/:id/quota", async ({ params }) => accounts.refreshQuota(params.id));
  app.get("/api/accounts/:id/models", async ({ params }) => accounts.models(params.id));
}

function taskRoutes(app, { tasks, taskService, runner, fleet }) {
  app.get("/api/tasks", async ({ query }) => tasks.list(query));
  app.get("/api/fleet", async () => fleet.describe());
  app.post("/api/tasks", async ({ body }) => taskService.dispatch(body));
  app.get("/api/tasks/:id", async ({ params }) => ({
    ...taskService.get(params.id),
    reviews: tasks.reviewsOf(params.id),
    turns: tasks
      .turns(params.id)
      .map((turn) => ({ ...turn, events: tasks.events(turn.id), event_count: tasks.eventCount(turn.id) })),
  }));
  app.get("/api/tasks/:id/diff", async ({ params }) => diffView(await taskService.diff(params.id)));
  app.get("/api/tasks/:id/files", async ({ params, query }) => taskService.files(params.id, query.path || ""));
  app.get("/api/tasks/:id/file", async ({ params, query }) => taskService.file(params.id, query.path || ""));
  app.patch(
    "/api/tasks/:id",
    done(({ params, body }) => taskService.setModel(params.id, body.model)),
  );
  app.post("/api/tasks/:id/continue", async ({ params, body }) => taskService.continue(params.id, body.prompt));
  app.post(
    "/api/tasks/:id/cancel",
    done(({ params }) => runner.cancel(params.id)),
  );
  app.post("/api/tasks/:id/apply", async ({ params, body }) => taskService.apply(params.id, body.tree));
  app.post(
    "/api/tasks/:id/undo",
    done(({ params }) => taskService.undo(params.id)),
  );
  app.post("/api/tasks/:id/review", async ({ params, body }) => taskService.review(params.id, body));
  app.post(
    "/api/tasks/:id/close",
    done(({ params }) => taskService.dismiss(params.id)),
  );
}

/** The user's chats: with the coordinator, or with one account directly. */
function chatRoutes(app, { chats, threads, accounts }) {
  app.post("/api/chats", async ({ body }) => chats.send(body));
  app.get("/api/chats", async () => threads.archived());
  app.get("/api/chats/:id", async ({ params }) => chats.view(params.id));
  app.post("/api/chats/:id", async ({ params, body }) => chats.send({ ...body, thread: params.id }));
  app.patch(
    "/api/chats/:id",
    done(({ params, body }) => threads.update(params.id, body)),
  );
  app.delete(
    "/api/chats/:id",
    done(({ params }) => chats.remove(params.id)),
  );
  app.post(
    "/api/chats/:id/archive",
    done(({ params }) => threads.archive(params.id)),
  );
  app.post(
    "/api/chats/:id/restore",
    done(({ params }) => threads.restore(params.id)),
  );
  app.post(
    "/api/chats/:id/move",
    done(({ params, body }) => chats.move(params.id, body)),
  );
  app.put(
    "/api/chats/:id/model",
    done(({ params, body }) => threads.choose(params.id, body)),
  );
  app.post(
    "/api/chats/:id/stop",
    done(({ params }) => chats.stop(params.id)),
  );
  app.get("/api/accounts/:id/processes", async ({ params }) => accounts.processes(params.id));
  app.post(
    "/api/accounts/:id/processes/:pid/stop",
    done(({ params }) => accounts.stopProcess(params.id, Number(params.pid))),
  );
}

/** The audit log, as the user sees it: every chat. */
function historyRoutes(app, { audit }) {
  app.get("/api/history", async ({ query }) =>
    query.q?.trim() ? audit.search(query.q, userCaller, HISTORY_RESULTS) : audit.chats(userCaller, HISTORY_CHATS),
  );
  app.get("/api/history/:id", async ({ params }) => {
    const chat = audit.chat(Number(params.id), userCaller);
    if (!chat) throw new UserError("Chat not found", 404);
    return chat;
  });
}

function clientRoutes(app, { clients }) {
  app.post("/api/clients", async ({ body }) => clients.create(body));
  app.delete(
    "/api/clients/:id",
    done(({ params }) => clients.revoke(params.id)),
  );
}

/** The Telegram chats Kahya follows: their settings, who is heard and what was written. */
function telegramRoutes(app, { telegramChannels: channels, telegram, telegramPoller, coordinator }) {
  const describe = (channel) => ({ ...channel, connection: telegramPoller.status(channel.bot_id) });
  app.get("/api/telegram", async () => channels.list().map(describe));
  app.post("/api/telegram", async ({ body }) => channels.add(body));
  app.get("/api/telegram/:id", async ({ params }) => ({
    ...describe(channels.get(params.id)),
    people: channels.participants(params.id),
    messages: telegram.timeline(params.id),
  }));
  app.patch(
    "/api/telegram/:id",
    done(({ params, body }) => channels.update(params.id, body)),
  );
  app.delete(
    "/api/telegram/:id",
    done(({ params }) => channels.remove(params.id)),
  );
  app.post(
    "/api/telegram/:id/people",
    done(({ params, body }) => channels.setLevel(params.id, body.sender, body.level)),
  );
  app.post(
    "/api/telegram/:id/messages",
    done(({ params, body }) => telegram.say(params.id, { text: body.text })),
  );
  app.post(
    "/api/telegram/:id/forget",
    done(({ params }) => coordinator.startNewConversation(channels.get(params.id).conversation)),
  );
}

/** The board of a workspace, as its owner uses it: every call here is the user's own. */
function boardRoutes(app, { board, cardOrigin }) {
  app.get("/api/board/:workspace", async ({ params }) => board.board(params.workspace));
  app.put(
    "/api/board/:workspace/standard",
    done(({ params, body }) => board.saveStandard(params.workspace, body)),
  );
  app.post("/api/board/:workspace/cards", async ({ params, body }) =>
    board.add({ ...body, workspace: params.workspace }),
  );
  app.get("/api/cards/:id", async ({ params }) => {
    const card = board.get(params.id);
    return { ...card, origin: cardOrigin.of(card) };
  });
  app.patch("/api/cards/:id", async ({ params, body }) => board.update(params.id, body));
  app.post("/api/cards/:id/notes", async ({ params, body }) => board.comment(params.id, body.text));
  app.post("/api/cards/:id/decision", async ({ params, body }) => board.decide(params.id, body));
  app.post("/api/cards/:id/tasks", async ({ params, body }) => board.start(params.id, body));
  app.post(
    "/api/cards/:id/archive",
    done(({ params }) => board.archive(params.id)),
  );
}

/** The user's own order in the menu: pins and the folders they are in. */
function pinRoutes(app, { pins }) {
  app.post("/api/pins", async ({ body }) => pins.pin(body));
  app.patch(
    "/api/pins/:id",
    done(({ params, body }) => pins.move(params.id, body.folder_id)),
  );
  app.delete(
    "/api/pins/:id",
    done(({ params }) => pins.unpin(params.id)),
  );
  app.post("/api/pin-folders", async ({ body }) => pins.addFolder(body));
  app.patch(
    "/api/pin-folders/:id",
    done(({ params, body }) => pins.updateFolder(params.id, body)),
  );
  app.delete(
    "/api/pin-folders/:id",
    done(({ params }) => pins.removeFolder(params.id)),
  );
}

/** What waits for the owner, and the owner's answers. */
function inboxRoutes(app, { inbox, ownerJobs, guests, agentImage, notifications }) {
  app.post(
    "/api/image/build",
    done(() => agentImage.build()),
  );
  app.get("/api/inbox", async () => inbox.list());
  app.get("/api/notifications", async () => notifications.list());
  app.post(
    "/api/notifications/seen",
    done(({ body }) => notifications.markSeen(body.at)),
  );
  app.post(
    "/api/jobs/:id",
    done(({ params, body }) => ownerJobs.settle(params.id, body)),
  );
  app.get("/api/guests", async () => guests.granted());
  app.post(
    "/api/guests/:id/grant",
    done(({ params, body }) => guests.grant(params.id, body)),
  );
  app.post(
    "/api/guests/:id/refuse",
    done(({ params }) => guests.refuse(params.id)),
  );
  app.delete(
    "/api/guests/:id",
    done(({ params }) => guests.revoke(params.id)),
  );
}

/** How the page looks. The style sheet itself is /theme.css. */
function themeRoutes(app, { themes }) {
  app.get("/api/themes", async () => themes.list());
  app.post("/api/themes", async ({ body }) => themes.add(body));
  app.put(
    "/api/theme",
    done(({ body }) => themes.choose(body)),
  );
  app.delete(
    "/api/themes/:id",
    done(({ params }) => themes.remove(params.id)),
  );
}

const NAV_CHATS = 8;

async function describeState(services) {
  const { registry, engines, instructions, tasks, runner, runtime, coordinator, clients, audit, board, pins } =
    services;
  const { threads, inbox, config, agentImage, themes, notifications } = services;
  const accounts = registry.accounts().map(async (account) => ({
    ...account,
    auth: parseOrNull(account.auth),
    quota: parseOrNull(account.quota),
    usage: tasks.accountUsage(account.id),
    busy: runner.isBusy(account.id),
    container: await runtime.state(account),
    models: services.accounts.knownModels(account),
  }));
  return {
    workspaces: registry.allWorkspaces(),
    engines: engines.list().map(describeEngine),
    accounts: await Promise.all(accounts),
    projects: registry.projects(),
    removedProjects: registry.removedProjects(),
    removedAccounts: registry.removedAccounts(),
    skills: instructions.list("skill"),
    guardians: instructions.list("guardian"),
    clients: clients.list(),
    profiles: agentProfiles.map(({ id, name, description }) => ({ id, name, description })),
    chats: audit.chats(userCaller, NAV_CHATS),
    open: tasks.open(),
    coordBusy: !!coordinator.currentTurn,
    decisions: board.waiting(),
    pins: pins.list(),
    threads: threads.list(),
    archivedChats: threads.archived().length,
    waiting: inbox.count(),
    unread: notifications.unread(),
    theme: themes.chosen(),
    guestAddress: config.guestAddress,
    image: await agentImage.status(),
  };
}

const describeEngine = (engine) => ({
  id: engine.id,
  name: engine.name,
  note: engine.note || "",
  experimental: !!engine.experimental,
  supportsLocalModel: !!engine.supportsLocalModel,
  canCoordinate: !!engine.coordinator,
  skillsDir: engine.skillsDir,
  clientGuard: engine.client?.guard || null,
});
