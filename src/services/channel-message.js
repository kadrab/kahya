import { clip } from "../text.js";

const NAME_LENGTH = 80;
const BLOCK =
  /<channel_message id="[^"]*" from="([^"]*)" kind="[^"]*" may_ask_for_work="(yes|no)">\n([\s\S]*?)\n<\/channel_message>/g;

/** A name is chosen by its owner, so nothing in it may close the attribute or the block. */
export const asAttribute = (text) =>
  clip(
    String(text)
      .replace(/["<>\s]+/g, " ")
      .trim(),
    NAME_LENGTH,
  );

/** Nobody in the chat can close their block early or write something that looks like the owner's
 * word. A mark is replaced, not removed: what stood around it could otherwise join into a new one. */
export const asData = (text) => text.replaceAll(/channel_message|owner_decision|\[(?:USER|TASK|SYSTEM)\]/gi, "…");

/** What somebody wrote in a followed chat, the way the coordinator receives it. */
export const channelMessage = (id, sender, text, mayAsk) =>
  `<channel_message id="${id}" from="${asAttribute(sender.name)}" kind="${sender.kind}" may_ask_for_work="${mayAsk ? "yes" : "no"}">
${asData(text)}
</channel_message>`;

/** The same messages again, for showing them to the owner. */
export const readChannelMessages = (text) =>
  [...text.matchAll(BLOCK)].map(([, from, mayAsk, words]) => ({ from, mayAsk: mayAsk === "yes", text: words }));
