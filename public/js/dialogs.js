import {
  $,
  h,
  api,
  app,
  act,
  toast,
  select,
  icon,
  terminalTheme,
  COORD,
  wsOf,
  accOf,
  go,
  workspaces,
  projectsIn,
} from "./lib.js";
import { folderField } from "./folder-field.js";

const dlg = $("#dlg");
export const input = (p = {}) => h("input", p);
const closeButton = () =>
  h("button.quiet.square", { type: "button", "aria-label": "Close", onclick: () => dlg.close() }, icon("close"));

// The close event arrives later; without waiting it would look like the next dialog was closed.
const closed = () =>
  new Promise((done) => {
    dlg.addEventListener("close", done, { once: true });
    dlg.close();
  });

// fields: [name, label, element, hint]. A fieldset is a group that labels its own parts and has a `value` of its own.
export function form(title, fields, submit, ok = "Save", after) {
  const read = () =>
    Object.fromEntries(fields.map(([name, , el]) => [name, el.type === "checkbox" ? el.checked : el.value]));
  const onsubmit = async (e) => {
    e.preventDefault();
    const b = e.submitter;
    b.disabled = true;
    try {
      const r = await submit(read());
      await closed();
      await app.refresh();
      after?.(r);
    } catch (x) {
      toast(x.message);
    }
    b.disabled = false;
  };
  dlg.className = "";
  dlg.replaceChildren(
    h(
      "form",
      { onsubmit },
      h(".dlg-head", {}, h("h2", {}, title), closeButton()),
      fields.map(([, label, el, hint]) =>
        el.localName === "fieldset"
          ? el
          : el.type === "checkbox"
            ? h("label.check", {}, el, h("span", {}, label, hint && h("small", {}, hint)))
            : h("label", {}, h("span", {}, label), el, hint && h("small", {}, hint)),
      ),
      h(
        ".dlg-foot",
        {},
        h("button", { type: "button", onclick: () => dlg.close() }, "Cancel"),
        h("button.main", {}, ok),
      ),
    ),
  );
  dlg.showModal();
}

export const newWorkspace = () =>
  form(
    "New workspace",
    [
      ["name", "Name", input({ required: true, placeholder: "Workspace 1" }), "A client, team or topic."],
      [
        "hints",
        "Topic hints",
        input({ placeholder: "billing, mobile app" }),
        "Separate with commas. Helps to recognise work that belongs here.",
      ],
    ],
    (v) => api("/workspaces", v),
    "Add workspace",
    ({ id }) => go("#/workspace/" + id),
  );

export function editWorkspace(w, accounts) {
  const share = input({ type: "checkbox" });
  share.checked = !!w.share_reports;
  form(
    `${w.name} settings`,
    [
      ["hints", "Topic hints", input({ value: w.hints }), "Separate with commas."],
      [
        "default_account_id",
        "Default account",
        select(
          accounts.map((a) => [a.id, a.name]),
          w.default_account_id,
        ),
        "Tasks without a chosen account go here.",
      ],
      [
        "share_reports",
        "Show task reports to the coordinator",
        share,
        "Applies to connected CLIs and the coordinator chat. When off, they only see the task status.",
      ],
    ],
    (v) => api("/workspaces/" + w.id, v, "PATCH"),
  );
}

/** Which hosts the accounts of a workspace may reach. */
export async function editNetwork(w) {
  const network = await api(`/workspaces/${w.id}/network`);
  const hosts = h("textarea", { rows: 5, placeholder: "api.example.com", value: network.hosts.join("\n") });
  const allow = (host) => (event) => {
    hosts.value = [hosts.value.trim(), host].filter(Boolean).join("\n");
    event.currentTarget.closest("li").remove();
  };
  form(
    `${w.name} network access`,
    [
      [
        "mode",
        "Accounts can reach",
        select(
          [
            ["limited", "Only listed hosts"],
            ["open", "Any public host"],
          ],
          network.mode,
        ),
        "Your computer and local network stay closed in both cases, except for hosts you list.",
      ],
      [
        "hosts",
        "Also allow",
        hosts,
        `One per line, such as github.com, *.example.com or example.com:8443. Always allowed here: ${network.builtIn.join(", ") || "nothing yet"}.`,
      ],
    ],
    (v) => api(`/workspaces/${w.id}/network`, v, "PATCH"),
  );
  if (network.blocked.length)
    $("#dlg .dlg-foot").before(
      h(
        "section.refused",
        {},
        h("h3", {}, "Refused lately"),
        h(
          "ul",
          {},
          network.blocked.map(({ host }) =>
            h("li", {}, h("code", {}, host), h("button", { type: "button", onclick: allow(host) }, "Allow")),
          ),
        ),
      ),
    );
}

export const newProject = (w) =>
  form(
    `Add a folder to ${w.name}`,
    [
      ["path", "Folder path", folderField("Folder path", "Only accounts in this workspace can see this folder.")],
      ["name", "Project name", input(), "Leave empty to use the folder name."],
    ],
    (v) => api("/projects", { ...v, workspace_id: w.id }),
    "Add folder",
  );

/** The project's name, the commands Kahya runs itself in each copy, and what a copy contains. */
export async function editProject(project) {
  const history = input({ type: "checkbox" });
  history.checked = !!project.copy_history;
  const suggested = await api(`/projects/${project.id}/suggestions`).catch(() => ({}));
  const setup = input({ value: project.setup_command, placeholder: suggested.setup || "npm ci" });
  const check = input({ value: project.check_command, placeholder: suggested.check || "npm test" });
  /** Found in the project's own files; the user decides whether Kahya runs it. */
  const offer = (field, command) =>
    command &&
    command !== field.value && [
      " This project suggests ",
      h("code", {}, command),
      " ",
      h("button.link", { type: "button", onclick: () => (field.value = command) }, "Use it"),
    ];
  form(
    `${project.name} settings`,
    [
      [
        "name",
        "Project name",
        input({ value: project.name, required: true }),
        "Coordinators use it to pick a project.",
      ],
      [
        "setup_command",
        "Prepare the copy",
        setup,
        ["Runs once before the agent starts. If it fails, the task stops.", offer(setup, suggested.setup)],
      ],
      [
        "check_command",
        "Check the changes",
        check,
        [
          "Runs after the agent when files changed: put the linters, the type checker and the tests here. You see the result next to the agent's report.",
          offer(check, suggested.check),
        ],
      ],
      [
        "copy_history",
        "Include the git history in copies",
        history,
        "Turn off if old commits hold secrets. Applies to new tasks in a git repository.",
      ],
    ],
    (v) => api("/projects/" + project.id, v, "PATCH"),
  );
}

export function newAccount(area) {
  const isCoordinator = area.id === COORD;
  const engines = app.state.engines.filter((engine) => !isCoordinator || engine.canCoordinate);
  const engineNote = h("span");
  const localUrl = input({ placeholder: "http://localhost:11434/v1" });
  const onchange = () => {
    const engine = engines.find((e) => e.id === engineSelect.value);
    engineNote.textContent = engine.note;
    localUrl.closest("label").hidden = !engine.supportsLocalModel;
  };
  const engineSelect = select(engines.map(engineOption), undefined, { onchange });
  const goodAt = input({ placeholder: "backend, test" });
  form(
    isCoordinator ? "Add the coordinator account" : `Add an account to ${area.name}`,
    [
      ["engine", "CLI", engineSelect, engineNote],
      ["name", "Account name", input({ placeholder: isCoordinator ? "Main account" : `${area.name} Claude` })],
      ...(isCoordinator ? [] : [["good_at", "Good at", goodAt, "The coordinator uses this to pick an account."]]),
      ["local_url", "Local model address", localUrl, "Fill in to use a local model."],
    ],
    async (values) => {
      const local = localUrl.closest("label").hidden ? "" : values.local_url;
      const { id } = await api("/accounts", { ...values, local_url: local, workspace_id: area.id });
      // The account exists from here on; a failed start must not lead to adding it a second time.
      const problem = await api(`/accounts/${id}/start`, {}).then(
        () => null,
        (error) => error.message,
      );
      return { id, local, problem };
    },
    "Add and sign in",
    ({ id, local, problem }) => {
      if (problem) toast(`The account was added, but its container did not start: ${problem}`);
      else if (local) editAccount(accOf(id));
      else terminal(accOf(id), "login");
    },
  );
  onchange();
  if (!isCoordinator)
    $("#dlg .dlg-foot").prepend(
      h("button.quiet.start", { type: "button", onclick: newEngine }, "Define a CLI that is not listed"),
    );
}
const engineOption = (engine) => [engine.id, engine.name + (engine.experimental ? " (experimental)" : "")];

export function newClient() {
  const engines = app.state.engines.filter((engine) => engine.clientGuard);
  const areas = app.state.workspaces.filter((w) => w.id !== COORD).map((w) => [w.id, `Only ${w.name}`]);
  form(
    "Connect a CLI",
    [
      ["engine", "CLI", select(engines.map(engineOption)), "Must be installed and signed in on this computer."],
      [
        "mode",
        "How it connects",
        select([
          ["script", "Scripting: a skill that works in every folder"],
          ["mcp", "MCP: a folder where it can only delegate"],
        ]),
        "Scripting adds a skill named kahya to the CLI's own skills. The CLI then writes one short script per request instead of calling a tool for every step.",
      ],
      ["name", "Connection name", input({ placeholder: "Main Claude" }), "Shows who sent a task."],
      [
        "workspace_id",
        "Access",
        select([["", "All workspaces"], ...areas]),
        "With a single workspace, this session cannot see tasks or reports of the others.",
      ],
    ],
    (values) => api("/clients", values),
    "Create connection",
    () => go("#/connections"),
  );
}

export async function editAccount(a) {
  let models = [];
  try {
    models = await api(`/accounts/${a.id}/models`);
  } catch (e) {
    toast("Could not load the model list: " + e.message);
  }
  const autoResume = input({ type: "checkbox" });
  autoResume.checked = !!a.auto_resume;
  form(
    a.name,
    [
      [
        "model",
        "Model",
        input({ list: "models", value: a.model, placeholder: "CLI default" }),
        models.length ? "Pick from the list or type a name." : "This CLI has no model list; type the name.",
      ],
      ["name", "Account name", input({ value: a.name })],
      ["good_at", "Good at", input({ value: a.good_at })],
      ...(app.state.engines.find((e) => e.id === a.engine)?.supportsLocalModel
        ? [["local_url", "Local model address", input({ value: a.local_url })]]
        : []),
      ...(a.workspace_id === COORD
        ? []
        : [
            [
              "auto_resume",
              "Continue by itself after a usage limit",
              autoResume,
              "An interrupted task goes on here when the limit resets. It never moves to another account.",
            ],
          ]),
    ],
    (v) => api("/accounts/" + a.id, v, "PATCH"),
  );
  dlg.append(
    h(
      "datalist",
      { id: "models" },
      models.map((m) => h("option", { value: m })),
    ),
  );
}

export const newEngine = () =>
  form(
    "Define a CLI",
    [
      ["name", "Name", input({ required: true })],
      ["package", "npm package", input({ placeholder: "@scope/cli" })],
      ["login", "Login command", input({ placeholder: "cli login" })],
      ["status", "Login status command", input({ placeholder: "cli status" })],
      [
        "run",
        "Run command",
        input({ required: true, placeholder: "cli run --model={model} {prompt}" }),
        "{prompt} is required, {model} is optional.",
      ],
      ["tui", "Interactive command", input({ placeholder: "cli" })],
    ],
    (v) => api("/engines", v),
    "Add CLI",
    () => toast("CLI added. You can now choose it when adding an account."),
  );

export function editSkill(s) {
  const scopes = [
    ["shared", "All workspaces"],
    ...app.state.workspaces.filter((w) => w.id !== COORD).map((w) => [w.id, "Only " + w.name]),
  ];
  form(
    s ? s.name : "New skill",
    [
      ["scope", "Scope", select(scopes, s?.scope, { disabled: !!s })],
      [
        "name",
        "Name",
        input({ value: s?.name || "", readonly: !!s, required: true, placeholder: "database-migration" }),
        !s && "Lowercase letters, digits and hyphens.",
      ],
      [
        "description",
        "When should it be used?",
        input({ value: s?.description || "", required: true }),
        "Automatic selection uses this.",
      ],
      ["body", "Instructions", h("textarea", { rows: 10, value: s ? s.text.replace(/^---[\s\S]*?---\s*/, "") : "" })],
    ],
    (v) => api("/skills", v),
  );
}

export function terminal(a, mode) {
  const login = mode === "login",
    w = wsOf(a.workspace_id),
    box = h("div", { id: "term" });
  dlg.className = "wide";
  dlg.replaceChildren(
    h(
      ".dlg-head",
      { color: w.color },
      h("h2", {}, h("i.swatch"), `${w.name}, ${a.name}: ${login ? "sign in" : "CLI"}`),
      closeButton(),
    ),
    h(
      "p.mute",
      {},
      login
        ? `Open the link with the account you use for ${w.name}. If your browser is signed in to another account, switch first.`
        : "What you type here is not recorded in Tasks.",
    ),
    box,
  );
  dlg.showModal();
  const t = new Terminal({ fontSize: 13, theme: terminalTheme(), cursorBlink: true }),
    fit = new FitAddon.FitAddon();
  t.loadAddon(fit);
  t.open(box);
  fit.fit();
  t.focus();
  const ws = new WebSocket(`ws://${location.host}/tty/${a.id}?mode=${mode}`);
  ws.binaryType = "arraybuffer";
  const send = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
  ws.onopen = () => send({ r: [t.rows, t.cols] });
  ws.onmessage = (e) => t.write(typeof e.data === "string" ? e.data : new Uint8Array(e.data));
  ws.onclose = () => t.write("\r\n[session ended]\r\n");
  t.onData((i) => send({ i }));
  t.onResize(({ rows, cols }) => send({ r: [rows, cols] }));
  const onResize = () => fit.fit();
  addEventListener("resize", onResize);
  dlg.addEventListener(
    "close",
    act(async () => {
      removeEventListener("resize", onResize);
      ws.close();
      t.dispose();
      if (login) await checkAccount(a.id);
    }),
    { once: true },
  );
}

export async function checkAccount(id) {
  toast("Checking login and quota…");
  const r = await api(`/accounts/${id}/auth`, {});
  toast(r.ok ? `Signed in: ${r.detail}` : "This account does not look signed in.");
  if (r.ok) await api(`/accounts/${id}/quota`, {});
  await app.refresh();
}

/** What Kahya does with what someone writes in a Telegram chat. */
const TELEGRAM_LEVELS = [
  ["ignore", "Ignored: kept here, never shown to the coordinator"],
  ["listen", "Heard: the coordinator reads it and may answer"],
  ["command", "Can ask for work"],
];

/** A workspace, or one project of it. */
const placesOfWork = () =>
  workspaces().flatMap((area) => [
    [area.id, `${area.name}, every project`],
    ...projectsIn(area.id).map((project) => [`${area.id}|${project.id}`, `${area.name} / ${project.name}`]),
  ]);

export const newTelegramChat = (areaId, projectId) =>
  form(
    "Connect a Telegram chat",
    [
      [
        "token",
        "Bot token",
        input({ required: true, type: "password", autocomplete: "off", placeholder: "123456:ABC…" }),
        "From @BotFather. It is kept in a file on this computer and is not shown again.",
      ],
      [
        "chat",
        "Chat",
        input({ required: true, placeholder: "@channel or -1001234567890" }),
        "The @name of a public channel or group, or the numeric id. Add the bot first; in a channel, as an administrator.",
      ],
      ["name", "Name", input({ placeholder: "Release room" }), "Leave empty to use the title of the chat."],
      [
        "place",
        "Works for",
        select(placesOfWork(), [areaId, projectId].filter(Boolean).join("|")),
        "The only place this chat can start work in. The project can be changed later, the workspace cannot.",
      ],
      [
        "default_level",
        "Someone new is",
        select(TELEGRAM_LEVELS, "ignore"),
        "You decide per person once they have written.",
      ],
    ],
    ({ place, ...values }) => {
      const [workspace, project] = place.split("|");
      return api("/telegram", { ...values, workspace_id: workspace, project_id: project });
    },
    "Connect",
    ({ id }) => go("#/messaging/" + id),
  );

/** What each person who already wrote may do; its value holds only the ones the user changed. */
function peopleField(people) {
  const choices = TELEGRAM_LEVELS.map(([level, text]) => [level, text.split(":")[0]]);
  const rows = people.map((person) => ({
    person,
    level: select(choices, person.level, { "aria-label": `What ${person.name} may do` }),
  }));
  const field = h(
    "fieldset",
    {},
    h("legend", {}, "People who already wrote"),
    h(
      ".people.in-dialog",
      {},
      rows.map(({ person, level }) => h(".person", {}, h("span.grow", {}, person.name), level)),
    ),
  );
  const changed = () => rows.filter(({ person, level }) => level.value !== person.level);
  Object.defineProperty(field, "value", {
    get: () => changed().map(({ person, level }) => ({ sender: person.sender_key, level: level.value })),
  });
  return field;
}

/** The limits of one chat: whether the coordinator listens and writes there, and how much it may start. */
export function editTelegramChat(chat) {
  const check = (on) => {
    const box = input({ type: "checkbox" });
    box.checked = !!on;
    return box;
  };
  form(
    `${chat.name} settings`,
    [
      ["name", "Name", input({ required: true, value: chat.name })],
      [
        "project_id",
        "Works for",
        select(
          [
            ["", `Every project of ${wsOf(chat.workspace_id).name}`],
            ...projectsIn(chat.workspace_id).map((project) => [String(project.id), project.name]),
          ],
          String(chat.project_id ?? ""),
        ),
        "With a project, work asked for in this chat runs there and nowhere else.",
      ],
      [
        "listening",
        "The coordinator listens to this chat",
        check(chat.listening),
        "When off, messages are still kept here, but nobody is heard and nothing is started.",
      ],
      [
        "can_reply",
        "The coordinator may write in the chat",
        check(chat.can_reply),
        "What it learns from reports of this workspace can end up there. When off, it only tells you.",
      ],
      [
        "default_level",
        "Someone who writes for the first time is",
        select(TELEGRAM_LEVELS, chat.default_level),
        chat.people.length > 0 && "The people who already wrote are listed below.",
      ],
      ...(chat.people.length ? [["people", "", peopleField(chat.people)]] : []),
      [
        "starts_per_day",
        "Task runs per day",
        input({ type: "number", min: 0, max: 500, required: true, value: chat.starts_per_day }),
        "How much work this chat can start in 24 hours, follow-ups and reviews included. 0 starts nothing.",
      ],
    ],
    async ({ people = [], ...values }) => {
      for (const person of people) await api(`/telegram/${chat.id}/people`, person);
      await api("/telegram/" + chat.id, values, "PATCH");
    },
  );
}
