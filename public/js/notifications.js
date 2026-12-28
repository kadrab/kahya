import { go, status, toast, wsOf } from "./lib.js";

const KEY = "kahya-notifications";
const supported = "Notification" in window;

export const notificationsOn = () =>
  supported && Notification.permission === "granted" && localStorage.getItem(KEY) === "on";

export async function toggleNotifications() {
  if (notificationsOn()) return localStorage.setItem(KEY, "off");
  if (!supported) return toast("This browser does not support notifications.");
  if ((await Notification.requestPermission()) !== "granted")
    return toast("Notifications are blocked. Allow them for this page in the browser settings.");
  localStorage.setItem(KEY, "on");
}

/** Only while the page is in the background; otherwise it is already on screen. */
function notify(title, { body, tag, href }) {
  if (!document.hidden || !notificationsOn()) return;
  const notification = new Notification(title, { body, tag, icon: "/icon.svg" });
  notification.onclick = () => {
    window.focus();
    go(href);
    notification.close();
  };
}

export function notifyFinished(task) {
  if (task.status === "cancelled") return;
  const [state] = status(task);
  const body = `${wsOf(task.workspace).name}: ${task.title}`;
  notify(state, { body, tag: `kahya-task-${task.id}`, href: "#/tasks/" + task.id });
}

let decisions = null; // how many cards waited for a decision at the last look

/** What waits for the user: the number in the title of the page, and a notification for a new decision. */
export function showWaiting({ waiting, decisions: now }) {
  document.title = waiting ? `(${waiting}) Kahya` : "Kahya";
  if (decisions !== null && now > decisions)
    notify("A decision waits for you", { body: "", tag: "kahya-decision", href: "#/notifications" });
  decisions = now;
}
