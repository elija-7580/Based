// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { type AgentSnapshot } from "@based/brain";
import { BasedPicker } from "@based/ui/astryx";
import { useMemo, useSyncExternalStore } from "react";
import { isGuest } from "../shell/guest.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { projectThread } from "./projectThread.js";
import { requestContext } from "./requestContext.js";
import { sendProjectTurn } from "./sendMainTurn.js";
import { serverRuntime } from "./serverRuntime.js";

// Home and ProjectChat may mount in the same frame. Keep the choice with this
// workspace and project, including while its field is moving between views.
type Selection = { openCode?: string | undefined };
const choices = new WeakMap<StoreClient, Map<string, ReturnType<typeof selection>>>();
function selection() {
  let value: Selection = {};
  const listeners = new Set<() => void>();
  return {
    read: () => value,
    listen(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    update(change: Selection) {
      value = { ...value, ...change };
      for (const fn of listeners) fn();
    },
  };
}

function choiceFor(client: StoreClient, projectID: string) {
  let projects = choices.get(client);
  if (!projects) choices.set(client, projects = new Map());
  let choice = projects.get(projectID);
  if (!choice) projects.set(projectID, choice = selection());
  return choice;
}

export function useProjectDelivery(client: StoreClient, projectID: string, snap: AgentSnapshot | undefined) {
  const project = projectID ? snap?.projects.find(p => p.id === projectID) : undefined;
  const lead = project?.data.lead;
  const choice = choiceFor(client, projectID);
  const selected = useSyncExternalStore(choice.listen, choice.read);
  const scope = JSON.stringify([projectID, lead?.agentID, lead?.squadID]);
  const openCode = !!lead && selected.openCode === scope;
  const server = serverRuntime();
  const runtime = useSyncExternalStore(server.subscribe, server.getState);
  const available = !!lead && runtime.executes && runtime.reachable && server.providerList().some(p => p.id === "opencode" && p.ready);
  const entries = useMemo(() => project && snap ? projectThread(snap, projectID) : [], [snap, project, projectID]);
  const reason = openCode && !available ? "Reconnect OpenCode or choose the agent default."
    : openCode && !project?.data.codeFolder?.trim() ? "Open the project and set a code folder for OpenCode."
    : undefined;
  const notice = project && <div className="thread-actions">
    <span className="t-meta">New request</span>
    {lead && (available || openCode) && <BasedPicker label="Run with" value={openCode ? "opencode" : "default"}
      options={[{ id: "default", label: "Agent default" }, { id: "opencode", label: available ? "OpenCode" : "OpenCode unavailable" }]}
      onChange={value => choice.update({ openCode: value === "opencode" ? scope : undefined })} />}
    {reason && <span className="t-desc" role="status">{reason}</span>}
  </div>;

  const send = async (text: string) => {
    const current = client.getState();
    const active = current.agents;
    const destination = active && requestContext(active, projectID);
    const currentLead = active?.projects.find(p => p.id === projectID)?.data.lead;
    if (!project || !active || !destination || !current.ready || current.status.state === "readonly" || isGuest() ||
      currentLead?.agentID !== lead?.agentID ||
      currentLead?.squadID !== lead?.squadID || (choice.read().openCode === scope) !== openCode)
      throw new Error("Check the project and recipient before sending.");
    if (reason) throw new Error(reason);
    if (lead) await sendProjectTurn(client, projectID, text, lead, openCode);
    else await tasksRuntime(client).submit(text, { projectID });
  };
  return { entries, openCode, send, composer: { notice, overrideModel: openCode ? "opencode/auto" : undefined, sendDisabled: !!reason } };
}
