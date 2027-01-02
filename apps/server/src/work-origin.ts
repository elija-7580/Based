// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Which accounts besides the owner wrote in a task, a request or a plan, and who last asked for work on it. Both stay on
// this server (docs/architecture/workspace-scope.md). Text is kept as fingerprints only, so that a rewrite by the
// owner can be told from an edit that leaves somebody else's words standing.
import { createHash } from "node:crypto";
import type { SqlDatabase } from "@based/sync";
import { dataOf, MAIN_AGENT_ID, PLAN_TYPE, TASK_TYPE } from "@based/brain";
import { canonicalEqual, plainText, valueCase, type Block } from "@based/core";

type Fields = Readonly<Record<string, unknown>>;

/** Progress, structure and where the work belongs. Anything not listed, also a field of a later version, is content. */
const PLAN_NEUTRAL = new Set(["v", "id", "status", "createdAt", "startedAt", "taskID", "runID", "projectID", "dependsOn", "wave", "role", "budgetEUR", "foreign"]);
const TASK_NEUTRAL = new Set(["v", "id", "state", "source", "createdAt", "updatedAt", "attempts", "decisions", "targets", "question", "proposal",
  "waiting", "planRetry", "confirmed", "applied", "delegatedRunIDs", "goalReview", "serverRequest", "undo", "answer", "result", "error", "noteID",
  "projectID", "runID", "lease", "usage", "log", "personalIssue"]);
/** What a person sets to get work on a request going. A device that only works on it changes none of these. */
const TASK_ASKS = ["input", "answers", "confirmed", "serverRequest"] as const;
/** Values that hand a row to an agent or move it to another step. */
const ROW_ASKS: ReadonlySet<string | undefined> = new Set(["person", "status", "select"]);
/** The owner in `server_work_trigger`. Only stored where another account asked before. */
const OWNER = "";

/** Words in a row that count as the same text. Shorter texts count as a whole. */
const PHRASE = 3;
const WORDS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]|[\p{L}\p{N}\p{M}]+/gu;

const isRow = (block: Block) => block.parent.startsWith("d:");
/** Can an agent get its instructions from this record? */
export const isWork = (block: Block) => isRow(block) || block.type === TASK_TYPE || block.type === PLAN_TYPE;

function content(block: Block): { value: unknown; neutral: ReadonlySet<string> } {
  if (block.type === TASK_TYPE) return { value: dataOf<Fields>(block, TASK_TYPE), neutral: TASK_NEUTRAL };
  if (block.type === PLAN_TYPE) return { value: [plainText(block.text), dataOf<Fields>(block, PLAN_TYPE)], neutral: PLAN_NEUTRAL };
  return { value: [plainText(block.text), block.values ?? {}], neutral: new Set() };
}

/** Every text of a record as its words; a number or a switch counts together with its field. */
function texts(block: Block | undefined): string[][] {
  const out: string[][] = [];
  if (!block) return out;
  const { value, neutral } = content(block);
  const walk = (x: unknown, field: string) => {
    if (typeof x === "string") {
      const text = x.trim();
      if (text && text !== MAIN_AGENT_ID) out.push(text.toLowerCase().match(WORDS) ?? [text]);
    } else if (Array.isArray(x)) for (const item of x) walk(item, field);
    else if (x && typeof x === "object") {
      for (const [key, item] of Object.entries(x)) if (!neutral.has(key)) walk(item, key);
    } else if (x !== undefined && x !== null) out.push([`${field}=${String(x)}`]);
  };
  walk(value, "");
  return out;
}

const fingerprint = (words: readonly string[]) => createHash("sha256").update(words.join(" ")).digest("base64url").slice(0, 16);

function runsOfWords(words: readonly string[], length: number): string[] {
  return Array.from({ length: Math.max(0, words.length - length + 1) }, (_, i) => fingerprint(words.slice(i, i + length)));
}

const phrases = (words: readonly string[]) => runsOfWords(words, Math.min(PHRASE, words.length));

/** What a change puts into a record. Leaving something out changes the meaning of what remains, so that counts too. */
function added(now: Block, before: Block | undefined): string[] {
  const prior = texts(before), old = new Set(prior.flatMap(phrases)), whole = new Set(prior.map(fingerprint));
  const parts = texts(now).filter(words => !whole.has(fingerprint(words))).flatMap(words => {
    const all = phrases(words), fresh = all.filter(part => !old.has(part));
    return fresh.length ? fresh : all;
  });
  return [...new Set(parts.length ? parts : texts(now).flatMap(phrases))];
}

/** Everything `added` could have stored for text that still stands in this record, also inside a longer sentence. */
const standing = (block: Block) => new Set(texts(block).flatMap(words =>
  Array.from({ length: PHRASE }, (_, i) => runsOfWords(words, i + 1)).flat()));

const sameContent = (a: Block, b: Block | undefined) => !!b && canonicalEqual(content(a).value ?? null, content(b).value ?? null);

function asksForWork(now: Block, before: Block | undefined): boolean {
  if (isRow(now)) {
    const values = now.values ?? {}, old = before?.values ?? {};
    return [...new Set([...Object.keys(values), ...Object.keys(old)])].some(id =>
      (ROW_ASKS.has(valueCase(values[id])?.[0]) || ROW_ASKS.has(valueCase(old[id])?.[0])) && !canonicalEqual(values[id] ?? null, old[id] ?? null));
  }
  const data = dataOf<Fields>(now, TASK_TYPE), prior = dataOf<Fields>(before, TASK_TYPE);
  return !!data && TASK_ASKS.some(key => !canonicalEqual(data[key] ?? null, prior?.[key] ?? null));
}

export interface WorkChange {
  now: Block;
  before: Block | undefined;
}

export class WorkOrigins {
  constructor(private readonly db: SqlDatabase) {
    // `active`: some of this account's text still stands in the record. Kept after that, so putting it back counts again.
    db.exec("CREATE TABLE IF NOT EXISTS server_work_source (id TEXT NOT NULL, account TEXT NOT NULL, parts TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(id, account))");
    db.exec("CREATE TABLE IF NOT EXISTS server_work_trigger (id TEXT PRIMARY KEY, account TEXT NOT NULL)");
  }

  /** Records another account had a hand in. For all others a change by the owner needs no work here. */
  known(ids: readonly string[]): ReadonlySet<string> {
    if (!ids.length) return new Set();
    return new Set(this.db.all(`WITH asked(id) AS (SELECT value FROM json_each(?))
      SELECT id FROM asked WHERE id IN (SELECT id FROM server_work_source) OR id IN (SELECT id FROM server_work_trigger)`, [JSON.stringify(ids)])
      .map(row => String(row.id)));
  }

  /** `account`: who made the change. `sources`: whose text shaped it, such as a run that read a guest's task. */
  changed({ now, before }: WorkChange, account: string | undefined, sources: readonly string[]) {
    if (sameContent(now, before)) return;
    const parts = sources.length ? added(now, before) : [];
    for (const source of sources) this.add(now.id, source, parts);
    this.refresh(now);
    if (now.type === PLAN_TYPE) return; // A plan never starts by itself.
    if (account !== undefined && (isRow(now) || asksForWork(now, before))) this.trigger(now.id, account);
  }

  /** The owner changed a record another account had a hand in. */
  changedByOwner({ now, before }: WorkChange) {
    if (!sameContent(now, before)) this.refresh(now);
    if (now.type !== PLAN_TYPE && asksForWork(now, before)) this.db.run("UPDATE server_work_trigger SET account = ? WHERE id = ?", [OWNER, now.id]);
  }

  sources(id: string): string[] {
    return this.db.all("SELECT account FROM server_work_source WHERE id = ? AND active = 1", [id]).map(row => String(row.account));
  }

  /** The account whose change makes this server start work on its own. */
  askedBy(id: string): string | undefined {
    return this.asked(id) || undefined;
  }

  /** Did the owner ask again after another account had? */
  ownerAsked(id: string): boolean {
    return this.asked(id) === OWNER;
  }

  private asked(id: string): string | undefined {
    const account = this.db.all("SELECT account FROM server_work_trigger WHERE id = ?", [id])[0]?.account;
    return typeof account === "string" ? account : undefined;
  }

  private trigger(id: string, account: string) {
    this.db.run("INSERT INTO server_work_trigger(id, account) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET account = excluded.account", [id, account]);
  }

  private add(id: string, account: string, parts: readonly string[]) {
    const old = this.db.all("SELECT parts FROM server_work_source WHERE id = ? AND account = ?", [id, account])[0]?.parts;
    const all = new Set([...(typeof old === "string" ? JSON.parse(old) as string[] : []), ...parts]);
    this.db.run("INSERT INTO server_work_source(id, account, parts) VALUES (?, ?, ?) ON CONFLICT(id, account) DO UPDATE SET parts = excluded.parts", [id, account, JSON.stringify([...all])]);
  }

  private refresh(now: Block) {
    const rows = this.db.all("SELECT account, parts FROM server_work_source WHERE id = ?", [now.id]);
    if (!rows.length) return;
    const here = standing(now);
    for (const { account, parts } of rows) {
      const active = (JSON.parse(String(parts)) as string[]).some(part => here.has(part));
      this.db.run("UPDATE server_work_source SET active = ? WHERE id = ? AND account = ?", [Number(active), now.id, String(account)]);
    }
  }
}
