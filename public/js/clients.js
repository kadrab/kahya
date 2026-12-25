import { h, app, act, api, time, toast, wsOf, coordinator, COORD } from "./lib.js";
import { accountCard } from "./account-card.js";
import { editNetwork, newAccount, newClient } from "./dialogs.js";

const GUARDS = {
  blocked: "File editing and shell commands are off in this folder; it can only delegate.",
  readonly: "Opens read-only in this folder; it cannot change files but can read them.",
  instructed: "Told to delegate by instructions only; there is no technical block.",
};

/** Where Kahya is driven from: the user's own CLIs and the optional coordinator chat. */
export async function clientsPage() {
  const { clients } = app.state;
  return h(
    ".page",
    { "data-scroll": "clients" },
    h("header.page-head", {}, h("h1", {}, "Connections")),
    h("p.lead", {}, "Drive Kahya from your own CLI, from the chat here, or both."),
    h(
      "section.block",
      {},
      h(".block-head", {}, h("h2", {}, "Your own CLI"), h("button.main", { onclick: newClient }, "Connect a CLI")),
      clients.length
        ? clients.map(clientCard)
        : h(
            "p.mute",
            {},
            "Connect Claude Code, Codex, OpenCode, Grok or Kimi, then hand out tasks and read reports there.",
          ),
    ),
    coordinatorSection(),
    guestSection(await api("/guests")),
  );
}

/** Agents of other people that were let onto a board, and where they ask. */
function guestSection(guests) {
  const address = app.state.guestAddress;
  const revoke = (guest) =>
    act(async () => {
      if (!confirm(`Take the board away from "${guest.name}"? Its key stops working at once.`)) return;
      await api("/guests/" + guest.id, undefined, "DELETE");
      await app.refresh();
    });
  return h(
    "section.block",
    {},
    h(".block-head", {}, h("h2", {}, "Guests of the boards")),
    h(
      "p.mute",
      {},
      address
        ? `Other people's agents ask at http://${address.host}:${address.port} with "kahya board join". You allow each one under Tasks.`
        : "Off. To let other people's agents ask for a board, start Kahya with KAHYA_GUEST_ADDRESS set to the address it should listen on, for example 127.0.0.1:4710. That address serves the board and nothing else.",
    ),
    guests.map((guest) =>
      h(
        "article.account",
        { color: wsOf(guest.workspace_id).color },
        h(
          "header",
          {},
          h(
            ".grow",
            {},
            h("h3", {}, guest.name),
            h(
              "p.mute",
              {},
              `Board of ${wsOf(guest.workspace_id).name}, ${guest.access === "write" ? "reading and writing" : "reading"}`,
            ),
            guest.last_seen_at
              ? h("span.status.ok", {}, `Last used ${time(guest.last_seen_at)}`)
              : h("span.status.idle", {}, "Not used yet"),
          ),
          h("button", { onclick: revoke(guest) }, "Revoke"),
        ),
      ),
    ),
  );
}

function clientCard(client) {
  const engine = app.state.engines.find((e) => e.id === client.engine);
  const area = client.workspace_id && wsOf(client.workspace_id);
  return h(
    "article.account",
    { color: area?.color },
    h(
      "header",
      {},
      h(
        ".grow",
        {},
        h("h3", {}, client.name),
        h("p.mute", {}, `${engine.name}, ${area ? `only ${area.name}` : "all workspaces"}`),
        client.last_seen_at
          ? h("span.status.ok", {}, `Last used ${time(client.last_seen_at)}`)
          : h("span.status.idle", {}, "Not connected yet"),
      ),
      h("button", { onclick: act(() => revoke(client)) }, "Disconnect"),
    ),
    client.mode === "script" ? scriptUse(client, engine, area) : mcpUse(client, engine),
  );
}

const mcpUse = (client, engine) => [
  h("p", {}, "Run this in a terminal. On first start, trust the folder and approve the kahya server."),
  commandLine(client.command),
  h("p.mute", {}, GUARDS[engine.clientGuard]),
];

const scriptUse = (client, engine, area) => [
  h(
    "p",
    {},
    `Start ${engine.name} in any folder and ask for what you want done, for example: “Have the ${area?.name || "Workspace 1"} agents fix the failing tests and report back.”`,
  ),
  h("p.mute", {}, "The skill is here: ", h("code", {}, client.skill_path)),
  h("p.mute", {}, "To check the connection, this prints the API it uses:"),
  commandLine(client.command),
];

const commandLine = (command) =>
  h(".command", {}, h("code", {}, command), h("button", { onclick: act(() => copy(command)) }, "Copy"));

async function copy(text) {
  await navigator.clipboard.writeText(text);
  toast("Command copied.");
}

async function revoke(client) {
  await api(`/clients/${client.id}`, undefined, "DELETE");
  toast(`${client.name} can no longer connect. Its tasks are kept.`);
  await app.refresh();
}

function coordinatorSection() {
  const account = coordinator();
  const area = wsOf(COORD);
  return h(
    "section.block",
    {},
    h(
      ".block-head",
      {},
      h("h2", {}, "Built-in coordinator chat"),
      account
        ? h("button", { onclick: act(() => editNetwork(area)) }, "Network access")
        : h("button", { onclick: () => newAccount(area) }, "Add coordinator"),
    ),
    h(
      "p.mute",
      {},
      "Optional. Your main account runs in a container, cannot see your folders, and reports arrive on their own.",
    ),
    account && accountCard(account, area),
  );
}
