import { h, api, app, act, badge, time, toast, wsOf, accOf, threadOf } from "./lib.js";
import { notificationsOn, toggleNotifications } from "./notifications.js";
import { openTask } from "./task-dialog.js";

/** What was new when the page was opened stays marked until the user leaves it. */
const fresh = new Set();
addEventListener("hashchange", () => fresh.clear());
// Opened behind another window nothing counts as seen; it does once the page is looked at.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && location.hash.startsWith("#/notifications")) app.render();
});

const placeOf = (item) =>
  [wsOf(item.workspace_id).name, item.thread_id && threadOf(item.thread_id)?.title].filter(Boolean).join(", ");

/** Opens over the page; the address is still there for a new tab. */
const inPlace = (id) => (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  openTask(id).catch((error) => toast(error.message));
};

const row = ({ href, task, title, note, mark, isNew }) =>
  h(
    `a.notice${isNew ? ".new" : ""}`,
    { href, onclick: task && inPlace(task) },
    h("span.grow", {}, h("strong", {}, title), h("span.mute", {}, note)),
    mark,
  );

const group = (title, rows, empty) =>
  h(
    "section.block",
    {},
    h(".block-head", {}, h("h2", {}, title, " ", h("span.mute", {}, String(rows.length)))),
    rows.length ? h(".card.notices", {}, rows) : h("p.mute", {}, empty),
  );

/** What came in and what waits for the user, and whether the computer tells them about it. */
export async function notificationsPage() {
  const [inbox, news] = await Promise.all([api("/inbox"), api("/notifications")]);
  news.filter((task) => task.unread).forEach((task) => fresh.add(task.id));
  if (!document.hidden && news.some((task) => task.unread))
    api("/notifications/seen", { at: news[0].updated_at }).catch(() => {}); // they stay marked as new, no harm done
  const waiting = [
    ...inbox.decisions.map((card) => ({
      href: `#/board/${card.workspace_id}/${card.id}`,
      title: card.question || card.title,
      note: `Your decision, ${placeOf(card)}`,
    })),
    ...inbox.jobs.map((job) => ({ href: "#/tasks", title: job.title, note: `To do by hand, ${placeOf(job)}` })),
    ...inbox.approvals.map((task) => ({
      href: `#/tasks/${task.id}`,
      task: task.id,
      title: task.title,
      note: `Changes to approve, ${placeOf(task)}`,
    })),
    ...inbox.requests.map((guest) => ({ href: "#/tasks", title: guest.name, note: "Asks for a board" })),
  ];
  return h(
    ".page",
    { "data-scroll": "notifications" },
    h("header.page-head", {}, h("h1", {}, "Notifications"), notifyMe()),
    group("Waiting for you", waiting.map(row), "Nothing waits for you."),
    group(
      "Came in",
      news.map((task) =>
        row({
          href: `#/tasks/${task.id}`,
          task: task.id,
          title: task.title,
          note: [placeOf(task), accOf(task.account_id).name, time(task.updated_at)].filter(Boolean).join(", "),
          mark: badge(task),
          isNew: fresh.has(task.id),
        }),
      ),
      "No task has finished yet.",
    ),
  );
}

function notifyMe() {
  const box = h("input", { type: "checkbox", checked: notificationsOn() });
  box.addEventListener(
    "change",
    act(async () => {
      await toggleNotifications();
      app.render();
    }),
  );
  const hint = "Shows a notification of your computer while this page is in the background.";
  return h("label.notify-me", {}, box, h("span", {}, h("strong", {}, "Notify me"), h("small.mute", {}, hint)));
}
