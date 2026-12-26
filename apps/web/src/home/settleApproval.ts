// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Freigabe beantworten: auf Home, auf der Lauf-Seite, im Eingang und auf dem Telefon derselbe Weg. „Always allow“
// wird erst zur Regel, wenn die Anfrage noch wartet und beantwortet ist. Vorher blieb die Regel auch dann stehen, wenn ein
// anderes Gerät die Anfrage inzwischen abgelehnt hatte.
import type { TasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";

export type ApprovalAnswer = "allow" | "always" | "deny";

export async function settleApproval(client: Pick<StoreClient, "agents">, agents: Pick<TasksRuntime["agents"], "approve" | "pendingApprovals">,
  asked: { runID: string; callID: string; tool: string }, answer: ApprovalAnswer, rules: string): Promise<void> {
  if (answer === "always" && !agents.pendingApprovals.some((a) => a.runID === asked.runID && a.call.id === asked.callID && a.call.name === asked.tool))
    throw new Error("This request was already answered. Nothing was changed.");
  agents.approve(asked.runID, asked.callID, answer !== "deny");
  if (answer !== "always") return;
  const before = rules.trim();
  await client.agents({ op: "saveMain", patch: { rules: `${before ? before + "\n" : ""}allow based.${asked.tool}` } })
    .catch((e: unknown) => { throw new Error(`Allowed this once. The rule was not saved: ${e instanceof Error ? e.message : String(e)}`); });
}
