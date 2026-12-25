import { z } from "zod";

const MAX_TEXT = 4000;

/**
 * Writing in the chat outside Kahya that a reply belongs to. A caller that answers no chat gets no
 * such tool; whether and how often it may write is decided by `caller`.
 * @returns {import("./delegation.js").Tool[]}
 */
export function channelTools({ telegram }, caller) {
  if (!caller.channelId) return [];
  return [
    {
      name: "reply_in_channel",
      description:
        "Posts a message in the Telegram chat this conversation belongs to. Use it for what the people there should read; everything else you write stays with the owner.",
      input: {
        text: z.string().min(1).max(MAX_TEXT).describe("Plain text, in the language of the chat"),
        reply_to: z.number().int().optional().describe("The id of the channel_message this answers"),
      },
      returns: "{ sent: true; message_id: number }",
      run: ({ text, reply_to }) => telegram.say(caller.channelId, { text, replyTo: reply_to }, caller),
    },
  ];
}
