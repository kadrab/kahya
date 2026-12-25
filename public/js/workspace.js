import { h, api, app, act, go, icon, wsOf, accountsIn, projectsIn } from "./lib.js";
import { editNetwork, editProject, editWorkspace, newProject, newAccount } from "./dialogs.js";
import { accountCard } from "./account-card.js";

export function workspacePage(id) {
  const area = wsOf(id);
  if (!area.id) return h(".page", {}, h("p", {}, "Workspace not found."));
  const accounts = accountsIn(id);
  return h(
    ".page",
    { color: area.color, "data-scroll": "ws-" + id },
    h(
      "header.page-head",
      {},
      h("h1", {}, h("i.swatch"), area.name),
      h(
        ".actions",
        {},
        h("button", { onclick: () => go("#/board/" + area.id) }, "Board"),
        accounts.length > 0 && h("button", { onclick: () => editWorkspace(area, accounts) }, "Workspace settings"),
      ),
    ),
    h(
      "p.lead",
      {},
      area.share_reports ? "Reports are shared with the coordinator." : "Reports are hidden from the coordinator.",
    ),
    block("Project folders", "Add folder", () => newProject(area), folders(projectsIn(id))),
    block("Accounts", "Add account", () => newAccount(area), accountList(accounts, area)),
    block(
      "Network",
      "Change access",
      act(() => editNetwork(area)),
      networkSummary(area),
    ),
  );
}

const block = (title, action, onclick, content) =>
  h("section.block", {}, h(".block-head", {}, h("h2", {}, title), h("button", { onclick }, action)), content);

const folders = (projects) =>
  projects.length
    ? h("ul.folders", {}, projects.map(folder))
    : h("p.mute", {}, "No folders yet. Accounts in this workspace cannot see any of your projects.");

const accountList = (accounts, area) =>
  accounts.length
    ? accounts.map((account) => accountCard(account, area))
    : h("p.mute", {}, "Add the first account that will work here.");

function networkSummary({ network, allowed_hosts: hosts }) {
  const added = hosts.split("\n").filter(Boolean).length;
  const reachable = ["their own provider", "package registries"];
  if (added) reachable.push(`${added} added ${added === 1 ? "host" : "hosts"}`);
  const text = network === "open" ? "any public host" : new Intl.ListFormat("en").format(reachable);
  return h("p.mute", {}, `Accounts can reach ${text}.`);
}

function folder(project) {
  const remove = act(async () => {
    await api("/projects/" + project.id, undefined, "DELETE");
    await app.refresh();
  });
  const commands = [project.setup_command, project.check_command].filter(Boolean).join(", then ");
  return h(
    "li",
    {},
    icon("folder"),
    h(
      ".grow",
      {},
      h("strong", {}, project.name),
      h("span.mute", {}, project.path),
      commands && h("span.mute", {}, `Runs ${commands}`),
    ),
    h("button", { onclick: () => editProject(project) }, "Settings"),
    h(
      "button.quiet.square",
      { "aria-label": `Remove ${project.name}`, title: "Remove folder from workspace", onclick: remove },
      icon("close"),
    ),
  );
}
