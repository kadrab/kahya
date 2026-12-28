const PROBE_TIMEOUT_MS = 1500;

/**
 * What answers on the port: null when nothing does, otherwise the version it reports. A Kahya from
 * before it reported one, and any other program, count as version "".
 */
export const runningKahya = (port) =>
  fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).then(
    (response) => ({ version: response.headers.get("x-kahya-version") || "" }),
    () => null,
  );
