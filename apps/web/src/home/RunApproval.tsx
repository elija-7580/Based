// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Freigabe eines Laufs: dieselbe Fläche auf der Lauf-Seite und in der Vorschau unter Agents (21.12.2026). Zeigt, was
// der Agent genau tun will, und schreibt „Always allow“ als Regel in die Einstellungen des Hauptagenten.
import { agentName, runActorName, MAIN_AGENT_ID, type AgentSnapshot, type Rec, type RunData } from "@based/brain";
import { approvalSentence } from "@based/brain/home";
import { BasedButton } from "@based/ui/astryx";
import type { Route } from "../shell/router.js";
import type { TasksRuntime, TasksUiState } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { ApprovalDetails, askedPage } from "./ApprovalDetails.js";
import { ApprovalRequest } from "./ApprovalRequest.js";
import { settleApproval } from "./settleApproval.js";
import { canAlwaysAllow } from "./projectPolicy.js";

/** Wer fragt: der Agent, nicht der Titel seiner Aufgabe (25.12.2026). */
export const askingAgent = (run: Rec<RunData> | undefined, snap: AgentSnapshot | undefined): string =>
  run ? runActorName(run.data, (id) => agentName(id, snap?.agents ?? [])) : agentName(MAIN_AGENT_ID, snap?.agents ?? []);

export function RunApproval({ client, snap, run, approval, agents, onNavigate, onError }: {
  client: Pick<StoreClient, "agents">;
  snap: AgentSnapshot;
  run: Rec<RunData>;
  approval: TasksUiState["approvals"][number];
  agents: Pick<TasksRuntime["agents"], "approve" | "pendingApprovals">;
  onNavigate: (r: Route) => void;
  onError: (message: string) => void;
}) {
  const rules = snap.main.permissions.rules;
  const expected = approval.expected ?? run.data.approval;
  const canRemember = run.data.approval?.callID === approval.callID && canAlwaysAllow(run, approval.name, rules);
  return <>
    {run.data.kind === "request"
      ? <><ApprovalDetails input={approval.input} /><BasedButton label="Review in Inbox" onClick={() => onNavigate({ name: "notifications", request: run.id })} /></>
      : <ApprovalRequest key={JSON.stringify(expected)} testID="run-approval" tool={approval.name} input={approval.input}
        always={canRemember}
        text={approvalSentence(askingAgent(run, snap), approval.name, approval.input, askedPage(approval.input))}
        onAnswer={async (choice) => {
          if (choice === "always" && !canRemember) throw new Error("Only a one-time approval is available.");
          try {
            await settleApproval(client, agents, { runID: run.id, callID: approval.callID, tool: approval.name, args: approval.input, expected }, choice);
          } catch (e) {
            onError(e instanceof Error ? e.message : String(e));
            throw e;
          }
        }} />}
  </>;
}
