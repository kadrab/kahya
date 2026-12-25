import { UserError } from "../errors.js";
import { userCaller } from "./callers.js";

/** A lookup that says "not found" with a UserError finds nothing. */
function found(lookup) {
  try {
    return lookup();
  } catch (error) {
    if (error instanceof UserError) return null;
    throw error;
  }
}

/**
 * What can be pinned, by kind. Each entry takes the reference a page knows its thing by and returns
 * the workspace it belongs to and its name as it is now, or nothing when it is gone. Pins are the
 * user's own, so everything is looked up as the user.
 *
 * @typedef {{ workspace: string|null, title: string }} PinTarget
 * @returns {Record<string, (ref: string) => PinTarget|null|undefined>}
 */
export const pinTargets = ({ tasks, board, audit, telegramChannels }) => ({
  task: (ref) => {
    const task = tasks.find(Number(ref));
    return task && { workspace: task.workspace_id, title: task.title };
  },
  card: (ref) => {
    const card = found(() => board.get(ref));
    return card && { workspace: card.workspace_id, title: card.title };
  },
  chat: (ref) => {
    const chat = audit.summary(Number(ref), userCaller);
    return chat && { workspace: chat.workspace_id, title: chat.title };
  },
  telegram: (ref) => {
    const channel = telegramChannels.find(ref);
    return channel && { workspace: channel.workspace_id, title: channel.name };
  },
});
