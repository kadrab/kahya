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
import { pinAction } from "./pins.js";

const KINDS = { person: "", bot: "bot", channel: "channel post" };
const HEARD = { ignore: "ignored", listen: "heard", command: "can ask for work" };
const CHOICES = [
  ["ignore", "Ignored"],
  ["listen", "Heard"],
  ["command", "Can ask for work"],
];

/** The chats in messaging tools that Kahya follows: everything written there, and who is listened to. Telegram is the one it knows. */
export async function messagingPage(id) {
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
        h("h1", {}, "Messaging"),
        h("button.main", { onclick: () => newTelegramChat() }, "Connect a chat"),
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
  "For Telegram, create a bot with @BotFather, add it to your channel or group, then connect the chat with the bot's token.";

const entry = (chat, current) =>
  h(
    "button.row",
    {
      color: wsOf(chat.workspace_id).color,
      "aria-current": chat.id === current && "true",
      onclick: () => go("#/messaging/" + chat.id),
    },
    h("strong", {}, chat.name),
    h("span.mute", {}, ["Telegram", worksFor(chat)].join(", ")),
    connection(chat),
  );

/** The workspace a chat can start work in, and the project when it is limited to one. */
const worksFor = ({ workspace_id: area, project_id: id }) =>
  [wsOf(area).name, id && (projectOf(id)?.name ?? "a removed project")].filter(Boolean).join(" / ");
const projectOf = (id) => app.state.projects.find((project) => project.id === id);

const shownIn = {}; // per chat with the coordinator: the followed chat its panel shows

/** Beside a chat: what is written in the messaging tools connected to its project, or to its whole workspace. */
export async function messagingPanel(view) {
  if (!view.workspace_id)
    return h("p.mute", {}, "Move this chat to a workspace first. The messaging tools of its project then show here.");
  const near = (chat) =>
    chat.workspace_id === view.workspace_id &&
    (!chat.project_id || !view.project_id || chat.project_id === view.project_id);
  const chats = (await api("/telegram")).filter(near);
  const connect = () => newTelegramChat(view.workspace_id, view.project_id);
  const chosen = chats.find((chat) => chat.id === shownIn[view.id]) || chats[0];
  const open = chosen && (await api("/telegram/" + chosen.id));
  const choose = (event) => {
    shownIn[view.id] = event.target.value;
    event.target.blur();
    app.render();
  };
  return h(
    ".messaging-panel",
    {},
    h(
      ".actions",
      {},
      chats.length > 1 &&
        select(
          chats.map((chat) => [chat.id, chat.name]),
          chosen.id,
          { "aria-label": "Chat", "data-hold": true, onchange: choose },
        ),
      chats.length === 1 && h("strong", {}, chosen.name),
      h("span.grow"),
      open && h("a.link", { href: "#/messaging/" + open.id }, "Who is heard, settings"),
      h("button", { onclick: connect }, "Connect a chat"),
    ),
    open
      ? [
          h("p.mute", {}, `Works for ${worksFor(open)}. `, connection(open)),
          h(
            ".log",
            { "data-bottom": true },
            open.messages.length ? thread(open) : h("p.mute", {}, "Nothing was written yet."),
          ),
          composer(open),
        ]
      : h("p.mute", {}, `No messaging tool is connected to ${worksFor(view)} yet. ${SETUP}`),
  );
}

/**
 * What was written in a followed chat, with what the user and the coordinator say to each other about
 * it. `between` draws the latter the way every chat with the coordinator shows it.
 */
export async function followedChat(channelId, between) {
  const chat = await api("/telegram/" + channelId).catch((error) => ({ error: error.message }));
  if (chat.error) return h("p.bad", {}, chat.error);
  if (!chat.messages.length) return h("p.mute", {}, "Nothing was written since the chat was connected.");
  return thread(chat, between);
}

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
    pinAction("telegram", chat.id),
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
        fact("Works for", h("span.area", {}, h("i.swatch"), worksFor(chat))),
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
      chat.messages.length ? thread(chat) : h("p.mute", {}, "Nothing was written since the chat was connected."),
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
  const tints = tintsOf(chat.people);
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
      face(person.name, tints.get(person.sender_key)),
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

const TINTS = 8; // as many as app.css has .p classes

/**
 * A colour per person, in the order they first wrote, so it stays theirs while the chat goes on
 * and two people only share one when the colours run out.
 */
function tintsOf(people) {
  const order = [...people].sort(
    (a, b) => a.first_seen_at - b.first_seen_at || a.sender_key.localeCompare(b.sender_key),
  );
  return new Map(order.map((person, index) => [person.sender_key, "p" + (index % TINTS)]));
}

const initials = (name) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0].toLocaleUpperCase())
    .join("");

const face = (name, tint) => h(`span.face${tint ? "." + tint : ""}`, { "aria-hidden": "true" }, initials(name));

const clock = (at) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

function dayOf(at) {
  const date = new Date(at);
  const daysAgo = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5);
  if (daysAgo === 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year });
}

/**
 * The chat as a messenger shows it: a line per day, and what one sender wrote in a row under one
 * name. A run also ends when the sender's level changes, because the level is shown once per run.
 */
function thread(chat, between = note) {
  const tints = tintsOf(chat.people);
  const kinds = new Map(chat.people.map((person) => [person.sender_key, KINDS[person.kind]]));
  const posts = new Map(chat.messages.filter((m) => m.kind === "message").map((m) => [m.message_id, m]));
  const rows = [];
  let day = "";
  let run = null;
  for (const m of chat.messages) {
    const written = dayOf(m.at);
    if (written !== day) {
      day = written;
      run = null;
      rows.push(h(".day", {}, h("span", {}, day)));
    }
    if (m.kind === "note") {
      run = null;
      rows.push(between(m));
      continue;
    }
    const key = [m.direction, m.sender_key, m.level].join("\n");
    if (run?.key !== key) {
      run = { key, bubbles: h(".bubbles") };
      rows.push(runOf(m, run.bubbles, tints.get(m.sender_key)));
    }
    const first = !run.bubbles.children.length;
    run.bubbles.append(bubble(m, first && sender(m, kinds.get(m.sender_key)), quote(posts.get(m.reply_to), tints)));
  }
  return rows;
}

/** The bot's own posts stand on the right without a picture, everyone else on the left with theirs. */
function runOf(m, bubbles, tint) {
  if (m.direction === "out") return h(".speech.out", {}, bubbles);
  return h(
    `.speech.in${tint ? "." + tint : ""}${m.level === "ignore" ? ".unheard" : ""}`,
    {},
    face(m.sender_name, tint),
    bubbles,
  );
}

/** Who wrote, and for someone in the chat what Kahya does with their words. */
const sender = (m, kind) =>
  h(
    "span.from",
    {},
    h("strong", {}, m.sender_name),
    kind && h("span.tag", {}, kind),
    m.direction === "in" && h("span.level", {}, HEARD[m.level]),
  );

const bubble = (m, from, quoted) =>
  h(
    ".msg",
    {},
    from,
    quoted,
    h("p", {}, m.text, h("time", { datetime: new Date(m.at).toISOString(), title: time(m.at) }, clock(m.at))),
  );

/** The message this one answers, when it is still among the ones shown. */
const quote = (post, tints) =>
  post &&
  h(
    `.quote${tints.has(post.sender_key) ? "." + tints.get(post.sender_key) : ""}`,
    {},
    h("strong", {}, post.sender_name),
    h("span", {}, post.text),
  );

/** What the coordinator and the user said to each other; it was not posted in the chat. */
function note(m) {
  if (m.direction === "divider") return h(".msg.divider", {}, m.text);
  return h(
    `.msg.aside${m.direction === "error" ? ".error" : ""}`,
    {},
    h(
      "span.who",
      {},
      `${m.direction === "user" ? "You, to the coordinator" : "Coordinator, to you"} only, ${time(m.at)}`,
    ),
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
  go("#/messaging");
}
