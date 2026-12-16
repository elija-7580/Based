// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { plainText, derivedID, addRow, isTaskTracker, isTrashed, meetingInfo, meetingTranscript, timecode, type TranscriptSegment, type WorkspaceStore } from "@based/core";
import { getTask, TaskIndex } from "./tasks.js";
import { execute, type CommandContext } from "./command.js";
import { taskComplete } from "./taskCommands.js";
import { touch } from "../crm/relations.js";
import { dataOf } from "../agents/records.js";
import { allPeople, PEOPLE_DB_ID } from "../crm/customers.js";
import { linkObjects, objectLinkID, OBJECT_LINK_TYPE, objectLinks, type ObjectLinkData } from "./links.js";

const attended = (attendees: string[] | undefined, email: string) => attendees?.some((a) => normalize(a) === email || normalize(a).endsWith("<" + email + ">"));

export interface CallCommitment {
  meetingID: string;
  databaseID: string;
  title: string;
  quote: string;
  contactEmail?: string;
  /** Explicit selection in the transcript UI. Tools must still supply a unique quotation. */
  segmentID?: string;
  personID?: string;
}

const normalize = (s: string) => s.trim().replace(/\s+/gu, " ").toLowerCase();
const segmentKey = (meetingID: string, s: TranscriptSegment) => derivedID("call-segment", meetingID, s.id, normalize(s.t));

export interface CallContact { id: string; name: string; email: string }

/** A name alone cannot establish which contact attended. */
export function callContacts(store: WorkspaceStore, meetingID: string): CallContact[] {
  const attendees = meetingInfo(store, meetingID)?.attendees;
  if (!attendees?.length || isTrashed(store, meetingID)) return [];
  const contacts = new Map<string, CallContact | null>();
  for (const p of allPeople(store)) {
    const email = p.email && normalize(p.email);
    if (!email || p.archived || !/^[^\s<>@]+@[^\s<>@]+$/.test(email) || !attended(attendees, email)) continue;
    contacts.set(email, contacts.has(email) ? null : { id: p.id, name: p.name, email });
  }
  return [...contacts.values()].filter((c): c is CallContact => !!c && store.blocks.get(c.id)?.parent === "d:" + PEOPLE_DB_ID);
}

/** An old, unlinked or rewritten passage must never jump to an unrelated timestamp. */
export function callTaskSource(store: WorkspaceStore, meetingID: string, taskID: string): { segmentID: string; seconds: number } | undefined {
  const data = dataOf<ObjectLinkData>(store.blocks.get(objectLinkID(meetingID, taskID)), OBJECT_LINK_TYPE);
  if (!data?.sourceSegmentID || !data.evidenceID || data.a?.type !== "call" || data.a.id !== meetingID || data.b?.type !== "task" || data.b.id !== taskID) return;
  if (isTrashed(store, meetingID) || isTrashed(store, taskID)) return;
  const match = meetingTranscript(store, meetingID, false).find((s) => segmentKey(meetingID, s) === data.sourceSegmentID);
  if (match) return { segmentID: match.id, seconds: match.s };
}

/** Evidence is checked before any write. The tool host groups the task and its links in a single undo step. */
export function callFollowUp(store: WorkspaceStore, input: CallCommitment) {
  const { meetingID, databaseID } = input;
  const info = meetingInfo(store, meetingID);
  if (!info || info.status !== "done" || info.transcribePending || isTrashed(store, meetingID)) throw new Error("Choose a completed call with a final transcript.");
  const db = store.databases.get(databaseID);
  if (!db || db.locked || isTrashed(store, db.blockID) || !isTaskTracker(store.blocks.get(db.blockID))) throw new Error("Choose an unlocked task tracker.");
  const title = input.title.trim(), quote = normalize(input.quote);
  if (!title || !quote) throw new Error("Give a task title and an exact quote.");
  const hits = meetingTranscript(store, meetingID, false).filter((s) => input.segmentID === undefined
    ? normalize(s.t).includes(quote) : s.id === input.segmentID && s.t === input.quote);
  const segment = hits[0];
  if (!segment && input.segmentID !== undefined) throw new Error("The transcript changed. Select the passage again.");
  if (!segment || hits.length !== 1) throw new Error("Quote one unique passage from a single transcript segment.");
  let personID: string | undefined;
  if (input.personID !== undefined && input.contactEmail === undefined) throw new Error("Select an attendee email.");
  if (input.contactEmail !== undefined) {
    const email = normalize(input.contactEmail);
    const present = attended(info.attendees, email);
    if (!present || !/^[^\s<>@]+@[^\s<>@]+$/.test(email)) throw new Error("Use an exact attendee email.");
    const people = allPeople(store).filter((p) => !p.archived && p.email?.toLowerCase() === email);
    if (people.length !== 1) throw new Error("The attendee must match exactly one active contact.");
    personID = people[0]!.id;
    if (input.personID !== undefined && (input.personID !== personID || store.blocks.get(personID)?.parent !== "d:" + PEOPLE_DB_ID)) {
      throw new Error("The contact changed. Select the attendee again.");
    }
  }
  const stamp = timecode(segment.s);
  const evidenceID = derivedID("call-follow-up", meetingID, segment.id, quote);
  const label = "Follow-up · " + stamp;
  // Do not recreate a task when a run is retried or a user has renamed the task.
  for (const { data } of objectLinks(store)) {
    if (data.evidenceID !== evidenceID || data.a.id !== meetingID || data.b.type !== "task") continue;
    const task = store.blocks.get(data.b.id);
    if (!task || task.trashedAt !== undefined || isTrashed(store, task.id)) throw new Error("The previous follow-up was removed. Review it before retrying.");
    return { taskID: task.id, stamp, created: false };
  }
  const taskID = addRow(store, databaseID, { title, template: "" });
  if (!taskID) throw new Error("Could not create the task.");
  const connect = (a: string, b: string, reason: string, evidence?: string) => {
    if ("error" in linkObjects(store, a, b, reason, evidence, evidence ? segmentKey(meetingID, segment) : undefined)) throw new Error("Could not connect the follow-up.");
  };
  connect(meetingID, taskID, label, evidenceID);
  if (personID) {
    connect(meetingID, personID, "Attendee");
    connect(taskID, personID, "Contact");
  }
  return { taskID, stamp, created: true };
}

export interface OpenCallTask { taskID: string; title: string; personID: string; callID: string; source: string }

/** Only tasks with evidence and the same verified contact on both sides. Never match by subject or name. */
export function openCallTasks(store: WorkspaceStore, address: string): OpenCallTask[] {
  const email = normalize(address);
  if (!email || !email.includes("@")) return [];
  const matches = allPeople(store).filter((p) => !p.archived && p.email?.toLowerCase() === email);
  const personID = matches[0]?.id;
  if (!personID || matches.length !== 1 || store.blocks.get(personID)?.parent !== "d:" + PEOPLE_DB_ID) return [];
  const links = objectLinks(store);
  // A contact can already have been linked from its own page, in the opposite direction.
  const linked = new Set<string>();
  const ambiguous = new Set<string>();
  for (const { data: { a, b } } of links) {
    const other = a.type === "person" ? b : b.type === "person" ? a : undefined;
    if (!other) continue;
    if (a.id === personID || b.id === personID) linked.add(other.id);
    else if (other.type === "task") ambiguous.add(other.id);
  }
  const result: OpenCallTask[] = [];
  let ix: TaskIndex | undefined;
  for (const { data: l } of links) {
    if (!l.evidenceID || l.a.type !== "call" || l.b.type !== "task" || !linked.has(l.a.id) || !linked.has(l.b.id) || ambiguous.has(l.b.id)) continue;
    const callID = l.a.id, taskID = l.b.id;
    const call = store.blocks.get(callID);
    if (!call || call.type !== "meeting" || isTrashed(store, callID) || isTrashed(store, taskID)) continue;
    if (!attended(call.props?.meeting?.attendees, email)) continue;
    const task = getTask(store, { kind: "row", id: taskID }, ix ??= new TaskIndex(store));
    if (!task || task.phase === "done" || task.phase === "cancelled" || store.databases.get(task.databaseID ?? "")?.locked) continue;
    result.push({ taskID, title: task.title, personID, callID, source: [plainText(call.text), l.label].filter(Boolean).join(" · ") });
  }
  return result;
}

/** Called only after a successful send from the composer. Never retry SMTP if the local update fails. */
export function finishCallTask(ctx: CommandContext, address: string, selected: OpenCallTask, atMs: number): boolean {
  if (ctx.actor.kind !== "user" || !ctx.permissions.has("tasks.write") || ctx.store.isReadOnly) return false;
  const current = openCallTasks(ctx.store, address).find((t) => t.taskID === selected.taskID && t.callID === selected.callID && t.personID === selected.personID && t.title === selected.title);
  if (!current) return false;
  return ctx.store.atomic("Complete call follow-up", () => {
    const done = execute(taskComplete, ctx, { taskID: current.taskID });
    if (!done.ok || !done.changed) return false;
    if (!touch(ctx.store, current.personID, atMs)) throw new Error("Contact no longer available.");
    return true;
  });
}
