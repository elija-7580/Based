// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Text einer offenen Tabellenzelle, falls die App endet, bevor sie zugeht (27.12.2026). Er wartet wie jeder Entwurf dieses
// Tabs (composerDraft.ts) und kommt beim nächsten Start in seine Zelle. Steht dort inzwischen etwas anderes, wird nichts
// überschrieben: Der Text wird dann eine eigene Seite in Private.
import type { CellDrafts } from "@based/database-ui";
import type { StoreClient } from "../worker/client.js";
import { composerDraft } from "./composerDraft.js";
import { DRAFT_PREFIX } from "./draftsOnDevice.js";

const KIND = '["cell",';
const scopeOf = (rowID: string, propID: string) => JSON.stringify(["cell", rowID, propID]);

export const cellDrafts: CellDrafts = {
  keep: (rowID, propID, opened, text) => composerDraft(scopeOf(rowID, propID)).write(opened === text ? "" : JSON.stringify({ opened, text })),
  drop: (rowID, propID) => { const draft = composerDraft(scopeOf(rowID, propID)); if (draft.read()) draft.write(""); },
};

/** Alle Entwürfe dieses Tabs, deren Kennung mit `kind` beginnt. */
export function draftScopes(kind: string): string[] {
  try { return Object.keys(sessionStorage).filter((k) => k.startsWith(DRAFT_PREFIX + kind)).map((k) => k.slice(DRAFT_PREFIX.length)); } catch { return []; }
}

/** Vor dem ersten Zeichnen: was die letzte Sitzung offen ließ. `copied`: Der Tab ist die Kopie eines laufenden, dem gehört es. */
export function openCells(copied: boolean): string[] {
  const scopes = draftScopes(KIND);
  if (!copied) return scopes;
  for (const s of scopes) composerDraft(s).write("");
  return [];
}

/** Sobald der Store bereit ist (und sein Journal eingetragen hat). */
export async function restoreCells(client: StoreClient, scopes: readonly string[]): Promise<void> {
  const asides: string[] = [];
  for (const scope of scopes) {
    const draft = composerDraft(scope), kept = draft.read();
    if (!kept) continue;
    const [, rowID, propID] = JSON.parse(scope) as [string, string, string], { opened, text } = JSON.parse(kept) as { opened: string; text: string };
    const { restoreCell } = await import("@based/database-ui");
    const page = await client.openPage(rowID).catch(() => undefined);
    let done = false;
    if (page) try {
      // Eine Zeile bringt ihre Datenbank nicht mit.
      const parent = page.store.blocks.get(rowID)?.parent;
      if (parent?.startsWith("d:")) await client.relationTarget(rowID, parent.slice(2));
      done = restoreCell(page.store, rowID, propID, opened, text);
    } catch { /* nicht erreichbar: wie nicht mehr da */ } finally { page.close(); }
    if (!done && text.trim()) {
      if (!await client.command<string | undefined>({ op: "createCapture", at: Date.now(), text })) continue;
      asides.push(text);
    }
    await client.settled();
    // Hat jemand die Zelle inzwischen wieder offen, gehört der Entwurf schon ihr.
    draft.acknowledge(kept);
  }
  if (asides.length) client.showNotice(`A table cell changed before your text was saved. ${asides.length === 1 ? "Your text is in a new page" : `Your texts are in ${asides.length} new pages`} in Private.`);
}
