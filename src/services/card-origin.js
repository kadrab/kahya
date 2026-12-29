import { readChannelMessages } from "./channel-message.js";

const OWNER = "You";

/**
 * Where a card came from: the chat, and what was said there that led to it. The agents work from
 * the coordinator's brief; this is for the owner, who can compare the two without opening the chat.
 */
export class CardOrigin {
  #chat;
  #threads;

  constructor({ chat, threads }) {
    this.#chat = chat;
    this.#threads = threads;
  }

  /** Null for a card that did not come out of a chat, or whose chat was deleted. */
  of(card) {
    if (!card.thread_id) return null;
    const { id, title, kind, channel_id: channelId } = this.#threads.get(card.thread_id);
    const request = card.request_id ? this.#chat.find(card.request_id) : null;
    return {
      chat: { id, title, kind, channel_id: channelId },
      at: request?.at ?? null,
      said: request ? said(request) : [],
    };
  }
}

/** Several messages can reach the coordinator at once; those that could not ask for work are left out. */
function said({ role, text }) {
  if (role === "user") return [{ from: OWNER, text }];
  const messages = readChannelMessages(text);
  const asked = messages.filter((message) => message.mayAsk);
  return (asked.length ? asked : messages).map(({ from, text: words }) => ({ from, text: words }));
}
