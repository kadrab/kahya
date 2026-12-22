import {
  h,
  api,
  app,
  act,
  toast,
  badge,
  select,
  fold,
  draftArea,
  markdown,
  icon,
  go,
  time,
  num,
  workspaces,
  accountsIn,
  wsOf,
  accOf,
} from "./lib.js";

let filter = "";
export const showAccount = (id) => {
  filter = "account:" + id;
  go("#/tasks");
};

export async function tasksPage(id) {
  const [kind, value] = filter.split(":");
  const [list, task] = await Promise.all([
    api("/tasks" + (filter ? `?${kind}=${encodeURIComponent(value)}` : "")),
    id ? detail(id).catch((e) => h("section.detail", {}, h("p.bad", {}, e.message))) : null,
  ]);
  const options = [
    ["", "All tasks"],
    ...workspaces().flatMap((w) => [
      ["workspace:" + w.id, w.name],
      ...accountsIn(w.id).map((a) => ["account:" + a.id, `${w.name}, ${a.name}`]),
    ]),
  ];
  return h(
    ".tasks-page" + (id ? ".has-detail" : ""),
    {},
    h(
      "section.list",
      { "data-scroll": "list" },
      h(
        "header.list-head",
        {},
        h("h1", {}, "Tasks"),
        select(options, filter, {
          "aria-label": "Filter tasks",
          onchange: (e) => {
            filter = e.target.value;
            app.render();
          },
        }),
      ),
      list.length
        ? list.map((t) => row(t, id))
        : h("p.mute.pad", {}, filter ? "No tasks match this filter." : "No tasks yet. Send the first one from Chat."),
    ),
    task ||
      h("section.detail.empty", {}, h("p.mute", {}, "Pick a task on the left to see its prompt, output and changes.")),
  );
}

const row = (t, current) =>
  h(
    "button.row",
    {
      color: wsOf(t.workspace_id).color,
      "aria-current": String(t.id) === current && "true",
      onclick: () => go("#/tasks/" + t.id),
    },
    h("strong", {}, t.title),
    h("span.mute", {}, `${wsOf(t.workspace_id).name}, ${accOf(t.account_id).name}`),
    badge(t),
  );

async function detail(id) {
  const [task, diff] = await Promise.all([
    api("/tasks/" + id),
    api(`/tasks/${id}/diff`).catch((e) => ({ files: [], patch: "", error: e.message })),
  ]);
  const account = accOf(task.account_id);
  const live = ["queued", "running"].includes(task.status);
  const hasChanges = diff.files.length > 0;
  return h(
    "section.detail",
    { color: wsOf(task.workspace_id).color, "data-scroll": "detail-" + id },
    detailHead(task, live),
    task.turns.map((t) => turn(t, account)),
    diff.error && h("p.bad", {}, diff.error),
    hasChanges && changes(id, diff),
    hasChanges && !live && !task.applied_at && approval(task, diff.files.length),
    !live && followUp(id, account),
  );
}

function detailHead(task, live) {
  const stop = act(() => api(`/tasks/${task.id}/cancel`, {}));
  const project = app.state.projects.find((p) => p.id === task.project_id);
  return h(
    "header.detail-head",
    {},
    h(
      ".detail-title",
      {},
      h("h1", {}, task.title),
      live && h("button", { onclick: stop }, "Stop"),
      h("button.quiet.square", { "aria-label": "Back to the list", onclick: () => go("#/tasks") }, icon("close")),
    ),
    h(
      "dl.facts",
      {},
      fact("Status", badge(task)),
      fact("Workspace", h("span.area", {}, h("i.swatch"), wsOf(task.workspace_id).name)),
      fact("Account", accOf(task.account_id).name),
      fact("Project", project?.name || "None"),
      fact("Sent by", sender(task)),
      task.skills.length > 0 && fact("Skills", task.skills.join(", ")),
      task.reason && fact("Why this account", task.reason),
    ),
  );
}

function sender({ source, client_id: clientId }) {
  if (source === "client") return app.state.clients.find((c) => c.id === clientId)?.name || clientId;
  return { user: "You", coordinator: "Coordinator" }[source];
}

function approval(task, count) {
  const apply = act(async () => {
    const { files } = await api(`/tasks/${task.id}/apply`, {});
    toast(`${files} ${files === 1 ? "file" : "files"} applied to the project. Nothing was committed.`);
  });
  const dismiss = act(async () => {
    await api(`/tasks/${task.id}/close`, {});
    toast("Removed from the approval list. The changes are kept here.");
  });
  const note = ` They are not in your project yet${task.closed_at ? "; removed from the approval list" : ""}.`;
  return h(
    ".approve",
    {},
    h("p", {}, h("strong", {}, `${count} ${count === 1 ? "file" : "files"} changed.`), note),
    !task.closed_at && h("button", { onclick: dismiss }, "Dismiss"),
    h("button.main", { onclick: apply }, "Apply to project"),
  );
}

function followUp(id, account) {
  const key = "task-" + id;
  const placeholder = `Continue with ${account.name} in the same context`;
  const area = draftArea(key, { rows: 2, placeholder, "aria-label": "Follow-up message" });
  const send = act(async () => {
    await api(`/tasks/${id}/continue`, { prompt: area.value });
    app.drafts[key] = area.value = "";
  });
  return h(".follow", {}, area, h("button", { onclick: send }, "Continue"));
}

const fact = (k, v) => h("div", {}, h("dt", {}, k), h("dd", {}, v));

function turn(r, a) {
  const facts = [
    time(r.created_at),
    r.model || "default model",
    r.tokens_in + r.tokens_out > 0 && `${num(r.tokens_in)} tokens in, ${num(r.tokens_out)} out`,
  ]
    .filter(Boolean)
    .join(", ");
  return h(
    "article.turn",
    {},
    h(".ask", {}, h("p", {}, r.prompt)),
    h(
      ".answer",
      {},
      h("p.mute", {}, `${a.name}, ${facts}`),
      r.error && h("pre.bad", {}, r.error),
      r.report && report(r.report),
      r.events.length > 0 &&
        fold(
          "out-" + r.id,
          `Full output, ${r.events.length} ${r.events.length === 1 ? "step" : "steps"}`,
          h("pre", { "data-turn": r.id, "data-scroll": "out-" + r.id }, r.events.map(eventLine)),
          r.status === "running",
        ),
      r.status === "running" && !r.events.length && h("pre", { "data-turn": r.id }),
      r.status === "queued" && h("p.mute", {}, "Starts when the account finishes its current task."),
    ),
  );
}
export const eventLine = (e) =>
  h("span." + ({ tool: "tool", error: "bad", log: "mute" }[e.kind] || "text"), {}, e.text + "\n");

const LABELS = ["Status", "Changes", "Tests", "Open items"];
function report(text) {
  const found = [];
  for (const l of text.split("\n")) {
    const m = /^\s*\**([^:*]+)\**:\**\s*(.*)/.exec(l),
      k = m && LABELS.find((x) => x === m[1].trim());
    if (k) found.push([k, m[2]]);
    else if (found.length) found.at(-1)[1] += "\n" + l;
  }
  if (!found.length) return markdown(text);
  return h(
    "dl.report",
    {},
    found.map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", {}, markdown(v.trim() || "Not stated")))),
  );
}

function changes(id, d) {
  const parts = d.patch.split(/^(?=diff --git )/m).filter(Boolean);
  return h(
    "section.changes",
    {},
    h("h2", {}, "Changes"),
    d.files.map((f, i) =>
      fold(
        `diff-${id}-${f.file}`,
        [h("span.file", {}, f.file), h("span.add", {}, "+" + f.add), h("span.del", {}, "−" + f.del)],
        h(
          "pre.diff",
          {},
          (parts[i] || "")
            .trimEnd()
            .split("\n")
            .filter((l) => !/^(diff --git|index |--- |\+\+\+ )/.test(l))
            .map((l) =>
              h("span" + (l[0] === "+" ? ".add" : l[0] === "-" ? ".del" : l[0] === "@" ? ".mute" : ""), {}, l + "\n"),
            ),
        ),
        d.files.length <= 3,
      ),
    ),
    d.truncated && h("p.mute", {}, "The rest is hidden because it is too long."),
  );
}
