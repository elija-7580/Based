// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Projekt ändern, überall gleich (Projektseite, „Edit project“, Einstellungen): ⌘Z nimmt genau die geänderten
// Felder zurück, ⇧⌘Z setzt sie wieder. Der Kern schreibt Projekte ohne Undo-Schritt, deshalb der Weg über `offerUndo`.
import type { ProjectData, Rec } from "@based/brain";
import { offerUndo } from "../shell/pageUndo.js";
import type { AgentAction } from "../worker/agents.js";
import type { StoreClient } from "../worker/client.js";

export type ProjectPatch = Extract<AgentAction, { op: "updateProject" }>["patch"];

/** Der Stand vor `patch`, nur für dessen Felder; was es vorher nicht gab, wird wieder leer. */
export function projectBefore(p: Rec<ProjectData>, patch: ProjectPatch): ProjectPatch {
  const d = p.data;
  return {
    ...(patch.name !== undefined ? { name: p.name } : {}),
    ...(patch.goal !== undefined ? { goal: d.goal ?? "" } : {}),
    ...(patch.status !== undefined ? { status: d.status } : {}),
    ...(patch.autoReview !== undefined ? { autoReview: d.autoReview ?? false } : {}),
    ...(patch.backgroundTasks !== undefined ? { backgroundTasks: d.backgroundTasks ?? false } : {}),
    ...(patch.permissions !== undefined ? { permissions: d.permissions ?? "" } : {}),
    ...(patch.budgetEUR !== undefined ? { budgetEUR: d.budgetEUR ?? null } : {}),
    ...(patch.contextPages !== undefined ? { contextPages: d.contextPages ?? null } : {}),
  };
}

export async function changeProject(client: StoreClient, project: Rec<ProjectData>, patch: ProjectPatch): Promise<void> {
  const before = projectBefore(project, patch);
  if (!Object.keys(before).length) return;
  const write = (p: ProjectPatch) => client.agents({ op: "updateProject", id: project.id, patch: p });
  const job = write(patch);
  // Lehnt der Kern die Änderung ab, gibt es nichts zurückzunehmen: `before` überschriebe sonst, was seither kam.
  let failed = false;
  const settled = job.catch(() => { failed = true; });
  // Sofort anmelden, nicht erst mit der Antwort: ⌘Z direkt danach geht so nicht verloren.
  offerUndo(undefined, async () => { await settled; if (!failed) await write(before); }, { label: `Changed “${project.name}”`, valid: () => !failed, redo: () => write(patch) });
  await job;
}
