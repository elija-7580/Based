// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { AgentStore } from "../agents/store.js";
import { mainArgument, pagePathCandidates, Permissions } from "../agents/permissions.js";
import { describeCommand, DOMAIN_COMMANDS, execute, trackerLinks, type LinkProposal, type ProjectView, type TaskList, type Permission } from "../domain/index.js";
import { ToolError, type ToolDef } from "./base.js";
import type { ToolCtx } from "./context.js";

/** Explicit exposure. Adding a command must not silently give existing clients a new permission. */
export const MCP_COMMANDS: ReadonlyMap<string, string> = new Map([
  ["task_get", "task.get"], ["task_list", "task.list"], ["task_assign", "task.assign"],
  ["task_complete", "task.complete"], ["task_reopen", "task.reopen"],
  ["task_change_status", "task.changeStatus"], ["task_add_comment", "task.addComment"],
  ["project_list", "project.list"], ["project_propose_links", "project.proposeLinks"],
  ["project_link", "project.link"], ["project_unlink", "project.unlink"],
]);

/** A list can contain several projects. Apply each project's own list rule before serializing it. */
function visibleList(agents: AgentStore, name: string, input: Record<string, unknown>, value: unknown) {
  if (!["task_list", "project_list", "project_propose_links"].includes(name)) return value;
  const context = { tool: "based." + name, argument: mainArgument(input) };
  if (name === "task_list") {
    const main = Permissions.from(agents.main().permissions.rules);
    const policies = new Map<string, Permissions>();
    const options = new Map<string, Permissions>();
    for (const p of agents.projects()) {
      if (!p.data.permissions) continue;
      const policy = Permissions.from(p.data.permissions);
      policies.set(p.id, policy);
      for (const l of trackerLinks(p.data)) options.set(JSON.stringify([l.databaseID, l.optionID]), policy);
    }
    const list = value as TaskList;
    return { ...list, items: list.items.filter(t => {
      const project = t.agentProjectID ? policies.get(t.agentProjectID)
        : t.project ? options.get(JSON.stringify([t.project.databaseID, t.project.optionID])) : undefined;
      const call = { ...context, paths: pagePathCandidates(agents.store, t.ref.id) };
      return [main, project].every(policy => {
        const rule = policy?.ruleVerdict(call, false);
        return rule?.effect !== "deny" && rule?.effect !== "ask";
      });
    }) };
  }
  const hidden = new Set<string>();
  for (const p of agents.projects()) {
    const rule = Permissions.from(p.data.permissions ?? "").ruleVerdict(context, false);
    if (rule?.effect !== "deny" && rule?.effect !== "ask") continue;
    hidden.add(p.id);
  }
  if (!hidden.size) return value;
  if (name === "project_list") return (value as ProjectView[]).filter(p =>
    ![p.ref, ...p.linked].some(ref => ref.kind === "agent" && hidden.has(ref.id)));
  return (value as LinkProposal[]).filter(p => !p.candidates.some(c => hidden.has(c.id)));
}

/** Registered only by the server's MCP adapter. No client-supplied role, identity or permission set. */
export function domainTools(ctx: ToolCtx, canAssign: (args: unknown) => boolean): ToolDef[] {
  return [...MCP_COMMANDS].map(([name, command]) => {
    const def = DOMAIN_COMMANDS.get(command)!;
    const info = describeCommand(def);
    return {
      group: "agents", write: def.effect !== "none",
      spec: { name, description: info.summary, inputSchema: info.inputSchema as ToolDef["spec"]["inputSchema"] },
      run: input => {
        const permissions = new Set<Permission>(["tasks.read", "tasks.write"]);
        if (def.effect === "agentRun" && canAssign(input)) permissions.add("agents.assign");
        const agents = new AgentStore(ctx.store);
        const result = execute(def, {
          store: ctx.store, agents, actor: { kind: "mcp" }, permissions,
        }, input);
        if (!result.ok) throw new ToolError(JSON.stringify(result));
        return JSON.stringify({ ...result, value: visibleList(agents, name, input, result.value) });
      },
    };
  });
}
