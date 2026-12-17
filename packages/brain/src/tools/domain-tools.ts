// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { AgentStore } from "../agents/store.js";
import { describeCommand, DOMAIN_COMMANDS, execute, type Permission } from "../domain/index.js";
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
        const result = execute(def, {
          store: ctx.store, agents: new AgentStore(ctx.store), actor: { kind: "mcp" }, permissions,
        }, input);
        if (!result.ok) throw new ToolError(JSON.stringify(result));
        return JSON.stringify(result);
      },
    };
  });
}
