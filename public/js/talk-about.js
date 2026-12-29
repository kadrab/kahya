import { $, go } from "./lib.js";

/** Per chat, the task the user's next message is about. */
const inTalk = new Map();

/** Without a task the next message is about the chat in general. */
export function talkAbout(chat, task) {
  if (task) inTalk.set(Number(chat), Number(task));
  else inTalk.delete(Number(chat));
}

export const taskInTalk = (chat) => inTalk.get(Number(chat));

/** To the chat a task came from, with the task beside it; on a narrow screen the chat alone, as the panel would cover it. */
export function discuss(task) {
  if ($("#dlg").open) $("#dlg").close();
  talkAbout(task.thread_id, task.id);
  const narrow = matchMedia("(max-width: 1100px)").matches;
  go(`#/chat/${task.thread_id}${narrow ? "" : "/" + task.id}`);
}
