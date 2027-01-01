// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { canonicalEqual, type Author, type JSONValue, type WorkspaceStore } from "@based/core";
import { z } from "zod";
import { collectBriefing } from "../agents/briefing.js";
import { isConversationTurn } from "../agents/conversation.js";
import { getRecord, MAIN_AGENT_ID, RUN_TYPE, toMs, updateRecord, type RunData } from "../agents/records.js";
import type { BriefingSource } from "../home/sources.js";
import { changeCommitment } from "../memory/commitments.js";
import { obj, str, ToolError, type ToolDef } from "./base.js";

export const commitmentTool: ToolDef = {
  group: "team", write: true, wait: true,
  spec: {
    name: "manage_commitment",
    description: "Only in the main conversation, after the user's explicit choice. Resolve a deadline conflict or manage an agreed follow-up. Never sends a message. Use confirm_sent only when the user explicitly confirms having sent the follow-up and agrees to the next waiting period. A draft, app launch or failure is never confirmation. Use discard with the current key to remove the draft without changing the reminder. Pause stops reminders until rescheduled. Undo restores the previous deadline decision.",
    inputSchema: obj({
      id: str("Task row ID from Daily Home"),
      op: { type: "string", enum: ["resolve", "follow", "snooze", "discard", "confirm_sent", "pause", "answered", "done", "undo"] },
      key: str("Current choice key for resolve, or current follow-up key for discard or confirm_sent"),
      choice: { type: "string", enum: ["keep", "accept", "separate", "later"] },
      due: str("For follow, snooze or confirm_sent. Future ISO 8601 date and time with UTC offset"),
      sent: str("For confirm_sent only. User-confirmed actual send time in ISO 8601 with UTC offset"),
    }, ["id", "op"]),
  },
  run: () => { throw new ToolError("Confirm this change in the main conversation."); },
};

const action = z.union([
  z.strictObject({ id: z.string(), op: z.literal("resolve"), key: z.string(), choice: z.enum(["accept", "keep", "separate", "later"]) }),
  z.strictObject({ id: z.string(), op: z.literal("discard"), key: z.string().min(1) }),
  z.strictObject({ id: z.string(), op: z.literal("confirm_sent"), key: z.string().min(1), sent: z.iso.datetime({ offset: true }), due: z.iso.datetime({ offset: true }) }),
  z.strictObject({ id: z.string(), op: z.enum(["follow", "snooze"]), due: z.iso.datetime({ offset: true }) }),
  z.strictObject({ id: z.string(), op: z.enum(["pause", "answered", "done", "undo"]) }),
]);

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
  if (!parsed.success) throw new ToolError("Use the current choice key and choice for resolve, a time with UTC offset for follow and snooze, or the follow-up key, actual send time and next due time for confirm_sent.");
  const a = parsed.data;
  // Coverage ends at the snapshot time, not when the asynchronous read returns.
  const snapshotMs = toMs(store.now());
  const read = await collectBriefing(store, runID, snapshotMs, connected);
  if (!read || owner !== authorized()) throw new ToolError("The sources or permissions changed. Review the current task.");
  store.transact("Use approved deadline or follow-up action", tx =>
    updateRecord<RunData>(tx, RUN_TYPE, runID, d => { delete d.grantedCall; d.writeAttempt = name; }), { undoable: false });
  const origin = { taskRowID: a.id, runID };
  store.withActor(actor, () => changeCommitment(store, read.sources, snapshotMs,
    a.op === "discard" ? { ...origin, op: a.op, key: a.key } :
    a.op === "confirm_sent" ? { ...origin, op: a.op, key: a.key, sentMs: Date.parse(a.sent), dueMs: Date.parse(a.due) } :
    "due" in a ? { ...origin, op: a.op, dueMs: Date.parse(a.due) } :
    "choice" in a ? { ...origin, op: a.op, key: a.key, choice: a.choice } : { ...origin, op: a.op }));
  return { text: "Saved on the existing task. No message sent.", isError: false };
}
