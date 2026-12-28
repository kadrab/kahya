import { secretsEqual } from "../config.js";

const COOKIE = "kahya";
const YEAR_SECONDS = 31_536_000;
const HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
};

const CONNECTION_ROUTES = new Set(["/mcp", "/script", "/script/api"]);

const readCookie = (request) => new RegExp(`(?:^|; )${COOKIE}=([^;]+)`).exec(request.headers.cookie || "")?.[1];

/**
 * Access to the UI. Containers can reach the host, so listening on 127.0.0.1 is not enough; every
 * request needs the token. /mcp and /script check the token of a connection themselves.
 *
 * Every answer names the version, also a refused one: the desktop app reads it to tell a Kahya of
 * its own version from an older one that was left running.
 */
export function protectUi(app, { port, uiToken, version }) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  app.addHook("onRequest", async (request, reply) => {
    reply.headers({ ...HEADERS, "X-Kahya-Version": version });
    const [pathname] = request.url.split("?");
    if (CONNECTION_ROUTES.has(pathname)) return;
    if (!hosts.has(request.headers.host)) return reply.code(403).send({ error: "invalid host" });
    const { origin } = request.headers;
    if (origin && !hosts.has(origin.replace(/^http:\/\//, "")))
      return reply.code(403).send({ error: "invalid origin" });
    if (pathname === "/" && request.query.token && secretsEqual(request.query.token, uiToken)) {
      const cookie = `${COOKIE}=${uiToken}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${YEAR_SECONDS}`;
      return reply.header("Set-Cookie", cookie).redirect("/");
    }
    if (!secretsEqual(readCookie(request), uiToken))
      return reply.code(401).type("text/plain; charset=utf-8").send("Open the link printed in the terminal.");
  });
}
