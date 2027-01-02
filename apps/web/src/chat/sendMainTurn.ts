// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { hasAttachedDocument, MAIN_AGENT_ID, MAIN_CONVERSATION, type ConfirmedSelection, type Rec, type RunData } from "@based/brain";
import { pastedSecret } from "@based/brain/secrets";
import { derivedID } from "@based/core";
import { brainSettings } from "../brain/settings.js";
import type { StoreClient } from "../worker/client.js";
import { ARRIVED_ELSEWHERE, endedWithoutAnswer, followUpID, reportEnded, wasReported } from "./knownDelivery.js";

type Client = Pick<StoreClient, "agents">;
type Run = Rec<RunData>;
type Delivery = { id: string; sending?: Promise<Run> };
// Keep unresolved IDs within this workspace client without retaining failed drafts or context text.
const attempts = new WeakMap<Client, Map<string, Delivery>>();
function deliver(client: Client, target: readonly unknown[], send: (id: string) => Promise<Run>, matches: (data: RunData) => boolean, known?: string) {
  // Equal words under different known IDs are different messages, and neither is an attempt at an ordinary one.
  const key = derivedID("chat-delivery", JSON.stringify(known ? ["known", known, ...target] : target));
  let pending = attempts.get(client);
  if (!pending) attempts.set(client, pending = new Map());
  const entry: Delivery = pending.get(key) ?? { id: known ?? crypto.randomUUID() };
  if (entry.sending) return entry.sending;
  pending.set(key, entry);
  entry.sending = Promise.resolve().then(() => send(entry.id)).catch(async (error: unknown) => {
    // A missing receipt can precede a late write. Keep the ID for an explicit retry in either case.
    const saved = await client.agents<Run | undefined>({ op: "run", id: entry.id }).catch(() => undefined);
    if (!saved) throw error;
    return saved;
  }).then(result => {
    pending.delete(key);
    // The main worker may return an existing run, even on an apparently successful send.
    if (result?.id !== entry.id || !result.data || !matches(result.data)) throw new Error("This ID already belongs to another message.");
    return result;
  }).finally(() => { delete entry.sending; });
  return entry.sending;
}

export async function sendProjectTurn(client: Client, id: string, text: string, expected: { agentID: string; squadID?: string; replyTo?: string }, useOpenCode = false) {
  if (pastedSecret(text)) throw new Error("Remove the key first, or use the main chat to store it safely.");
  const recipient = { ...expected };
  const { agentID, squadID, replyTo } = recipient;
  const document = hasAttachedDocument(text);
  return deliver(client, ["project", id, agentID, squadID, replyTo, useOpenCode, text.trim()],
    runID => client.agents<Run>({ op: "messageProject", id, runID, text, expected: recipient, useOpenCode }),
    data => data.kind === "subagent" && data.projectID === id && data.parentID === replyTo && !data.pictureCount
      && (!replyTo || data.via === "project-reply") && (!document || data.foreign === true)
      && data.agentID === agentID && data.squadID === squadID && data.instructions === text.trim()
      && (!useOpenCode || (data.modelRef ?? data.model)?.startsWith("opencode/") === true));
}

export { DOCUMENT_MARK } from "@based/brain";

const sameSelection = (data: RunData, { model, account }: ConfirmedSelection) => (data.modelRef ?? data.model) === model && data.account === account;

/** The ID for the next explicit send. A failed run keeps its ID when somebody restarts it in the conversation: then it is this message again. */
async function nextTurnID(client: Client, known: string): Promise<string> {
  let id = known;
  while (wasReported(id)) {
    const run = await client.agents<Run | undefined>({ op: "run", id });
    if (run && !endedWithoutAnswer(run.data.status)) return id;
    id = followUpID(id);
  }
  return id;
}

/** One persistent conversation across Home, the panel and full chat. Call after checking pasted credentials.
 * `known`: an ID the caller can derive again, so a retry after a restart finds the message instead of sending it twice.
 * If its run has failed, that is an error, and only the next call sends the message again.
 * `selection`: the model and account somebody agreed to. The message runs with exactly these or is not accepted. */
export async function sendMainTurn(client: Client, text: string, context?: string, known?: string, selection?: ConfirmedSelection): Promise<Run> {
  const foreign = hasAttachedDocument(text);
  const keep = !foreign && brainSettings().getState().memories.decide !== false;
  const system = context?.trim().slice(0, 4000) || undefined;
  const turnID = known && await nextTurnID(client, known);
  const run = await deliver(client, ["main", context, keep, text.trim()],
    id => client.agents<Run>({ op: "say", text, id, ...(foreign ? { foreign: true } : {}), ...(context ? { context } : {}), ...(keep ? { keepDecisions: true } : {}), ...(selection ? { selection } : {}) }),
    data => data.kind === "chat" && data.conversation === MAIN_CONVERSATION && data.agentID === MAIN_AGENT_ID
      && (!foreign || data.foreign === true) && !data.pictureCount && data.instructions === text.trim() && data.system === system && !!data.keepDecisions === keep, turnID);
  if (turnID && endedWithoutAnswer(run.data.status)) {
    reportEnded(run.id);
    throw new Error(`This message reached the main agent, but its run ${run.data.status === "failed" ? "failed" : "was canceled"}. Check the conversation before you send it again.`);
  }
  // An earlier attempt may have arrived before the choice changed. Never send a second copy, and never pretend it went to the new one.
  if (selection && !sameSelection(run.data, selection)) throw new Error(ARRIVED_ELSEWHERE);
  return run;
}
