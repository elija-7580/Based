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

/** Befehle im Rechtsklick- und Zeilenmenü. „Notify me“ (Text an sich selbst) und „Update rows“ (JSON) sind Werkzeuge für
 *  Agenten und stehen in keinem Menü; „Add to Dev Log“ gehört zur Seite und steht nur in deren „More“ (22.12.2026). */
export function jobsFor(type: string, external: boolean): Job[] {
  if (type === "run" && external) return ["update_run"];
  if (type === "person") return ["person_context"];
  if (type === "page" || type === "task") return ["recall"];
  return [];
}
