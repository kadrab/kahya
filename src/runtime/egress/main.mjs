import { createProxy } from "./proxy.mjs";

// Started in the proxy container; see `egress-gateway.js`.
const server = createProxy({ policyFile: process.env.KAHYA_POLICY });
server.requestTimeout = 0; // model replies can take long
server.listen(Number(process.env.KAHYA_PROXY_PORT));
process.on("SIGTERM", () => process.exit(0));
