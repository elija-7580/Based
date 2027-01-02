// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Aufträge an Agenten aus dem Gespräch an einer geteilten Seite (#790, docs/sharing.md).
//
// Ein Auftrag entsteht nur über die eigene Route, nie aus einem Kommentar. Den Nachweis führt `server_thread_orders`:
// Ein Lauf mit `threadOrder`, den ein Gerät oder eine App schickt, hat dort keine Zeile und startet nicht. Der Server
// führt den Auftrag ohne Werkzeuge aus und gibt dem Modell nur dieses eine Gespräch. Vor dem Start und im selben
// Schritt wie die Antwort prüft er, ob der Auftrag noch gilt.

import { createHash } from "node:crypto";
import { derivedID, isTrashed, type WorkspaceStore } from "@based/core";
import {
  checkRunModel, COMMENT_MAX, fromMs, getRecord, isRunFinished, meteredEngine, ModelEngine, PAGE_COMMENT_TYPE,
  postPageComment, postThreadAnswer, putRecord, RUN_TYPE, scheduleBudgetStop,
  type AgentStore, type CommentViewer, type PageCommentData, type RunData,
} from "@based/brain";
import type { SqlDatabase, SqlRow } from "@based/sync";
import type { Logger } from "./log.js";
import { ORDER_SYSTEM, threadContext, type ThreadContext } from "./thread-order-context.js";

const MAX_PARALLEL = 2;
const MAX_OPEN = 20;
const MAX_LISTED = 200;
const ANSWER_TOKENS = 1500;
const TIMEOUT_MS = 90_000;
/** Die Kennung wählt das Gerät, damit eine erneute Zustellung denselben Auftrag trifft. */
const ORDER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Diese Sätze sehen alle im Gespräch: keine Beträge, Modellnamen oder Fehlertexte von Anbietern. */
const REASON = {
  access: "The person who asked no longer has access.",
  stopped: "Stopped.",
  page: "This page is no longer available.",
  closed: "This conversation was resolved or removed.",
  message: "The message was changed or removed. Ask again.",
  agent: "This agent was removed.",
  budget: "The agent's budget or the model rules don't allow this request.",
  interrupted: "The server restarted while the agent was working. Ask again.",
  slow: "The agent took too long. Ask again.",
  empty: "No complete answer came back. Ask again.",
  changed: "The conversation changed while the agent was working. Ask again.",
} as const;
const UNAVAILABLE = "Agents can't answer here yet. Set BASED_PROJECT_MODEL on the server.";

export type ThreadOrderStatus = "queued" | "running" | "done" | "failed" | "cancelled";
export interface ThreadOrderView {
  id: string; threadID: string; messageID: string; agent: string; by: string; status: ThreadOrderStatus;
  answerID?: string; reason?: string; canCancel: boolean;
}
export interface ThreadOrderInput { id?: unknown; agentID?: unknown; body?: unknown; threadID?: unknown }
export type ThreadOrderResult = { ok: true; order: ThreadOrderView } | { ok: false; status: number; message: string };
export interface ThreadOrderOptions {
  db: SqlDatabase;
  store: WorkspaceStore;
  agents: AgentStore;
  /** Nur ein Modell, das der Server selbst aufruft. Abos laufen über fremde Programme mit eigenen Werkzeugen. */
  model: ModelEngine | undefined;
  /** RunAccess: Hat das Konto hinter dem Auftrag noch das Recht dazu? */
  allowed: (runID: string) => boolean;
  /** Der Arbeiter handelt als Server, nicht als die Person, deren Anfrage ihn geweckt hat. */
  asServer: <T>(work: () => T) => T;
  now: () => number;
  log?: Logger | undefined;
}

interface OrderRow {
  id: string; page: string; thread: string; message: string; agent: string; agentName: string; by: string;
  digest: string; state: "queued" | "started" | "finished"; reason: string | undefined;
}
interface Stop { status: "failed" | "cancelled"; reason: string }
interface Job { row: OrderRow; controller: AbortController; done: Promise<void> }

const messageOf = (id: string): string => derivedID("thread-order-message", id);
const answerOf = (id: string): string => derivedID("thread-order-answer", id);
/** Ein Agent arbeitet in einem Gespräch der Reihe nach, damit die Rückfrage seine vorige Antwort kennt. */
const lane = (row: OrderRow): string => `${row.thread}:${row.agent}`;
const digestOf = (pageID: string, threadID: string | undefined, agentID: string, body: string): string =>
  createHash("sha256").update(JSON.stringify([pageID, threadID ?? null, agentID, body.trim()])).digest("hex");
const refused = (status: number, message: string): ThreadOrderResult => ({ ok: false, status, message });
const stopped = (status: Stop["status"], reason: string): Stop => ({ status, reason });

function rowOf(r: SqlRow): OrderRow {
  return {
    id: String(r.id), page: String(r.page), thread: String(r.thread), message: String(r.message), agent: String(r.agent),
    agentName: String(r.agent_name), by: String(r.asked_by), digest: String(r.digest),
    state: r.state === "queued" || r.state === "started" ? r.state : "finished",
    reason: r.reason === null || r.reason === undefined ? undefined : String(r.reason),
  };
}

const whenAborted = (signal: AbortSignal): Promise<never> => new Promise((_, reject) => {
  const fail = () => reject(new Error("aborted"));
  if (signal.aborted) fail(); else signal.addEventListener("abort", fail, { once: true });
});

export class ThreadOrders {
  private readonly active = new Map<string, Job>();
  /** Noch nicht beendete Aufträge. Solange keiner offen ist, kostet eine Änderung im Workspace nichts. */
  private readonly open: Set<string>;
  private wake: ReturnType<typeof setImmediate> | undefined;
  private halted = false;

  constructor(private readonly o: ThreadOrderOptions) {
    o.db.exec(`CREATE TABLE IF NOT EXISTS server_thread_orders (
      id TEXT PRIMARY KEY, page TEXT NOT NULL, thread TEXT NOT NULL, message TEXT NOT NULL, agent TEXT NOT NULL,
      agent_name TEXT NOT NULL, asked_by TEXT NOT NULL, digest TEXT NOT NULL, state TEXT NOT NULL, reason TEXT, created INTEGER NOT NULL)`);
    o.db.exec("CREATE INDEX IF NOT EXISTS server_thread_orders_page ON server_thread_orders(page, created)");
    this.open = new Set(o.db.all("SELECT id FROM server_thread_orders WHERE state <> 'finished'").map(r => String(r.id)));
    if (this.open.size) this.rouse();
  }

  /** Warum hier gerade kein Auftrag möglich ist. */
  unavailable(): string | undefined {
    if (!this.o.model) return UNAVAILABLE;
    return this.o.store.isReadOnly ? "This workspace is read-only right now." : undefined;
  }

  /** Wen man ansprechen kann. Nur für Konten, die das auch dürfen. */
  choices(): { id: string; name: string; role?: string }[] {
    return this.o.agents.agents().map(a => ({ id: a.id, name: a.name, ...(a.data.role && { role: a.data.role }) }));
  }

  /** `manage`: darf der Aufrufer Aufträge erteilen und abbrechen? */
  list(pageID: string, manage: boolean): ThreadOrderView[] {
    return this.o.db.all("SELECT * FROM (SELECT *, rowid AS n FROM server_thread_orders WHERE page = ? ORDER BY created DESC, n DESC LIMIT ?) ORDER BY created, n", [pageID, MAX_LISTED])
      .map(rowOf).filter(row => this.comment(row.message)?.pageID === pageID).map(row => this.view(row, manage));
  }

  /** Nachricht, Lauf und Nachweis entstehen zusammen. Der Aufrufer hat Seite und Konto geprüft und öffnet die Transaktion. */
  create(pageID: string, input: ThreadOrderInput, asker: Pick<CommentViewer, "author" | "authorID" | "name">): ThreadOrderResult {
    const { id, agentID, body, threadID } = input;
    if (typeof id !== "string" || !ORDER_ID.test(id) || typeof agentID !== "string" || typeof body !== "string" || !body.trim()
      || body.length > COMMENT_MAX || (threadID !== undefined && (typeof threadID !== "string" || !threadID))) return refused(400, "Choose an agent and write a message.");
    const digest = digestOf(pageID, threadID, agentID, body);
    const known = this.row(id);
    if (known) return known.digest === digest ? { ok: true, order: this.view(known, true) } : refused(409, "This request was already sent with different content.");
    const closed = this.unavailable();
    if (closed) return refused(503, closed);
    if (this.open.size >= MAX_OPEN) return refused(429, "Too many open requests. Wait for an answer or stop one.");
    const agent = this.o.agents.agents().find(a => a.id === agentID);
    if (!agent) return refused(410, REASON.agent);
    if (this.taken(id) || this.taken(messageOf(id)) || this.taken(answerOf(id))) return refused(409, "Send this request again.");
    const row: OrderRow = { id, page: pageID, thread: threadID ?? messageOf(id), message: messageOf(id), agent: agentID, agentName: agent.name,
      by: asker.name, digest, state: "queued", reason: undefined };
    if (!this.record(row, body, threadID, asker)) return refused(410, "This conversation isn't on the server yet, or it was resolved or removed.");
    this.open.add(id);
    this.rouse();
    return { ok: true, order: this.view(row, true) };
  }

  cancel(pageID: string, id: string): ThreadOrderResult {
    const row = this.row(id);
    if (!row || row.page !== pageID) return refused(410, "This request no longer exists.");
    if (row.state !== "finished") this.close(row, stopped("cancelled", REASON.stopped));
    return { ok: true, order: this.view(this.row(id) ?? row, true) };
  }

  /** Ein Record oder ein Recht hat sich geändert: laufende und wartende Aufträge gleich neu prüfen. */
  recheck(): void {
    if (this.open.size) this.rouse();
  }

  /** Bricht ab, ohne zu speichern. Was gerade lief, endet beim nächsten Start als unterbrochen. */
  async stop(): Promise<void> {
    this.halted = true;
    if (this.wake) clearImmediate(this.wake);
    this.wake = undefined;
    const jobs = [...this.active.values()];
    for (const job of jobs) job.controller.abort();
    await Promise.allSettled(jobs.map(job => job.done));
  }

  private row(id: string): OrderRow | undefined {
    const r = this.o.db.all("SELECT * FROM server_thread_orders WHERE id = ?", [id])[0];
    return r && rowOf(r);
  }

  private run(id: string): RunData | undefined {
    return getRecord<RunData>(this.o.store, RUN_TYPE, id)?.data;
  }

  private comment(id: string): PageCommentData | undefined {
    return getRecord<PageCommentData>(this.o.store, PAGE_COMMENT_TYPE, id)?.data;
  }

  private taken(id: string): boolean {
    return this.o.store.blocks.has(id) || this.o.store.persistence?.tombstone(`block:${id}`) !== undefined;
  }

  private record(row: OrderRow, body: string, threadID: string | undefined, asker: Pick<CommentViewer, "author" | "authorID" | "name">): boolean {
    const { store, db, now } = this.o;
    const title = `${row.agentName} · ${body.trim().replace(/\s+/g, " ").slice(0, 120)}`;
    const run: RunData = {
      v: 1, kind: "subagent", external: true, via: "thread-order", title, agentID: row.agent, status: "queued",
      threadOrder: { pageID: row.page, threadID: row.thread, messageID: row.message, by: row.by },
      startedAt: fromMs(now()), costEUR: 0, usage: { inputTokens: 0, outputTokens: 0, costUSD: 0 },
    };
    return store.atomic("Ask agent", () => {
      if (!postPageComment(store, row.page, asker, body, threadID, undefined, row.message)) return false;
      store.transact("Agent request", tx => { putRecord(store, tx, RUN_TYPE, row.id, title, run); }, { undoable: false });
      db.run("INSERT INTO server_thread_orders(id, page, thread, message, agent, agent_name, asked_by, digest, state, created) VALUES(?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)",
        [row.id, row.page, row.thread, row.message, row.agent, row.agentName, row.by, row.digest, now()]);
      return true;
    }, { undoable: false });
  }

  private view(row: OrderRow, manage: boolean): ThreadOrderView {
    const answered = this.comment(answerOf(row.id)) !== undefined;
    const run = this.run(row.id)?.status;
    const status: ThreadOrderStatus = run === "queued" || run === "running" || run === "done" || run === "failed" ? run : answered ? "done" : "cancelled";
    const over = status === "failed" || status === "cancelled";
    return {
      id: row.id, threadID: row.thread, messageID: row.message, agent: row.agentName, by: row.by, status,
      ...(answered && { answerID: answerOf(row.id) }), ...(over && { reason: row.reason ?? REASON.stopped }), canCancel: manage && !over && status !== "done",
    };
  }

  private rouse(): void {
    if (this.wake || this.halted) return;
    this.wake = setImmediate(() => {
      this.wake = undefined;
      try {
        this.o.asServer(() => this.cycle());
      } catch (e) {
        this.o.log?.warning(`thread orders: ${e instanceof Error ? e.name : "error"}`);
      }
    });
  }

  private cycle(): void {
    if (this.halted || this.o.store.isReadOnly) return;
    const rows = this.o.db.all("SELECT * FROM server_thread_orders WHERE state <> 'finished' ORDER BY created, rowid").map(rowOf);
    const known = new Set(rows.map(row => row.id));
    for (const id of this.open) if (!known.has(id)) this.open.delete(id);
    const busy = new Set<string>();
    for (const row of rows) {
      const stop = this.blocked(row) ?? (row.state === "started" && !this.active.has(row.id) ? stopped("failed", REASON.interrupted) : undefined);
      if (stop) { this.close(row, stop); continue; }
      const waiting = row.state === "queued" && !busy.has(lane(row));
      busy.add(lane(row));
      if (waiting && this.active.size < MAX_PARALLEL) this.start(row);
    }
  }

  /** Gilt der Auftrag noch? Läuft vor dem Start und noch einmal unmittelbar vor der Veröffentlichung. */
  private blocked(row: OrderRow): Stop | undefined {
    const { store, allowed } = this.o;
    if (!allowed(row.id)) return stopped("cancelled", REASON.access);
    const run = this.run(row.id);
    if (!run || isRunFinished(run.status)) return stopped("cancelled", REASON.stopped);
    const page = store.blocks.get(row.page);
    if (page?.type !== "page" || page.parent.startsWith("d:") || isTrashed(store, row.page)) return stopped("cancelled", REASON.page);
    const root = this.comment(row.thread);
    if (!root || root.pageID !== row.page || root.threadID !== undefined || root.resolvedAt !== undefined) return stopped("cancelled", REASON.closed);
    const message = this.comment(row.message);
    const given = row.thread === row.message ? undefined : row.thread;
    if (!message || message.pageID !== row.page || digestOf(row.page, given, row.agent, message.body) !== row.digest) return stopped("cancelled", REASON.message);
    return this.o.agents.agents().some(a => a.id === row.agent) ? undefined : stopped("failed", REASON.agent);
  }

  private affordable(row: OrderRow, model: ModelEngine): boolean {
    const { agents, store, now } = this.o;
    const agent = agents.agents().find(a => a.id === row.agent)?.data;
    try {
      checkRunModel(store, model.label);
    } catch {
      return false;
    }
    return scheduleBudgetStop(agent, agents.runs(), row.agent, now()) === undefined;
  }

  private close(row: OrderRow, stop: Stop): void {
    const run = this.run(row.id);
    if (run && !isRunFinished(run.status)) this.o.agents.updateRun(row.id, { requireOpen: true, status: stop.status, result: stop.reason, lease: null });
    this.finish(row.id, stop.reason);
    this.active.get(row.id)?.controller.abort();
  }

  private finish(id: string, reason?: string): void {
    this.o.db.run("UPDATE server_thread_orders SET state = 'finished', reason = ? WHERE id = ?", [reason ?? null, id]);
    this.open.delete(id);
  }

  private start(row: OrderRow): void {
    const { db, model } = this.o;
    if (!model || !this.affordable(row, model)) return this.close(row, stopped("failed", model ? REASON.budget : UNAVAILABLE));
    // Einmal je Auftrag, auch nach einem Absturz zwischen diesem Schritt und der Antwort.
    if (!db.all("UPDATE server_thread_orders SET state = 'started' WHERE id = ? AND state = 'queued' RETURNING id", [row.id]).length) return;
    const controller = new AbortController();
    const done = this.execute(row, model, controller)
      .catch((e: unknown) => this.o.log?.warning(`thread orders: ${e instanceof Error ? e.name : "error"}`))
      .finally(() => { this.active.delete(row.id); this.rouse(); });
    this.active.set(row.id, { row, controller, done });
  }

  private async execute(row: OrderRow, model: ModelEngine, controller: AbortController): Promise<void> {
    const { agents, store, now } = this.o;
    const startedAt = now();
    const context = threadContext(store, row);
    if (!agents.updateRun(row.id, { requireOpen: true, status: "running", model: model.label })) return;
    const meter = meteredEngine(model, async patch => agents.updateRun(row.id, { ...patch, requireOpen: true }),
      async (addUsage, _model, settled) => agents.updateRun(row.id, { addUsage, ...(settled ? { reserveUSD: null } : {}) }));
    const engine = meter.engine instanceof ModelEngine ? meter.engine : undefined;
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let answer: string | undefined;
    try {
      answer = engine && await Promise.race([engine.textOnlyOnce(ORDER_SYSTEM, context.prompt, controller.signal, ANSWER_TOKENS), whenAborted(controller.signal)]);
    } catch (e) {
      if (!controller.signal.aborted) this.o.log?.warning(`thread orders: no answer (${e instanceof Error ? e.name : "error"})`);
    } finally {
      clearTimeout(timeout);
    }
    if (this.halted) return;
    const failure = controller.signal.aborted ? REASON.slow : meter.state.refusal ? REASON.budget : REASON.empty;
    this.o.asServer(() => this.settle(row, context, controller.signal.aborted ? undefined : answer?.trim(), failure, now() - startedAt));
  }

  /** Prüfen und veröffentlichen ohne Unterbrechung dazwischen: kein Entzug und keine Änderung kann sich dazwischenschieben. */
  private settle(row: OrderRow, context: ThreadContext, answer: string | undefined, failure: string, durationMs: number): void {
    if (this.row(row.id)?.state !== "started") return;
    const stop = this.blocked(row) ?? (!answer ? stopped("failed", failure) : context.unchanged() ? undefined : stopped("cancelled", REASON.changed));
    if (stop || !answer) return this.close(row, stop ?? stopped("failed", failure));
    const { store, agents } = this.o;
    const posted = store.atomic("Publish agent answer", () =>
      postThreadAnswer(store, { id: answerOf(row.id), pageID: row.page, threadID: row.thread, agentName: row.agentName, body: answer, order: { id: row.id, messageID: row.message } })
      && agents.updateRun(row.id, { requireOpen: true, status: "done", result: answer, durationMs: Math.max(0, durationMs), lease: null }) !== undefined,
    { undoable: false });
    if (posted) this.finish(row.id); else this.close(row, stopped("failed", REASON.empty));
  }
}
