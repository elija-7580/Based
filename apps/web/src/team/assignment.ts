// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MAIN_AGENT_ID, routeAssignment, type AgentSnapshot, type Assignee } from "@based/brain";

export const recipientKey = (to: Assignee) => "agentID" in to ? "agent:" + to.agentID : "squad:" + to.squadID;

export function assignmentOptions(snap: AgentSnapshot | undefined, recipient: string, text: string) {
  const targets = [
    { to: { agentID: MAIN_AGENT_ID }, label: "Main agent" },
    ...(snap?.agents ?? []).filter(a => a.id !== MAIN_AGENT_ID)
      .map(a => ({ to: { agentID: a.id }, label: a.name, description: a.data.role })),
    ...(snap?.squads ?? []).map(s => ({ to: { squadID: s.id }, label: s.name + " · Squad" })),
  ].map(t => ({ ...t, id: recipientKey(t.to) }));
  const auto = recipientKey(routeAssignment(snap ?? {}, text));
  const suggested = targets.find(t => t.id === auto)!;
  const target = recipient === "auto" ? suggested : targets.find(t => t.id === recipient);
  const options = [{ id: "auto", label: "Auto · " + suggested.label,
    description: "Match task words to names and roles. Main agent handles ties." }, ...targets];
  return { options, target };
}
