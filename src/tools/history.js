import { z } from "zod";

const MAX_CHATS = 50;
const MAX_RESULTS = 20;

/**
 * Reading the audit log: what was asked, who answered and when. What a caller may read is decided
 * by the log through `caller`.
 * @returns {import("./delegation.js").Tool[]}
 */
export function historyTools({ audit }, caller) {
  return [
    {
      name: "search_history",
      description:
        "Finds past conversations by meaning, in any language: what was asked, which agent answered and when. Use it for questions like 'when did we change the login' or 'who looked into pricing'.",
      input: {
        query: z.string().min(1).describe("What to look for, in plain words"),
        limit: z.number().int().min(1).max(MAX_RESULTS).optional(),
      },
      returns:
        '{ chat_id: number; title: string; kind: "task" | "coordinator"; task_id: number | null; workspace: string; at: number; actors: string[]; matches: number; snippet: string }[]',
      run: ({ query, limit }) => audit.search(query, caller, limit),
    },
    {
      name: "list_chats",
      description: "Lists the latest conversations with their names, newest first.",
      input: { limit: z.number().int().min(1).max(MAX_CHATS).optional() },
      returns:
        "{ id: number; title: string; kind: string; task_id: number | null; workspace_name: string; started_at: number; updated_at: number; messages: number; actors: string | null }[]",
      run: ({ limit = MAX_RESULTS }) => audit.chats(caller, limit),
    },
    {
      name: "get_chat",
      description: "Returns one conversation with everything that was said in it. Code is left out.",
      input: { chat_id: z.number().int() },
      returns:
        "{ id: number; title: string; task_id: number | null; workspace_name: string; messages: { role: string; actor: string; kind: string; status: string; text: string; at: number }[] } | null",
      run: ({ chat_id }) => audit.chat(chat_id, caller),
    },
  ];
}
