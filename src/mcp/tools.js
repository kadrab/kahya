import { z } from "zod";
import { isLive } from "../store/task-store.js";

const RECENT = 10;
const MAX_WAIT_SECONDS = 45; // must stay below the default 60 second tool timeout of CLIs

/**
 * MCP tools. Every tool checks permissions through `caller` and does not know who that is.
 * @param {object} services
 * @param {import("../services/callers.js").Caller} caller
 */
export function delegationTools({ tasks, taskService, registry, overview }, caller) {
  const view = (task) => describeTask(task, { tasks, registry });
  return [
    {
      name: "list_workspaces",
      description: "Lists workspaces with their projects, accounts (model, load, quota, history) and available skills.",
      input: {},
      run: () => overview.describe(caller),
    },
    {
      name: "dispatch",
      description: "Sends a task to an account in the workspace and returns immediately. The result comes later.",
      input: {
        workspace: z.string().describe("Workspace id"),
        project: z.string().optional().describe("Project name"),
        account: z.string().optional().describe("Account id; the workspace default when empty"),
        prompt: z.string().describe("The user's full request"),
        skills: z.array(z.string()).describe("Names of skills that fit the task; an empty array if none do"),
        reason: z.string().describe("Why this workspace and account were chosen"),
      },
      run: (input) => summarize(taskService.dispatch(input, caller), registry),
    },
    {
      name: "continue_task",
      description: "Continues a finished task on the same account with the same context.",
      input: { task_id: z.number().int(), prompt: z.string() },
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
      run: ({ task_id, account }) => summarize(taskService.review(task_id, { account }, caller), registry),
    },
    {
      name: "recent_tasks",
      description: "Returns the latest tasks of a workspace with their reports.",
      input: { workspace: z.string().describe("Workspace id") },
      run: ({ workspace }) => (caller.canSee(workspace) ? tasks.list({ workspace, limit: RECENT }).map(view) : []),
    },
  ];
}

/** Extra tools for external CLIs, which ask for the report themselves. */
export function followUpTools({ tasks, taskService, registry, runner }, caller) {
  return [
    {
      name: "get_task",
      description:
        "Returns the status and report of a task. With wait_seconds it waits up to that long for the task to finish.",
      input: { task_id: z.number().int(), wait_seconds: z.number().min(0).max(MAX_WAIT_SECONDS).optional() },
      run: async ({ task_id, wait_seconds = 0 }) =>
        describeTask(await taskService.waitUntilSettled(task_id, wait_seconds * 1000, caller), { tasks, registry }),
    },
    {
      name: "cancel_task",
      description: "Stops a running or queued task.",
      input: { task_id: z.number().int() },
      run: async ({ task_id }) => {
        taskService.get(task_id, caller);
        await runner.cancel(task_id);
        return summarize(await taskService.waitUntilSettled(task_id, 5000, caller), registry);
      },
    },
  ];
}

/** The title is the first line of the request, so it follows the report sharing setting. */
const summarize = (task, registry) => ({
  id: task.id,
  workspace: task.workspace_id,
  account: task.account_id,
  status: task.status,
  ...(sharesReports(task, registry) && { title: task.title }),
  skills: task.skills,
});
const sharesReports = (task, registry) => !!registry.workspace(task.workspace_id).share_reports;

function describeTask(task, { tasks, registry }) {
  const summary = summarize(task, registry);
  if (isLive(task)) return summary;
  const turn = tasks.lastTurn(task.id);
  const approval = task.applied_at ? "applied" : task.closed_at ? "dismissed" : task.changed ? "waiting" : "none";
  const result = { ...summary, changed_files: task.changed, approval, check: turn.check_status || undefined };
  if (!sharesReports(task, registry))
    return { ...result, note: "Report sharing is off for this workspace; the user can read it in the Kahya UI." };
  return { ...result, report: turn.report || undefined, error: turn.error || undefined };
}
