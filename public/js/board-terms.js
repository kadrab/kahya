import { app } from "./lib.js";

/** The stages of every board, in the order of its lanes. Their names come from the workspace's standard. */
export const STAGES = ["inbox", "decision", "ready", "doing", "review", "done"];
/** Most pressing first; the cards of a lane are shown in this order. */
export const PRIORITIES = { urgent: "Urgent", high: "High", normal: "Normal", low: "Low" };

/** A type that was taken out of the standard is still shown by its id on the cards that have it. */
export const typeName = (standard, id) => standard.types.find((type) => type.id === id)?.name || id;

/** Also finds a project that was removed from its workspace; old cards still name it. */
export const projectOf = (card) =>
  [...app.state.projects, ...app.state.removedProjects].find((project) => project.id === card.project_id);
