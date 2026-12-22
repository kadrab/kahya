import { h, app, wsOf } from "./lib.js";
import { editSkill } from "./dialogs.js";

export function skillsPage() {
  const scopes = [...new Set(app.state.skills.map((s) => s.scope))].sort((a, b) =>
    a === "shared" ? -1 : b === "shared" ? 1 : a.localeCompare(b),
  );
  return h(
    ".page",
    { "data-scroll": "skills" },
    h("header.page-head", {}, h("h1", {}, "Skills"), h("button.main", { onclick: () => editSkill() }, "New skill")),
    h(
      "p.lead",
      {},
      "The coordinator picks the ones that fit a task. They are installed only for the account doing it.",
    ),
    scopes.map((scope) =>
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
          app.state.skills
            .filter((s) => s.scope === scope)
            .map((s) =>
              h(
                "li",
                {},
                h(".grow", {}, h("strong", {}, s.name), h("p.mute", {}, s.description)),
                h("button", { onclick: () => editSkill(s) }, "Edit"),
              ),
            ),
        ),
      ),
    ),
  );
}
