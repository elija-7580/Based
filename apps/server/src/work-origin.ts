// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Which accounts besides the owner wrote in a record, and who asked for work on a task or a request. Both stay on this
// server (docs/architecture/workspace-scope.md). The one rule: who asks is whose change starts the work, and the server
// passes that on when it goes on by itself; whose text it is stays with the record, wherever it is moved, and with a copy.
import type { SqlDatabase } from "@based/sync";
import { dataOf, PLAN_TYPE, repeatSuccessorID, rowAgents, statusProperty, taskClosed, TASK_TYPE, type RunData, type TaskData, type TaskRowFact } from "@based/brain";
import { canonicalEqual, plainText, valueCase, type Block, type Database } from "@based/core";
import type { Noted } from "./tool-reads.js";
import { isRow, marksOf, schemaTexts, shownTexts, stands, textsOf, trackerTexts, workflowTexts, type Mark, type Words } from "./work-text.js";

/** What a person sets to get work on a request going. A device that only works on it changes none of these. */
const TASK_ASKS = ["input", "answers", "confirmed", "serverRequest"] as const;
/** The owner in `server_work_trigger`. Only stored for a request another account asked for before. */
const OWNER = "";
/** Older texts of one account are forgotten beyond this, unless they still stand in the record. */
const MARKS_MAX = 200;
/** An undo, a backup or a device that was away can bring a deleted record back for this long. */
const FORGET_MS = 90 * 24 * 60 * 60_000;

/** What a change can start: a request, the agents in a task, the step of its status, the task after a repeating one. */
type Cause = "task" | "field" | "status" | "any";
const ROW_CAUSES: readonly Cause[] = ["field", "status", "any"];
/** `next` repeats a task, `made` comes out of a request. */
type LinkKind = "next" | "made";

/** Can an agent get its instructions from this record? */
export const isWork = (block: Block): boolean => isRow(block) || block.type === TASK_TYPE || block.type === PLAN_TYPE;

const closed = (row: Block) => row.trashedAt !== undefined || row.props?.isTemplate === true || !plainText(row.text).trim();
const shownStatus = (row: Block, db: Database | undefined): unknown => {
  const status = db && statusProperty(db);
  return status ? row.values?.[status.id] ?? null : Object.values(row.values ?? {}).filter(value => ["status", "select"].includes(valueCase(value)?.[0] ?? ""));
};
const agentsIn = (row: Block, db: Database | undefined): readonly string[] => db ? rowAgents(row, db)
  : Object.values(row.values ?? {}).flatMap(value => { const [kind, x] = valueCase(value) ?? []; return kind === "person" && Array.isArray(x) ? x.map(String) : []; });

/** What this change to a task or a request would start. */
function causes(now: Block, before: Block | undefined, db: Database | undefined): readonly Cause[] {
  if (now.type === PLAN_TYPE) return []; // A plan never starts by itself.
  if (!isRow(now)) {
    const data = dataOf<Record<string, unknown>>(now, TASK_TYPE), prior = dataOf<Record<string, unknown>>(before, TASK_TYPE);
    return data && TASK_ASKS.some(key => !canonicalEqual(data[key] as never ?? null, prior?.[key] as never ?? null)) ? ["task"] : [];
  }
  // A task nobody could work on until now: no title, in the trash, a template, or in another database.
  if (!before || before.parent !== now.parent || (closed(before) && !closed(now))) return ROW_CAUSES;
  const moved = !canonicalEqual(shownStatus(now, db) as never, shownStatus(before, db) as never);
  const held = agentsIn(before, db), given = agentsIn(now, db).some(agent => !held.includes(agent));
  const reopened = moved && (!db || taskClosed(before, db));
  const any = moved || !canonicalEqual(now.values ?? {}, before.values ?? {}) || !canonicalEqual(now.text ?? null, before.text ?? null);
  return [...(given || reopened ? ["field" as const] : []), ...(moved ? ["status" as const] : []), ...(any ? ["any" as const] : [])];
}

export interface WorkChange {
  now: Block;
  before: Block | undefined;
  /** The tracker of a task. */
  db?: Database | undefined;
  /** This change put it into the tracker, or back from the trash. */
  placed?: boolean;
}

export class WorkOrigins {
  constructor(private readonly sql: SqlDatabase) {
    // `active`: some of this account's text still stands in the record. Kept after that, so putting it back counts again.
    sql.exec("CREATE TABLE IF NOT EXISTS server_work_source (id TEXT NOT NULL, account TEXT NOT NULL, parts TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, gone INTEGER, PRIMARY KEY(id, account))");
    sql.exec("CREATE TABLE IF NOT EXISTS server_work_trigger (id TEXT NOT NULL, cause TEXT NOT NULL, account TEXT NOT NULL, gone INTEGER, PRIMARY KEY(id, cause, account))");
    // What comes out of a record another account had a hand in, noted before it exists.
    sql.exec("CREATE TABLE IF NOT EXISTS server_work_link (child TEXT PRIMARY KEY, source TEXT NOT NULL, kind TEXT NOT NULL, gone INTEGER)");
  }

  /** Forget records that have been gone for long. Called when the server starts. */
  tidy(nowMs = Date.now()) {
    const gone = (id: string) => `NOT EXISTS (SELECT 1 FROM records r WHERE r.kind IN ('block', 'database') AND r.id = ${id})`;
    const missing = {
      server_work_link: `${gone("server_work_link.child")} AND ${gone("server_work_link.source")}`,
      server_work_source: gone("server_work_source.id"), server_work_trigger: gone("server_work_trigger.id"),
    };
    for (const [table, where] of Object.entries(missing)) {
      this.sql.run(`UPDATE ${table} SET gone = NULL WHERE gone IS NOT NULL AND NOT (${where})`);
      this.sql.run(`UPDATE ${table} SET gone = ? WHERE gone IS NULL AND ${where}`, [nowMs]);
      this.sql.run(`DELETE FROM ${table} WHERE gone < ?`, [nowMs - FORGET_MS]);
    }
  }

  /** Is anybody else's text noted at all? */
  get written(): boolean {
    return this.sql.all("SELECT 1 FROM server_work_source LIMIT 1").length > 0;
  }

  /** Has no account but the owner ever had a hand in anything here? */
  get untouched(): boolean {
    return !this.sql.all("SELECT 1 FROM server_work_source UNION ALL SELECT 1 FROM server_work_trigger LIMIT 1").length;
  }

  /** Records another account had a hand in, or that come out of one. For all others a change by the owner needs no work here. */
  known(ids: readonly string[]): ReadonlySet<string> {
    if (!ids.length) return new Set();
    return new Set(this.sql.all(`WITH asked(id) AS (SELECT value FROM json_each(?))
      SELECT id FROM asked WHERE id IN (SELECT id FROM server_work_source) OR id IN (SELECT id FROM server_work_trigger) OR id IN (SELECT child FROM server_work_link)`, [JSON.stringify(ids)])
      .map(row => String(row.id)));
  }

  /**
   * `sources`: whose text shaped this change, such as a run that read a guest's task. `askers`: who asked for it, none for
   * the owner, `undefined` when the server acts on its own and passes on who asked before. `own`: written by a person, so
   * that foreign text can be gone afterwards.
   */
  changed({ now, before, db, placed }: WorkChange, sources: readonly string[], askers: readonly string[] | undefined, own: boolean) {
    const link = before ? undefined : this.link(now.id);
    const from = link?.kind === "next" ? this.copy(link.source, now.id) : link?.kind === "made" ? this.sources(link.source) : [];
    const writers = [...new Set([...sources, ...(link?.kind === "made" ? from : [])])];
    const texts = writers.length || from.length || own ? textsOf(now, db) : [];
    if (writers.length) this.write(now.id, writers, marksOf(texts, textsOf(before, db), placed));
    this.shown(now, before, writers);
    if (own || writers.length || from.length) this.refresh(now.id, texts, shownTexts(now));
    const asked = askers ?? (link ? this.askedBy(link.source, link.kind === "next" ? "any" : "task") : undefined);
    if (asked) for (const cause of causes(now, before, db)) this.ask(now.id, cause, asked);
    this.follow(now);
  }

  /** Names in a tracker and instructions of its workflow. They count where a run reads them (`inTracker`). */
  named(id: string, sources: readonly string[], now: readonly Words[], before: readonly Words[]) {
    if (sources.length) this.write(id, sources, marksOf(now, before), false);
  }

  /** Who made it, or a setting: text that only counts where a request shows it. */
  private shown(now: Block, before: Block | undefined, sources: readonly string[]) {
    if (sources.length) this.write(now.id, sources, marksOf(shownTexts(now), shownTexts(before)).map(mark => ({ ...mark, shown: true })), false);
  }

  /** Text written anywhere else. It counts once the record is in a task. */
  typed(block: Block, before: Block | undefined, sources: readonly string[], own: boolean, placed: boolean) {
    const texts = textsOf(block);
    if (sources.length) this.write(block.id, sources, marksOf(texts, textsOf(before), placed));
    this.shown(block, before, sources);
    if (own) this.refresh(block.id, texts, shownTexts(block));
  }

  /** Accounts whose text stands in one of these records. */
  sources(...ids: readonly string[]): string[] {
    return this.sql.all("SELECT DISTINCT account FROM server_work_source WHERE active = 1 AND id IN (SELECT value FROM json_each(?))", [JSON.stringify(ids)]).map(row => String(row.account));
  }

  /** Accounts whose text from one of these records stands in `texts`, a piece of a request. */
  standing(ids: readonly string[], texts: readonly Words[]): string[] {
    return this.sql.all("SELECT account, parts FROM server_work_source WHERE id IN (SELECT value FROM json_each(?))", [JSON.stringify(ids)])
      .filter(({ parts }) => stands(JSON.parse(String(parts)) as Mark[], texts)).map(({ account }) => String(account));
  }

  /** Every record with text of others. `except`: accounts that do not count. */
  noted(except: readonly string[]): Noted[] {
    const rows = this.sql.all("SELECT id, parts, active FROM server_work_source WHERE account NOT IN (SELECT value FROM json_each(?))", [JSON.stringify(except)]);
    return rows.map(({ id, parts, active }) => ({ id: String(id), marks: JSON.parse(String(parts)) as Mark[], active: Number(active) === 1 }));
  }

  /** Everybody but the owner whose text is noted anywhere. */
  get writers(): string[] {
    return this.sql.all("SELECT DISTINCT account FROM server_work_source").map(row => String(row.account));
  }

  /** Accounts whose names or instructions a run on this task reads from its tracker. */
  inTracker(row: Block, db: Database, facts: readonly TaskRowFact[], holder: Block | undefined, assignee: string | undefined): string[] {
    const found = this.sql.all("SELECT account, parts FROM server_work_source WHERE id = ? OR id = ?", [db.id, db.blockID]);
    if (!found.length) return [];
    const texts = trackerTexts(row, db, facts, holder, assignee);
    return found.filter(({ parts }) => stands(JSON.parse(String(parts)) as Mark[], texts)).map(({ account }) => String(account));
  }

  /** The accounts whose change makes this server start work on its own. */
  askedBy(id: string, cause: Cause): string[] {
    return this.sql.all("SELECT account FROM server_work_trigger WHERE id = ? AND cause = ? AND account <> ?", [id, cause, OWNER]).map(row => String(row.account));
  }

  /** Who asked for a run this server adds by itself? */
  askedFor(run: RunData): string[] {
    const automatic = run.assignee?.startsWith("workflow:") ? "status" : run.fromPersonField === true ? "field" : undefined;
    if (automatic && typeof run.taskRowID === "string") return this.askedBy(run.taskRowID, automatic);
    return typeof run.taskID === "string" ? this.askedBy(run.taskID, "task") : [];
  }

  /** Did the owner ask again after another account had? */
  ownerAsked(id: string): boolean {
    return this.sql.all("SELECT 1 FROM server_work_trigger WHERE id = ? AND cause = 'task' AND account = ?", [id, OWNER]).length > 0;
  }

  private ask(id: string, cause: Cause, accounts: readonly string[]) {
    const had = this.sql.all("DELETE FROM server_work_trigger WHERE id = ? AND cause = ? RETURNING account", [id, cause]).length > 0;
    for (const account of accounts.length ? accounts : had && cause === "task" ? [OWNER] : []) {
      this.sql.run("INSERT OR IGNORE INTO server_work_trigger(id, cause, account) VALUES (?, ?, ?)", [id, cause, account]);
    }
  }

  /** Note what will come out of this record, so that it keeps its origin whoever adds it. */
  private follow(now: Block) {
    const children: [string, LinkKind][] = isRow(now) ? [[repeatSuccessorID(now.id), "next"]]
      : Object.values(dataOf<TaskData>(now, TASK_TYPE)?.targets ?? {}).map(id => [id, "made"]);
    if (!children.length || !this.known([now.id]).size) return;
    for (const [child, kind] of children) this.sql.run("INSERT OR IGNORE INTO server_work_link(child, source, kind) VALUES (?, ?, ?)", [child, now.id, kind]);
  }

  private link(child: string): { source: string; kind: LinkKind } | undefined {
    const row = this.sql.all("SELECT source, kind FROM server_work_link WHERE child = ?", [child])[0];
    return row && { source: String(row.source), kind: String(row.kind) as LinkKind };
  }

  private copy(source: string, id: string): string[] {
    return this.sql.all(`INSERT INTO server_work_source(id, account, parts, active) SELECT ?, account, parts, active FROM server_work_source WHERE id = ?
      ON CONFLICT(id, account) DO NOTHING RETURNING account`, [id, source]).map(row => String(row.account));
  }

  private write(id: string, accounts: readonly string[], marks: readonly Mark[], active = true) {
    if (!marks.length) return;
    for (const account of accounts) {
      const old = this.sql.all("SELECT parts FROM server_work_source WHERE id = ? AND account = ?", [id, account])[0]?.parts;
      const all = new Map([...(typeof old === "string" ? JSON.parse(old) as Mark[] : []), ...marks].map(mark => [JSON.stringify(mark), mark]));
      this.sql.run("INSERT INTO server_work_source(id, account, parts, active) VALUES (?, ?, ?, ?) ON CONFLICT(id, account) DO UPDATE SET parts = excluded.parts, active = MAX(active, excluded.active)", [id, account, JSON.stringify([...all.values()]), Number(active)]);
    }
  }

  private refresh(id: string, texts: readonly Words[], shown: readonly Words[]) {
    for (const { account, parts } of this.sql.all("SELECT account, parts FROM server_work_source WHERE id = ?", [id])) {
      const marks = JSON.parse(String(parts)) as Mark[], surplus = marks.length - MARKS_MAX;
      const kept = surplus > 0 ? marks.filter((mark, i) => i >= surplus || stands([mark], [...texts, ...shown])) : marks;
      this.sql.run("UPDATE server_work_source SET active = ?, parts = ? WHERE id = ? AND account = ?", [Number(stands(kept.filter(mark => !mark.shown), texts)), JSON.stringify(kept), id, String(account)]);
    }
  }
}

export { schemaTexts, workflowTexts };
