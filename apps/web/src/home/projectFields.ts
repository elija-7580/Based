// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Felder eines Projekts vergleichen, im Fenster und im Worker gleich. Der Worker prüft damit im selben Schritt, in dem er
// schreibt, ob ein Feld noch so ist, wie der Mensch es vor sich hatte.
import type { ProjectData, Rec } from "@based/brain";
import type { AgentAction } from "../worker/agents.js";

export type ProjectPatch = Extract<AgentAction, { op: "updateProject" }>["patch"];

/** Der Stand vor `patch`, nur für dessen Felder; was es vorher nicht gab, wird wieder leer. */
export function projectBefore(p: Rec<ProjectData>, patch: ProjectPatch): ProjectPatch {
  const d = p.data;
  return {
    ...(patch.name !== undefined ? { name: p.name } : {}),
    ...(patch.lead !== undefined ? { lead: d.lead ?? null } : {}),
    ...(patch.goal !== undefined ? { goal: d.goal ?? "" } : {}),
    ...(patch.status !== undefined ? { status: d.status } : {}),
    ...(patch.priority !== undefined ? { priority: d.priority ?? null } : {}),
    ...(patch.targetDay !== undefined ? { targetDay: d.targetDay ?? null } : {}),
    ...(patch.autoReview !== undefined ? { autoReview: d.autoReview ?? false } : {}),
    ...(patch.backgroundTasks !== undefined ? { backgroundTasks: d.backgroundTasks ?? false } : {}),
    ...(patch.permissions !== undefined ? { permissions: d.permissions ?? "" } : {}),
    ...(patch.budgetEUR !== undefined ? { budgetEUR: d.budgetEUR ?? null } : {}),
    ...(patch.deviceGroup !== undefined ? { deviceGroup: d.deviceGroup ?? null } : {}),
    ...(patch.codeFolder !== undefined ? { codeFolder: d.codeFolder ?? "" } : {}),
    ...(patch.contextPages !== undefined ? { contextPages: d.contextPages ?? null } : {}),
  };
}

/** So, wie der Kern es ablegt: ohne Leerraum am Rand, Seiten einmal, keine Seiten wie „nichts festgelegt“. */
const kept = (v: unknown) => JSON.stringify(typeof v === "string" ? v.trim() : Array.isArray(v) ? (v.length ? [...new Set(v)] : null) : v);

/** Die Felder aus `to`, die im Projekt noch auf `from` stehen. */
export function untouched(now: Rec<ProjectData>, from: ProjectPatch, to: ProjectPatch): ProjectPatch {
  const is = projectBefore(now, to);
  return Object.fromEntries(Object.entries(to).filter(([k]) => kept(is[k as keyof ProjectPatch]) === kept(from[k as keyof ProjectPatch]))) as ProjectPatch;
}

const WORD: Record<keyof ProjectPatch, string> = {
  lead: "project agent", name: "name", goal: "goal", status: "status", priority: "priority", targetDay: "target date", permissions: "rules", autoReview: "review setting",
  backgroundTasks: "background work setting", budgetEUR: "budget", deviceGroup: "device group", codeFolder: "code folder", contextPages: "pages",
};

/** Was seit `expected` jemand anders geändert hat (außer auf denselben neuen Wert), als Satz; sonst nichts. */
export function projectConflict(now: Rec<ProjectData>, expected: ProjectPatch, patch: ProjectPatch): string | undefined {
  const is = projectBefore(now, patch);
  const keys = (Object.keys(patch) as (keyof ProjectPatch)[]).filter((k) => k in expected && kept(is[k]) !== kept(expected[k]) && kept(is[k]) !== kept(patch[k]));
  return keys.length ? `The ${keys.map((k) => WORD[k]).join(" and the ")} changed elsewhere in the meantime. Try again to replace it with yours.` : undefined;
}
