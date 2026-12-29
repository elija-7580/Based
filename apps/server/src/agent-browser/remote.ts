// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Browser in einem eigenen Container (deploy/docker-compose.yml, Dienst `browser`): fremde Seiten laufen dann neben
// dem Server statt in ihm, ohne Zugriff auf seine Daten. Beide reden über einen Unix-Socket in einem gemeinsamen Ordner;
// es gibt keinen Port und kein Token. Nur wer den Ordner eingehängt hat, kommt heran.
import { chmodSync, rmSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { DeskAction, DeskReply } from "@based/brain/agent-browser";
import type { Desk } from "./desk.js";

const MAX_REQUEST = 256 * 1024, MAX_REPLY = 8 * 1024 * 1024, TIMEOUT_MS = 90_000;

export function serveDesk(desk: Desk, socketPath: string): Promise<Server> {
  const server = createServer((req, res) => {
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (d: Buffer) => { size += d.length; if (size > MAX_REQUEST) req.destroy(); else parts.push(d); });
    req.on("end", () => {
      void (async () => {
        let reply: DeskReply;
        try {
          const { agent, action } = JSON.parse(Buffer.concat(parts).toString("utf8")) as { agent: string; action: DeskAction };
          reply = await desk.act(agent, action, gone.signal);
        } catch { reply = { text: "The browser did not understand this.", error: true }; }
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(reply));
      })();
    });
  });
  return new Promise((done, failed) => {
    // Ein Rest vom letzten Lauf; hier hört nur dieser eine Dienst.
    rmSync(socketPath, { force: true });
    server.once("error", failed);
    server.listen(socketPath, () => { chmodSync(socketPath, 0o600); done(server); });
  });
}

export function remoteDesk(socketPath: string): Desk {
  return {
    act: (agent, action, signal) => new Promise<DeskReply>((done) => {
      const lost = () => done({ text: signal?.aborted ? "Cancelled." : "The browser on this server is not answering.", error: true });
      const req = request({ socketPath, method: "POST", path: "/", timeout: TIMEOUT_MS, ...(signal ? { signal } : {}) }, (res) => {
        const parts: Buffer[] = [];
        let size = 0;
        res.on("data", (d: Buffer) => { size += d.length; if (size > MAX_REPLY) req.destroy(); else parts.push(d); });
        res.on("error", lost);
        res.on("close", lost);
        res.on("end", () => { try { done(JSON.parse(Buffer.concat(parts).toString("utf8")) as DeskReply); } catch { lost(); } });
      });
      req.on("timeout", () => req.destroy());
      req.on("error", lost);
      req.end(JSON.stringify({ agent, action }));
    }),
    close: async () => undefined,
  };
}
