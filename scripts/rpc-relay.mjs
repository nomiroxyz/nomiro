#!/usr/bin/env node
// Local JSON-RPC relay to the official Robinhood Chain RPC for forge --fork-url and anvil --fork-url on machines whose
// DNS answer for the RPC host is hijacked. Resolves the host over DNS-over-HTTPS and forwards POST bodies unchanged.
//   node scripts/rpc-relay.mjs [port]      (default 49411, binds 127.0.0.1 only)
import http from "node:http";
import { rpcRaw } from "./rhrpc.mjs";

const port = Number(process.argv[2] ?? 49411);
http
  .createServer((req, res) => {
    if (req.method !== "POST") {
      res.writeHead(405).end();
      return;
    }
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      try {
        const out = await rpcRaw(body);
        res.writeHead(200, { "content-type": "application/json" }).end(out);
      } catch (e) {
        res.writeHead(502, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message: String(e.message ?? e) } }));
      }
    });
  })
  .listen(port, "127.0.0.1", () => console.log(`relay on http://127.0.0.1:${port}`));
