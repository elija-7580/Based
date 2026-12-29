// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Projekt ändern, überall gleich (Projektseite, „Edit project“, Einstellungen): ⌘Z nimmt genau die geänderten
// Felder zurück, ⇧⌘Z setzt sie wieder. Der Kern schreibt Projekte ohne Undo-Schritt, deshalb der Weg über `offerUndo`.
import type { ProjectData, Rec } from "@based/brain";
import { offerUndo } from "../shell/pageUndo.js";
import type { StoreClient } from "../worker/client.js";
import { projectBefore, untouched, type ProjectPatch } from "./projectFields.js";

export { projectBefore, type ProjectPatch };

/** `project` ist der Stand, den der Mensch vor sich hatte: steht ein Feld inzwischen anders, lehnt der Worker ab. */
export async function changeProject(client: StoreClient, project: Rec<ProjectData>, patch: ProjectPatch): Promise<void> {
  const before = projectBefore(project, patch);
  if (!Object.keys(before).length) return;
  const write = (p: ProjectPatch, expected?: ProjectPatch) => client.agents({ op: "updateProject", id: project.id, patch: p, ...(expected ? { expected } : {}) });
  /** Diese Felder nimmt der nächste Schritt zurück oder setzt sie wieder: nur, was der letzte wirklich schrieb (Astra, E1-012). */
  let fields = Object.keys(before);
  const only = (p: ProjectPatch) => Object.fromEntries(Object.entries(p).filter(([k]) => fields.includes(k))) as ProjectPatch;
  /** Setzt `to`, aber nur in den Feldern, die noch auf `from` stehen: Was seither jemand anders eintrug, bleibt. */
  const swap = async (from: ProjectPatch, to: ProjectPatch) => {
    const list = await client.agents<readonly Rec<ProjectData>[] | undefined>({ op: "projects" });
    const now = Array.isArray(list) ? list.find((p) => p.id === project.id) : undefined;
    if (!now) return write(only(to));
    const mine = untouched(now, from, only(to));
    if (!Object.keys(mine).length) throw new Error("It has changed since.");
    await write(mine);
    fields = Object.keys(mine);
  };
  const job = write(patch, before);
  // Lehnt der Kern die Änderung ab, gibt es nichts zurückzunehmen: `before` überschriebe sonst, was seither kam.
  let failed = false;
  const settled = job.catch(() => { failed = true; });
  // Sofort anmelden, nicht erst mit der Antwort: ⌘Z direkt danach geht so nicht verloren.
  offerUndo(undefined, async () => { await settled; if (!failed) await swap(patch, before); }, { label: `Changed “${project.name}”`, valid: () => !failed, redo: () => swap(before, patch) });
  await job;
}
