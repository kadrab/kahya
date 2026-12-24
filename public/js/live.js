import { $ } from "./lib.js";
import { notifyFinished } from "./notifications.js";
import { eventLine } from "./tasks.js";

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

function appendOutput(event) {
  const output = $(`pre[data-turn="${event.turn}"]`);
  if (!output) return;
  const tail = Number(output.dataset.tail); // a tile on the Agents page only shows the latest lines
  const atEnd = tail || output.scrollHeight - output.scrollTop - output.clientHeight < 40;
  output.append(eventLine(event));
  while (tail && output.childElementCount > tail) output.firstElementChild.remove();
  if (atEnd) output.scrollTop = output.scrollHeight;
}
