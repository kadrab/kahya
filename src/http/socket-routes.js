import { UserError } from "../errors.js";

/** Live change stream and account terminal. */
export function socketRoutes(app, { bus, accounts, taskService }) {
  /** A shell for a task opens in that task's folder, in the container of the account that ran it. */
  const open = ({ params, query }) => {
    if (query.mode !== "shell" || !query.task) return accounts.openTerminal(params.id, query.mode);
    const { accountId, cwd } = taskService.shellOf(Number(query.task));
    if (accountId !== params.id) throw new UserError("That task did not run on this account", 403);
    return accounts.openTerminal(accountId, "shell", cwd);
  };
  app.get("/ws", { websocket: true }, (socket) => {
    const forward = (type) => (payload) =>
      socket.readyState === 1 && socket.send(JSON.stringify({ t: type, ...payload }));
    const finished = ({ task: { id, title, status, verdict, changed, workspace_id: workspace } }) =>
      forward("finished")({ id, title, status, verdict, changed, workspace });
    const listeners = { change: forward("change"), event: forward("event"), "task-finished": finished };
    for (const [name, listener] of Object.entries(listeners)) bus.on(name, listener);
    socket.on("close", () => {
      for (const [name, listener] of Object.entries(listeners)) bus.off(name, listener);
    });
  });

  app.get("/tty/:id", { websocket: true }, async (socket, request) => {
    // Keep messages that arrive before the terminal is open.
    const waiting = [];
    let receive = (data) => waiting.push(data);
    socket.on("message", (data) => receive(data));
    try {
      const { stream, resize } = await open(request);
      stream.on("data", (data) => socket.readyState === 1 && socket.send(data));
      stream.on("end", () => socket.close());
      stream.on("error", () => socket.close());
      socket.on("close", () => {
        stream.end();
        stream.destroy();
      });
      receive = (data) => {
        const message = JSON.parse(data.toString());
        if (message.i != null) stream.write(message.i);
        if (message.r) resize(...message.r);
      };
      waiting.forEach(receive);
    } catch (error) {
      if (!(error instanceof UserError)) console.error("Could not open the terminal", error);
      socket.send(`\r\n${error.message}\r\n`);
      socket.close();
    }
  });
}
