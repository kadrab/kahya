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
