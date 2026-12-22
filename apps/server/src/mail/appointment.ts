// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { AgentEngineRequest, ChatEvent, Rec, RunData } from "@based/brain";
import { changeWorkspaceEvent, workspaceEvents } from "@based/brain/calendar";
import type { Author, WorkspaceStore } from "@based/core";

const write = "workspace_calendar_create_event";
// Calendar times often omit seconds. Both formats must carry an explicit zone.
const timestamp = z.union([z.iso.datetime({ offset: true }), z.iso.datetime({ offset: true, precision: -1 })]);
export const appointment = z.object({
  title: z.string().trim().min(1).max(120).regex(/^[^\r\n]+$/),
  start: timestamp,
  end: timestamp,
}).strict().refine(({ start, end }) => {
  const duration = Date.parse(end) - Date.parse(start);
  return duration > 0 && duration <= 24 * 3600_000;
});

/**
 * The model extracts text only. Never dispatch a model-supplied call. A server approval binds
 * these exact fields and the task to the run. No guest, URL, external calendar or mail write.
 */
export async function* reviewAppointment(
  store: WorkspaceStore, run: Rec<RunData>, policy: AgentEngineRequest["policy"], author: Author, taskID: string,
  slot: z.infer<typeof appointment>, signal: AbortSignal, check: () => void,
): AsyncGenerator<ChatEvent> {
  const { title, start, end } = slot;
  const startMs = Date.parse(start), endMs = Date.parse(end);
  const input = { title, start, end, taskID };
  const id = "appointment-" + run.id;
  const resume = run.data.resume;
  if (resume && (resume.callID !== id || resume.name !== write || !isDeepStrictEqual(resume.arguments, input))) {
    throw new Error("The proposed time no longer matches what you approved. Check the task.");
  }
  // Sync can sort object keys. Preserve the approved order for AgentRunner's byte-wise replay check.
  const call = { id, name: write, arguments: resume ? resume.arguments as typeof input : input };
  const read = await policy.rules?.({ id, name: "workspace_calendar_find", arguments: { from: start, to: end } });
  const blocked = policy.mode === "plan" || await policy.rules?.(call) === "deny" ||
    read === "deny" || read === "ask" || (policy.mode === "ask" && read !== "allow");
  const checkSlot = () => {
    signal.throwIfAborted();
    check();
    if (blocked) throw new Error("This routine can't use the calendar. Check its permissions.");
    if (startMs <= Date.now()) throw new Error("The proposed time has already started. Agree on a new one.");
    const events = workspaceEvents(store, { fromMs: startMs, toMs: endMs });
    if (events.some(e => !e.free)) throw new Error("That time is taken in the Based calendar. Agree on a new one in the task.");
  };
  // An interrupted, already attempted write must never become a second approval or appointment.
  if (run.data.writeAttempt) throw new Error("Based may have already added this event. Check the Based calendar.");
  checkSlot();
  yield { type: "toolUse", id, name: write, input };
  if (!await policy.approve?.(call)) return;
  await policy.beforeWrite?.(call);
  checkSlot();
  store.withActor(author, () => changeWorkspaceEvent(store, {
    kind: "create", fields: { title, startMs, endMs, allDay: false, taskID },
  }));
  yield { type: "toolResult", id, output: "Created in the Based calendar. No invitations sent.", isError: false };
  yield { type: "text", text: "Event saved in the Based calendar. No invitation was sent." };
}
