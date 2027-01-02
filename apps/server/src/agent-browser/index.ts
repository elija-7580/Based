// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Schalter für den Browser der Agenten und seine Routen (docs/agent-browser.md). Ab Werk aus. Einschalten,
// zusehen und übernehmen darf nur der Besitzer, von jedem Gerät, das mit seinem Konto angemeldet ist.
//   GET  /agents/v1/browser         {available, enabled, sessions, canChange}
//   POST /agents/v1/browser         {enabled} oder {forget: true}
//   POST /agents/v1/browser/act     {agent, action}
import { existsSync } from "node:fs";
import { browserToolHost, type DeskAction, type DeskReply } from "@based/brain/agent-browser";
import { AgentStore, MAIN_AGENT_ID, startsForeign, type ToolHost } from "@based/brain";
import type { WorkspaceStore } from "@based/core";
import type { SqlDatabase } from "@based/sync";
import { z } from "zod";
import { error, type Caller, type RouteResult, type Router } from "../router.js";
import { findChromium, launchChromium } from "./chromium.js";
import { BrowserDesk, type Desk } from "./desk.js";
import { remoteDesk } from "./remote.js";

type Env = Readonly<Record<string, string | undefined>>;
const OFF: DeskReply = { text: "The browser for agents is turned off in Based (Settings, What agents may do).", error: true };

export class AgentBrowser {
  private desk: Desk | undefined;
  private on = false;

  /** `make`: der Browser, wenn dieser Server einen hat. Er entsteht erst beim ersten Gebrauch. */
  constructor(private readonly db: SqlDatabase, private readonly available: () => boolean, private readonly make: () => Desk) {
    try {
      db.exec("CREATE TABLE IF NOT EXISTS agent_browser (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL)");
      this.on = Number(db.all("SELECT enabled FROM agent_browser WHERE id = 1")[0]?.enabled ?? 0) === 1;
    } catch { /* schreibgeschützte Datei: bleibt aus */ }
  }

  static from(db: SqlDatabase, directory: string, env: Env): AgentBrowser {
    const socket = env.BASED_BROWSER_SOCKET;
    if (socket) return new AgentBrowser(db, () => existsSync(socket), () => remoteDesk(socket));
    return new AgentBrowser(db, () => findChromium(env) !== undefined, () => new BrowserDesk({ directory, launch: () => {
      const executable = findChromium(env);
      if (!executable) throw new Error("no Chromium");
      return launchChromium(executable, directory, { sandbox: true });
    } }));
  }

  get enabled() { return this.on && this.available(); }
  state() { return { available: this.available(), enabled: this.on }; }

  async set(enabled: boolean) {
    this.db.run("INSERT OR REPLACE INTO agent_browser(id, enabled) VALUES(1, ?)", [enabled ? 1 : 0]);
    this.on = enabled;
    if (!enabled) await this.close();
  }

  act = async (agent: string, action: DeskAction, signal?: AbortSignal): Promise<DeskReply> => {
    if (!this.enabled) return OFF;
    return (this.desk ??= this.make()).act(agent, action, signal);
  };

  /** Alle Anmeldungen vergessen, auch bei ausgeschaltetem Browser. */
  forget() { return (this.desk ??= this.make()).act("", { op: "forget" }); }

  async close() {
    const desk = this.desk;
    this.desk = undefined;
    if (!desk) return;
    for (const s of (await desk.act("", { op: "sessions" })).sessions ?? []) await desk.act(s.agent, { op: "close" });
    await desk.close();
  }

  /** Werkzeuge eines Laufs. `careful` nur dort, wo nicht schon die Regeln des Laufs nach fremdem Text fragen. */
  tools(agent: string, careful = false): ToolHost | undefined {
    return this.enabled ? browserToolHost(this.act, { agent, careful }) : undefined;
  }
  /** Für Läufe über ein Abo (`/mcp?run=`) und den Chat (`run` leer). */
  planTools(store: WorkspaceStore, runID: string | null): ToolHost | undefined {
    if (!this.enabled) return undefined;
    if (!runID) return this.tools("chat");
    const run = new AgentStore(store).run(runID)?.data;
    return run?.status === "running" ? this.tools(run.agentID || MAIN_AGENT_ID, startsForeign(run)) : undefined;
  }
  /** Führt Rückfragen aus, denen der Mensch zugestimmt hat; wessen Browser, steht im gespeicherten Aufruf. */
  readonly approved: ToolHost = browserToolHost(this.act, {});
}

const point = z.number().int().min(0).max(4096);
const held = z.strictObject({ id: z.string().max(64), site: z.string().max(4096), button: z.string().max(400), sends: z.string().max(20_000) });
const ref = z.string().max(32), url = z.string().max(4096);
const action = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("go"), url }), z.strictObject({ op: z.literal("read"), from: z.number().int().min(0).optional() }),
  z.strictObject({ op: z.literal("click"), ref }), z.strictObject({ op: z.literal("type"), ref, text: z.string().max(20_000), enter: z.boolean().optional() }),
  z.strictObject({ op: z.literal("scroll"), down: z.boolean().optional() }), z.strictObject({ op: z.literal("send"), held }),
  ...(["back", "picture", "close", "waiting", "handoff", "handback", "preview", "takeOver"] as const).map((op) => z.strictObject({ op: z.literal(op) })),
  z.strictObject({ op: z.literal("manualClick"), x: point, y: point }), z.strictObject({ op: z.literal("manualText"), text: z.string().max(20_000) }),
  z.strictObject({ op: z.literal("manualKey"), key: z.string().max(20) }), z.strictObject({ op: z.literal("manualScroll"), delta: z.number().int().min(-4000).max(4000) }),
  z.strictObject({ op: z.literal("manualGo"), url }),
]);
const input = z.strictObject({ agent: z.string().min(1).max(128), action });
const change = z.union([z.strictObject({ enabled: z.boolean() }), z.strictObject({ forget: z.literal(true) })]);

export function registerAgentBrowser(router: Router, browser: AgentBrowser, mayChange: (caller: Caller<unknown> | undefined) => boolean) {
  const noStore = (value: unknown): RouteResult => ({ status: 200, json: value, headers: { "Cache-Control": "no-store" } });
  const view = async (caller: Caller<unknown> | undefined) => noStore({
    ...browser.state(), canChange: mayChange(caller), sessions: browser.enabled && mayChange(caller) ? (await browser.act("", { op: "sessions" })).sessions ?? [] : [],
  });
  router.add("GET", "/agents/v1/browser", ({ caller }) => view(caller));
  router.add("POST", "/agents/v1/browser", async ({ caller, body }) => {
    if (!mayChange(caller)) return error("Only the owner of this server can change the agent browser", 403);
    const v = parsed(change, body);
    if (!v) return error("invalid request", 400);
    if ("forget" in v) {
      if ((await browser.forget()).error) return error("The browser on this server is not answering.", 502);
    } else {
      if (v.enabled && !browser.state().available) return error("This server has no browser installed.", 409);
      await browser.set(v.enabled);
    }
    return view(caller);
  });
  // Bild und Eingaben des Menschen: nur sein eigenes Konto, nie Gäste, Mitglieder oder MCP-Apps.
  router.add("POST", "/agents/v1/browser/act", async ({ caller, body, signal }) => {
    if (!mayChange(caller)) return error("Only the owner of this server can use the agent browser", 403);
    const v = parsed(input, body);
    return v ? noStore(await browser.act(v.agent, v.action as DeskAction, signal)) : error("invalid request", 400);
  }, { bodyLimit: 128 * 1024 });
}

function parsed<T>(schema: z.ZodType<T>, body: Buffer): T | undefined {
  try { return schema.parse(JSON.parse(body.toString("utf8"))); } catch { return undefined; }
}
