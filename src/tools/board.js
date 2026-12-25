import { z } from "zod";
import { PRIORITIES, STAGES } from "../services/board-standard.js";

const DONE_SHOWN = 10;
const TITLE = z.string().min(1).max(160);
const BODY = z.string().max(8000);
const PRIORITY = z.enum(PRIORITIES);
/** The stages someone other than the owner may set; `BoardService` enforces it. */
const PLACE = z.enum(["inbox", "ready"]);

/** Shapes the board tools return, for callers that read them as an API. */
export const BOARD_TYPES = `/** \`question\` is set while the card waits for the user's decision. */
type Card = { id: number; workspace: string; project?: string; title: string; type?: string; priority: ${union(PRIORITIES)}; stage: ${union(STAGES)}; question?: string; requested_by?: string; tasks: { id: number; status: string }[] };`;

/**
 * The board of a workspace, for whoever coordinates: reading it, adding and changing cards, and
 * putting a question to the owner. What a caller may see and change is decided by `caller`.
 * @returns {import("./delegation.js").Tool[]}
 */
export function boardTools({ board, registry }, caller) {
  const view = (card) => describeCard(card, registry);
  return [
    {
      name: "get_board",
      description:
        "Returns the board of a workspace: its stages, the standard its cards follow (types with their templates, rules) and the cards that are not archived. Call it before adding a card.",
      input: { workspace: z.string().describe("Workspace id") },
      returns:
        "{ stages: { id: string; name: string }[]; types: { id: string; name: string; template: string }[]; rules: string; cards: Card[] }",
      run: ({ workspace }) => describeBoard(board.board(workspace, caller), view),
    },
    {
      name: "get_card",
      description: "Returns one card with its text and everything noted on it, including the user's decisions.",
      input: { card: z.number().int() },
      returns: "Card & { body: string; notes: { author: string; kind: string; text: string; at: number }[] }",
      run: ({ card }) => {
        const found = board.get(card, caller);
        const notes = found.notes.map(({ author, kind, text, at }) => ({ author, kind, text, at }));
        return { ...view(found), body: found.body, notes };
      },
    },
    {
      name: "add_card",
      description:
        "Adds a card to the board of a workspace. Use one of the board's types and fill in its template as the body.",
      input: {
        workspace: z.string().describe("Workspace id"),
        title: TITLE.describe("What changes, in a few words"),
        type: z.string().optional().describe("A card type of this board, by id"),
        body: BODY.optional().describe("The type's template, filled in"),
        project: z.string().optional().describe("Project name"),
        priority: PRIORITY.optional(),
        stage: PLACE.optional().describe('"inbox" when empty; "ready" when it is clear and agreed'),
        requested_by: z.string().max(80).optional().describe("Who asked for it, by name"),
      },
      returns: "Card",
      run: (input) => view(board.add(input, caller)),
    },
    {
      name: "update_card",
      description:
        "Changes a card: its title, text, type, project, priority, or whether it is in the inbox or ready. The other stages follow from the card's tasks and the user.",
      input: {
        card: z.number().int(),
        title: TITLE.optional(),
        type: z.string().optional(),
        body: BODY.optional(),
        project: z.string().optional().describe("Project name"),
        priority: PRIORITY.optional(),
        stage: PLACE.optional(),
      },
      returns: "Card",
      run: ({ card, ...changes }) => view(board.update(card, changes, caller)),
    },
    {
      name: "comment_on_card",
      description: "Notes something on a card: what was found, what was said about it, what is still open.",
      input: { card: z.number().int(), text: z.string().min(1).max(4000) },
      returns: "Card",
      run: ({ card, text }) => view(board.comment(card, text, caller)),
    },
    {
      name: "ask_owner",
      description:
        "Puts a card in front of the user with one question that only they can decide. The card waits there until they answer in Kahya; nobody else can move it on.",
      input: { card: z.number().int(), question: z.string().min(1).max(1000) },
      returns: "Card",
      run: ({ card, question }) => view(board.ask(card, question, caller)),
    },
  ];
}

function union(values) {
  return values.map((value) => JSON.stringify(value)).join(" | ");
}

/** Open cards in full; of the finished ones only the latest, so a long history does not fill the answer. */
function describeBoard({ standard, cards }, view) {
  const done = cards.filter((card) => card.stage === "done").slice(0, DONE_SHOWN);
  return {
    stages: STAGES.map((id) => ({ id, name: standard.stages[id] })),
    types: standard.types,
    rules: standard.rules,
    cards: [...cards.filter((card) => card.stage !== "done"), ...done].map(view),
  };
}

function describeCard(card, registry) {
  return {
    id: card.id,
    workspace: card.workspace_id,
    project: card.project_id ? registry.project(card.project_id).name : undefined,
    title: card.title,
    type: card.type || undefined,
    priority: card.priority,
    stage: card.stage,
    question: card.question || undefined,
    requested_by: card.requested_by || undefined,
    tasks: card.tasks.map(({ id, status }) => ({ id, status })),
  };
}
