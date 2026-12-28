// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { ShellState, StoreClient } from "../worker/client.js";

export interface TrashItem { id: string; trashedAt: number; from?: string | undefined; project?: true }

/**
 * Was im Papierkorb liegt, für den Papierkorb selbst und für Settings → Workspace (Astra, 27.12.2026, E14-022). Projekte
 * liegen neben den Seiten (26.12.2026). Die Projektseite, die mit ihrem Projekt hierher kam, steht nicht noch einmal da:
 * sie kommt mit dem Projekt zurück und geht mit ihm endgültig weg.
 */
export function trashItems(state: Pick<ShellState, "agents" | "outline">): TrashItem[] {
  const projects = state.agents?.trashedProjects ?? [], own = new Set(projects.map((p) => p.pageID));
  return [...projects.map((p) => ({ ...p, project: true as const })), ...(state.outline?.trash ?? []).filter((e) => !own.has(e.id))]
    .sort((a, b) => b.trashedAt - a.trashedAt);
}

/** Endgültig löschen, jedes auf seinem Weg. */
export async function emptyTrashItems(client: Pick<StoreClient, "agents" | "command">, items: readonly Pick<TrashItem, "id" | "project">[]): Promise<void> {
  for (const p of items) if (p.project) await client.agents({ op: "deleteProjectForever", id: p.id });
  const pages = items.filter((e) => !e.project).map((e) => e.id);
  if (pages.length) await client.command({ op: "emptyTrash", ids: pages });
}
