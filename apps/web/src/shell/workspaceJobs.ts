// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

export const jobs = {
  person_context: "Contact briefing",
  recall: "Find related passages",
  add_log: "Add to Dev Log",
  notify_user: "Notify me",
  update_rows: "Update rows",
  update_run: "Update external run",
} as const;
export type Job = keyof typeof jobs;
export type ManualAction = Job | "linkedTask";

export function jobsFor(type: string, external: boolean): Job[] {
  if (type === "run" && external) return ["update_run"];
  if (type === "person") return ["person_context"];
  // `update_rows` bleibt ein Werkzeug für Agenten: von Hand ändert man mehrere Zeilen über die Auswahl in der Tabelle,
  // nicht über ein JSON-Feld im Menü.
  if (type === "page" || type === "task") return ["recall", "add_log", "notify_user"];
  return [];
}
