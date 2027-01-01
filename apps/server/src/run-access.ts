// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { SqlDatabase, SqlitePersistence } from "@based/sync";
import type { AuditActor } from "./audit.js";
import { combineToolHosts, dataOf, RUN_TYPE, SCHEDULE_TYPE, type RunData, type ScheduleData, type ToolHost, COMPANY_POLICY_ID, MAIN_AGENT_ID, PLAN_TYPE, TASK_TYPE, type AgentData, type AgentRunner, type AgentStore } from "@based/brain";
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

const namesAgent = (block: Block) => block.parent.startsWith("d:") && /"(?:agent|squad):/.test(JSON.stringify(block.values ?? {}));

/** Local to this server. Never infer a member from synced author, provider or lease fields.
 * Keep revocation across restarts, audit expiry and later promotion of the same account. */
export class RunAccess {
  constructor(private readonly db: SqlDatabase) {
    db.exec("CREATE TABLE IF NOT EXISTS server_run_access (id TEXT NOT NULL, account TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(id, account))");
    db.exec("CREATE INDEX IF NOT EXISTS server_run_account ON server_run_access(account, revoked)");
    // Who asked for work that becomes a run later, when nobody is asking any more: a task that names an agent (its last
    // editor), a request to the main agent or a plan (anyone but the owner who wrote in it).
    db.exec("CREATE TABLE IF NOT EXISTS server_work_author (id TEXT PRIMARY KEY, account TEXT NOT NULL)");
  }

  watch(persistence: SqlitePersistence, actor: () => AuditActor) {
    if (persistence.db !== this.db) throw new Error("Run access must share the workspace transaction");
    return persistence.onBeforeUpserts(records => {
      const edges: [string, string][] = [];
      const who = actor(), account = steeringAccount(who);
      const grant = (id: string, by: string) => this.db.run("INSERT OR IGNORE INTO server_run_access(id, account) VALUES (?, ?)", [id, by]);
      const author = (id: string, by: string) => this.db.run("INSERT INTO server_work_author(id, account) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET account = excluded.account", [id, by]);
      for (const record of records) {
        if (record.kind !== "block") continue;
        const block = record.data;
        if (account && (block.type === TASK_TYPE || block.type === PLAN_TYPE)) author(block.id, account);
        if (who.kind !== "server" && block.parent.startsWith("d:")) {
          if (!account) this.db.run("DELETE FROM server_work_author WHERE id = ?", [block.id]);
          else if (namesAgent(block)) author(block.id, account);
        }
        if (block.parent !== "w" || (block.type !== RUN_TYPE && block.type !== SCHEDULE_TYPE)) continue;
        const id = block.id;
        const run = dataOf<RunData>(block, RUN_TYPE);
        // Read the committed version directly, even when the workspace cache already has the new state.
        const before = run || account ? persistence.lazy.loadBlocks([id])[0] : undefined;
        const old = run && dataOf<RunData>(before, RUN_TYPE);
        if (account && run && (!old || (run.status === "queued" && old.status !== "queued") || steers({ ...run }, { ...old }, RUN_NEUTRAL))) grant(id, account);
        if (account && block.type === SCHEDULE_TYPE) {
          const now = dataOf<ScheduleData>(block, SCHEDULE_TYPE), prior = dataOf<ScheduleData>(before, SCHEDULE_TYPE);
          if (!now || !prior || (now.enabled && !prior.enabled) || steers(now, prior, SCHEDULE_NEUTRAL)) grant(id, account);
        }
        if (run && !old) for (const source of [run.taskRowID, run.taskID, run.planID]) {
          const by = typeof source === "string" ? this.db.all("SELECT account FROM server_work_author WHERE id = ?", [source])[0]?.account : undefined;
          if (typeof by === "string") grant(id, by);
        }
        if (run && !old) for (const source of [run.parentID, run.scheduleID]) {
          if (typeof source === "string") edges.push([source, id]);
        }
      }
      // UNION visits each inherited grant once, including cycles and out-of-order batches.
      // A revoked path wins even if a direct assignment arrived in the same transaction.
      if (edges.length) this.db.run(`WITH RECURSIVE
        edge(source, child) AS MATERIALIZED (
          SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?)
        ),
        inherited(id, account, revoked) AS (
          SELECT e.child, a.account, a.revoked FROM edge e JOIN server_run_access a ON a.id = e.source
          UNION
          SELECT e.child, a.account, a.revoked FROM edge e JOIN inherited a ON a.id = e.source
        )
        INSERT INTO server_run_access(id, account, revoked)
        SELECT id, account, MAX(revoked) FROM inherited GROUP BY id, account
        ON CONFLICT(id, account) DO UPDATE SET revoked = 1 WHERE excluded.revoked = 1 AND revoked = 0`,
      [JSON.stringify(edges)]);
    });
  }

  allowed(id: string) {
    return !this.db.all(`SELECT 1 FROM server_run_access a LEFT JOIN member_accounts m ON m.id = a.account
      WHERE a.id = ? AND (a.revoked = 1 OR m.role IS NULL OR m.role <> 'admin') LIMIT 1`, [id]).length;
  }

  /** Accounts other than the owner that had a say in this run. */
  accounts(id: string): string[] {
    return this.db.all("SELECT account FROM server_run_access WHERE id = ? ORDER BY account", [id]).map(row => String(row.account));
  }

  /** Only the owner had a say. Personal connections are for these runs alone; a workspace without members has no others. */
  personal(id: string): boolean {
    return !this.accounts(id).length;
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

export function runRights(access: RunAccess, isPersonal: (tool: string) => boolean, as: <T>(account: string, work: () => Promise<T>) => Promise<T>): RunRights {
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
          // What the run creates (another run, a routine, a link) belongs to the same account.
          const account = access.accounts(runID)[0];
          return account ? as(account, () => host.call(name, input, signal)) : host.call(name, input, signal);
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
