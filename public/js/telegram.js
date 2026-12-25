import {
  h,
  api,
  app,
  act,
  go,
  time,
  toast,
  markdown,
  draftArea,
  select,
  fold,
  menu,
  wsOf,
  coordinator,
} from "./lib.js";
import { editTelegramChat, newTelegramChat } from "./dialogs.js";
import { splitter } from "./panes.js";

const KINDS = { person: "", bot: "bot", channel: "channel post" };
const HEARD = { ignore: "ignored", listen: "heard", command: "can ask for work" };
const CHOICES = [
  ["ignore", "Ignored"],
  ["listen", "Heard"],
  ["command", "Can ask for work"],
];

/** The Telegram chats Kahya follows: everything written there, and who the coordinator listens to. */
export async function telegramPage(id) {
  const [chats, open] = await Promise.all([
    api("/telegram"),
    id ? api("/telegram/" + id).catch((error) => ({ error: error.message })) : null,
  ]);
  return h(
    ".tasks-page.telegram" + (id ? ".has-detail" : ""),
    {},
    h(
      "section.list",
      { "data-scroll": "telegram" },
      h(
        "header.list-head",
        {},
        h("h1", {}, "Telegram"),
        h("button.main", { onclick: newTelegramChat }, "Connect a chat"),
      ),
      chats.length ? chats.map((chat) => entry(chat, id)) : h("p.mute.pad", {}, EMPTY),
    ),
    splitter("list"),
    open
      ? detail(open)
      : h("section.detail.empty", {}, h("p.mute", {}, chats.length ? "Pick a chat on the left." : SETUP)),
  );
}

const EMPTY = "No chat is connected yet.";
const SETUP =
  "Create a bot with @BotFather, add it to your channel or group, then connect the chat here with the bot's token.";

const entry = (chat, current) =>
  h(
    "button.row",
    {
      color: wsOf(chat.workspace_id).color,
      "aria-current": chat.id === current && "true",
      onclick: () => go("#/telegram/" + chat.id),
    },
    h("strong", {}, chat.name),
    h("span.mute", {}, [chat.chat_title, wsOf(chat.workspace_id).name].filter(Boolean).join(", ")),
    connection(chat),
  );

function connection({ connection: state, listening }) {
  if (!state) return h("span.status.idle", {}, "Connecting");
  if (!state.ok) return h("span.status.bad", {}, state.error);
  return listening
    ? h("span.status.ok", {}, "Listening")
    : h("span.status.idle", {}, "Kept here, the coordinator does not listen");
}

function detail(chat) {
  if (chat.error) return h("section.detail", {}, h("p.bad", {}, chat.error));
  const area = wsOf(chat.workspace_id);
  const actions = menu("telegram-" + chat.id, "More", [
    ["Forget the conversation", act(() => forget(chat))],
    ["Disconnect", act(() => disconnect(chat))],
  ]);
  return h(
    "section.detail",
    { color: area.color },
    h(
      "header.detail-head",
      {},
      h(
        ".detail-title",
        {},
        h("h1", {}, chat.name),
        h("button", { onclick: () => editTelegramChat(chat) }, "Settings"),
        actions,
      ),
      h(
        "dl.facts",
        {},
        fact("State", connection(chat)),
        fact("Works for", h("span.area", {}, h("i.swatch"), area.name)),
        fact("Chat", [chat.chat_title, chat.chat_type].filter(Boolean).join(", ")),
        fact("Bot", chat.bot_name ? "@" + chat.bot_name : chat.bot_id),
        fact("Limits", limits(chat)),
      ),
      !coordinator() &&
        h("p.bad.gap", {}, "There is no coordinator account yet, so nobody answers. Add one under Connections."),
      people(chat),
    ),
    h(
      ".log",
      { "aria-live": "polite", "data-bottom": true },
      chat.messages.length
        ? chat.messages.map(message)
        : h("p.mute", {}, "Nothing was written since the chat was connected."),
    ),
    composer(chat),
  );
}

const fact = (label, value) => h("div", {}, h("dt", {}, label), h("dd", {}, value));

const limits = (chat) =>
  [
    `${chat.starts_per_day} task runs a day`,
    chat.can_reply ? "the coordinator may write" : "the coordinator stays silent",
    `someone new: ${HEARD[chat.default_level]}`,
  ].join(", ");

/** Who wrote in the chat and what Kahya does with their words; the user decides per person. */
function people(chat) {
  const setLevel = (person) =>
    act(async (event) => {
      event.target.blur(); // the choice is made, so the page may be redrawn again
      await api(`/telegram/${chat.id}/people`, { sender: person.sender_key, level: event.target.value });
      toast(`${person.name}: ${HEARD[event.target.value]}.`);
    });
  const row = (person) =>
    h(
      ".person",
      {},
      h(
        "span.grow",
        {},
        h("strong", {}, person.name),
        person.username && h("span.mute", {}, ` @${person.username} `),
        KINDS[person.kind] && h("span.tag", {}, KINDS[person.kind]),
      ),
      h("span.mute", {}, `${person.messages} ${person.messages === 1 ? "message" : "messages"}`),
      select(CHOICES, person.level, {
        "aria-label": `What ${person.name} may do`,
        "data-hold": true,
        onchange: setLevel(person),
      }),
    );
  const counts = CHOICES.map(([level]) => [chat.people.filter((person) => person.level === level).length, level])
    .filter(([count]) => count)
    .map(([count, level]) => `${count} ${HEARD[level]}`);
  return fold(
    "telegram-people-" + chat.id,
    `Who is heard: ${counts.join(", ") || "nobody has written yet"}`,
    h(
      ".people",
      {},
      chat.people.map(row),
      h(
        "p.mute",
        {},
        `Ignored: kept here, never shown to the coordinator. Heard: the coordinator reads it and may answer. Can ask for work: may also have tasks started in ${wsOf(chat.workspace_id).name}. People appear here with their first message.`,
      ),
    ),
  );
}

function message(m) {
  if (m.kind === "note") return note(m);
  const out = m.direction === "out";
  const heard = out ? "" : `, ${HEARD[m.level]}`;
  return h(
    `.msg.${out ? "out" : "in"}${m.level === "ignore" ? ".unheard" : ""}`,
    {},
    h("span.who", {}, `${m.sender_name}, ${time(m.at)}${heard}`),
    h("p", {}, m.text),
  );
}

/** What the coordinator told the user; it was not posted in the chat. */
function note(m) {
  if (m.direction === "divider") return h(".msg.divider", {}, m.text);
  return h(
    `.msg.aside${m.direction === "error" ? ".error" : ""}`,
    {},
    h("span.who", {}, `Coordinator, to you only, ${time(m.at)}`),
    markdown(m.text),
  );
}

function composer(chat) {
  const key = "telegram-" + chat.id;
  const area = draftArea(key, {
    rows: 2,
    placeholder: `Write in ${chat.chat_title || chat.name} as @${chat.bot_name}`,
    "aria-label": "Message to the chat",
  });
  const send = act(async () => {
    await api(`/telegram/${chat.id}/messages`, { text: area.value });
    app.drafts[key] = area.value = "";
  });
  return h(".follow", {}, area, h("button", { onclick: send }, "Send to chat"));
}

async function forget(chat) {
  await api(`/telegram/${chat.id}/forget`, {});
  toast("The coordinator starts fresh with the next message in this chat.");
}

async function disconnect(chat) {
  if (!confirm(`Stop following "${chat.name}"? The bot token is deleted; what was written is kept in the history.`))
    return;
  await api(`/telegram/${chat.id}`, undefined, "DELETE");
  toast(`${chat.name} is disconnected.`);
  go("#/telegram");
}
