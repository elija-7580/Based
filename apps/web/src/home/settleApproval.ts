// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Freigabe beantworten: auf Home, auf der Lauf-Seite, im Eingang und auf dem Telefon derselbe Weg. „Always allow“
// wird erst zur Regel, wenn die Anfrage noch wartet und beantwortet ist. Vorher blieb die Regel auch dann stehen, wenn ein
// anderes Gerät die Anfrage inzwischen abgelehnt hatte. Jede Antwort gilt genau dem Aufruf, der zu lesen war: Manche
// Modelle vergeben dieselbe Kennung in einem Lauf noch einmal, dann mit anderen Angaben.
import type { RunApproval } from "@based/brain";
import { canonicalEqual } from "@based/core";
import type { TasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";

export type ApprovalAnswer = "allow" | "always" | "deny";

export async function settleApproval(client: Pick<StoreClient, "agents">, agents: Pick<TasksRuntime["agents"], "approve" | "pendingApprovals">,
  asked: { runID: string; callID: string; tool: string; /** Die Angaben, die zu lesen waren. */ args?: unknown; expected?: RunApproval | undefined }, answer: ApprovalAnswer): Promise<void> {
  const gone = () => new Error("This request was already answered. Nothing was changed.");
  const waiting = agents.pendingApprovals.find((a) => a.runID === asked.runID && a.call.id === asked.callID && a.call.name === asked.tool);
  if (!waiting) throw gone();
  if (asked.args !== undefined && !canonicalEqual(waiting.call.arguments, asked.args)) throw new Error("This request has changed. Read it again before you answer.");
  if (waiting.approval ? !asked.expected || !canonicalEqual(waiting.approval, asked.expected) : asked.expected)
    throw new Error("This request has changed. Read it again before you answer.");
  if (!await agents.approve(asked.runID, asked.callID, answer !== "deny", asked.expected)) throw gone();
  if (answer !== "always") return;
  // Der Worker hängt die Regel an den Stand an, der dann gilt: zwei Antworten zugleich verlieren so keine (Astra, E1-013).
  await client.agents({ op: "saveMain", patch: {}, allowTool: asked.tool })
    .catch((e: unknown) => { throw new Error(`Allowed this once. The rule was not saved: ${e instanceof Error ? e.message : String(e)}`); });
}
