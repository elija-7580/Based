// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { SqlDatabase, SqlitePersistence } from "@based/sync";
import type { AuditActor } from "./audit.js";
import { isWork, schemaTexts, WorkOrigins, workflowTexts } from "./work-origin.js";
import { showsOthersText, type ToolRead } from "./tool-reads.js";
import { formulaTexts, isRow, pieceTexts } from "./work-text.js";
import { storedBrief, UNKNOWN, type Brief, type Origin, type TextOrigins, combineToolHosts, dataOf, isConversationTurn, RUN_TYPE, SCHEDULE_TYPE, TASK_TYPE, taskRowFacts, type RunData, type ScheduleData, type ToolHost, COMPANY_POLICY_ID, githubIssueRowID, listRecords, MAIN_AGENT_ID, type AgentData, type TaskData, type AgentRunner, type AgentStore } from "@based/brain";
import { canonicalEqual, type Block, type Database, type WireRecord, type WorkspaceStore } from "@based/core";

/** What another account may change without having a say in what the run does. Everything else counts. */
const RUN_NEUTRAL = ["status", "paused", "priority", "queueRevision"] as const;
const SCHEDULE_NEUTRAL = ["enabled", "nextAt", "lastAt"] as const;

function steers(now: Readonly<Record<string, unknown>>, old: Readonly<Record<string, unknown>>, neutral: readonly string[]): boolean {
  return [...new Set([...Object.keys(now), ...Object.keys(old)])]
    .some(key => !neutral.includes(key) && !canonicalEqual(now[key] ?? null, old[key] ?? null));
}

/** Somebody nobody can name, such as whoever answered a public form. Their text is foreign, but no account withholds a run. */
export const NOBODY = "unknown";
const isNobody = (account: string): boolean => account === NOBODY;

/** The account behind a change, or a stable key for somebody without one. The owner and the server have none. */
export function steeringAccount(actor: AuditActor): string | undefined {
  return actor.account ?? (actor.kind === "unknown" ? NOBODY : undefined) ?? (actor.kind === "guest" || actor.kind === "link" ? `${actor.kind}:${actor.id ?? ""}` : undefined);
}

/** A link to a run, as a memory carries it. */
const RUN_LINK = /based:\/\/run\/([0-9a-f-]{36})/gi;
/** Deeper than a task's text goes into its request (taskRows.ts). */
const TASK_DEPTH = 8;
/** A task with more blocks is not searched to the end. */
const TASK_BLOCKS_MAX = 5_000;
const text = (x: unknown): x is string => typeof x === "string";
const restored = (now: Block, before: Block) => before.trashedAt !== undefined && now.trashedAt === undefined;

/** Local to this server. Never infer a member from synced author, provider or lease fields.
 * Keep revocation across restarts, audit expiry and later promotion of the same account. */
export class RunAccess {
  private readonly origins: WorkOrigins;
  private store: WorkspaceStore | undefined;
  private committed: (id: string) => Block | undefined = () => undefined;
  private within: (parents: string[]) => Block[] = () => [];

  /** `hadOthers`: did anybody but the owner ever have access to this workspace? */
  constructor(private readonly db: SqlDatabase, private readonly hadOthers: () => boolean = () => false) {
    // Who asked for a run: without an account that may, it never starts.
    db.exec("CREATE TABLE IF NOT EXISTS server_run_access (id TEXT NOT NULL, account TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(id, account))");
    db.exec("CREATE INDEX IF NOT EXISTS server_run_account ON server_run_access(account, revoked)");
    // Whose text a run works from, whoever asked for it. That only decides about personal connections.
    const older = !db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'server_run_source'").length;
    db.exec("CREATE TABLE IF NOT EXISTS server_run_source (id TEXT NOT NULL, account TEXT NOT NULL, PRIMARY KEY(id, account))");
    // Older versions noted every change to a routine alike, also a moved date. What happened cannot be told any more, so the
    // owner hears about these routines once (`takeUnclear`).
    db.exec("CREATE TABLE IF NOT EXISTS server_routine_unclear (id TEXT PRIMARY KEY)");
    if (older) db.exec("INSERT OR IGNORE INTO server_routine_unclear(id) SELECT DISTINCT id FROM server_run_access WHERE revoked = 0");
    this.origins = new WorkOrigins(db);
  }

  /** `store`: the current trackers, to tell a choice from text and to see what a request shows. */
  watch(persistence: SqlitePersistence, actor: () => AuditActor, store?: WorkspaceStore) {
    if (persistence.db !== this.db) throw new Error("Run access must share the workspace transaction");
    this.store = store;
    this.origins.tidy();
    // Read the committed version directly, even when the workspace cache already has the new state.
    this.committed = id => persistence.lazy.loadBlocks([id])[0];
    this.within = parents => persistence.lazy.loadChildren(parents);
    return persistence.onBeforeUpserts(records => {
      const blocks = records.flatMap(record => record.kind === "block" ? [record.data] : []);
      const who = actor();
      this.noteTexts(records, who);
      this.noteRuns(blocks.filter(block => block.parent === "w" && (block.type === RUN_TYPE || block.type === SCHEDULE_TYPE)), blocks, who, steeringAccount(who), this.committed);
      this.noteMemories(blocks);
    });
  }

  private tracker(databaseID: string): Database | undefined {
    return this.store?.databases.get(databaseID);
  }

  /** Text a guest typed in a shared document. The server saves it in its own name. */
  noteLive(who: string, blocks: readonly Block[]) {
    const guest: AuditActor = { kind: who.startsWith("link:") ? "link" : "guest", id: who.slice(who.indexOf(":") + 1), label: "Guest" };
    this.noteTexts(blocks.map(data => ({ kind: "block", data })), guest);
  }

  private noteTexts(records: readonly WireRecord[], who: AuditActor) {
    const account = steeringAccount(who), sources = [...new Set([...(account ? [account] : []), ...who.sources ?? []])];
    // A run, also the owner's, never turns somebody's text into the owner's by writing in the record.
    const own = account !== undefined || (who.kind !== "server" && who.asked === undefined);
    const askers = who.asked ?? (account ? [account] : who.kind === "server" ? undefined : []);
    const blocks = records.flatMap(record => record.kind === "block" ? [record.data] : []);
    const known = sources.length ? undefined : this.origins.known(blocks.map(block => block.id));
    const touched = known ? blocks.filter(block => known.has(block.id)) : blocks;
    const work = touched.filter(isWork);
    // Requests first: they name what comes out of them, which may be in the same batch.
    const requests = work.filter(block => !isRow(block) && block.type === TASK_TYPE);
    this.noteWork(requests, sources, askers, own);
    const made = known && requests.length ? this.origins.known(blocks.map(block => block.id)) : undefined;
    this.noteWork((made ? blocks.filter(block => isWork(block) && made.has(block.id)) : work).filter(block => !requests.includes(block)), sources, askers, own);
    this.noteTyped(touched.filter(block => !isWork(block)), blocks, sources, own);
    if (sources.length) this.noteTrackers(records, sources);
  }

  /**
   * What an app saves for a run arrives in the owner's name. A memory names its run (attribution.ts), so it stays the text
   * of whoever the run worked for. Its title can arrive before the line with the run.
   */
  private noteMemories(blocks: readonly Block[]) {
    for (const block of blocks) {
      const runs = [...JSON.stringify(block.text ?? "").matchAll(RUN_LINK)].map(match => match[1]!);
      if (!runs.length || !block.parent.startsWith("b:") || this.committed(block.id)) continue;
      const id = block.parent.slice(2), row = blocks.find(other => other.id === id) ?? this.committed(id), sources = this.accountsOf(runs);
      if (!sources.length || !text(row?.props?.memoryAgentID)) continue;
      const saved = new Map([...this.within([block.parent]), ...blocks.filter(other => other.parent === block.parent), row!].map(other => [other.id, other]));
      for (const part of saved.values()) this.origins.typed(part, undefined, sources, false, false);
    }
  }

  private noteWork(blocks: readonly Block[], sources: readonly string[], askers: readonly string[] | undefined, own: boolean) {
    for (const now of blocks) {
      const before = this.committed(now.id);
      const placed = isRow(now) && before !== undefined && (before.parent !== now.parent || restored(now, before));
      this.origins.changed({ now, before, placed, db: isRow(now) ? this.tracker(now.parent.slice(2)) : undefined }, sources, askers, own);
    }
  }

  /** Text outside a task counts as well: somebody can move it into one later. */
  private noteTyped(blocks: readonly Block[], batch: readonly Block[], sources: readonly string[], own: boolean) {
    if (!blocks.length || (!sources.length && !own)) return;
    const arriving = new Map(batch.map(block => [block.id, block]));
    const taskOf = (block: Block, find: (id: string) => Block | undefined) => {
      let at: Block | undefined = block;
      for (let depth = 0; at && !isRow(at) && depth < TASK_DEPTH; depth++) at = at.parent.startsWith("b:") ? find(at.parent.slice(2)) : undefined;
      return at && isRow(at) ? at.id : undefined;
    };
    for (const block of blocks) {
      const before = this.committed(block.id);
      const moved = sources.length > 0 && before !== undefined && (before.parent !== block.parent || restored(block, before));
      const task = moved ? taskOf(block, id => arriving.get(id) ?? this.committed(id)) : undefined;
      const placed = task !== undefined && (restored(block, before!) || task !== taskOf(before!, this.committed));
      this.origins.typed(block, before, sources, own, placed);
    }
  }

  private noteTrackers(records: readonly WireRecord[], sources: readonly string[]) {
    for (const record of records) {
      if (record.kind === "database" || record.kind === "property") {
        const stored = this.db.all("SELECT data FROM records WHERE kind = ? AND id = ?", [record.kind, record.data.id])[0]?.data;
        const before = stored === undefined ? undefined : { kind: record.kind, data: JSON.parse(typeof stored === "string" ? stored : new TextDecoder().decode(stored as Uint8Array)) } as WireRecord;
        this.origins.named(record.kind === "property" ? record.data.databaseID : record.data.id, sources, schemaTexts(record), schemaTexts(before));
      } else if (record.kind === "block" && record.data.props && "taskWorkflow" in record.data.props) {
        this.origins.named(record.data.id, sources, workflowTexts(record.data), workflowTexts(this.committed(record.data.id)));
      }
    }
  }

  /** Accounts whose text this run works from. */
  private textsFor(run: RunData, batch: readonly Block[]): string[] {
    const issue = this.unsignedIssues([run.taskRowID, run.taskID].filter(text));
    if (!this.origins.written) return issue;
    const row = text(run.taskRowID) ? batch.find(block => block.id === run.taskRowID) ?? this.committed(run.taskRowID) : undefined;
    const db = row && isRow(row) ? this.tracker(row.parent.slice(2)) : undefined;
    const facts = row && db && this.store ? taskRowFacts(this.store, row, db) : [];
    const shown = facts.flatMap(fact => fact.pages);
    return [...issue, ...this.origins.sources(...[run.taskRowID, run.taskID, run.planID].filter(text), ...shown), ...(row ? this.inTask(row.id, batch) : []),
      ...(row && db ? this.origins.inTracker(row, db, facts, this.committed(db.blockID), run.assignee) : [])];
  }

  /** Note whose text is in what a run is about to read, before its tools are ready. */
  noteBrief(id: string, brief: Brief) {
    this.addSources(id, this.sourcesOf(brief));
  }

  /**
   * What a run reads besides its own request never costs it a right: for each piece, must it be left out? The origin of
   * all others is noted. So a conversation keeps its connections, whatever stands in an overview or an earlier answer.
   */
  withhold(id: string, brief: Brief): boolean[] {
    return brief.pieces.map(piece => {
      const sources = this.sourcesOf({ pieces: [piece] }), known = this.accounts(id), added = sources.filter(account => !known.includes(account));
      const costs = added.length > 0 && (!known.length || (known.every(isNobody) && !added.every(isNobody)));
      if (!costs) this.addSources(id, added);
      return costs;
    });
  }

  /** Is text of an account, a guest or an editing link in these pieces? `except`: who asks. */
  namesOthers(brief: Brief, except: string | undefined): boolean {
    return this.sourcesOf(brief).some(account => !isNobody(account) && account !== except);
  }

  /**
   * Is text of others in what a tool returned? Nothing is noted here and no right changes: the run only asks from now on.
   * Alone in a workspace this is never the case. An answer to a form says so itself (formText.ts).
   */
  readsOthers(read: ToolRead): boolean {
    if (!this.origins.written) return false;
    return showsOthersText(read, this.origins.noted(this.hadOthers() ? [] : [NOBODY]), {
      blocks: ids => ids.flatMap(id => this.committed(id) ?? []), database: id => this.tracker(id),
    });
  }

  /** Accounts whose text is in these pieces, by the records they name and by the words that are really in them. */
  private sourcesOf(brief: Brief): string[] {
    if (!this.origins.written && !this.anyRunNoted() && !this.hadOthers()) return [];
    return [...new Set(brief.pieces.flatMap(({ text: piece, from }) => this.pieceSources(piece, from)))];
  }

  private pieceSources(piece: string, from: readonly Origin[]): string[] {
    const idsOf = (kind: "b" | "d") => from.filter(origin => origin.startsWith(kind + ":")).map(origin => origin.slice(2));
    const records = idsOf("b"), databases = idsOf("d");
    const words = pieceTexts(piece), formulas = databases.flatMap(id => formulaTexts(this.tracker(id)));
    return [...(from.includes(UNKNOWN) ? this.unnamed() : []),
      ...this.unsignedIssues(records), ...this.origins.sources(...records), ...this.origins.standing(records, words), ...this.accountsOf(records),
      ...(databases.length ? this.origins.standing(databases, [...words, ...formulas]) : [])];
  }

  /** Text that does not say where it is from is foreign, unless nobody but the owner has ever written here. */
  private unnamed(): string[] {
    return this.origins.writers.some(account => account !== NOBODY) ? [NOBODY] : [];
  }

  /**
   * Issues from before Based kept their author. They count as foreign once anybody else ever had access here: an account,
   * a guest or an editing link. Alone, nothing changes for them.
   */
  private unsignedIssues(ids: readonly string[]): string[] {
    if (!ids.length || !this.store || !this.hadOthers()) return [];
    const asked = new Set(ids);
    return listRecords<TaskData>(this.store, TASK_TYPE).some(({ id, data: { githubIssue: issue, projectID } }) => issue && issue.author === undefined
      && (asked.has(id) || (text(projectID) && asked.has(githubIssueRowID(projectID, issue.repo, issue.number))))) ? [NOBODY] : [];
  }

  /**
   * What the run itself carries. An older app does not say where it is from. In a conversation `system` is only what the
   * owner had open while writing: no request, so it costs nothing and is left out instead (openView.ts).
   */
  private ownTexts(run: RunData): string[] {
    const origins = run.textOrigins as { instructions?: TextOrigins; system?: TextOrigins } | undefined;
    return (isConversationTurn(run) ? ["instructions"] as const : ["instructions", "system"] as const).flatMap(field => {
      const value = run[field];
      if (!text(value) || !value) return [];
      const brief = storedBrief(value, origins?.[field]);
      return brief ? this.sourcesOf(brief) : this.unnamed();
    });
  }

  private anyRunNoted(): boolean {
    return this.db.all("SELECT 1 FROM server_run_access UNION ALL SELECT 1 FROM server_run_source LIMIT 1").length > 0;
  }

  private accountsOf(ids: readonly string[]): string[] {
    const asked = JSON.stringify(ids);
    return this.db.all(`SELECT account FROM server_run_access WHERE id IN (SELECT value FROM json_each(?))
      UNION SELECT account FROM server_run_source WHERE id IN (SELECT value FROM json_each(?))`, [asked, asked]).map(row => String(row.account));
  }

  /** Accounts whose text is inside this task right now, whoever put it there. */
  private inTask(row: string, batch: readonly Block[]): string[] {
    const arriving = new Map(batch.map(block => [block.id, block]));
    const found = new Set<string>();
    let parents = ["b:" + row];
    for (let depth = 0; parents.length && depth < TASK_DEPTH; depth++) {
      const here = new Set(parents);
      const blocks = [...this.within(parents).filter(block => !arriving.has(block.id)), ...batch.filter(block => here.has(block.parent))]
        .filter(block => block.trashedAt === undefined && !found.has(block.id));
      for (const block of blocks) found.add(block.id);
      // Too much to look through: then everybody who ever wrote here counts.
      if (found.size > TASK_BLOCKS_MAX) return this.origins.writers;
      parents = blocks.map(block => "b:" + block.id);
    }
    return this.origins.sources(...found);
  }

  private noteRuns(blocks: readonly Block[], all: readonly Block[], who: AuditActor, account: string | undefined, committed: (id: string) => Block | undefined) {
    const inherits: [parent: string, child: string, sourceOnly: number][] = [];
    // Nobody is asking right now: whoever asked for the work this server takes up by itself.
    const alone = who.kind === "server" && !account && who.asked === undefined;
    for (const block of blocks) {
      const id = block.id;
      const run = dataOf<RunData>(block, RUN_TYPE);
      const before = committed(id);
      const old = run && dataOf<RunData>(before, RUN_TYPE);
      if (run) {
        if (account && (!old || (run.status === "queued" && old.status !== "queued") || steers({ ...run }, { ...old }, RUN_NEUTRAL))) this.grant(id, [account]);
      } else {
        const now = dataOf<ScheduleData>(block, SCHEDULE_TYPE), prior = dataOf<ScheduleData>(before, SCHEDULE_TYPE);
        const steered = !now || !prior || (now.enabled && !prior.enabled) || steers(now, prior, SCHEDULE_NEUTRAL);
        if (account && steered) this.grant(id, [account]);
        if (steered) this.addSources(id, who.sources ?? []);
        if (now && !prior && text(now.taskID)) {
          this.addSources(id, this.origins.sources(now.taskID));
          if (alone) this.grant(id, this.origins.askedBy(now.taskID, "task"));
        }
      }
      if (run && (!old || old.instructions !== run.instructions || old.system !== run.system)) this.addSources(id, this.ownTexts(run));
      if (!run || old) continue;
      this.addSources(id, [...who.sources ?? [], ...this.textsFor(run, all)]);
      this.grant(id, alone ? this.origins.askedFor(run) : who.asked ?? []);
      if (text(run.parentID)) inherits.push([run.parentID, id, Number(this.ownerStarted(run, who, account, blocks, committed))]);
      if (text(run.scheduleID)) inherits.push([run.scheduleID, id, 0]);
    }
    if (inherits.length) this.inherit(JSON.stringify(inherits));
  }

  /** The owner started a plan, or asked again for a request, that came from another account's run. */
  private ownerStarted(run: RunData, who: AuditActor, account: string | undefined, blocks: readonly Block[], committed: (id: string) => Block | undefined): boolean {
    if (account) return false;
    if (who.kind !== "server" && text(run.planID)) return true;
    if (!text(run.taskID) || !text(run.parentID) || !this.origins.ownerAsked(run.taskID)) return false;
    const parent = dataOf<RunData>(blocks.find(block => block.id === run.parentID) ?? committed(run.parentID), RUN_TYPE);
    return parent?.kind === "main" && parent.taskID === run.taskID;
  }

  private grant(id: string, accounts: readonly string[]) {
    if (accounts.includes(NOBODY)) this.addSources(id, [NOBODY]);
    for (const account of accounts) if (account !== NOBODY) this.db.run("INSERT OR IGNORE INTO server_run_access(id, account) VALUES (?, ?)", [id, account]);
  }

  private addSources(id: string, accounts: readonly string[]) {
    for (const account of accounts) this.db.run("INSERT OR IGNORE INTO server_run_source(id, account) VALUES (?, ?)", [id, account]);
  }

  private inherit(edges: string) {
    const edge = `edge(source, child, source_only) AS MATERIALIZED (
        SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?)
      )`;
    // UNION visits each inherited grant once, including cycles and out-of-order batches.
    // A revoked path wins even if a direct assignment arrived in the same transaction.
    this.db.run(`WITH RECURSIVE
      ${edge},
      inherited(id, account, revoked) AS (
        SELECT e.child, a.account, a.revoked FROM edge e JOIN server_run_access a ON a.id = e.source WHERE e.source_only = 0
        UNION
        SELECT e.child, a.account, a.revoked FROM edge e JOIN inherited a ON a.id = e.source WHERE e.source_only = 0
      )
      INSERT INTO server_run_access(id, account, revoked)
      SELECT id, account, MAX(revoked) FROM inherited GROUP BY id, account
      ON CONFLICT(id, account) DO UPDATE SET revoked = 1 WHERE excluded.revoked = 1 AND revoked = 0`, [edges]);
    this.db.run(`WITH RECURSIVE
      ${edge},
      inherited(id, account) AS (
        SELECT e.child, s.account FROM edge e JOIN server_run_source s ON s.id = e.source
        UNION
        SELECT e.child, a.account FROM edge e JOIN server_run_access a ON a.id = e.source WHERE e.source_only = 1
        UNION
        SELECT e.child, i.account FROM edge e JOIN inherited i ON i.id = e.source
      )
      INSERT OR IGNORE INTO server_run_source(id, account) SELECT id, account FROM inherited`, [edges]);
  }

  /** May this run start? Only the accounts that asked for it count, not those whose text it works from. */
  allowed(id: string) {
    return !this.db.all(`SELECT 1 FROM server_run_access a LEFT JOIN member_accounts m ON m.id = a.account
      WHERE a.id = ? AND (a.revoked = 1 OR m.role IS NULL OR m.role <> 'admin') LIMIT 1`, [id]).length;
  }

  /** Accounts other than the owner that asked for this run. */
  askers(id: string): string[] {
    return this.db.all("SELECT account FROM server_run_access WHERE id = ? ORDER BY account", [id]).map(row => String(row.account));
  }

  /** Accounts other than the owner that asked for this run or wrote in what it works from. */
  accounts(id: string): string[] {
    return this.db.all("SELECT account FROM server_run_access WHERE id = ? UNION SELECT account FROM server_run_source WHERE id = ? ORDER BY account", [id, id])
      .map(row => String(row.account));
  }

  /** May it use personal connections, such as mail and calendar? Only the owner's own runs, without a word from anybody else. */
  personal(id: string): boolean {
    return !this.accounts(id).length;
  }

  /**
   * May it use the owner's plan, and files and commands in the project? Text from nobody in particular, such as an issue
   * or an answer to a form, does not take that away; another account, a guest or an editing link does.
   */
  computes(id: string): boolean {
    return this.accounts(id).every(isNobody);
  }

  /**
   * In whose name a run writes: for the accounts that asked for it, with the text it works from. The owner's own run stays
   * under the name of `current`, and what it starts is the owner's again.
   */
  actor(id: string, current: AuditActor, server: AuditActor): AuditActor {
    const sources = this.accounts(id), asked = this.askers(id);
    return sources.length ? { ...server, ...(asked[0] ? { account: asked[0] } : {}), sources, asked } : { ...current, asked };
  }

  /** Routines from before this version that another account created or changed in some way. Each is named once. */
  takeUnclear(routines: readonly string[]): string[] {
    const found = new Set(this.db.all("DELETE FROM server_routine_unclear RETURNING id").map(row => String(row.id)));
    return routines.filter(id => found.has(id) && this.allowed(id));
  }

  /** Nobody but the owner has ever had a say in what an agent does here. */
  get untouched(): boolean {
    return this.origins.untouched && !this.anyRunNoted();
  }

  revoke(account: string) {
    return this.db.all("UPDATE server_run_access SET revoked = 1 WHERE account = ? AND revoked = 0 RETURNING id", [account])
      .map(row => String(row.id));
  }
}

const NOT_SHARED = "This connection belongs to another account.";

/** What the engine needs to know about the account behind a run. */
export interface RunRights {
  personal(runID: string): boolean;
  computes(runID: string): boolean;
  /** The tools of this run, `personal: false` without personal connections in any case. Checked again on every call: someone can gain a say while it is running. */
  limit(runID: string, host: ToolHost, personal?: boolean): ToolHost;
}

export function runRights(access: RunAccess, isPersonal: (tool: string) => boolean, as: <T>(runID: string, work: () => Promise<T>) => Promise<T>): RunRights {
  return {
    personal: runID => access.personal(runID),
    computes: runID => access.computes(runID),
    limit(runID, host, personal = true) {
      const all = combineToolHosts(host), own = () => personal && access.personal(runID);
      const blocked = (name: string) => isPersonal(name) && !own();
      return {
        get specs() { return own() ? all.specs : all.specs.filter(spec => !isPersonal(spec.name)); },
        get listed() { return own() ? all.listed : all.listed?.filter(name => !isPersonal(name)); },
        isWrite: name => all.isWrite(name),
        asks: name => all.asks?.(name) ?? false,
        preapproved: (name, input) => !blocked(name) && (all.preapproved?.(name, input) ?? false),
        recordsWrites: name => all.recordsWrites?.(name) ?? false,
        parallel: name => all.parallel?.(name) ?? false,
        settle: async (name, input, signal) => blocked(name) ? input : await all.settle?.(name, input, signal) ?? input,
        call: async (name, input, signal) => {
          if (blocked(name)) return { text: NOT_SHARED, isError: true };
          // What the run creates (another run, a routine, a link) belongs to the same accounts.
          return as(runID, () => host.call(name, input, signal));
        },
      };
    },
  };
}

const permissions = (agent: AgentData) => ({
  rules: agent.permissions, connections: agent.connections, writes: agent.writeScope, account: agent.account,
});

/** A running engine holds a snapshot of its permissions. Abort on a change, even if the
 * next transaction restores the old rights. Do not restart a potentially started effect. */
export function watchRunAccess(agents: AgentStore, allowed?: (id: string) => boolean) {
  const watching = new Map<string, () => void>();
  return (runner: AgentRunner) => {
    const active = runner.activeRuns;
    for (const [id, stop] of watching) if (!active.includes(id)) {
      stop();
      watching.delete(id);
    }
    for (const id of active) {
      if (watching.has(id)) continue;
      const run = agents.run(id)?.data;
      if (!run || allowed?.(id) === false) { runner.cancel(id); continue; }
      const { agentID, projectID, account, deviceID, lease } = run;
      const scope = () => {
        const main = agents.main();
        const own = agentID && agentID !== MAIN_AGENT_ID ? agents.agents().find(a => a.id === agentID)?.data : main;
        const project = projectID ? agents.projects().find(p => p.id === projectID)?.data : undefined;
        if (!own || (projectID && project?.status !== "active")) return;
        return { main: permissions(main), agent: permissions(own), rules: project?.permissions,
          connections: project?.connections, context: project?.contextPages };
      };
      const initial = scope();
      if (!initial) { runner.cancel(id); continue; }
      const keys = new Set([MAIN_AGENT_ID, agentID, projectID].map(key => "block:" + key));
      watching.set(id, agents.store.observe(change => {
        if (change.keys.includes(`block:${id}`)) {
          const now = agents.run(id)?.data;
          if (!now || now.status === "cancelled" || now.agentID !== agentID || now.projectID !== projectID
            || now.account !== account || now.deviceID !== deviceID || (now.status === "running" && now.lease?.owner !== lease?.owner)) {
            runner.cancel(id);
            return;
          }
        }
        if (change.keys.includes(`block:${COMPANY_POLICY_ID}`)
          || (change.keys.some(key => keys.has(key)) && !canonicalEqual(initial, scope() ?? null))) runner.cancel(id);
      }));
    }
  };
}
