// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { canonicalEqual, type Author, type JSONValue, type WorkspaceStore } from "@based/core";
import { z } from "zod";
import { collectBriefing } from "../agents/briefing.js";
import { isConversationTurn } from "../agents/conversation.js";
import { getRecord, MAIN_AGENT_ID, RUN_TYPE, toMs, updateRecord, type RunData } from "../agents/records.js";
import type { BriefingSource } from "../home/sources.js";
import { changeCommitment, type CommitmentAction } from "../memory/commitments.js";
import { FOLLOW_CHANNELS, FOLLOW_LIMITS, type FollowDetails } from "../memory/followUp.js";
import { obj, str, ToolError, type ToolDef } from "./base.js";

export const commitmentTool: ToolDef = {
  group: "team", write: true, wait: true,
  spec: {
    name: "manage_commitment",
    description: "Only in the main conversation, after the user's explicit choice. Resolve a deadline conflict or manage an agreed follow-up. Never sends a message. Use confirm_sent only when the user explicitly confirms having sent the follow-up and agrees to the next waiting period. A draft, app launch or failure is never confirmation. Use discard with the current key to remove the draft without changing the reminder. Pause stops reminders until rescheduled. Undo restores the previous deadline decision. If a question lists several proposed dates, pass the chosen day with accept. " +
      "Before follow, agree on the person, the purpose and the waiting period, and optionally a deal, source message, channel and template. If several people share a name, ask which one. If the deal already has a next step, mention it and change it only after asking. " +
      "Use edit to keep the user's own draft text, details to change purpose, deal, template or channel, and not_reply once the user says that the listed messages are not the reply. " +
      "After details the key is new, so show the follow-up again before edit, discard or confirm_sent. If the linked person was removed, use done and then follow with another person.",
    inputSchema: obj({
      id: str("Task row ID from Daily Home"),
      op: { type: "string", enum: ["resolve", "follow", "snooze", "discard", "edit", "details", "not_reply", "confirm_sent", "pause", "answered", "done", "undo"] },
      key: str("Current choice key for resolve, follow-up key for discard, edit or confirm_sent, or review key for not_reply"),
      choice: { type: "string", enum: ["keep", "accept", "separate", "later"] },
      day: str("For resolve with accept when several dates are proposed. Chosen day as YYYY-MM-DD"),
      contact: str("For follow. Record ID of the person. Needed when the linked messages do not name exactly one"),
      source: str("For follow. Link of the message to follow up on, if several are linked"),
      purpose: str("For follow or details. What the user wants to know. Empty clears it"),
      deal: str("For follow or details. Row ID of a deal. Empty clears it"),
      template: str("For follow or details. Draft text with optional {task} and {purpose}. Empty restores the default"),
      channel: { type: "string", enum: [...FOLLOW_CHANNELS, ""], description: "For follow or details. Where the user wants to write. Empty clears it" },
      text: str("For edit. The full draft text in the user's words"),
      due: str("For follow, snooze or confirm_sent. Future ISO 8601 date and time with UTC offset"),
      sent: str("For confirm_sent only. User-confirmed actual send time in ISO 8601 with UTC offset"),
    }, ["id", "op"]),
  },
  run: () => { throw new ToolError("Confirm this change in the main conversation."); },
};

const time = z.iso.datetime({ offset: true });
const details = {
  purpose: z.string().max(FOLLOW_LIMITS.purpose).optional(), deal: z.string().optional(),
  template: z.string().max(FOLLOW_LIMITS.template).optional(), channel: z.enum([...FOLLOW_CHANNELS, ""]).optional(),
};
const action = z.union([
  z.strictObject({ id: z.string(), op: z.literal("resolve"), key: z.string(), choice: z.enum(["accept", "keep", "separate", "later"]), day: z.iso.date().optional() }),
  z.strictObject({ id: z.string(), op: z.enum(["discard", "not_reply"]), key: z.string().min(1) }),
  z.strictObject({ id: z.string(), op: z.literal("edit"), key: z.string().min(1), text: z.string().min(1).max(FOLLOW_LIMITS.draft) }),
  z.strictObject({ id: z.string(), op: z.literal("confirm_sent"), key: z.string().min(1), sent: time, due: time }),
  z.strictObject({ id: z.string(), op: z.literal("follow"), due: time, contact: z.string().min(1).optional(), source: z.string().min(1).optional(), ...details }),
  z.strictObject({ id: z.string(), op: z.literal("details"), ...details }),
  z.strictObject({ id: z.string(), op: z.literal("snooze"), due: time }),
  z.strictObject({ id: z.string(), op: z.enum(["pause", "answered", "done", "undo"]) }),
]);
type ToolAction = z.infer<typeof action>;

const detailsOf = (a: Extract<ToolAction, { op: "follow" | "details" }>): FollowDetails => ({
  ...(a.purpose === undefined ? {} : { purpose: a.purpose }), ...(a.deal === undefined ? {} : { dealID: a.deal }),
  ...(a.template === undefined ? {} : { template: a.template }), ...(a.channel === undefined ? {} : { channel: a.channel }),
});

function commitmentAction(a: ToolAction, runID: string): CommitmentAction {
  const origin = { taskRowID: a.id, runID };
  switch (a.op) {
    case "resolve": return { ...origin, op: a.op, key: a.key, choice: a.choice, ...(a.day === undefined ? {} : { day: a.day }) };
    case "discard": return { ...origin, op: "discard", key: a.key };
    case "not_reply": return { ...origin, op: "not_reply", key: a.key };
    case "edit": return { ...origin, op: a.op, key: a.key, text: a.text };
    case "confirm_sent": return { ...origin, op: a.op, key: a.key, sentMs: Date.parse(a.sent), dueMs: Date.parse(a.due) };
    case "follow": return {
      ...origin, op: a.op, dueMs: Date.parse(a.due), ...detailsOf(a),
      ...(a.contact === undefined ? {} : { contactID: a.contact }), ...(a.source === undefined ? {} : { source: a.source }),
    };
    case "details": return { ...origin, op: a.op, ...detailsOf(a) };
    case "snooze": return { ...origin, op: a.op, dueMs: Date.parse(a.due) };
    case "undo": return { ...origin, op: "undo" };
    default: return { ...origin, op: a.op };
  }
}

/** Use a fresh view at approval time. A stale key, a second click or a different lease cannot apply a decision. */
export async function applyCommitment(store: WorkspaceStore, runID: string, input: JSONValue, actor: Author,
  signal?: AbortSignal, connected?: readonly BriefingSource[]) {
  const name = commitmentTool.spec.name;
  const authorized = () => {
    const run = getRecord<RunData>(store, RUN_TYPE, runID)?.data;
    if (signal?.aborted || run?.status !== "running" || !run.lease || run.lease.until <= store.now() ||
        run.external || run.projectID || !isConversationTurn(run) || run.agentID !== MAIN_AGENT_ID || run.grantedCall?.name !== name ||
        !canonicalEqual(run.grantedCall.arguments, input)) throw new ToolError("Confirm this change in the main conversation.");
    return run.lease.owner;
  };
  const owner = authorized();
  const parsed = action.safeParse(input);
  if (!parsed.success) throw new ToolError("Use the current choice key and choice for resolve, a time with UTC offset for follow and snooze, or the follow-up key, actual send time and next due time for confirm_sent. Edit needs the follow-up key and a text, not_reply the review key, and details at least one field.");
  const a = parsed.data;
  // Coverage ends at the snapshot time, not when the asynchronous read returns.
  const snapshotMs = toMs(store.now());
  const read = await collectBriefing(store, runID, snapshotMs, connected);
  if (!read || owner !== authorized()) throw new ToolError("The sources or permissions changed. Review the current task.");
  store.transact("Use approved deadline or follow-up action", tx =>
    updateRecord<RunData>(tx, RUN_TYPE, runID, d => { delete d.grantedCall; d.writeAttempt = name; }), { undoable: false });
  store.withActor(actor, () => changeCommitment(store, read.sources, snapshotMs, commitmentAction(a, runID)));
  return { text: "Saved on the existing task. No message sent.", isError: false };
}
