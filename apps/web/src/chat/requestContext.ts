// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { Permissions, type AgentSnapshot } from "@based/brain";
import { DEFAULT_PERMISSION, PERMISSIONS } from "./permissionChoices.js";

// Mirror AgentRunner's layers. Explicit tool rules and write scopes still apply.
export function requestContext(snap: AgentSnapshot, projectID: string) {
  const project = projectID ? snap.projects.find(p => p.id === projectID) : undefined;
  if (projectID && project?.data.status !== "active") return;
  const lead = project?.data.lead;
  const agent = lead && snap.agents?.find(a => a.id === lead.agentID);
  const squad = lead?.squadID && snap.squads?.find(s => s.id === lead.squadID && s.data.leaderID === lead.agentID);
  if (lead && (!agent || (lead.squadID && !squad))) return;
  const main = snap.main.permissions;
  const mode = Permissions.from(main.rules, main.mode).layered(agent?.data.permissions?.rules).layered(project?.data.permissions).mode;
  const access = PERMISSIONS.find(p => p.mode === mode)!.name;
  const name = agent ? (squad ? squad.name + " · " : "") + agent.name : "Main agent";
  // At the field only what differs from the usual: another agent, or other rights than "Ask before edits".
  const unusual = mode === DEFAULT_PERMISSION ? "" : access;
  const note = [agent && name, unusual].filter(Boolean).join(" · ");
  return { name, access, unusual, agent, note, label: [name, agent && (agent.data.model || "Default model"), access].filter(Boolean).join(" · ") };
}
