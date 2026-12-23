import {
  h,
  api,
  app,
  act,
  toast,
  icon,
  badge,
  select,
  draftArea,
  markdown,
  go,
  coordinator,
  workspaces,
  accountsIn,
  projectsIn,
  wsOf,
  accOf,
  pending,
} from "./lib.js";
import { welcome } from "./welcome.js";

const COORDINATOR = "";
let target = null; // COORDINATOR or a workspace id
let project = "";
let account = "";

export async function chatPage() {
  const messages = await api("/chat");
  const coord = coordinator();
  const areas = workspaces();
  if (!isValidTarget(coord, areas)) target = coord ? COORDINATOR : (areas[0]?.id ?? null);
  const canSend = target !== null;
  const log = h(
    ".log",
    { "aria-live": "polite", "data-bottom": true },
    messages.map(message),
    app.state.coordBusy && thinking(),
    !messages.length && welcome(areas, canSend),
  );
  return h(".chat-page", {}, h("section.chat", {}, log, canSend && composer(coord, areas, messages)), rail());
}

const isValidTarget = (coord, areas) => (target === COORDINATOR ? !!coord : areas.some((area) => area.id === target));

const thinking = () =>
  h(
    ".thinking",
    {},
    "The coordinator is thinking",
    h("button.quiet", { onclick: act(() => api("/chat/stop", {})) }, "Stop"),
  );

const newConversation = act(async () => {
  await api("/chat/new", {});
  toast("The coordinator starts fresh with your next message.");
});
/** Only useful when something was said since the last start. */
const canStartNew = (messages) => messages.length > 0 && messages.at(-1).role !== "divider" && !app.state.coordBusy;

const message = (m) =>
  h(
    `.msg.${m.role}`,
    {},
    m.role === "coordinator" ? markdown(m.text) : h("p", {}, m.text),
    m.task_id && h("button.link", { onclick: () => go("#/tasks/" + m.task_id) }, `Open task ${m.task_id}`),
  );

function composer(coord, areas, messages) {
  const w = target ? wsOf(target) : null;
  const choose = (id) => {
    target = id;
    project = account = "";
    app.render();
  };
  const chip = (id, label, color) =>
    h(
      "button.chip",
      { color, "aria-pressed": String(target === id), onclick: () => choose(id) },
      color && h("i.swatch"),
      label,
    );
  const send = act(async () => {
    const text = area.value.trim();
    if (!text) return;
    if (!w) {
      await api("/chat", { text });
      clear();
      return;
    }
    const t = await api("/tasks", {
      prompt: text,
      workspace: w.id,
      project: project ? Number(project) : undefined,
      account: account || undefined,
    });
    clear();
    toast(`Task ${t.id} sent to ${accOf(t.account_id).name}.`);
    go("#/tasks/" + t.id);
  });
  const clear = () => {
    app.drafts.chat = area.value = "";
  };
  const area = draftArea("chat", {
    rows: 3,
    "aria-label": "Task",
    placeholder: w ? `Describe a task for ${w.name}` : "Describe a task and let the coordinator route it",
    onkeydown: (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        send(e);
      }
    },
  });
  return h(
    ".composer" + (w ? ".aimed" : ""),
    { color: w?.color },
    h(
      ".chips",
      { role: "group", "aria-label": "Where should the task go" },
      coord && chip("", "Let coordinator choose"),
      areas.map((a) => chip(a.id, a.name, a.color)),
    ),
    area,
    h(
      ".composer-foot",
      {},
      w ? workspaceOptions(w) : coordinatorOptions(messages),
      h("button.main.square", { "aria-label": "Send", title: "Send (Enter)", onclick: send }, icon("send")),
    ),
  );
}

function workspaceOptions(w) {
  const projects = projectsIn(w.id);
  const accounts = accountsIn(w.id);
  return [
    projects.length > 1 &&
      select([["", "Choose a project"], ...projects.map((p) => [String(p.id), p.name])], project, {
        "aria-label": "Project",
        onchange: (e) => (project = e.target.value),
      }),
    accounts.length > 1 &&
      select([["", "Default account"], ...accounts.map((a) => [a.id, a.name])], account, {
        "aria-label": "Account",
        onchange: (e) => (account = e.target.value),
      }),
    h("p.mute.grow", {}, accounts.length ? `Goes straight to ${w.name}.` : `${w.name} has no accounts yet.`),
  ];
}

const coordinatorOptions = (messages) => [
  h("p.mute.grow", {}, "Your message goes to the coordinator account."),
  canStartNew(messages) && h("button.quiet", { onclick: newConversation }, "New conversation"),
];

function rail() {
  const open = app.state.open,
    live = open.filter((t) => !pending(t)),
    wait = open.filter(pending);
  const group = (title, list, empty) =>
    h("section", {}, h("h2", {}, title), list.length ? list.map(card) : h("p.mute", {}, empty));
  return h(
    "aside.rail",
    { "aria-label": "Open tasks" },
    group("Needs approval", wait, "Nothing is waiting."),
    group("Running now", live, "Nothing is running."),
  );
}
const card = (t) =>
  h(
    "button.job",
    { color: wsOf(t.workspace_id).color, onclick: () => go("#/tasks/" + t.id) },
    h("strong", {}, t.title),
    h("span.mute", {}, `${wsOf(t.workspace_id).name}, ${accOf(t.account_id).name}`),
    pending(t) ? h("span.mute", {}, `${t.changed} ${t.changed === 1 ? "file" : "files"} changed`) : badge(t),
  );
