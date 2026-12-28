import { h, api, app, act, select } from "./lib.js";
import { form, input } from "./dialogs.js";

const OTHER = "\u0000other";
const lists = {}; // per account: what its CLI listed, asked for once per page

/** Only a container that already runs is asked; a list is no reason to start one. */
function modelsOf(account) {
  if (account.models?.length) return account.models;
  if (!lists[account.id] && account.container === "running") {
    lists[account.id] = [];
    api(`/accounts/${account.id}/models`)
      .then((models) => {
        lists[account.id] = models;
        if (models.length) app.render();
      })
      .catch(() => {}); // the name can still be typed
  }
  return lists[account.id] || [];
}

/**
 * Which model an account uses here. `choose` gets the name, or "" for the account's own setting.
 * A model that the CLI does not list can be typed.
 */
export function modelPicker(account, value, choose, label = "Model") {
  const names = [...new Set([...modelsOf(account), value].filter(Boolean))];
  const own = account.model ? `Account's own (${account.model})` : "Automatic";
  const typeOne = () =>
    form(
      `Model of ${account.name}`,
      [["model", "Model name", input({ value, placeholder: "As the CLI knows it" }), "Empty for the account's own."]],
      async (values) => choose(values.model.trim()),
      "Use this model",
    );
  const onchange = act(async (event) => {
    const chosen = event.target.value;
    event.target.blur();
    if (chosen !== OTHER) return choose(chosen);
    event.target.value = value;
    typeOne();
  });
  return h(
    "label.pick",
    {},
    label,
    select([["", own], ...names.map((name) => [name, name]), [OTHER, "Another name…"]], value, {
      "data-hold": true,
      onchange,
    }),
  );
}
