// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der einzige Weg des Agenten-Browsers ins Netz: ein Tunnel nur zu öffentlichen Adressen, nur Port 443. Die Adresse wird
// beim Verbinden geprüft und genau die geprüfte genommen (`publicLookup`). TLS und Zertifikate prüft Chromium selbst.
import { once } from "node:events";
import { createServer } from "node:http";
import { connect, isIP, type Socket } from "node:net";
import { isPrivateAddress, publicLookup } from "../web-research.js";

const MAX_CONNECTIONS = 256;

/** Nur Tests lenken Namen auf einen eigenen Server um. */
export type ConnectTo = (host: string) => { host: string; port: number } | undefined;

export interface Tunnel { server: string; close(): void }

export async function publicTunnel(connectTo?: ConnectTo): Promise<Tunnel> {
  const open = new Set<Socket>();
  const proxy = createServer((_req, res) => { res.writeHead(403); res.end(); });
  proxy.on("connection", (socket: Socket) => {
    open.add(socket);
    socket.on("close", () => open.delete(socket));
    if (open.size > MAX_CONNECTIONS) socket.destroy();
  });
  proxy.on("connect", (req, client, head: Buffer) => {
    client.on("error", () => client.destroy());
    const m = /^(\[[0-9a-f:.]+\]|[a-z0-9._-]+):443$/i.exec(req.url ?? "");
    const host = m?.[1]!.replace(/^\[|\]$/g, "");
    const test = host ? connectTo?.(host) : undefined;
    // Eine IP-Adresse geht nie durch die Namensauflösung, also hier prüfen.
    if (!host || (!test && isIP(host) && isPrivateAddress(host))) { client.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return; }
    const site = test ? connect(test) : connect({ host, port: 443, lookup: publicLookup });
    site.setTimeout(60_000, () => site.destroy());
    site.on("error", () => client.destroy());
    site.on("close", () => client.destroy());
    client.on("close", () => site.destroy());
    site.once("connect", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) site.write(head);
      site.pipe(client);
      client.pipe(site);
    });
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const at = proxy.address();
  if (!at || typeof at === "string") throw new Error("no tunnel");
  return {
    server: `http://127.0.0.1:${at.port}`,
    close: () => { for (const s of open) s.destroy(); proxy.close(); },
  };
}
