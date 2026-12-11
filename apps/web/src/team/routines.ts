// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Team“ → Routines (Elija 11.12.2026: Agenten arbeiten von selbst im Hintergrund): Zeitpläne des
// Hauptagenten als Liste, dazu fertige Vorlagen. Rein, ohne DOM. Ein Zeitplan ist der vorhandene Record
// `agentSchedule`; hier entsteht keine neue Form.
import { formatFire, parseSchedule, toMs, type AgentSnapshot } from "@based/brain";

export interface RoutineRow {
  id: string;
  name: string;
  /** „daily 07:00 · next Mon 07:00“. */
  detail: string;
  enabled: boolean;
  prompt: string;
}

export interface RoutinePreset { id: string; name: string; when: string; prompt: string; description: string }

/** Vorlagen: ein Klick legt den Zeitplan an, alles bleibt danach änderbar. */
export const ROUTINE_PRESETS: readonly RoutinePreset[] = [
  {
    id: "morning", name: "Morning briefing", when: "daily 07:00", description: "Every day at 07:00: today's meetings and what is due, on one page.",
    prompt: "Prepare my morning briefing. 1) Read today's events with calendar_events (if no calendar is connected, say so in one line). 2) Find the database rows that are due today or overdue. 3) Create one page titled “Briefing” with today's date, with three short sections: Today (meetings with times), Due (overdue first), and Prepare (what I should look at before each meeting). Keep it under 200 words. Do not change any other page.",
  },
  {
    id: "weekly", name: "Weekly review", when: "weekly fri 16:00", description: "Fridays at 16:00: what got done this week and what is open for the next.",
    prompt: "Write my weekly review. Look at the pages and database rows that changed this week and at next week's events with calendar_events (7 days from Monday). Create one page titled “Weekly review” with this week's date range: Done, Still open, Next week. Keep it under 300 words. Do not change any other page.",
  },
  {
    id: "meetings", name: "Meeting prep", when: "weekdays 08:00", description: "Weekdays at 08:00: for each meeting today, the notes that belong to it.",
    prompt: "Prepare today's meetings. Read today's events with calendar_events. For each meeting with a clear topic, search my pages for related notes and list the two or three most useful ones with one line each. Create one page titled “Meeting prep” with today's date. If there are no meetings today, do nothing and say so.",
  },
];

export function routineRows(snap: AgentSnapshot, nowMs: number): RoutineRow[] {
  return [...snap.schedules].sort((a, b) => a.name.localeCompare(b.name)).map((s) => {
    const next = s.data.enabled && s.data.nextAt !== undefined ? `next ${formatFire(toMs(s.data.nextAt), nowMs)}` : s.data.enabled ? "no further run" : "off";
    return { id: s.id, name: s.name || "Routine", detail: `${s.data.when} · ${next}`, enabled: s.data.enabled, prompt: s.data.prompt };
  });
}

/** Grund, warum die Eingabe nicht als Zeitplan taugt, oder nichts. */
export function routineProblem(name: string, when: string, prompt: string): { field: "name" | "when" | "prompt"; message: string } | undefined {
  if (!name.trim()) return { field: "name", message: "Give the routine a name." };
  if (!parseSchedule(when)) return { field: "when", message: "Use for example “daily 07:00”, “weekdays 18:00”, “weekly mon,thu 09:00”, “every 2h” or “monthly 1 08:00”." };
  if (!prompt.trim()) return { field: "prompt", message: "Say what the agent should do." };
  return undefined;
}

/** Vorlagen, die es noch nicht als Zeitplan gibt (nach Namen). */
export const openPresets = (snap: AgentSnapshot): RoutinePreset[] => ROUTINE_PRESETS.filter((p) => !snap.schedules.some((s) => s.name === p.name));
