// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Für Tests: die Tabelle der angefangenen Texte im Arbeitsspeicher, und ein Neustart der App.
import { draftsKept, takeDrafts, type DraftRow, type DraftTable } from "./draftsOnDevice.js";

export function fakeDrafts() {
  const rows = new Map<string, DraftRow>(), id = (r: Pick<DraftRow, "device" | "tab" | "scope">) => JSON.stringify([r.device, r.tab, r.scope]);
  const disk = { full: false };
  const table: DraftTable = {
    all: async () => [...rows.values()].map((r) => ({ ...r })),
    change: async (put, drop) => {
      if (disk.full) throw new DOMException("full", "QuotaExceededError");
      for (const r of drop) rows.delete(id(r));
      for (const r of put) rows.set(id(r), { ...r });
    },
  };
  return {
    disk,
    /** Die App endet und startet: Was nur im Tab lag, ist weg. */
    async restart() {
      await draftsKept();
      sessionStorage.clear();
      const locks = { request: async (_: string, a: unknown, b?: unknown) => ((b ?? a) as (l: unknown) => Promise<unknown>)({}), query: async () => ({ held: [] }) };
      await takeDrafts({ rows: table, locks: locks as unknown as Pick<LockManager, "request" | "query"> });
    },
  };
}
