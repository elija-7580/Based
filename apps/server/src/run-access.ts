// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { SqlDatabase, SqlitePersistence } from "@based/sync";
import type { AuditActor } from "./audit.js";
import { isWork, WorkOrigins } from "./work-origin.js";
import { combineToolHosts, dataOf, RUN_TYPE, SCHEDULE_TYPE, type RunData, type ScheduleData, type ToolHost, COMPANY_POLICY_ID, MAIN_AGENT_ID, WORKFLOW_ASSIGNEE, type AgentData, type AgentRunner, type AgentStore } from "@based/brain";
import { canonicalEqual, type Block } from "@based/core";

/** What another account may change without having a say in what the run does. Everything else counts. */
const RUN_NEUTRAL = ["status", "paused", "priority", "queueRevision"] as const;
const SCHEDULE_NEUTRAL = ["enabled", "nextAt", "lastAt"] as const;

function steers(now: Readonly<Record<string, unknown>>, old: Readonly<Record<string, unknown>>, neutral: readonly string[]): boolean {
  return [...new Set([...Object.keys(now), ...Object.keys(old)])]
    .some(key => !neutral.includes(key) && !canonicalEqual(now[key] ?? null, old[key] ?? null));
}

/** The account behind a change, or a stable key for a guest without one. The owner and the server have none. */
export function steeringAccount(actor: AuditActor): string | undefined {
  return actor.account ?? (actor.kind === "guest" || actor.kind === "link" ? `${actor.kind}:${actor.id ?? ""}` : undefined);
}

const text = (x: unknown): x is string => typeof x === "string";

/** Local to this server. Never infer a member from synced author, provider or lease fields.
 * Keep revocation across restarts, audit expiry and later promotion of the same account. */
export class RunAccess {
  private readonly origins: WorkOrigins;

  constructor(private readonly db: SqlDatabase) {
    // Who asked for a run: without an account that may, it never starts.
    db.exec("CREATE TABLE IF NOT EXISTS server_run_access (id TEXT NOT NULL, account TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(id, account))");
    db.exec("CREATE INDEX IF NOT EXISTS server_run_account ON server_run_access(account, revoked)");
    // Whose text a run works from, whoever asked for it. That only decides about personal connections.
    db.exec("CREATE TABLE IF NOT EXISTS server_run_source (id TEXT NOT NULL, account TEXT NOT NULL, PRIMARY KEY(id, account))");
    this.origins = new WorkOrigins(db);
  }

  watch(persistence: SqlitePersistence, actor: () => AuditActor) {
    if (persistence.db !== this.db) throw new Error("Run access must share the workspace transaction");
    return persistence.onBeforeUpserts(records => {
      const blocks = records.flatMap(record => record.kind === "block" ? [record.data] : []);
      const who = actor(), account = steeringAccount(who);
      // Read the committed version directly, even when the workspace cache already has the new state.
      const committed = (id: string) => persistence.lazy.loadBlocks([id])[0];
      this.noteWork(blocks.filter(isWork), who, account, committed);
      this.noteRuns(blocks.filter(block => block.parent === "w" && (block.type === RUN_TYPE || block.type === SCHEDULE_TYPE)), who, account, committed);
    });
  }

  private noteWork(blocks: readonly Block[], who: AuditActor, account: string | undefined, committed: (id: string) => Block | undefined) {
    const sources = [...new Set([...(account ? [account] : []), ...who.sources ?? []])];
    if (sources.length) {
      for (const now of blocks) this.origins.changed({ now, before: committed(now.id) }, account, sources);
      return;
    }
    // What the server does by itself, such as moving a task on, neither asks for work nor makes text the owner's.
    if (who.kind === "server") return;
    const known = this.origins.known(blocks.map(block => block.id));
    for (const now of blocks) if (known.has(now.id)) this.origins.changedByOwner({ now, before: committed(now.id) });
  }

  private noteRuns(blocks: readonly Block[], who: AuditActor, account: string | undefined, committed: (id: string) => Block | undefined) {
    const inherits: [parent: string, child: string, sourceOnly: number][] = [];
    for (const block of blocks) {
      const id = block.id;
      const run = dataOf<RunData>(block, RUN_TYPE);
      const before = run || account || who.sources ? committed(id) : undefined;
      const old = run && dataOf<RunData>(before, RUN_TYPE);
      if (run) {
        if (account && (!old || (run.status === "queued" && old.status !== "queued") || steers({ ...run }, { ...old }, RUN_NEUTRAL))) this.grant(id, account);
      } else {
        const now = dataOf<ScheduleData>(block, SCHEDULE_TYPE), prior = dataOf<ScheduleData>(before, SCHEDULE_TYPE);
        const steered = !now || !prior || (now.enabled && !prior.enabled) || steers(now, prior, SCHEDULE_NEUTRAL);
        if (account && steered) this.grant(id, account);
        if (steered) this.addSources(id, who.sources ?? []);
      }
      if (!run || old) continue;
      const work = [run.taskRowID, run.taskID, run.planID].filter(text);
      this.addSources(id, [...who.sources ?? [], ...work.flatMap(source => this.origins.sources(source))]);
      const by = who.kind === "server" && !account ? this.askedBy(run) : undefined;
      if (by) this.grant(id, by);
      if (text(run.parentID)) inherits.push([run.parentID, id, Number(this.ownerStarted(run, who, account, blocks, committed))]);
      if (text(run.scheduleID)) inherits.push([run.scheduleID, id, 0]);
    }
    if (inherits.length) this.inherit(JSON.stringify(inherits));
  }

  /** Nobody is asking right now: who asked for the work this server takes up by itself? */
  private askedBy(run: RunData): string | undefined {
    const automatic = run.fromPersonField === true || run.assignee?.startsWith(WORKFLOW_ASSIGNEE) === true;
    return (automatic && text(run.taskRowID) ? this.origins.askedBy(run.taskRowID) : undefined)
      ?? (text(run.taskID) ? this.origins.askedBy(run.taskID) : undefined);
  }

  /** The owner started a plan, or asked again for a request, that came from another account's run. */
  private ownerStarted(run: RunData, who: AuditActor, account: string | undefined, blocks: readonly Block[], committed: (id: string) => Block | undefined): boolean {
    if (account) return false;
    if (who.kind !== "server" && text(run.planID)) return true;
    if (!text(run.taskID) || !text(run.parentID) || !this.origins.ownerAsked(run.taskID)) return false;
    const parent = dataOf<RunData>(blocks.find(block => block.id === run.parentID) ?? committed(run.parentID), RUN_TYPE);
    return parent?.kind === "main" && parent.taskID === run.taskID;
  }

  private grant(id: string, account: string) {
    this.db.run("INSERT OR IGNORE INTO server_run_access(id, account) VALUES (?, ?)", [id, account]);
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

  /** Personal connections are for the owner's own runs alone; a workspace without other accounts has no others. */
  personal(id: string): boolean {
    return !this.accounts(id).length;
  }

  /** In whose name a run creates something. `undefined`: it is the owner's alone. */
  actor(id: string, server: AuditActor): AuditActor | undefined {
    const sources = this.accounts(id), account = this.askers(id)[0];
    return sources.length ? { ...server, ...(account ? { account } : {}), sources } : undefined;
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
  /** The tools of this run. Checked again on every call: someone can gain a say while it is running. */
  limit(runID: string, host: ToolHost): ToolHost;
}

export function runRights(access: RunAccess, isPersonal: (tool: string) => boolean, as: <T>(runID: string, work: () => Promise<T>) => Promise<T>): RunRights {
  return {
    personal: runID => access.personal(runID),
    limit(runID, host) {
      const all = combineToolHosts(host);
      const blocked = (name: string) => isPersonal(name) && !access.personal(runID);
      return {
        get specs() { return access.personal(runID) ? all.specs : all.specs.filter(spec => !isPersonal(spec.name)); },
        get listed() { return access.personal(runID) ? all.listed : all.listed?.filter(name => !isPersonal(name)); },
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
