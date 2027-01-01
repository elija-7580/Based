// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { SqlDatabase, SqlitePersistence } from "@based/sync";
import type { AuditActor } from "./audit.js";
import { dataOf, RUN_TYPE, SCHEDULE_TYPE, type RunData, COMPANY_POLICY_ID, MAIN_AGENT_ID, type AgentData, type AgentRunner, type AgentStore } from "@based/brain";
import { canonicalEqual } from "@based/core";

/** Local to this server. Never infer a member from synced author, provider or lease fields.
 * Keep revocation across restarts, audit expiry and later promotion of the same account. */
export class RunAccess {
  constructor(private readonly db: SqlDatabase) {
    db.exec("CREATE TABLE IF NOT EXISTS server_run_access (id TEXT NOT NULL, account TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(id, account))");
    db.exec("CREATE INDEX IF NOT EXISTS server_run_account ON server_run_access(account, revoked)");
  }

  watch(persistence: SqlitePersistence, actor: () => AuditActor) {
    if (persistence.db !== this.db) throw new Error("Run access must share the workspace transaction");
    return persistence.onBeforeUpserts(records => {
      const edges: [string, string][] = [];
      for (const record of records) {
        if (record.kind !== "block") continue;
        const block = record.data;
        if (block.parent !== "w" || (block.type !== RUN_TYPE && block.type !== SCHEDULE_TYPE)) continue;
        const id = block.id;
        const run = dataOf<RunData>(block, RUN_TYPE);
        // Read the committed version directly, even when the workspace cache already has the new state.
        const old = run && dataOf<RunData>(persistence.lazy.loadBlocks([id])[0], RUN_TYPE);
        if (block.type === SCHEDULE_TYPE || (run && (!old || (run.status === "queued" && old.status !== "queued")))) {
          const account = actor().account;
          if (account) this.db.run("INSERT OR IGNORE INTO server_run_access(id, account) VALUES (?, ?)", [id, account]);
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

  revoke(account: string) {
    return this.db.all("UPDATE server_run_access SET revoked = 1 WHERE account = ? AND revoked = 0 RETURNING id", [account])
      .map(row => String(row.id));
  }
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
