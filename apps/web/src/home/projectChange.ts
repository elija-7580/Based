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
    ...(patch.codeFolder !== undefined ? { codeFolder: d.codeFolder ?? "" } : {}),
    ...(patch.contextPages !== undefined ? { contextPages: d.contextPages ?? null } : {}),
  };
}

/** So, wie der Kern es ablegt: ohne Leerraum am Rand, Seiten einmal, keine Seiten wie „nichts festgelegt“. */
const kept = (v: unknown) => JSON.stringify(typeof v === "string" ? v.trim() : Array.isArray(v) ? (v.length ? [...new Set(v)] : null) : v);

export async function changeProject(client: StoreClient, project: Rec<ProjectData>, patch: ProjectPatch): Promise<void> {
  const before = projectBefore(project, patch);
  if (!Object.keys(before).length) return;
  const write = (p: ProjectPatch) => client.agents({ op: "updateProject", id: project.id, patch: p });
  /** Setzt `to`, aber nur in den Feldern, die noch auf `from` stehen: Was seither jemand anders eintrug, bleibt. */
  const swap = async (from: ProjectPatch, to: ProjectPatch) => {
    const list = await client.agents<readonly Rec<ProjectData>[] | undefined>({ op: "projects" });
    const now = Array.isArray(list) ? list.find((p) => p.id === project.id) : undefined;
    if (!now) return write(to);
    const is = projectBefore(now, patch);
    const mine = Object.fromEntries(Object.entries(to).filter(([k]) => kept(is[k as keyof ProjectPatch]) === kept(from[k as keyof ProjectPatch]))) as ProjectPatch;
    if (!Object.keys(mine).length) throw new Error("It has changed since.");
    return write(mine);
  };
  const job = write(patch);
  // Lehnt der Kern die Änderung ab, gibt es nichts zurückzunehmen: `before` überschriebe sonst, was seither kam.
  let failed = false;
  const settled = job.catch(() => { failed = true; });
  // Sofort anmelden, nicht erst mit der Antwort: ⌘Z direkt danach geht so nicht verloren.
  offerUndo(undefined, async () => { await settled; if (!failed) await swap(patch, before); }, { label: `Changed “${project.name}”`, valid: () => !failed, redo: () => swap(before, patch) });
  await job;
}
