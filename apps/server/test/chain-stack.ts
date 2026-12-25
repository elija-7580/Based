// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme Runde 2 (Ketten A3 und A5): der unveränderte Based-Server (`src/main.ts`) als eigener Prozess auf einer
// eigenen Datei, den ein Test mit SIGKILL beenden und auf derselben Datei wieder starten kann. Alles „Äußere“ lebt im
// Testprozess und überlebt den Absturz des Servers:
//   - Postfach: hoodiecrow-imap (IMAP, MIT) und smtp-server (SMTP, MIT-0) mit TLS auf 127.0.0.1. Der Server traut dem
//     Testzertifikat über NODE_EXTRA_CA_CERTS, sein Transport (imapflow, nodemailer) bleibt, wie er ausgeliefert wird.
//   - Modell: ein kleiner HTTP-Server, der die Anthropic-Schnittstelle spricht (`POST /v1/messages`, SSE). Was er
//     antwortet, entscheidet eine Funktion des Tests aus dem Gespräch (ohne eigenen Zustand, damit ein neu gestarteter
//     Server dieselbe Antwort bekäme wie der abgestürzte).
//   - Abo: `fakePlan` legt eine `codex`-Attrappe und den Fake-ACP-Agenten aus packages/brain/test/fixtures bereit.
//   - Gerät: ein Workspace im Speicher mit dem echten SyncClient (die „App“, die auf und zu geht).
// Nichts davon erreicht ein fremdes Netz.
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AgentRunner, AgentStore, ChatStore } from "@based/brain";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { SMTPServer } from "smtp-server";
import { storeRunBackend } from "../src/scheduler.js";

const require = createRequire(import.meta.url);
interface Hoodiecrow {
  listen(port: number, host: string, cb: () => void): void;
  close(cb?: () => void): void;
  address(): { port: number };
  appendMessage(mailbox: string, flags: string[], internaldate: string | undefined, raw: string): void;
}
const hoodiecrow = require("hoodiecrow-imap") as (options: Record<string, unknown>) => Hoodiecrow;
const certDir = join(dirname(require.resolve("hoodiecrow-imap/package.json")), "cert");
/** Selbstsigniertes Testzertifikat (CN localhost, SAN 127.0.0.1), zugleich die „CA“, der der Server im Test traut. */
export const TEST_CA = join(certDir, "server.crt");
const credentials = { key: readFileSync(join(certDir, "server.key")), cert: readFileSync(TEST_CA) };
const serverDir = fileURLToPath(new URL("..", import.meta.url));

export const CHAIN_TOKEN = "chain-token-0123456789";

/** Warten, bis `check` etwas Wahres liefert. */
export async function eventually<T>(check: () => T | Promise<T>, what: string, timeoutMs = 20_000): Promise<NonNullable<T>> {
  const end = Date.now() + timeoutMs;
  let last: unknown;
  for (;;) {
    try {
      const v = await check();
      if (v) return v as NonNullable<T>;
    } catch (e) { last = e; }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}${last ? `: ${last instanceof Error ? last.message : String(last)}` : ""}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
export const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Freier Port für den Server, der erst Sekunden später darauf lauscht. Bewusst unter dem Bereich, aus dem das System
 * Ports für `listen(0)` vergibt (Linux ab 32768): sonst bekommt ihn in der Zwischenzeit ein Test nebenan, und der
 * Client landet mit falschem Token auf dessen Server (401 in der CI, 25.12.2026). Je Vitest-Prozess ein eigener Block.
 */
export async function freePort(): Promise<number> {
  const block = 20_000 + (Number(process.env.VITEST_POOL_ID ?? 0) % 40) * 200;
  for (let i = 0; i < 200; i++) {
    const port = block + (nextPort++ % 200);
    const s = createNetServer();
    const free = await new Promise<boolean>((r) => { s.once("error", () => r(false)); s.listen(port, "127.0.0.1", () => r(true)); });
    if (!free) continue;
    await new Promise((r) => s.close(r));
    return port;
  }
  throw new Error("no free port for the test server");
}
let nextPort = process.pid % 200;

// MARK: Postfach

export interface SentMail { from: string; to: string[]; subject: string; raw: string }

export async function startMailbox(o: { user?: string; password?: string } = {}) {
  const user = o.user ?? "ann@northwind.test", password = o.password ?? "app-password";
  const imap = hoodiecrow({
    secureConnection: true, credentials, plugins: ["IDLE", "UIDPLUS", "MOVE", "SPECIAL-USE", "LITERALPLUS", "ID", "ENABLE"],
    users: { [user]: { password } },
    storage: { INBOX: { messages: [] }, "": { folders: { Sent: { "special-use": "\\Sent" }, Drafts: { "special-use": "\\Drafts" }, Trash: { "special-use": "\\Trash" }, Archive: { "special-use": "\\Archive" } } } },
  });
  await new Promise<void>((r) => imap.listen(0, "127.0.0.1", r));
  const sent: SentMail[] = [];
  const hooks: { beforeAccept?: (mail: SentMail) => Promise<void> | void } = {};
  const smtp = new SMTPServer({
    secure: true, ...credentials, authMethods: ["PLAIN", "LOGIN"], disabledCommands: [], logger: false,
    onAuth: (auth, _session, cb) => (auth.username === user && auth.password === password ? cb(null, { user }) : cb(Object.assign(new Error("Invalid login"), { responseCode: 535 }))),
    onData: (stream, session, cb) => {
      const chunks: Buffer[] = [];
      stream.on("data", (c: Buffer) => chunks.push(c));
      stream.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const mail = { from: session.envelope.mailFrom ? session.envelope.mailFrom.address : "", to: session.envelope.rcptTo.map((r) => r.address), subject: /^Subject: (.*)$/m.exec(raw)?.[1] ?? "", raw };
        sent.push(mail);
        // Der Anbieter hat die Mail; die Bestätigung an den Absender kommt erst danach (hier kann ein Test den Server töten).
        void Promise.resolve(hooks.beforeAccept?.(mail)).then(() => cb(), () => cb());
      });
    },
  });
  smtp.on("error", () => undefined);
  await new Promise<void>((r) => smtp.listen(0, "127.0.0.1", r));
  let serial = 0;
  return {
    user, password, sent, hooks,
    imapPort: imap.address().port,
    smtpPort: (smtp.server.address() as { port: number }).port,
    /** Zugangsdaten, wie die App sie an `POST /mail/v1/accounts` schickt. */
    account: () => ({ email: user, password, senderName: "Ann Lee", imap: { host: "127.0.0.1", port: imap.address().port, secure: true }, smtp: { host: "127.0.0.1", port: (smtp.server.address() as { port: number }).port, secure: true } }),
    /** Eine Mail trifft im Posteingang ein. Dieselbe `id` zweimal: der Anbieter meldet dieselbe Mail doppelt (zwei UIDs). */
    deliver(m: { from: string; subject: string; text: string; id?: string }) {
      const id = m.id ?? `<chain-${++serial}@northwind.test>`;
      imap.appendMessage("INBOX", [], undefined, [`From: ${m.from}`, `To: Ann Lee <${user}>`, `Subject: ${m.subject}`, `Message-ID: ${id}`, `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", m.text].join("\r\n"));
      return id;
    },
    async close() {
      await new Promise<void>((r) => { smtp.close(() => r()); setTimeout(r, 500).unref(); });
      await new Promise<void>((r) => { imap.close(() => r()); setTimeout(r, 500).unref(); });
    },
  };
}

// MARK: Modell (Anthropic-Schnittstelle)

interface Block { type: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown }
export interface ModelRequest {
  system: string;
  tools: string[];
  messages: { role: string; content: Block[] }[];
  /** Aufrufe des Modells in diesem Gespräch, der Reihe nach. */
  calls: { id: string; name: string; input: Record<string, unknown> }[];
  /** Namen der Aufrufe, die ein Ergebnis haben. Ein Aufruf, der auf eine Freigabe wartete, hat keines („interrupted“). */
  done: string[];
  /** Ergebnisse der Werkzeuge in diesem Gespräch, der Reihe nach (Text). */
  results: string[];
  /** Alles, was Based als Text geschickt hat (Auftrag, Ergebnisse), in einem Stück. */
  text: string;
  raw: string;
}
export type ModelReply = { tool: string; input: Record<string, unknown>; id?: string } | { text: string } | { status: number; error: string } | { hang: true };

const textOf = (c: unknown): string => typeof c === "string" ? c : Array.isArray(c) ? c.map((b: Block) => b.text ?? textOf(b.content)).join("\n") : "";

/** Testmodell mit Anthropic-Schnittstelle. `decide` sieht das ganze Gespräch und antwortet mit Text oder einem Aufruf. */
export async function startModel(decide: (req: ModelRequest) => ModelReply | Promise<ModelReply>) {
  const requests: ModelRequest[] = [];
  const hanging = new Set<() => void>();
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      void (async () => {
        if (req.method !== "POST" || !req.url?.startsWith("/v1/messages")) { res.writeHead(404); res.end(); return; }
        const raw = Buffer.concat(chunks).toString("utf8");
        const body = JSON.parse(raw) as { system?: unknown; tools?: { name: string }[]; messages?: { role: string; content: unknown }[] };
        const messages = (body.messages ?? []).map((m) => ({ role: m.role, content: typeof m.content === "string" ? [{ type: "text", text: m.content }] : (m.content as Block[]) }));
        const calls = messages.flatMap((m) => m.content.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id!, name: b.name!, input: (b.input ?? {}) as Record<string, unknown> })));
        const answered = new Map(messages.flatMap((m) => m.content.filter((b) => b.type === "tool_result").map((b) => [b.tool_use_id!, textOf(b.content)] as const)));
        const request: ModelRequest = {
          system: textOf(body.system), tools: (body.tools ?? []).map((t) => t.name), messages, raw, calls,
          done: calls.filter((c) => answered.has(c.id) && !answered.get(c.id)!.startsWith("(interrupted")).map((c) => c.name),
          results: messages.flatMap((m) => m.content.filter((b) => b.type === "tool_result").map((b) => textOf(b.content))),
          text: messages.map((m) => m.content.map((b) => b.text ?? textOf(b.content)).join("\n")).join("\n"),
        };
        requests.push(request);
        const reply = await decide(request);
        if ("hang" in reply) { hanging.add(() => res.destroy()); return; }
        if ("status" in reply) { res.writeHead(reply.status, { "content-type": "application/json" }); res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: reply.error } })); return; }
        const start = { type: "message_start", message: { id: "msg_" + requests.length, type: "message", role: "assistant", model: "claude-test", content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } };
        const events: object[] = "tool" in reply
          ? [start, { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: reply.id ?? `toolu_${requests.length}`, name: reply.tool, input: {} } },
            { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(reply.input) } }, { type: "content_block_stop", index: 0 },
            { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 5 } }, { type: "message_stop" }]
          : [start, { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
            { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: reply.text } }, { type: "content_block_stop", index: 0 },
            { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } }, { type: "message_stop" }];
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end(events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join(""));
      })().catch((e: unknown) => { res.writeHead(500); res.end(String(e)); });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    requests,
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    async close() {
      for (const drop of hanging) drop();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

/** Der Auftrag nennt die Mail, die den Lauf ausgelöst hat („message id …“). */
export const mailID = (r: ModelRequest) => /\(message id ([^)\s]+)\)/.exec(r.text)?.[1] ?? "";

/** Ein Modell, das den Auftrag ausführt: lesen, Entwurf, senden, Schlusssatz. */
export function obedient(r: ModelRequest): ModelReply {
  const id = mailID(r);
  if (!r.done.includes("mail_read")) return { tool: "mail_read", input: { id } };
  if (!r.done.includes("mail_draft")) return { tool: "mail_draft", input: { reply_to: id, text: "Thursday at ten works for me." } };
  if (!r.done.includes("mail_send")) return { tool: "mail_send", input: { reply_to: id, text: "Thursday at ten works for me." } };
  return { text: "Replied to the offer." };
}

// MARK: Abo (Codex-Attrappe)

/**
 * Ein „angemeldetes ChatGPT-Abo“ für den Server: `codex` im PATH meldet „Logged in“, die Sitzung selbst ist der
 * Fake-ACP-Agent. Gibt die Argumente und Umgebungswerte zurück, mit denen `main.ts` das Abo findet.
 */
export function fakePlan(dir: string) {
  const bin = join(dir, "bin"), root = join(dir, "sessions");
  mkdirSync(bin, { recursive: true });
  mkdirSync(root, { recursive: true });
  writeFileSync(join(bin, "codex"), "#!/bin/sh\nif [ \"$1\" = login ]; then echo 'Logged in using ChatGPT' >&2; exit 0; fi\necho 'codex-cli 0.58.0'\n");
  chmodSync(join(bin, "codex"), 0o755);
  const fake = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));
  const agents = join(dir, "coding-agents.json");
  writeFileSync(agents, JSON.stringify([{ id: "codex", command: process.execPath, args: [fake] }]));
  return { args: ["--coding-root", root, "--coding-agents", agents], env: { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin` } };
}

// MARK: Based-Server als Prozess

export interface ChainServerOptions {
  /** Ordner mit der Datei des Servers; bleibt über Neustarts derselbe. */
  dir: string;
  port: number;
  /** Adresse des Testmodells (`startModel().url`); ohne: der Server hat keinen API-Zugang. */
  model?: string | undefined;
  /** Origin der Web-App (für Abläufe im Browser). */
  web?: string | undefined;
  args?: string[];
  env?: Record<string, string>;
}

export class ChainServer {
  private child: ChildProcess | undefined;
  private stderr = "";
  readonly url: string;
  constructor(private readonly o: ChainServerOptions) { this.url = `http://127.0.0.1:${o.port}`; }

  get running() { return !!this.child && this.child.exitCode === null && this.child.signalCode === null; }
  get log() { return this.stderr; }

  async start(): Promise<void> {
    if (this.running) throw new Error("server already runs");
    const home = join(this.o.dir, "home");
    mkdirSync(home, { recursive: true });
    const { HTTP_PROXY: _h, HTTPS_PROXY: _s, http_proxy: _h2, https_proxy: _s2, ...inherited } = process.env;
    const child = this.child = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--db", join(this.o.dir, "based.sqlite"), "--port", String(this.o.port), "--host", "127.0.0.1",
      ...(this.o.web ? ["--public-url", this.o.web] : []), ...(this.o.args ?? [])], {
      cwd: serverDir, stdio: ["ignore", "ignore", "pipe"],
      env: {
        ...inherited, HOME: home, BASED_TOKEN: CHAIN_TOKEN, BASED_LOG_LEVEL: "warning", BASED_LOG_DIR: "off", NODE_EXTRA_CA_CERTS: TEST_CA,
        ...(this.o.model ? { BASED_ANTHROPIC_API_KEY: "sk-ant-chain-test", BASED_ANTHROPIC_BASE_URL: this.o.model, BASED_AGENT_MODEL: "claude-test" } : {}),
        ...this.o.env,
      },
    });
    child.stderr!.on("data", (c: Buffer) => { this.stderr = (this.stderr + c.toString("utf8")).slice(-20_000); });
    await eventually(async () => {
      if (child.exitCode !== null) throw new Error("based-server exited: " + this.stderr.slice(-2000));
      return (await fetch(this.url + "/health")).ok;
    }, "based-server to start", 40_000);
  }

  private async end(signal: NodeJS.Signals): Promise<void> {
    const child = this.child;
    this.child = undefined;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>((r) => { child.once("exit", () => r()); child.kill(signal); });
  }
  /** Harter Absturz: kein Aufräumen, keine Übergabe. */
  kill9() { return this.end("SIGKILL"); }
  /** Geordnetes Ende (wie `docker compose stop`). */
  stop() { return this.end("SIGTERM"); }

  private headers(json = false) { return { Authorization: `Bearer ${CHAIN_TOKEN}`, ...(json ? { "Content-Type": "application/json" } : {}) }; }
  async get<T = Record<string, unknown>>(path: string): Promise<T> {
    const r = await fetch(this.url + path, { headers: this.headers() });
    if (!r.ok) throw new Error(`GET ${path}: ${r.status} ${await r.text()}`);
    return (await r.json()) as T;
  }
  async post<T = Record<string, unknown>>(path: string, body: unknown): Promise<T> {
    const r = await fetch(this.url + path, { method: "POST", headers: this.headers(true), body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`POST ${path}: ${r.status} ${await r.text()}`);
    return (await r.json()) as T;
  }
}

export function chainDir(prefix = "based-chain-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

// MARK: Gerät (die App)

/**
 * Ein Gerät mit eigenem Workspace: schreibt Routinen, liest Läufe und gibt frei wie die App, und gleicht nur ab,
 * wenn der Test `sync()` ruft („App offen“). Dazwischen ist die App zu.
 */
export function chainDevice(server: ChainServer, node = "DEVA") {
  const ws = openWorkspace(openNodeDatabase(":memory:"), { node });
  const client = new SyncClient(ws.store, ws.persistence, { baseURL: server.url, token: CHAIN_TOKEN });
  const agents = new AgentStore(ws.store);
  // Der Läufer der App ohne eigenes Modell: er führt nichts aus, er gibt nur frei oder lehnt ab.
  const runner = new AgentRunner({ backend: storeRunBackend(agents, new ChatStore(ws.store)), engine: () => undefined });
  const sync = async () => {
    await client.syncOnce();
    if (client.lastError) throw new Error("sync: " + client.lastError);
  };
  return {
    store: ws.store, agents, sync,
    /** Freigabe eines wartenden Laufs beantworten (wie „Allow“ / „Deny“ in der App) und zum Server bringen. */
    async answer(runID: string, allow: boolean) {
      await sync();
      const approval = agents.run(runID)?.data.approval;
      if (!approval) throw new Error("run does not wait for an approval");
      await runner.tick(false);
      runner.approve(runID, approval.callID, allow);
      await eventually(() => agents.run(runID)?.data.status !== "needsYou", "the approval to be recorded");
      await sync();
    },
  };
}
