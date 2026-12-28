import { h, terminalTheme } from "./lib.js";

/** Open shells by account and task. A shell outlives the redraws of the page it is shown in. */
const sessions = new Map();

/**
 * A terminal in the container of `account`, in the folder of the task. The same element comes back
 * on every call, with what was typed in it, until its session ends or `fresh` asks for a new one.
 */
export function shell(account, taskId, fresh = false) {
  const key = `${account.id}:${taskId}`;
  if (fresh) close(key);
  if (!sessions.has(key)) sessions.set(key, open(account, taskId, key));
  return sessions.get(key).box;
}

function close(key) {
  const session = sessions.get(key);
  if (!session) return;
  session.observer.disconnect();
  session.socket.close();
  session.terminal.dispose();
  sessions.delete(key);
}

function open(account, taskId, key) {
  const box = h(".term-box");
  const terminal = new Terminal({ fontSize: 13, theme: terminalTheme(), cursorBlink: true });
  const fit = new FitAddon.FitAddon();
  terminal.loadAddon(fit);
  terminal.open(box);
  const socket = new WebSocket(`ws://${location.host}/tty/${account.id}?mode=shell&task=${taskId}`);
  socket.binaryType = "arraybuffer";
  const send = (message) => socket.readyState === 1 && socket.send(JSON.stringify(message));
  socket.onopen = () => send({ r: [terminal.rows, terminal.cols] });
  socket.onmessage = ({ data }) => terminal.write(typeof data === "string" ? data : new Uint8Array(data));
  socket.onclose = () => {
    terminal.write("\r\n[session ended]\r\n");
    if (sessions.get(key)?.socket === socket) sessions.delete(key); // the next visit starts a new one
  };
  terminal.onData((i) => send({ i }));
  terminal.onResize(({ rows, cols }) => send({ r: [rows, cols] }));
  // The box has no size until it is on the page, and changes it when the panel is resized.
  const observer = new ResizeObserver(() => box.isConnected && box.clientWidth > 0 && fit.fit());
  observer.observe(box);
  return { box, terminal, socket, observer };
}
