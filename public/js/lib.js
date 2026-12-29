// Shared helpers. All text is written as nodes; agent output is never interpreted as HTML.
export const $ = (s) => document.querySelector(s);
export const app = { state: null, render: () => {}, drafts: {}, opened: {} };

/** Builds an element: h("button.main", { onclick }, "Save"). `color` sets the workspace colour (--c). */
export function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split(".");
  const element = document.createElement(name || "div");
  if (classes.length) element.className = classes.join(" ");
  const { value, ...attributes } = props;
  Object.entries(attributes).forEach(([key, item]) => setAttribute(element, key, item));
  element.append(...children.flat(9).filter((child) => child != null && child !== false));
  if (value != null) element.value = value; // after the options exist, for select
  return element;
}

function setAttribute(element, key, value) {
  if (value == null || value === false) return;
  if (key.startsWith("on")) element.addEventListener(key.slice(2), value);
  else if (key === "color") element.style.setProperty("--c", value);
  else element.setAttribute(key, value === true ? "" : value);
}

const ICONS = {
  key: "M12 12h9M17 12v3M21 12v3M12 12a4 4 0 1 1-8 0a4 4 0 0 1 8 0",
  chat: "M4 5h16v11H9l-5 4z",
  tasks: "M4 6h2M4 12h2M4 18h2M10 6h10M10 12h10M10 18h10",
  book: "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11",
  link: "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1",
  plus: "M12 5v14M5 12h14",
  folder: "M3 6h6l2 2h10v11H3z",
  close: "M6 6l12 12M18 6L6 18",
  send: "M12 19V5M6 11l6-6l6 6",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  clock: "M12 21a9 9 0 1 0 0-18a9 9 0 0 0 0 18M12 7v5l3 2",
  swap: "M7 7h13M16 3l4 4l-4 4M17 17H4M8 13l-4 4l4 4",
  plane: "M21 4L3 11l7 2l2 7zM10 13L21 4",
  lanes: "M4 5h4v14H4zM10 5h4v8h-4zM16 5h4v11h-4z",
  edit: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
  open: "M6 9l6 6l6-6",
  closed: "M9 6l6 6l-6 6",
  terminal: "M5 8l4 4l-4 4M12 16h7",
  changes: "M5 4h14v16H5zM12 8v5M9.5 10.5h5M9.5 16.5h5",
  layers: "M3 12l6-6l6 6l-6 6zM14 6l6 6l-6 6",
  file: "M7 3h7l4 4v14H7zM14 3v4h4",
  expand: "M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7",
  side: "M4 5h16v14H4zM15 5v14",
  bars: "M4 6h16M4 12h16M4 18h16",
  pin: "M9 4h6l-1 6l3 3v2H7v-2l3-3zM12 15v5",
  run: "M7 5v8h10M14 10l3 3l-3 3",
  drop: "M12 3l5 6a7 7 0 1 1-10 0zM12 3v18",
  search: "M11 18a7 7 0 1 0 0-14a7 7 0 0 0 0 14M20 20l-4-4",
};
export function icon(name) {
  const ns = "http://www.w3.org/2000/svg",
    svg = document.createElementNS(ns, "svg"),
    path = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

/** The colours of a terminal. It is drawn on a canvas, so it needs the value and not the variable. */
export const terminalTheme = () => ({
  background: getComputedStyle(document.documentElement).getPropertyValue("--term").trim(),
});

let toastTimer;
export function toast(message) {
  const t = $("#toast"),
    dlg = $("#dlg");
  (dlg.open ? dlg : document.body).append(t); // keep it above an open dialog
  t.textContent = message;
  t.className = "on";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ""), 6000);
}

export async function api(path, body, method) {
  const r = await fetch("/api" + path, {
    method: method || (body ? "POST" : "GET"),
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body && JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}

// Button action: disables the button while running and shows errors.
export const act = (fn) => async (ev) => {
  const b = ev?.currentTarget instanceof HTMLButtonElement ? ev.currentTarget : null;
  if (b) b.disabled = true;
  try {
    await fn(ev);
  } catch (e) {
    toast(e.message);
  } finally {
    if (b) b.disabled = false;
  }
};

export const COORD = "coordinator";
export const wsOf = (id) => app.state.workspaces.find((w) => w.id === id) || {};
/** Also finds a deleted account by its name; past tasks still name it. */
export const accOf = (id) =>
  app.state.accounts.find((a) => a.id === id) || app.state.removedAccounts.find((a) => a.id === id) || { name: id };
export const coordinator = () => app.state.accounts.find((a) => a.workspace_id === COORD);
export const workspaces = () => app.state.workspaces.filter((w) => w.id !== COORD);
export const accountsIn = (id) => app.state.accounts.filter((a) => a.workspace_id === id);
export const projectsIn = (id) => app.state.projects.filter((p) => p.workspace_id === id);
export const go = (hash) => {
  if (location.hash === hash) app.render();
  else location.hash = hash;
};

const TONES = 5;
/** Each account of a workspace speaks in a colour of its own; the same one everywhere. */
export function toneOf(accountId) {
  const { workspace_id: area } = accOf(accountId);
  const peers = [...app.state.accounts, ...app.state.removedAccounts].filter((a) => a.workspace_id === area);
  return `tone-${
    Math.max(
      0,
      peers.findIndex((a) => a.id === accountId),
    ) % TONES
  }`;
}

const initialOf = (name) =>
  (
    String(name || "?")
      .trim()
      .split(/\s+/)
      .at(-1)[0] || "?"
  ).toUpperCase();

/** The mark of a speaker: the user, the coordinator, or an account. `data-tone` names its colour. */
export function face(kind, account) {
  const tone = kind === "you" ? "tone-you" : kind === "coordinator" ? "tone-coord" : toneOf(account.id);
  // Accounts are often named alike ("Agent A", "Agent B"), so the last word tells them apart.
  const letter = kind === "you" ? "Y" : kind === "coordinator" ? "C" : initialOf(account.name);
  return h(`span.speaker.${tone}`, { "data-tone": tone, "aria-hidden": "true" }, letter);
}

export const threadOf = (id) => app.state.threads.find((thread) => thread.id === Number(id));
export const isLive = (task) => LIVE.includes(task.status);

export const pausedUntil = (account) => (account.paused_until > Date.now() ? account.paused_until : null);
export const time = (t) =>
  new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const num = (n) => Intl.NumberFormat("en", { notation: "compact" }).format(n);

const VERDICTS = {
  check_failed: "Check failed",
  partial: "Partly done",
  not_completed: "Not completed",
  guardian_open: "Guardian left something open",
};
const LIVE = ["queued", "running"];
export const pending = (t) => !LIVE.includes(t.status) && t.changed > 0 && !t.applied_at && !t.closed_at;
export function status(t) {
  const verdict = VERDICTS[t.verdict];
  if (pending(t)) return [verdict ? `Needs approval, ${verdict.toLowerCase()}` : "Needs approval", "wait"];
  if (t.applied_at) return ["Applied", "ok"];
  if (t.status === "done" && verdict) return [verdict, "bad"];
  return {
    queued: ["Queued", "idle"],
    running: ["Running", "run"],
    done: ["Done", "ok"],
    failed: ["Failed", "bad"],
    limit: ["Limit reached", "bad"],
    cancelled: ["Stopped", "idle"],
  }[t.status];
}
export const badge = (t) => {
  const [text, cls] = status(t);
  return h(`span.status.${cls}`, {}, text);
};

export const select = (list, value, props = {}) =>
  h(
    "select",
    props,
    list.map(([v, label]) => h("option", { value: v, selected: v === value }, label)),
  );

// A section whose open state survives re-rendering.
export function fold(key, summary, content, openByDefault = false, cls = "details") {
  const d = h(cls, { open: app.opened[key] ?? openByDefault }, h("summary", {}, summary), content);
  d.addEventListener("toggle", () => (app.opened[key] = d.open));
  return d;
}
// A text field whose content and focus survive re-rendering.
export const draftArea = (key, props = {}) =>
  h("textarea", {
    ...props,
    "data-key": key,
    value: app.drafts[key] || "",
    oninput: (e) => {
      app.drafts[key] = e.target.value;
      props.oninput?.(e);
    },
  });

export function menu(key, label, items) {
  const d = h(
    "details.menu",
    { name: "menu" },
    h("summary", { "aria-label": label, title: label }, icon("more")),
    h(
      ".menu-list",
      {},
      items.filter(Boolean).map(([text, fn]) =>
        h(
          "button",
          {
            onclick: (e) => {
              d.open = false;
              fn(e);
            },
          },
          text,
        ),
      ),
    ),
  );
  return d;
}

// Small, safe Markdown: paragraphs, lists, headings, bold, code.
function inline(text) {
  return text
    .split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/)
    .map((s) =>
      s.startsWith("**") && s.length > 4
        ? h("strong", {}, s.slice(2, -2))
        : s.startsWith("`") && s.length > 2
          ? h("code", {}, s.slice(1, -1))
          : s,
    );
}
export function markdown(text) {
  const out = h(".prose");
  let list = null;
  text.split(/(```[\s\S]*?(?:```|$))/).forEach((part) => {
    if (part.startsWith("```")) {
      list = null;
      out.append(h("pre", {}, part.replace(/^```[^\n]*\n?/, "").replace(/\n?```$/, "")));
      return;
    }
    for (const line of part.split("\n")) {
      const li = /^\s*(?:([-*])|\d+[.)])\s+(.*)/.exec(line),
        head = /^#{1,6}\s+(.*)/.exec(line);
      if (li) {
        const tag = li[1] ? "ul" : "ol";
        if (list?.localName !== tag) out.append((list = h(tag)));
        list.append(h("li", {}, inline(li[2])));
      } else if (line.trim()) {
        list = null;
        out.append(h("p", {}, head ? h("strong", {}, head[1]) : inline(line)));
      }
    }
  });
  return out;
}
