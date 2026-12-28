import { $, h, act, api, app, icon, toast } from "./lib.js";
import { form, input } from "./dialogs.js";

const APPEARANCES = [
  ["auto", "Like the system"],
  ["light", "Light"],
  ["dark", "Dark"],
];

let applied = null;

/** Loads the style sheet again when the choice changed, also when that happened in another window. */
export function applyTheme({ id, appearance }) {
  const version = `${id}.${appearance}`;
  if (applied !== null && applied !== version) $("#theme").href = `/theme.css?v=${encodeURIComponent(version)}`;
  applied = version;
}

/** How Kahya looks: a ready theme, or one read from the user's own design file. */
export async function appearancePage() {
  const themes = await api("/themes");
  const { appearance } = app.state.theme;
  return h(
    ".page",
    { "data-scroll": "appearance" },
    h("header.page-head", {}, h("h1", {}, "Appearance"), h("button.main", { onclick: addTheme }, "Add a DESIGN.md")),
    h("p.lead", {}, "Choose a theme, or add a design file and Kahya takes its colours, fonts and corners from it."),
    h(
      "section.block",
      {},
      h(".block-head", {}, h("h2", {}, "Light or dark")),
      h(
        ".chips",
        {},
        APPEARANCES.map(([value, label]) =>
          h(
            "button.tab-pick",
            { "aria-pressed": String(value === appearance), onclick: act(() => choose({ appearance: value })) },
            label,
          ),
        ),
      ),
    ),
    h(
      "section.block",
      {},
      h(".block-head", {}, h("h2", {}, "Themes")),
      h(
        ".themes",
        {},
        themes.map((theme) => tile(theme, appearance)),
      ),
    ),
  );
}

async function choose(choice) {
  await api("/theme", choice, "PUT");
  await app.refresh();
}

function tile(theme, appearance) {
  const on = theme.id === app.state.theme.id;
  const shown = appearance === "auto" ? theme.auto : appearance;
  const use = act(() => choose({ id: theme.id }));
  return h(
    `article.theme${on ? ".on" : ""}`,
    {},
    sketch(theme.preview[shown === "auto" ? systemScheme() : shown]),
    h(
      "header",
      {},
      h("h3.grow", {}, theme.name),
      theme.own &&
        h(
          "button.quiet.square",
          { "aria-label": `Delete ${theme.name}`, title: "Delete", onclick: act(() => remove(theme)) },
          icon("close"),
        ),
      on ? h("span.status.ok", {}, "In use") : h("button", { "aria-label": `Use ${theme.name}`, onclick: use }, "Use"),
    ),
    h("p.mute", {}, theme.description),
  );
}

const systemScheme = () => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

function sketch(colors) {
  const bar = (color, width) => h("i", { style: `background: ${color}; width: ${width}` });
  return h(
    ".sketch",
    { "aria-hidden": "true" },
    h(
      "div",
      { style: `background: ${colors.menu}` },
      bar(colors.menuText, "60%"),
      bar(colors.menuCurrent, "100%"),
      bar(colors.menuText, "75%"),
    ),
    h(
      "div",
      { style: `background: ${colors.bg}` },
      bar(colors.ink, "55%"),
      h("i.sheet", { style: `background: ${colors.surface}; border-color: ${colors.line}` }),
      h("i.fill", { style: `background: ${colors.accent}` }),
    ),
  );
}

async function remove(theme) {
  if (!confirm(`Delete the theme "${theme.name}"?`)) return;
  await api("/themes/" + theme.id, undefined, "DELETE");
  await app.refresh();
}

function addTheme() {
  const name = input({ maxlength: 60, placeholder: "Taken from the file when empty" });
  const source = h("textarea", { rows: 10, required: true, spellcheck: "false" });
  const file = input({
    type: "file",
    accept: ".md,.markdown,.txt,text/markdown,text/plain",
    onchange: act(async () => {
      if (file.files[0]) source.value = await file.files[0].text();
    }),
  });
  form(
    "Add a design file",
    [
      ["file", "File", file],
      [
        "source",
        "Or paste its text",
        source,
        "Colours can be tokens in the front matter, a list, a table or CSS variables.",
      ],
      ["name", "Name", name],
    ],
    ({ name, source }) => api("/themes", { name, source }),
    "Add and use",
    (theme) => toast(`${theme.name} is in use. ${theme.description}`),
  );
}
