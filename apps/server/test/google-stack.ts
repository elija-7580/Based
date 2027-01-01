// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme Google Calendar (22.12.2026): der echte Based-Server gegen ein nachgestelltes Google (./google-fake.ts) –
// Token-Endpunkt, Kontoauskunft und ein CalDAV-Server, der nur Bearer annimmt. Für Abläufe im Browser
// (apps/web/e2e/google-kalender.spec.ts) und zum Durchspielen von Hand:
//
//   pnpm --filter @based/server exec tsx test/google-stack.ts --web http://localhost:4173 [--port 0] [--control 0]
//
// Der Prozess meldet seine Adressen als JSON (über `process.send` an den Elternprozess, sonst auf stdout). Googles
// Zustimmungsseite gibt es hier nicht: der Test fängt `https://accounts.google.com/…` im Browser ab und kehrt mit
// einem Code zurück, der sagt, wer wozu zugestimmt hat (`consentCode`). Das Postfach ist ein leeres im Speicher
// (FakeMailTransport), denn Mail ist hier nicht das Thema. Nichts erreicht ein fremdes Netz: alles lauscht auf
// 127.0.0.1, und das `fetch` des Servers für Google kennt nur die Adressen des Fakes.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SharedAccounts } from "../src/shared-accounts.js";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { GOOGLE_FAKE_CLIENT, startGoogleFake } from "./google-fake.js";

export const GOOGLE_STACK_TOKEN = "google-stack-token-0123456789";
export const GOOGLE_STACK_EMAIL = "ann@gmail.com";

export interface GoogleStackInfo {
  /** Based-Server (Einstellungen → Sync & server). */
  server: string;
  token: string;
  /** Steuerung: POST /add, /edit, /expire, /revoke; GET /state. */
  control: string;
  email: string;
}

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
};

async function main() {
  const web = arg("web", "http://localhost:4173");
  const dir = mkdtempSync(join(tmpdir(), "based-google-stack-"));
  const google = await startGoogleFake(GOOGLE_STACK_EMAIL);
  const transport = new FakeMailTransport();
  transport.mailbox(GOOGLE_STACK_EMAIL, "");
  // Der Client steht am Server, wie im Betrieb (BASED_GMAIL_CLIENT_ID/_SECRET): der Browser sieht kein Secret.
  process.env.BASED_GMAIL_CLIENT_ID = GOOGLE_FAKE_CLIENT.id;
  process.env.BASED_GMAIL_CLIENT_SECRET = GOOGLE_FAKE_CLIENT.secret;
  const app = createApp({
    token: GOOGLE_STACK_TOKEN, log: silentLogger, db: join(dir, "based.sqlite"), allowedOrigin: web, compactEvery: false,
    mail: { transport, googleFetch: google.oauthFetch, pollMs: 2000, retryMs: 300 },
    caldav: { fetch: google.caldavFetch },
    shared: new SharedAccounts({ fetch: async (url, init) => {
      if (!/^https:\/\/(drive|docs)mcp\.googleapis\.com\/mcp\/v1$/.test(String(url))) throw Error("Unexpected test service.");
      if (!new Headers(init?.headers).get("authorization")?.startsWith("Bearer ya29")) return new Response(null, { status: 401 });
      const { id, method, params } = JSON.parse(String(init?.body));
      if (method === "notifications/initialized") return new Response(null, { status: 202 });
      const result = method === "initialize" ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "Test", version: "1" } }
        : { tools: [{ name: "read_file_content", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] };
      return Response.json({ jsonrpc: "2.0", id, result });
    } }),
  });
  const addr = await app.listen(Number(arg("port", "0")), "127.0.0.1");

  const control = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      try {
        const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>) : {};
        const path = new URL(req.url ?? "/", "http://x").pathname;
        const reply = (data: unknown) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
        // Ein anderes Programm (Telefon, Google Calendar im Browser) legt einen Termin an oder ändert seinen Titel.
        if (path === "/add") {
          google.addEvent({ ...(typeof body.calendar === "string" ? { calendar: body.calendar } : {}), name: String(body.name ?? `added-${Date.now()}`), title: String(body.title), startMs: Number(body.startMs), endMs: Number(body.endMs) });
          return reply({ ok: true });
        }
        if (path === "/edit") return reply({ ok: google.editEvent(String(body.title), String(body.to)) });
        // Die Zugriffstokens laufen ab (die Anmeldung bleibt) oder der Nutzer entzieht Based im Google-Konto den Zugriff.
        if (path === "/expire") { google.expireAccess(); return reply({ ok: true }); }
        if (path === "/revoke") { google.revoke(); return reply({ ok: true }); }
        if (path === "/state") {
          return reply({
            events: [...google.files].map(([p, f]) => ({ path: p, etag: f.etag, ics: f.ics })),
            requests: google.requests,
            // Ohne Geheimnisse: nur, was getauscht wurde.
            tokens: google.tokenCalls.map((t) => t.grant_type),
            grants: google.grants.map((g) => ({ email: g.email, scope: g.scope, revoked: g.revoked })),
          });
        }
        res.writeHead(404); res.end();
      } catch (e) { res.writeHead(500); res.end(String(e)); }
    });
  });
  await new Promise<void>((r) => control.listen(Number(arg("control", "0")), "127.0.0.1", r));

  const info: GoogleStackInfo = { server: addr.url, token: GOOGLE_STACK_TOKEN, control: `http://127.0.0.1:${(control.address() as { port: number }).port}`, email: GOOGLE_STACK_EMAIL };
  if (process.send) process.send(info); else console.log(JSON.stringify(info));

  let closing = false;
  const stop = () => {
    if (closing) return;
    closing = true;
    void app.close().catch(() => undefined).finally(() => {
      control.close();
      void google.close().finally(() => { rmSync(dir, { recursive: true, force: true }); process.exit(0); });
    });
    setTimeout(() => process.exit(0), 4000).unref();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

void main();
