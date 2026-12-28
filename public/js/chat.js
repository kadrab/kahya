import { h, api, app, act, toast, icon, select, draftArea, markdown, go, menu, time, face } from "./lib.js";
import { coordinator, workspaces, accountsIn, projectsIn, wsOf } from "./lib.js";
import { chatActions } from "./chat-actions.js";
import { modelPicker } from "./models.js";
import { layoutOption, setLayoutOption, splitter } from "./panes.js";
import { panel } from "./panel.js";
import { loadRun, runChat, said } from "./run.js";
import { welcome } from "./welcome.js";

const COORDINATOR = "coordinator";
const DEFAULT = "default";

/** On a narrow screen the panel covers the chat, so it starts closed there. */
const NARROW = matchMedia("(max-width: 1100px)");
let openOnNarrow = false;
const panelHidden = (part) => (NARROW.matches ? !(openOnNarrow || part) : layoutOption("railHidden"));
function setPanelHidden(view, hidden) {
  openOnNarrow = !hidden;
  if (!NARROW.matches) setLayoutOption("railHidden", hidden);
  if (hidden && NARROW.matches) return go("#/chat/" + view.id); // also leaves a task the address named
  app.render();
}

// What the next new chat starts with.
let target = null; // a workspace id, or null to let the coordinator choose
let project = "";
let who = COORDINATOR;
let profile = "";
let model = ""; // of whoever answers; empty for that account's own

/** A chat with what it led to beside it, or the start of a new one. */
export async function chatPage(id, part) {
  if (!id) return newChat();
  const view = await api("/chats/" + id).catch((error) => ({ error: error.message }));
  if (view.error) return h(".page", {}, h("header.page-head", {}, h("h1", {}, "Chat")), h("p.bad", {}, view.error));
  const direct = view.kind === "direct" && view.origin_task_id ? await loadRun(view.origin_task_id) : null;
  const side = panelHidden(part) ? null : await panel(view, part, () => setPanelHidden(view, true));
  return h(
    `.chat-page${side ? "" : ".rail-hidden"}${layoutOption("railWide") && side ? ".rail-wide" : ""}`,
    { color: wsOf(view.workspace_id).color },
    h(
      "section.chat",
      {},
      head(view, !side),
      direct ? h(".log", { "data-scroll": "run-" + view.id }, runChat(direct)) : talk(view),
    ),
    side && splitter("rail"),
    side,
  );
}

function head(view, panelHidden) {
  const area = wsOf(view.workspace_id);
  const project = app.state.projects.find((item) => item.id === view.project_id);
  const showPanel = () => setPanelHidden(view, false);
  return h(
    "header.chat-head",
    {},
    h("h1", {}, view.title),
    area.id
      ? h("span.chip.fixed", { color: area.color }, h("i.swatch"), area.name)
      : h("span.chip.fixed", {}, "No workspace yet"),
    project && h("span.chip.fixed", {}, project.name),
    panelHidden && h("button", { onclick: showPanel }, icon("side"), "Panel"),
    menu("chat-" + view.id, "More", chatActions(view)),
  );
}

/** A chat with the coordinator: what was said, and a place to go on. */
function talk(view) {
  const stop = act(() => api(`/chats/${view.id}/stop`, {}));
  return [
    h(
      ".log",
      { "aria-live": "polite", "data-bottom": true },
      view.messages.map((item) => message(view, item)),
      view.replying && h(".thinking", {}, "The coordinator is replying", h("button.quiet", { onclick: stop }, "Stop")),
    ),
    view.archived_at
      ? h("p.mute", {}, "This chat was archived. Restore it from the menu at the top to go on.")
      : composer(view),
  ];
}

function message(view, m) {
  if (m.role === "divider") return h(".msg.divider", {}, m.text);
  if (m.role === "outside")
    return h("p.passed.mute", {}, `${time(m.at)}: your answer was passed on to the coordinator.`);
  if (m.role === "user") return said(face("you"), "You", time(m.at), h("p.asked", {}, m.text));
  const about = m.task_id && h("a.link", { href: `#/chat/${view.id}/${m.task_id}` }, `Open task ${m.task_id}`);
  const body = m.role === "error" ? h("p.bad", {}, m.text) : markdown(m.text);
  return said(face("coordinator"), "Coordinator", time(m.at), body, about);
}

/** Sends on Enter; Shift and Enter makes a new line. */
const onEnter = (send) => (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  send(event);
};

function composer(view) {
  const key = "chat-" + view.id;
  const send = act(async () => {
    const text = area.value.trim();
    if (!text) return;
    await api("/chats/" + view.id, { text });
    app.drafts[key] = area.value = "";
  });
  const area = draftArea(key, {
    rows: 3,
    "aria-label": "Message",
    placeholder: view.workspace_id
      ? `Go on in this chat. It stays with ${wsOf(view.workspace_id).name}.`
      : "Go on in this chat",
    onkeydown: onEnter(send),
  });
  return h(
    ".composer",
    {},
    area,
    h(
      ".composer-foot",
      {},
      h(".picks", {}, whoAnswers(view)),
      h("button.main.square", { "aria-label": "Send", title: "Send (Enter)", onclick: send }, icon("send")),
    ),
  );
}

/** Which model replies here and who does the work. Nothing chosen leaves both to the coordinator and its account. */
function whoAnswers(view) {
  const set = async (changes) => {
    await api(`/chats/${view.id}/model`, changes, "PUT");
    await app.refresh();
  };
  const main = coordinator();
  const accounts = view.workspace_id ? accountsIn(view.workspace_id) : [];
  const worker = accounts.find((account) => account.id === view.work_account_id);
  return [
    main && modelPicker(main, view.model, (model) => set({ model }), "Replies with"),
    accounts.length > 0 &&
      h(
        "label.pick",
        {},
        "Work goes to",
        select(
          [["", "Coordinator chooses"], ...accounts.map((account) => [account.id, account.name])],
          worker?.id ?? "",
          {
            "data-hold": true,
            onchange: act(async (event) => {
              event.target.blur();
              await set({ work_account: event.target.value, work_model: "" });
            }),
          },
        ),
      ),
    worker &&
      modelPicker(worker, view.work_model, (model) => set({ work_account: worker.id, work_model: model }), "with"),
  ];
}

// --- a new chat
function newChat() {
  const coord = coordinator();
  const areas = workspaces();
  if (target && !areas.some((area) => area.id === target)) target = null;
  if (!coord && !target) target = areas[0]?.id ?? null;
  if (!coord && who === COORDINATOR) who = DEFAULT;
  const canSend = !!(coord || target);
  return h(
    ".chat-page.rail-hidden",
    { color: wsOf(target).color },
    h("section.chat", {}, h(".log", {}, welcome(areas, canSend)), canSend && starter(coord, areas)),
  );
}

function starter(coord, areas) {
  const area = target ? wsOf(target) : null;
  const choose = (id) => () => {
    target = id;
    project = "";
    who = coord ? COORDINATOR : DEFAULT;
    profile = "";
    model = "";
    app.render();
  };
  const chip = (id, label, color) =>
    h(
      "button.chip",
      { color, "aria-pressed": String(target === id), onclick: choose(id) },
      color && h("i.swatch"),
      label,
    );
  const send = act(async () => {
    const text = field.value.trim();
    if (!text) return;
    const sent = await api("/chats", {
      ...{ text, workspace: target || undefined, project: project ? Number(project) : undefined },
      ...{ who, profile: profile || undefined, model: model || undefined },
    });
    app.drafts.chat = field.value = "";
    if (sent.task) toast(`Task ${sent.task} started.`);
    await app.refresh();
    go("#/chat/" + sent.thread);
  });
  const field = draftArea("chat", {
    rows: 3,
    "aria-label": "Message",
    placeholder: area
      ? `Describe what should be done in ${area.name}`
      : "Describe a task and let the coordinator route it",
    onkeydown: onEnter(send),
  });
  return h(
    ".composer" + (area ? ".aimed" : ""),
    {},
    h(
      ".chips",
      { role: "group", "aria-label": "Where the chat belongs" },
      coord && chip(null, "Let coordinator choose"),
      areas.map((item) => chip(item.id, item.name, item.color)),
    ),
    field,
    h(
      ".composer-foot",
      {},
      area
        ? h(".picks", {}, options(area, coord))
        : [
            h("p.mute.grow", {}, "The coordinator picks the workspace; the chat then stays with it."),
            modelPicker(coord, model, pickModel),
          ],
      h("button.main.square", { "aria-label": "Send", title: "Send (Enter)", onclick: send }, icon("send")),
    ),
  );
}

const pickModel = (name) => {
  model = name;
  app.render();
};

/** For a chat that starts in a workspace: which project, and who does the work. */
function options(area, coord) {
  const projects = projectsIn(area.id);
  const accounts = accountsIn(area.id);
  const set = (assign) => (event) => {
    assign(event.target.value);
    app.render();
  };
  const direct = who !== COORDINATOR;
  const byDefault = accounts.find((account) => account.id === area.default_account_id) || accounts[0];
  const answering = direct ? accounts.find((account) => account.id === who) || byDefault : coord;
  const workers = [
    ...(coord ? [[COORDINATOR, "Coordinator splits the work"]] : []),
    [DEFAULT, "Default account"],
    ...accounts.map((account) => [account.id, `${account.name} only`]),
  ];
  return [
    projects.length > 0 &&
      h(
        "label.pick",
        {},
        "Project",
        select(
          [["", direct ? "Choose" : "Coordinator picks"], ...projects.map((p) => [String(p.id), p.name])],
          project,
          {
            onchange: set((value) => (project = value)),
          },
        ),
      ),
    h("label.pick", {}, "Who works", select(workers, who, { onchange: set((value) => ((who = value), (model = ""))) })),
    answering && modelPicker(answering, model, pickModel),
    direct &&
      app.state.profiles.map(({ id, name, description }) =>
        h(
          "button.chip",
          {
            title: description,
            "aria-pressed": String(profile === id),
            onclick: set(() => (profile = profile === id ? "" : id)),
          },
          name,
        ),
      ),
    h("span.grow"),
    !accounts.length && h("p.mute", {}, `${area.name} has no accounts yet.`),
  ];
}
