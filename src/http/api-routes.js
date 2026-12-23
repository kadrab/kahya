import { UserError } from "../errors.js";
import { SHARED_SCOPE } from "../services/skill-library.js";
import { diffView } from "./diff-view.js";

const parseOrNull = (text) => text && JSON.parse(text);

/** JSON endpoints for the UI. No business rules here, only calls to services. */
export function apiRoutes(app, services) {
  registryRoutes(app, services);
  networkRoutes(app, services);
  accountRoutes(app, services);
  taskRoutes(app, services);
  chatRoutes(app, services);
  clientRoutes(app, services);
}

const done = (action) => async (request) => {
  await action(request);
  return {};
};

function registryRoutes(app, { registry, engines, skills, bus, ...services }) {
  app.get("/api/state", () => describeState({ registry, engines, skills, ...services }));
  app.post("/api/workspaces", async ({ body }) => registry.addWorkspace(body));
  app.patch(
    "/api/workspaces/:id",
    done(({ params, body }) => registry.updateWorkspace(params.id, body)),
  );
  app.post("/api/projects", async ({ body }) => registry.addProject(body));
  app.patch(
    "/api/projects/:id",
    done(({ params, body }) => registry.updateProject(params.id, body)),
  );
  app.delete(
    "/api/projects/:id",
    done(({ params }) => registry.removeProject(params.id)),
  );
  app.post("/api/engines", async ({ body }) => engines.addCustom(body));
  app.post(
    "/api/skills",
    done(({ body }) => {
      if (body.scope !== SHARED_SCOPE) registry.requireWorkspace(body.scope);
      skills.save(body);
      bus.emit("change", { what: "skills" });
    }),
  );
}

function networkRoutes(app, { network }) {
  app.get("/api/workspaces/:id/network", async ({ params }) => network.describe(params.id));
  app.patch(
    "/api/workspaces/:id/network",
    done(({ params, body }) => network.update(params.id, body)),
  );
}

function accountRoutes(app, { registry, accounts, limits, runtime, runner, bus }) {
  const changed = () => bus.emit("change", { what: "accounts" });
  app.post("/api/accounts", async ({ body }) => registry.addAccount(body));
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

function taskRoutes(app, { tasks, taskService, runner }) {
  app.get("/api/tasks", async ({ query }) => tasks.list(query));
  app.post("/api/tasks", async ({ body }) => taskService.dispatch(body));
  app.get("/api/tasks/:id", async ({ params }) => ({
    ...taskService.get(params.id),
    reviews: tasks.reviewsOf(params.id),
    turns: tasks
      .turns(params.id)
      .map((turn) => ({ ...turn, events: tasks.events(turn.id), event_count: tasks.eventCount(turn.id) })),
  }));
  app.get("/api/tasks/:id/diff", async ({ params }) => diffView(await taskService.diff(params.id)));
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

function chatRoutes(app, { chat, coordinator }) {
  app.get("/api/chat", async () => chat.recent());
  app.post(
    "/api/chat",
    done(({ body }) => coordinator.ask(body.text)),
  );
  app.post(
    "/api/chat/stop",
    done(() => coordinator.stop()),
  );
  app.post(
    "/api/chat/new",
    done(() => coordinator.startNewConversation()),
  );
}

function clientRoutes(app, { clients }) {
  app.post("/api/clients", async ({ body }) => clients.create(body));
  app.delete(
    "/api/clients/:id",
    done(({ params }) => clients.revoke(params.id)),
  );
}

async function describeState({ registry, engines, skills, tasks, runner, runtime, coordinator, clients }) {
  const accounts = registry.accounts().map(async (account) => ({
    ...account,
    auth: parseOrNull(account.auth),
    quota: parseOrNull(account.quota),
    usage: tasks.accountUsage(account.id),
    busy: runner.isBusy(account.id),
    container: await runtime.state(account),
  }));
  return {
    workspaces: registry.allWorkspaces(),
    engines: engines.list().map(describeEngine),
    accounts: await Promise.all(accounts),
    projects: registry.projects(),
    removedProjects: registry.removedProjects(),
    skills: skills.all(),
    clients: clients.list(),
    open: tasks.open(),
    coordBusy: !!coordinator.currentTurn,
  };
}

const describeEngine = (engine) => ({
  id: engine.id,
  name: engine.name,
  note: engine.note || "",
  experimental: !!engine.experimental,
  supportsLocalModel: !!engine.supportsLocalModel,
  canCoordinate: !!engine.coordinator,
  clientGuard: engine.client?.guard || null,
});
