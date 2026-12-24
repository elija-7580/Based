// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Läufe der Agenten als Zeilen einer gewöhnlichen Datenbank (Elija 24.12.2026: „diese Runs gehören einfach in eine
// Datenbank“, „das sollte doch einfach eine Seite in der Datenbank sein“). Der Lauf bleibt der Record `agentRun`
// (er führt aus, hält Lease, Freigabe und Kosten); daneben steht je Lauf eine Zeile in der Datenbank „Runs“
// (core: `ensureWorkspaceRuns`) mit Stand, Agent, Beginn, Dauer, Kosten und Herkunft. Das Ergebnis ist der Inhalt der
// Seite: gewöhnliche Blöcke, die man verlinken, erwähnen, kommentieren und bearbeiten kann.
//
// Ohne Gedächtnis gebaut, wie taskRows.ts: die Kennung der Zeile ist aus der des Laufs abgeleitet, die des ersten
// Ergebnis-Blocks aus Lauf und Versuch. Zwei Geräte legen so nichts doppelt an. Geschrieben wird nur dort, wo sich
// der Lauf ändert (Herkunft „local“), und nur Werte, die sich geändert haben; eine Zeile im Papierkorb bleibt dort.
import {
  addRow, derivedID, ensureRunTaskProperty, ensureWorkspaceRuns, MarkdownImporter, parseKey, pv, RUN_ROW_PROPERTIES as P,
  runRowSourceOption, runRowStatusOption, sortKeys, titleOf, WORKSPACE_RUNS_BLOCK_ID, WORKSPACE_RUNS_DATABASE_ID, WORKSPACE_TASKS_DATABASE_ID,
  type Block, type PropertyValue, type RunRowSource, type StoreChange, type WorkspaceStore,
} from "@based/core";
import { putMarkdownBlocks } from "../tools/base.js";
import { ChatStore } from "../transcript.js";
import { approvalText } from "./approvalText.js";
import type { StoredChatEvent } from "../events.js";
import { isRunFinished, MAIN_AGENT_ID, RUN_TYPE, type Rec, type RunData } from "./records.js";
import type { AgentStore } from "./store.js";

const RESULT_MAX = 20_000;
/** So viele neueste Läufe bekommen beim ersten Öffnen nachträglich eine Zeile. */
export const RUN_ROWS_BACKFILL = 300;

/** Zeile zu einem Lauf (aus der Kennung des Laufs abgeleitet). */
export const runRowID = (runID: string) => derivedID("run-row", runID);
/** Erster Block des Ergebnisses eines Versuchs in der Zeile. */
export const runRowResultID = (runID: string, attempt: number) => derivedID("run-row-result", runID, String(attempt));

/** Läufe, die eine Zeile bekommen: Arbeit von Agenten, keine Chats, keine Rückfragen-Records, kein Schleifenschutz. */
export const hasRunRow = (r: Rec<RunData>) => r.data.kind !== "chat" && r.data.kind !== "request" && r.data.loopGuard !== true;

/** Der Lauf hinter einer Zeile der Datenbank „Runs“ (oder undefined). */
export function runOfRow(row: Block | undefined): string | undefined {
  const id = row?.parent === "d:" + WORKSPACE_RUNS_DATABASE_ID ? row.props?.runID : undefined;
  return typeof id === "string" ? id : undefined;
}

export function runRowSource(d: RunData): RunRowSource {
  if (d.kind === "schedule") return "Routine";
  if (typeof d.planID === "string") return "Plan";
  if (typeof d.taskRowID === "string") return "Task";
  return d.kind === "main" ? "Home" : "Assigned";
}

/**
 * Die Antwort eines Laufs aus seinem Transkript: der Text nach dem letzten Werkzeug-Ergebnis des letzten Durchgangs.
 * Zwischenmeldungen („I am checking …“) davor gehören zum Ablauf, nicht zum Ergebnis. Ohne solchen Text: aller Text
 * des Durchgangs. Am Lauf selbst steht nur eine gekürzte Fassung (`result`).
 */
export function runAnswer(events: readonly StoredChatEvent[]): string {
  const from = events.findLastIndex((e) => e.type === "userMessage") + 1;
  const turn = events.slice(from);
  const texts = (list: readonly StoredChatEvent[]) => list.flatMap((e) => (e.type === "text" && typeof e.text === "string" && e.text.trim() ? [e.text.trim()] : []));
  const after = texts(turn.slice(turn.findLastIndex((e) => e.type === "toolResult") + 1));
  return (after.length ? after : texts(turn)).join("\n\n");
}

const SUMMARY_MAX = 200;
const firstLine = (s: string | undefined) => (s ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Agenten nennen eine Seite oft als nackte Adresse in Code-Zeichen (`based://page/<id>`, Elija 24.12.2026: im Ergebnis
 * stand nur die Adresse). Daraus wird ein Link mit dem Titel der Seite, den man anklicken kann. Adressen, die schon
 * in einem Markdown-Link stehen, bleiben, wie sie sind.
 */
export function linkObjects(store: WorkspaceStore, text: string): string {
  return text.replace(/(\]\()?`?(based:\/\/([a-z]+)\/([A-Za-z0-9-]{8,}))`?/g, (all, inLink: string | undefined, url: string, kind: string, id: string) => {
    if (inLink) return all;
    const page = kind === "page" ? store.blocks.get(id) ?? store.blocks.get(id.toLowerCase()) ?? store.blocks.get(id.toUpperCase()) : undefined;
    const title = (page ? titleOf(store, page.id) : "").replace(/[[\]]/g, "") || (kind === "page" ? "Open page" : "Open");
    return `[${title}](${page ? `based://page/${page.id}` : url})`;
  });
}

export class RunRows {
  private pending = new Set<string>();
  private queued = false;

  constructor(private readonly store: WorkspaceStore, private readonly agents: AgentStore, private readonly opts: { onError?: (e: unknown) => void } = {}) {}

  /** Vom Store-Beobachter: merkt sich Läufe, die sich hier geändert haben; gearbeitet wird nach der Transaktion. */
  noteChange(change: StoreChange) {
    if (change.origin !== "local") return;
    for (const key of change.keys) {
      const { kind, id } = parseKey(key);
      if (kind === "block" && this.store.blocks.get(id)?.type === RUN_TYPE) this.pending.add(id);
    }
    if (this.pending.size && !this.queued) {
      this.queued = true;
      queueMicrotask(() => this.flush());
    }
  }

  /** Arbeitet ab, was `noteChange` gesammelt hat (Tests rufen es direkt). */
  flush() {
    this.queued = false;
    const ids = [...this.pending];
    this.pending.clear();
    for (const id of ids) {
      try { this.sync(id); } catch (e) { this.opts.onError?.(e); }
    }
  }

  /** Läufe von vorher (und von Geräten, die die Datenbank noch nicht kennen): die neuesten bekommen eine Zeile. */
  backfill(limit = RUN_ROWS_BACKFILL): number {
    if (this.store.isReadOnly) return 0;
    const missing = this.agents.runs().filter(hasRunRow).sort((a, b) => b.data.startedAt - a.data.startedAt).slice(0, limit)
      .filter((r) => !this.store.blocks.has(runRowID(r.id)) && !this.gone(runRowID(r.id)));
    // Älteste zuerst: der Lauf, auf den ein anderer folgt, hat seine Zeile schon.
    let made = 0;
    for (const r of missing.reverse()) if (this.sync(r.id)) made++;
    return made;
  }

  /** Endgültig gelöscht („Delete forever“, Papierkorb geleert): das bleibt so, die Zeile oder Datenbank entsteht nicht von selbst neu. */
  private gone(blockID: string): boolean {
    return !this.store.blocks.has(blockID) && this.store.persistence?.tombstone(`block:${blockID}`) !== undefined;
  }

  /** Zeile des Laufs anlegen oder auf den Stand des Laufs bringen. `true`: es wurde geschrieben. */
  sync(runID: string): boolean {
    const store = this.store;
    const run = this.agents.run(runID);
    if (store.isReadOnly || !run || !hasRunRow(run)) return false;
    const d = run.data;
    const rowID = runRowID(run.id);
    const existing = store.blocks.get(rowID);
    if (existing && (existing.trashedAt !== undefined || existing.parent !== "d:" + WORKSPACE_RUNS_DATABASE_ID)) return false;
    // Wer die Zeile oder die ganze Datenbank endgültig gelöscht hat, bekommt sie nicht bei der nächsten Änderung am Lauf zurück
    // (die Datenbank legt erst das Öffnen des Reiters „Runs“ wieder an).
    if (!existing && (this.gone(rowID) || this.gone(WORKSPACE_RUNS_BLOCK_ID))) return false;
    const who = this.agents.agentName(d.agentID ?? MAIN_AGENT_ID);
    return store.withActor({ kind: "agent", name: who }, () => {
      let wrote = false;
      if (!existing) {
        const home = ensureWorkspaceRuns(store);
        if (!home || store.blocks.get(home.blockID)?.trashedAt !== undefined) return false;
        const made = addRow(store, home.databaseID, { id: rowID, title: (d.title || run.name || "Task").trim(), values: this.values(run), undoable: false });
        if (!made) return false;
        store.transact("Run", (tx) => tx.update(rowID, (b) => { b.props = { ...(b.props ?? {}), runID: run.id }; }), { undoable: false });
        wrote = true;
      } else {
        const want = this.values(run);
        const changed = Object.entries(want).filter(([id, v]) => !same(existing.values?.[id], v));
        if (changed.length) {
          store.transact("Run", (tx) => tx.update(rowID, (b) => { b.values = { ...(b.values ?? {}), ...Object.fromEntries(changed) }; }), { undoable: false });
          wrote = true;
        }
      }
      return this.result(run, rowID) || wrote;
    });
  }

  private values(run: Rec<RunData>): Record<string, PropertyValue> {
    const d = run.data, store = this.store;
    const out: Record<string, PropertyValue> = {
      [P.agent]: pv("person", ["agent:" + (d.agentID ?? MAIN_AGENT_ID)]),
      [P.started]: pv("date", { start: d.startedAt, includeTime: true }),
      [P.source]: pv("select", runRowSourceOption(runRowSource(d))),
    };
    // Letzter Stand in einer Zeile, wie auf der Karte des früheren Boards: Freigabe, sonst die erste Zeile des Ergebnisses.
    const line = d.status === "needsYou" && d.approval ? approvalText(d.approval.name, d.approval.arguments)
      : isRunFinished(d.status) ? firstLine(d.result) : "";
    if (line || isRunFinished(d.status) || d.status === "needsYou") out[P.summary] = pv("text", line.slice(0, SUMMARY_MAX));
    const status = runRowStatusOption(d.status);
    if (status) out[P.status] = pv("status", status);
    if (isRunFinished(d.status)) {
      const ms = typeof d.durationMs === "number" ? d.durationMs : d.endedAt !== undefined ? (d.endedAt - d.startedAt) * 1000 : undefined;
      if (ms !== undefined && ms >= 0) out[P.minutes] = pv("number", Math.round(ms / 6000) / 10);
      if (typeof d.costEUR === "number" && d.costEUR > 0) out[P.cost] = pv("number", Math.round(d.costEUR * 100) / 100);
    }
    const parent = typeof d.parentID === "string" ? runRowID(d.parentID) : undefined;
    if (parent && store.blocks.get(parent)?.parent === "d:" + WORKSPACE_RUNS_DATABASE_ID) out[P.follows] = pv("relation", [parent]);
    if (typeof d.taskRowID === "string" && store.blocks.get(d.taskRowID)?.parent === "d:" + WORKSPACE_TASKS_DATABASE_ID) {
      const task = ensureRunTaskProperty(store);
      if (task) out[task] = pv("relation", [d.taskRowID]);
    }
    return out;
  }

  /** Ergebnis eines gelungenen Versuchs als Inhalt der Seite, einmal je Versuch. */
  private result(run: Rec<RunData>, rowID: string): boolean {
    const d = run.data, store = this.store;
    const short = (d.result ?? "").trim();
    // Nur ein gelungener Versuch schreibt in die Seite; warum einer scheiterte, steht in „Summary“ und am Lauf.
    if (d.status !== "done" || !short) return false;
    const attempt = d.retryCount ?? 0;
    const first = runRowResultID(run.id, attempt);
    // Geschrieben ist geschrieben: der Versuch steht an der Zeile (`props.runResult`). Wer danach im Ergebnis kürzt oder die
    // erste Zeile löscht, bekommt es bei der nächsten Änderung am Lauf nicht noch einmal angehängt.
    if (store.blocks.get(rowID)?.props?.runResult === attempt || store.blocks.has(first)) return false;
    // Die ganze Antwort aus dem Transkript (am Lauf steht sie gekürzt).
    let full = "";
    if (typeof d.chatID === "string") {
      try { full = runAnswer(new ChatStore(store).load(d.chatID)); } catch { full = ""; }
    }
    const text = linkObjects(store, (full || short).slice(0, RESULT_MAX));
    const items = new MarkdownImporter().parse(text);
    if (!items.length) return false;
    store.transact("Run result", (tx) => {
      putMarkdownBlocks(store, tx, items, "b:" + rowID, sortKeys(store, "b:" + rowID, { kind: "end" }, items.length), first);
      tx.update(rowID, (b) => { b.props = { ...(b.props ?? {}), runResult: attempt }; });
    }, { undoable: false });
    return true;
  }
}
