// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createServer } from "node:http";
import { connect, type Socket } from "node:net";
import { once } from "node:events";
import { lookup } from "node:dns/promises";
import { isPrivateAddress } from "../web-research.js";
import { requireAccess } from "./config.js";

// A per-profile TLS tunnel. Playwright routing alone does not intercept every redirect.
// Resolve once and connect to the checked IP, leaving TLS and certificate checks to Chromium.
export async function resolveSites(origins: string[]) {
  const sites = new Map<string, string>();
  for (const site of origins) {
    const host = new URL(site).hostname;
    const records = await lookup(host, { all: true });
    requireAccess(records.length && records.every(r => !isPrivateAddress(r.address)), "Use a public site.");
    sites.set(host + ":443", (records.find(r => r.family === 4) ?? records[0]!).address);
  }
  return sites;
}

export async function tunnel(sites: Map<string, string>) {
  const connections = new Set<Socket>();
  const proxy = createServer((_req, res) => { res.writeHead(403); res.end(); });
  proxy.on("connection", socket => {
    connections.add(socket);
    socket.on("close", () => connections.delete(socket));
  });
  proxy.on("connect", (req, socket, head) => {
    const host = sites.get(req.url ?? "");
    if (!host) { socket.destroy(); return; }
    const upstream = connect({ host, port: 443 });
    upstream.setTimeout(60000, () => upstream.destroy());
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
    upstream.on("close", () => socket.destroy());
    socket.on("close", () => upstream.destroy());
    upstream.once("connect", () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const addr = proxy.address();
  requireAccess(addr && typeof addr !== "string");
  return { server: "http://127.0.0.1:" + addr.port, close: () => {
    for (const socket of connections) socket.destroy();
    proxy.close();
  } };
}
