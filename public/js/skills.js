import { h, api, app, act, menu, wsOf } from "./lib.js";
import { guardianExamples } from "./guardian-examples.js";
import { AREAS, KINDS, addFromZip, editGuardian, editSkill } from "./instruction-dialogs.js";

const TABS = {
  skills: {
    label: "Skills",
    one: "skill",
    items: () => app.state.skills,
    edit: editSkill,
    lead: "Know-how for the agents. Kahya reads each request and gives the agent the skills that fit, so you do not have to name them.",
    when: (skill) => (skill.auto && KINDS[skill.auto]) || KINDS[""],
    detail: (skill) => skill.summary && skill.description,
    words: (skill) => [skill.description, skill.triggers],
  },
  guardians: {
    label: "Guardians",
    one: "guardian",
    items: () => app.state.guardians,
    edit: editGuardian,
    lead: "Rules that are checked by themselves once the work is done. A guardian looks at the changed files in its area, fixes what breaks its rules and says what it found. Each one is an extra run on the account that did the work.",
    when: (guardian) => AREAS[guardian.area].when,
    detail: (guardian) => guardian.folders && `Also watches ${guardian.folders}`,
    words: (guardian) => [AREAS[guardian.area].label, guardian.folders],
  },
};
let query = "";

/** Skills and guardians, side by side: what each does and when it runs, without opening it. */
export function skillsPage(id) {
  const name = Object.hasOwn(TABS, id ?? "") ? id : "skills";
  const tab = TABS[name];
  const found = tab.items().filter((item) => matches(item, tab));
  const scopes = [...new Set(found.map((item) => item.scope))].sort(sharedFirst);
  return h(
    ".page.library",
    { "data-scroll": "library-" + name },
    h(
      "header.page-head",
      {},
      h("h1", {}, "Skills and guardians"),
      h(
        ".actions",
        {},
        h("button", { onclick: () => addFromZip(name) }, "Add from a zip"),
        h("button.main", { onclick: () => tab.edit() }, `New ${tab.one}`),
      ),
    ),
    h(".toolbar", {}, h("nav.library-tabs", { "aria-label": "Kind" }, tabLinks(name)), searchField(tab)),
    h("p.lead", {}, tab.lead),
    scopes.map((scope) =>
      section(
        scope,
        found.filter((item) => item.scope === scope),
        name,
      ),
    ),
    !found.length && query && h("p.mute.library-none", {}, `No ${tab.one} matches "${query}".`),
    name === "guardians" && !query && examples(),
  );
}

const sharedFirst = (a, b) => (a === "shared" ? -1 : b === "shared" ? 1 : a.localeCompare(b));

const tabLinks = (current) =>
  Object.entries(TABS).map(([name, tab]) =>
    h(
      "a.library-tab",
      { href: "#/skills/" + name, "aria-current": name === current && "page" },
      tab.label,
      h("span.mute", {}, tab.items().length),
    ),
  );

const searchField = (tab) =>
  h("input.library-search", {
    type: "search",
    "data-key": "library-search",
    "aria-label": `Search the ${tab.label.toLowerCase()}`,
    placeholder: "Search by name or by what it does",
    value: query,
    oninput: (event) => {
      query = event.target.value;
      app.render();
    },
  });

/** Lowercase without accents, so "ödeme" also finds "Odeme". */
const plain = (text) => text.normalize("NFKD").replace(/\p{M}/gu, "").replaceAll("ı", "i").toLowerCase();

function matches(item, tab) {
  const text = plain([item.name, item.summary, tab.when(item), ...tab.words(item)].join(" "));
  return plain(query)
    .split(/\s+/)
    .every((word) => text.includes(word));
}

const section = (scope, items, name) =>
  h(
    "section.block",
    { color: wsOf(scope).color },
    h(
      ".block-head",
      {},
      h(
        "h2",
        {},
        scope !== "shared" && h("i.swatch"),
        scope === "shared" ? "All workspaces" : wsOf(scope).name || scope,
      ),
    ),
    h(
      "ul.skills",
      {},
      items.map((item) => row(item, name)),
    ),
  );

/** Says at a glance whether it only gives advice or also brings something to run. */
function filesNote(files) {
  const scripts = files.filter((file) => file.startsWith("scripts/")).length;
  const count = (number, word) => `${number} ${word}${number === 1 ? "" : "s"}`;
  const others = files.length - scripts;
  return (
    "Comes with " + [scripts && count(scripts, "script"), others && count(others, "file")].filter(Boolean).join(" and ")
  );
}

function row(item, name) {
  const tab = TABS[name];
  const path = `/${name}/${item.scope}/${item.name}`;
  const describe = act(async () => {
    await api(path + "/describe", {});
    await app.refresh();
  });
  const remove = act(async () => {
    if (!confirm(`Delete the ${tab.one} "${item.name}"? Its instructions are gone for good.`)) return;
    await api(path, undefined, "DELETE");
    await app.refresh();
  });
  const detail = tab.detail(item);
  return h(
    "li",
    {},
    h("strong.library-name", {}, item.name),
    h(
      ".library-about",
      {},
      h("p", {}, item.summary || item.description || "No description yet."),
      detail && h("p.mute", {}, detail),
      item.files.length > 0 && h("p.mute", { title: item.files.join("\n") }, filesNote(item.files)),
      item.describing && h("p.status.run", {}, "Writing a description"),
    ),
    h("span.library-when", {}, tab.when(item)),
    h(
      ".library-actions",
      {},
      h("button", { onclick: () => tab.edit(item), "aria-label": `Edit ${item.name}` }, "Edit"),
      menu("library-" + path, `More for ${item.name}`, [
        !item.describing && ["Write the description again", describe],
        ["Delete", remove],
      ]),
    ),
  );
}

/** Guardians cost a run each, so none is on by itself; these are one click away instead. */
function examples() {
  const open = guardianExamples.filter((example) => !app.state.guardians.some(({ name }) => name === example.name));
  if (!open.length) return null;
  return h(
    "section.block",
    {},
    h(".block-head", {}, h("h2", {}, app.state.guardians.length ? "More to start from" : "Start from an example")),
    h(
      ".library-examples",
      {},
      open.map((example) =>
        h(
          "article.card.item",
          {},
          h("h3", {}, example.name),
          h("p.mute", {}, example.summary),
          h(".actions", {}, h("button", { onclick: () => editGuardian({ ...example, isNew: true }) }, "Look and add")),
        ),
      ),
    ),
  );
}
