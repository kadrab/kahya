import { UserError } from "../errors.js";
import { clip } from "../text.js";
import { userCaller } from "./callers.js";

const MAX_TEXT = 4096; // the longest message Telegram accepts
const TIMELINE = 300;
const NAME_LENGTH = 80;
const SENDERS = { user: "You", coordinator: "Coordinator" };
/** What a message can carry instead of text; only its kind is noted, the file is not fetched. */
const ATTACHMENTS = [
  "photo",
  "document",
  "video",
  "voice",
  "audio",
  "sticker",
  "animation",
  "poll",
  "location",
  "contact",
];

/**
 * Carries a Telegram chat into Kahya and back: every message is kept, those of people the user
 * listens to are handed to the coordinator, and what the coordinator or the user says is posted.
 * Who is heard and how far is decided by `TelegramChannels`; this class only asks.
 */
export class TelegramBridge {
  #store;
  #channels;
  #coordinator;
  #api;
  #bus;

  constructor({ store, channels, coordinator, api, bus }) {
    this.#store = store;
    this.#channels = channels;
    this.#coordinator = coordinator;
    this.#api = api;
    this.#bus = bus;
    bus.on("card-decided", (decision) => this.#passOn(decision));
  }

  /** One update that the bot with this id received. A chat that is not connected is not listened to. */
  receive(botId, update) {
    const post = update.message || update.channel_post;
    const channel = post && this.#channels.ofChat(botId, post.chat.id);
    const text = channel && textOf(post);
    if (!text) return; // someone joined, a pin, or a chat that is not connected
    const sender = senderOf(post);
    const level = this.#channels.hear(channel, sender);
    const fresh = this.#store.addMessage({
      ...{ channelId: channel.id, messageId: post.message_id, direction: "in", text, level },
      ...{ senderKey: sender.key, senderName: sender.name, at: writtenAt(post) },
      replyTo: post.reply_to_message?.message_id ?? null,
    });
    if (!fresh) return; // Telegram sends an update again when the answer to it was lost
    this.#announce(channel, { role: "telegram", actor: sender.name, kind: "request", text });
    if (level !== "ignore")
      this.#coordinator.tell(channel.conversation, {
        text: asBlock(post.message_id, sender, text, level === "command"),
        canStart: level === "command",
      });
  }

  /**
   * Posts in the chat, as the bot. `caller` is the coordinator in a reply to this chat, or the user.
   * @param {import("./callers.js").Caller} caller
   */
  async say(channelId, { text, replyTo }, caller = userCaller) {
    const channel = this.#channels.get(channelId);
    caller.authorizePost(channel);
    const words = String(text ?? "").trim();
    if (!words) throw new UserError("The message is empty");
    if (words.length > MAX_TEXT) throw new UserError(`A Telegram message can hold ${MAX_TEXT} characters at most`);
    const sent = await this.#api.sendMessage(this.#channels.token(channel), {
      ...{ chat: channel.chat_id, text: words },
      replyTo: replyTo || undefined,
    });
    caller.recordPost();
    const name = SENDERS[caller.source];
    this.#store.addMessage({
      ...{ channelId: channel.id, messageId: sent.message_id, direction: "out", text: words },
      ...{ senderKey: caller.source, senderName: name, replyTo: replyTo || null, at: Date.now() },
    });
    this.#announce(channel, { role: caller.source, actor: name, kind: "reply", text: words });
    return { sent: true, message_id: sent.message_id };
  }

  /**
   * The owner decided on a card that came out of a chat. The coordinator hears it in that chat's
   * conversation and goes on from there; a decision is the owner's word, so it may start work.
   */
  #passOn({ card, text, dropped }) {
    const channel = card.channel_id && this.#channels.find(card.channel_id);
    if (!channel) return;
    const words = dropped ? `The owner dropped this card. ${text}` : text;
    this.#announce(channel, { role: "user", actor: SENDERS.user, kind: "request", text: `Card #${card.id}: ${words}` });
    this.#coordinator.tell(channel.conversation, { text: asDecision(card, words), canStart: !dropped });
  }

  /** What was written in the chat and what the coordinator noted for the user, oldest first. */
  timeline(channelId) {
    const channel = this.#channels.get(channelId);
    return this.#store.timeline(channel.id, channel.conversation, TIMELINE);
  }

  #announce(channel, message) {
    this.#bus.emit("channel-message", { ref: channel.conversation, title: channel.name, ...message });
    this.#bus.emit("change", { what: "telegram" });
  }
}

/**
 * Telegram gives the second a message was written in. Its end is taken, and never a moment that is
 * still ahead, so that a message does not appear before an answer it came after.
 */
const writtenAt = (post) => Math.min(Date.now(), post.date * 1000 + 999);

function textOf(post) {
  const words = post.text ?? post.caption ?? "";
  const attachment = ATTACHMENTS.find((kind) => post[kind]);
  return [attachment && `[${attachment}]`, words].filter(Boolean).join(" ");
}

/**
 * Who wrote. A person or bot is known by the id of their account. A post in a channel, or an
 * administrator who writes as the group, has no account; it is told apart by its signature, which
 * is a display name and therefore weaker.
 */
function senderOf({ from, sender_chat: chat, author_signature: signature }) {
  if (chat) {
    const key = signature ? `chat:${chat.id}:${signature}` : `chat:${chat.id}`;
    return { key, name: signature || chat.title || "Channel", username: chat.username || "", kind: "channel" };
  }
  if (!from) return { key: "unknown", name: "Unknown", username: "", kind: "channel" };
  const name = [from.first_name, from.last_name].filter(Boolean).join(" ") || from.username || String(from.id);
  return { key: `user:${from.id}`, name, username: from.username || "", kind: from.is_bot ? "bot" : "person" };
}

/** A name is chosen by its owner, so nothing in it may close the attribute or the block. */
const asAttribute = (text) =>
  clip(
    String(text)
      .replace(/["<>\s]+/g, " ")
      .trim(),
    NAME_LENGTH,
  );

/** Nobody in the chat can close their block early or write one that looks like the owner's. */
const asData = (text) => text.replaceAll(/channel_message|owner_decision/g, "");

const asBlock = (id, sender, text, mayAsk) =>
  `<channel_message id="${id}" from="${asAttribute(sender.name)}" kind="${sender.kind}" may_ask_for_work="${mayAsk ? "yes" : "no"}">
${asData(text)}
</channel_message>`;

const asDecision = (card, text) =>
  `<owner_decision card="${card.id}" title="${asAttribute(card.title)}">
${asData(text)}
</owner_decision>`;
