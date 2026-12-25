import { boardTools } from "./board.js";
import { channelTools } from "./channel.js";
import { delegationTools, followUpTools } from "./delegation.js";
import { historyTools } from "./history.js";

/** The built-in coordinator: reports reach it on their own, so it has no tools to wait or search. */
export const coordinatorTools = (services, caller) => [
  ...delegationTools(services, caller),
  ...boardTools(services, caller),
  ...channelTools(services, caller),
];

/** The tools a guest never gets, whatever the owner allowed: they are not about one card of one board. */
const NOT_FOR_GUESTS = new Set(["ask_owner_to_do"]);

/**
 * The agent of someone else, let in for one board. It gets the board tools only, and they are bound
 * to the workspace it was let into, so it neither names nor learns a workspace id.
 */
export const guestTools = (services, caller) =>
  boardTools(services, caller)
    .filter((tool) => !NOT_FOR_GUESTS.has(tool.name))
    .map((tool) => {
      if (!tool.input.workspace) return tool;
      const input = Object.fromEntries(Object.entries(tool.input).filter(([name]) => name !== "workspace"));
      return { ...tool, input, run: (given) => tool.run({ ...given, workspace: caller.workspaceId }) };
    });

/**
 * The user's own CLI.
 * @param {{ maxWaitSeconds: number }} limits
 */
export const clientTools = (services, caller, limits) => [
  ...delegationTools(services, caller),
  ...followUpTools(services, caller, limits),
  ...boardTools(services, caller),
  ...historyTools(services, caller),
];
