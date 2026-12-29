/** A UTF-8 locale, because `ps` otherwise writes "?" for every letter outside ASCII. */
export const LIST_PROCESSES = {
  command: ["ps", "-eo", "pid=,ppid=,etimes=,args="],
  env: ["LC_ALL=C.UTF-8"],
};
/** The listing itself and what only keeps a container alive. */
const IDLE = /^(ps -eo|sleep infinity|tail -f \/dev\/null)/;
/** How `DockerRuntime` starts the CLI of a task: this process, and the CLI as its child. */
const TASK_START = /^setsid -w bash -c echo \$\$ > "\/tmp\/kahya-/;

/**
 * What runs in a container besides the container itself and the CLIs of tasks. Those are tasks, which
 * the user follows and stops as such.
 */
export function parseProcesses(out) {
  const all = out
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(line))
    .filter(Boolean)
    .map(([, pid, parent, seconds, command]) => ({
      pid: Number(pid),
      parent: Number(parent),
      seconds: Number(seconds),
      command,
    }));
  const starters = new Set(all.filter(({ command }) => TASK_START.test(command)).map(({ pid }) => pid));
  return all
    .filter(({ pid, parent, command }) => pid > 1 && !IDLE.test(command) && !starters.has(pid) && !starters.has(parent))
    .map(({ pid, seconds, command }) => ({ pid, seconds, command }));
}
