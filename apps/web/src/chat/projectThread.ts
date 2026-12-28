// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MAIN_CONVERSATION, untouchedIssue, waitsForUser, type AgentSnapshot, type ChatInfo } from "@based/brain";

type Run = AgentSnapshot["runs"][number];
type Request = AgentSnapshot["tasks"][number];

type Entry = { key: string; request?: Request; runs: Run[]; updatedAt: number; needsYou: boolean };

/** Match by explicit project and task IDs only. Unattached runs (including incoming requests)
 *  stay visible even if no task is present in the snapshot. */
export function projectThread(snap: Pick<AgentSnapshot, "tasks" | "runs">, projectID: string): Entry[] {
  const entries = new Map<string, Entry>();
  for (const request of snap.tasks) {
    const { updatedAt } = request.data;
    // Ein unberührtes Issue ist kein Gespräch: Es steht in Tasks, bis jemand dort einen Plan startet.
    if (request.data.projectID !== projectID || untouchedIssue(request.data)) continue;
    const key = "task:" + request.id;
    entries.set(key, { key, request, runs: [], updatedAt, needsYou: waitsForUser(request.data) });
  }
  for (const run of snap.runs) {
    if (run.data.projectID !== projectID || run.data.kind === "chat" || run.data.kind === "main") continue;
    const task = run.data.taskID && entries.get("task:" + run.data.taskID);
    const key = "run:" + run.id;
    const entry = task || { key, runs: [], updatedAt: run.updatedAt, needsYou: false };
    entry.runs.push(run);
    entry.needsYou ||= run.data.status === "needsYou";
    entry.updatedAt = Math.max(entry.updatedAt, run.updatedAt);
    if (!task) entries.set(key, entry);
  }
  return [...entries.values()].sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || b.updatedAt - a.updatedAt);
}

/** Führt die Kennung ins Gespräch mit dem Hauptagenten: es selbst oder die Mitschrift einer seiner Antworten. */
export const isTalk = (id: string | undefined, turnChats: readonly string[] = []): boolean => id !== undefined && (id === MAIN_CONVERSATION || turnChats.includes(id));

/** A run transcript is distinct from a conversation. Preserve manually pinned conversations
 *  and the currently open chat even if they originated in a run. */
export function groupChats(chats: readonly ChatInfo[], runs: readonly Run[], current?: string, /** Antworten des Hauptagenten: sie stehen in seinem Gespräch. */ turnChats: readonly string[] = []) {
  const said = new Set(turnChats);
  const transcripts = new Set(runs.flatMap(({ data }) => data.kind !== "chat" && data.chatID ? [data.chatID] : []));
  const pinned: ChatInfo[] = [];
  const recent: ChatInfo[] = [];
  const agent: ChatInfo[] = [];
  for (const c of chats) {
    if (said.has(c.id)) continue;
    if (c.pinned) pinned.push(c);
    else if (c.id !== current && transcripts.has(c.id)) agent.push(c);
    else recent.push(c);
  }
  return { pinned, recent, agent };
}
