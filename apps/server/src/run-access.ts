// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { COMPANY_POLICY_ID, MAIN_AGENT_ID, type AgentData, type AgentRunner, type AgentStore } from "@based/brain";
import { canonicalEqual } from "@based/core";

const permissions = (agent: AgentData) => ({
  rules: agent.permissions, connections: agent.connections, writes: agent.writeScope, account: agent.account,
});

/** A running engine holds a snapshot of its permissions. Abort on a change, even if the
 * next transaction restores the old rights. Do not restart a potentially started effect. */
export function watchRunAccess(agents: AgentStore) {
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
      if (!run) { runner.cancel(id); continue; }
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
