// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Ketten A3 und A5 für den Browser (apps/web/e2e/chain-agents.spec.ts) und zum Durchspielen von Hand: der echte
// Based-Server als Prozess mit nachgestelltem Postfach, Testmodell und Abo (chain-stack.ts), dazu eine Steuerung.
//
//   pnpm --filter @based/server exec tsx test/chain-browser.ts --web http://localhost:4173 [--port 4330]
//
// Meldet seine Adressen als JSON (über `process.send`, sonst auf stdout). Steuerung: POST /deliver {from, subject,
// text}, POST /kill, POST /start, GET /state (gesendete Mails, Anfragen an das Modell).
import { createServer } from "node:http";
import { chainDir, ChainServer, CHAIN_TOKEN, fakePlan, freePort, obedient, startMailbox, startModel } from "./chain-stack.js";

export interface ChainInfo { server: string; token: string; control: string; user: string; password: string; imap: number; smtp: number }

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
};

async function main() {
  const box = await startMailbox();
  const model = await startModel(obedient);
  const { dir, remove } = chainDir("based-chain-browser-");
  const plan = fakePlan(dir);
  const server = new ChainServer({ dir, port: Number(arg("port", "0")) || await freePort(), model: model.url, web: arg("web", "http://localhost:4173"), args: plan.args, env: plan.env });
  await server.start();
  const control = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      void (async () => {
        const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, string>) : {};
        const reply = (data: unknown) => { res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }); res.end(JSON.stringify(data)); };
        const path = new URL(req.url ?? "/", "http://x").pathname;
        if (path === "/deliver") return reply({ id: box.deliver({ from: body.from ?? "Lena Hoffmann <lena@northwind.test>", subject: body.subject ?? "Offer for the workshop", text: body.text ?? "Could we meet on Thursday at ten?", ...(body.id ? { id: body.id } : {}) }) });
        if (path === "/kill") { await server.kill9(); return reply({ ok: true }); }
        if (path === "/start") { await server.start(); return reply({ ok: true }); }
        if (path === "/state") return reply({ sent: box.sent.map(({ raw: _raw, ...m }) => m), raw: box.sent.map((m) => m.raw), model: model.requests.length, running: server.running });
        res.writeHead(404); res.end();
      })().catch((e: unknown) => { res.writeHead(500); res.end(String(e)); });
    });
  });
  await new Promise<void>((r) => control.listen(0, "127.0.0.1", r));
  const info: ChainInfo = { server: server.url, token: CHAIN_TOKEN, control: `http://127.0.0.1:${(control.address() as { port: number }).port}`, user: box.user, password: box.password, imap: box.imapPort, smtp: box.smtpPort };
  if (process.send) process.send(info); else console.log(JSON.stringify(info));
  let closing = false;
  const stop = () => {
    if (closing) return;
    closing = true;
    void (async () => { await server.stop(); control.close(); await model.close(); await box.close(); remove(); })().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 6000).unref();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  process.once("disconnect", stop);
}

void main();
