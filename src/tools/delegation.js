import { z } from "zod";
import { agentProfiles } from "../services/agent-profiles.js";
import { isLive } from "../store/task-store.js";

const RECENT = 10;
const MAX_ANSWER = 24_000;
const PROFILES = agentProfiles.map((profile) => `"${profile.id}": ${profile.description}`).join(" ");

/** Shared shapes of what the tools return, for callers that read them as an API. */
export const TASK_TYPES = `type TaskSummary = { id: number; workspace: string; account: string; status: "queued" | "running" | "done" | "failed" | "limit" | "cancelled"; title?: string; skills: string[]; profile?: string };
/** \`approval\`: "waiting" means the user still has to apply the changes in the Kahya UI. \`answer\` is the agent's full reply, for a research task. */
type TaskResult = TaskSummary & { changed_files?: number; approval?: "waiting" | "applied" | "dismissed" | "none"; check?: string; guardians?: { name: string; status: "passed" | "fixed" | "open" | "failed" }[]; report?: string; answer?: string; error?: string; note?: string };`;

/**
 * What a coordinator can do, as plain definitions: a name, a description, a zod input and a function.
 * `mcp` and `scripting` only translate them. Every tool checks permissions through `caller` and does
 * not know who that is.
 *
 * @typedef {{ name: string, description: string, input: Record<string, import("zod").ZodType>,
 *   returns: string, run: (input: object) => unknown }} Tool
 * @param {object} services
 * @param {import("../services/callers.js").Caller} caller
 * @returns {Tool[]}
 */
export function delegationTools({ tasks, taskService, registry, overview, board }, caller) {
  const view = (task) => describeTask(task, { tasks, registry });
  return [
    {
      name: "list_workspaces",
      description:
        "Lists workspaces with their projects, accounts (model, known models, load, quota, history) available skills and the guardians that check changes there.",
      input: {},
      returns:
        "{ id: string; name: string; hints: string; default_account: string | null; projects: string[]; accounts: { id: string; name: string; engine: string; model: string; models: string[]; good_at: string; busy: boolean; quota_used?: string; history: { done: number; failed: number; applied: number } }[]; skills: { name: string; description: string }[]; guardians: { name: string; summary: string }[] }[]",
      run: () => overview.describe(caller),
    },
    {
      name: "dispatch",
      description: "Sends a task to an account in the workspace and returns immediately. The result comes later.",
      input: {
        workspace: z.string().describe("Workspace id"),
        project: z.string().optional().describe("Project name"),
        account: z.string().optional().describe("Account id; the workspace default when empty"),
        model: z.string().optional().describe("One of the account's models; the account's own when empty"),
        title: z
          .string()
          .max(160)
          .optional()
          .describe(
            "What has to be done, in three to seven words and the user's language. Never who asked for it. The card's title when empty.",
          ),
        prompt: z
          .string()
          .describe(
            "The brief you wrote for the agent: goal, context, scope, when it is done. Not a copy of the message that asked for it",
          ),
        profile: z.string().optional().describe(`Run the task as a predefined agent. ${PROFILES}`),
        skills: z
          .array(z.string())
          .optional()
          .describe("The skills this work needs, by name. Kahya adds the ones that belong to every task."),
        reason: z.string().optional().describe("Why this workspace and account were chosen"),
        card: z
          .number()
          .int()
          .optional()
          .describe("The board card this work belongs to; the card then follows the task"),
      },
      returns: "TaskSummary",
      run: (input) => summarize(board.dispatch(input, caller), registry),
    },
    {
      name: "continue_task",
      description: "Continues a finished task on the same account with the same context.",
      input: { task_id: z.number().int(), prompt: z.string() },
      returns: "TaskSummary",
      run: ({ task_id, prompt }) => summarize(taskService.continue(task_id, prompt, caller), registry),
    },
    {
      name: "review_task",
      description:
        "Has another account of the same workspace review changes that wait for approval. Use it when the user asks for a review.",
      input: {
        task_id: z.number().int(),
        account: z.string().optional().describe("Account id; another account of the workspace when empty"),
      },
      returns: "TaskSummary",
      run: ({ task_id, account }) => summarize(taskService.review(task_id, { account }, caller), registry),
    },
    {
      name: "recent_tasks",
      description: "Returns the latest tasks of a workspace with their reports.",
      input: { workspace: z.string().describe("Workspace id") },
      returns: "TaskResult[]",
      run: ({ workspace }) => (caller.canSee(workspace) ? tasks.list({ workspace, limit: RECENT }).map(view) : []),
    },
  ];
}

/**
 * Extra tools for external CLIs, which ask for the report themselves.
 * @param {{ maxWaitSeconds: number }} limits  How long one call may wait; the transport sets it.
 * @returns {Tool[]}
 */
export function followUpTools({ tasks, taskService, registry, runner }, caller, { maxWaitSeconds }) {
  const seconds = z.number().min(0).max(maxWaitSeconds).optional();
  const view = (task) => describeTask(task, { tasks, registry });
  const settled = async (id, wait) => view(await taskService.waitUntilSettled(id, wait * 1000, caller));
  return [
    {
      name: "get_task",
      description:
        "Returns the status and report of a task. With wait_seconds it waits up to that long for the task to finish.",
      input: { task_id: z.number().int(), wait_seconds: seconds },
      returns: "TaskResult",
      run: ({ task_id, wait_seconds = 0 }) => settled(task_id, wait_seconds),
    },
    {
      name: "wait_for_tasks",
      description:
        "Waits until all the given tasks have finished or the time is up, then returns each one. Use it after sending several tasks at once.",
      input: { task_ids: z.array(z.number().int()).min(1).max(50), wait_seconds: seconds },
      returns: "TaskResult[]",
      run: ({ task_ids, wait_seconds = 0 }) => Promise.all(task_ids.map((id) => settled(id, wait_seconds))),
    },
    {
      name: "running_tasks",
      description:
        "Lists the tasks that are running or queued right now, with their account and how long they have run.",
      input: {},
      returns:
        '{ id: number; title?: string; workspace: string; account: string; status: "queued" | "running"; running_seconds: number | null }[]',
      run: () =>
        tasks
          .live()
          .filter((task) => caller.canSee(task.workspace_id))
          .map((task) => ({
            ...{ id: task.id, workspace: task.workspace_id, account: task.account_id, status: task.status },
            ...(sharesReports(task, registry) && { title: task.title }),
            running_seconds: task.started_at ? Math.round((Date.now() - task.started_at) / 1000) : null,
          })),
    },
    {
      name: "cancel_task",
      description: "Stops a running or queued task.",
      input: { task_id: z.number().int() },
      returns: "TaskSummary",
      run: async ({ task_id }) => {
        taskService.get(task_id, caller);
        await runner.cancel(task_id);
        return summarize(await taskService.waitUntilSettled(task_id, 5000, caller), registry);
      },
    },
  ];
}

/** The title comes from the request, so it follows the report sharing setting. */
const summarize = (task, registry) => ({
  id: task.id,
  workspace: task.workspace_id,
  account: task.account_id,
  status: task.status,
  ...(sharesReports(task, registry) && { title: task.title }),
  skills: task.skills,
  ...(task.profile && { profile: task.profile }),
});
const sharesReports = (task, registry) => !!registry.workspace(task.workspace_id).share_reports;

function describeTask(task, { tasks, registry }) {
  const summary = summarize(task, registry);
  if (isLive(task)) return summary;
  const turn = tasks.lastTurn(task.id);
  const approval = task.applied_at ? "applied" : task.closed_at ? "dismissed" : task.changed ? "waiting" : "none";
  const guardians = turn.guardians.length ? turn.guardians.map(({ name, status }) => ({ name, status })) : undefined;
  const result = {
    ...{ ...summary, changed_files: task.changed, approval },
    ...{ check: turn.check_status || undefined, guardians },
  };
  if (!sharesReports(task, registry))
    return { ...result, note: "Report sharing is off for this workspace; the user can read it in the Kahya UI." };
  // The product of a profile such as research is its reply, not a diff.
  const answer = task.profile ? turn.output.slice(0, MAX_ANSWER) || undefined : undefined;
  return { ...result, report: turn.report || undefined, answer, error: turn.error || undefined };
}
