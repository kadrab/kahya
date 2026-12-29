import { notifyFinished } from "./notifications.js";
import { atEnd, eventLine } from "./steps.js";

const RECONNECT_MS = 2000;

/** Listens for server changes and reconnects when the connection drops. */
export function connectLive(onChange) {
  const socket = new WebSocket(`ws://${location.host}/ws`);
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.t === "event") appendOutput(message);
    else if (message.t === "finished") notifyFinished(message);
    else onChange();
  };
  socket.onclose = () =>
    setTimeout(() => {
      connectLive(onChange);
      onChange();
    }, RECONNECT_MS);
}

/** One turn can be shown twice, for example beside a chat and in it. */
function appendOutput(event) {
  document.querySelectorAll(`pre[data-turn="${event.turn}"]`).forEach((output) => {
    const tail = Number(output.dataset.tail); // some places only show the latest steps
    const follows = atEnd(output);
    output.append(eventLine(event));
    while (tail && output.childElementCount > tail) output.firstElementChild.remove();
    if (follows) output.scrollTop = output.scrollHeight;
  });
}
