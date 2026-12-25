const CALL_TIMEOUT_MS = 20_000;
const LONG_POLL_SLACK_MS = 10_000;
const UPDATES = ["message", "channel_post"];

/** What Telegram answered, or that it could not be reached. Never carries the token. */
export class TelegramError extends Error {
  constructor(message, code = 0) {
    super(message);
    this.code = code;
  }
}

/** The few calls of the Telegram Bot API that Kahya uses. The token is passed in and never kept. */
export class TelegramApi {
  #fetch;
  #base;

  /** @param {object} options  `base` is the address of the Bot API, Telegram's own unless the user runs one. */
  constructor({ fetch = globalThis.fetch, base = "https://api.telegram.org" } = {}) {
    this.#fetch = fetch;
    this.#base = base;
  }

  /** @returns {Promise<{ id: number, username: string, first_name: string }>} */
  getMe(token) {
    return this.#call(token, "getMe");
  }

  /** `chat` is a numeric id or the @name of a public channel or group. */
  getChat(token, chat) {
    return this.#call(token, "getChat", { chat_id: chat });
  }

  /**
   * Waits up to `seconds` for something new. Asking from `offset` tells Telegram that everything
   * before it has arrived, so it is not sent again.
   */
  getUpdates(token, { offset, seconds }, signal) {
    const params = { offset, timeout: seconds, allowed_updates: UPDATES };
    return this.#call(token, "getUpdates", params, { signal, timeoutMs: seconds * 1000 + LONG_POLL_SLACK_MS });
  }

  sendMessage(token, { chat, text, replyTo }) {
    return this.#call(token, "sendMessage", {
      chat_id: chat,
      text,
      // A reply to a message that was deleted meanwhile is still sent.
      ...(replyTo && { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } }),
    });
  }

  async #call(token, method, params = {}, { signal, timeoutMs = CALL_TIMEOUT_MS } = {}) {
    const limits = [AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])];
    let response;
    try {
      response = await this.#fetch(`${this.#base}/bot${token}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
        signal: AbortSignal.any(limits),
      });
    } catch (error) {
      // The address holds the token, so the original error is not passed on.
      throw new TelegramError(`Telegram could not be reached (${error.cause?.code || error.name})`);
    }
    const answer = await response.json().catch(() => ({}));
    if (!answer.ok)
      throw new TelegramError(answer.description || `Telegram answered ${response.status}`, response.status);
    return answer.result;
  }
}
