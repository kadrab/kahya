import { SCRIPTING_RULES } from "../services/prompts.js";

const EXAMPLE = `async () => {
  const [workspace] = await kahya.listWorkspaces();
  const sent = await Promise.all([
    kahya.dispatch({ workspace: workspace.id, project: "api", prompt: "Fix the failing login test" }),
    kahya.dispatch({ workspace: workspace.id, profile: "research", prompt: "Which rate limiters fit a Fastify API?" }),
  ]);
  const done = await kahya.waitForTasks({ task_ids: sent.map((task) => task.id), wait_seconds: 90 });
  return done.map(({ id, status, approval, report, answer }) => ({ id, status, approval, report, answer }));
}`;

const RULES = `${SCRIPTING_RULES}
- dispatch returns at once. Send tasks that do not depend on each other together and wait for them with kahya.waitForTasks. A task can run for an hour: if it is still "queued" or "running" when the script ends, tell the user and look again later instead of blocking.
- Return only what you need to read: ids, statuses, counts, reports. Filter and shorten inside the script.
- Only the user can apply changes to a project, and only in the Kahya window. Say so when approval is "waiting".`;

/** What a coordinator reads before it writes its first script; printed by the \`api\` command. */
export const scriptingGuide = (
  declarations,
) => `Write an async arrow function in JavaScript that returns the result. It runs inside Kahya with one object, \`kahya\`; there is no file system, network, timer or module. No TypeScript syntax.

${declarations}

Example:
${EXAMPLE}

Rules:
${RULES}
`;
