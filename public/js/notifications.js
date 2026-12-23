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

/** Only while the page is in the background; otherwise the result is already on screen. */
export function notifyFinished(task) {
  if (!document.hidden || !notificationsOn() || task.status === "cancelled") return;
  const [state] = status(task);
  const body = `${wsOf(task.workspace).name}: ${task.title}`;
  const notification = new Notification(state, { body, tag: `kahya-task-${task.id}`, icon: "/icon.svg" });
  notification.onclick = () => {
    window.focus();
    go("#/tasks/" + task.id);
    notification.close();
  };
}

/** The number of tasks that wait for approval, visible in the browser tab. */
export const showWaiting = (count) => (document.title = count ? `(${count}) Kahya` : "Kahya");
