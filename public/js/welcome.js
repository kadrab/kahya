import { h, go, accountsIn, projectsIn } from "./lib.js";
import { newAccount, newClient, newProject, newWorkspace } from "./dialogs.js";

/** Empty chat: shows the next setup step, or an example task once setup is done. */
export function welcome(areas, canChat) {
  const ready = areas.find((area) => accountsIn(area.id).length && projectsIn(area.id).length);
  return ready && canChat ? example(ready) : setup(areas);
}

const example = (area) =>
  h(
    ".welcome",
    {},
    h("h1", {}, "What should be done?"),
    h("p.mute", {}, `For example: “Fix the failing tests in ${projectsIn(area.id)[0].name} for ${area.name}.”`),
  );

function setup(areas) {
  const [first] = areas;
  const steps = [
    {
      title: "Create a workspace",
      text: "One for each client, team or personal topic.",
      done: !!first,
      action: ["Add workspace", newWorkspace],
    },
    {
      title: "Add a folder",
      text: "Only accounts in that workspace can see it.",
      done: areas.some((area) => projectsIn(area.id).length),
      blocked: !first,
      action: ["Add folder", () => newProject(first)],
    },
    {
      title: "Add a worker account",
      text: "Claude, Codex, DeepSeek, Kimi, Grok, OpenCode or a CLI you define.",
      done: areas.some((area) => accountsIn(area.id).length),
      blocked: !first,
      action: ["Add account", () => newAccount(first)],
    },
    {
      title: "Connect your own CLI",
      text: "Optional. Hand out tasks from Claude or Codex in your terminal.",
      action: ["Connect a CLI", () => (go("#/connections"), newClient())],
    },
  ];
  const next = steps.find((step) => !step.done);
  return h(
    ".welcome",
    {},
    h("h1", {}, "Set up Kahya"),
    h("p.mute", {}, "After the first three steps you can start sending tasks."),
    h(
      "ol.steps",
      {},
      steps.map((step) => stepItem(step, step === next)),
    ),
  );
}

function stepItem({ title, text, done, blocked, action: [label, onclick] }, isNext) {
  return h(
    done ? "li.done" : "li",
    {},
    h(".grow", {}, h("strong", {}, title), h("p.mute", {}, text)),
    done
      ? h("span.status.ok", {}, "Done")
      : h(isNext ? "button.main" : "button", { onclick, disabled: !!blocked }, label),
  );
}
