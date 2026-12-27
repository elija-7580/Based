// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Text einer offenen Tabellenzelle, falls die App endet, bevor sie zugeht (27.12.2026). Er wartet wie jeder Entwurf dieses
// Tabs (composerDraft.ts) und kommt beim nächsten Start in seine Zelle. Steht dort inzwischen etwas anderes, wird nichts
// überschrieben: Der Text wird dann eine eigene Seite in Private. Ob dort etwas anderes steht, weiß erst, wer den Stand des
// Servers kennt: Bis zum ersten Abgleich wartet der Text, und ein Hinweis nennt ihn.
import type { CellDrafts } from "@based/database-ui";
import type { StoreClient } from "../worker/client.js";
import { composerDraft } from "./composerDraft.js";
import { DRAFT_PREFIX, noRoom } from "./draftsOnDevice.js";

const KIND = '["cell",';
const scopeOf = (rowID: string, propID: string) => JSON.stringify(["cell", rowID, propID]);

export const cellDrafts: CellDrafts = {
  keep: (rowID, propID, opened, text) => composerDraft(scopeOf(rowID, propID)).write(opened === text ? "" : JSON.stringify({ opened, text })),
  drop: (rowID, propID) => { const draft = composerDraft(scopeOf(rowID, propID)); if (draft.read()) draft.write(""); },
};

/** Alle Entwürfe dieses Tabs, deren Kennung mit `kind` beginnt. */
export function draftScopes(kind: string): string[] {
  let kept: string[] = [];
  try { kept = Object.keys(sessionStorage).filter((k) => k.startsWith(DRAFT_PREFIX)).map((k) => k.slice(DRAFT_PREFIX.length)); } catch { /* gesperrt */ }
  return [...new Set([...kept, ...noRoom.keys()])].filter((s) => s.startsWith(kind));
}

/** Die Uhrzeit hinter Zeile und Feld (`openCells`); ohne ist es die Zelle, die gerade offen ist. */
const keptAt = (scope: string) => (JSON.parse(scope) as unknown[])[3] as number | undefined;

/** Vor dem ersten Zeichnen: was die letzte Sitzung offen ließ. `copied`: Der Tab ist die Kopie eines laufenden, dem gehört es. */
export function openCells(copied: boolean, now = Date.now()): string[] {
  const scopes = draftScopes(KIND);
  if (!copied) return scopes.map((s) => {
    if (keptAt(s) !== undefined) return s;
    // Unter eigener Kennung: Er wartet vielleicht länger, und wer die Zelle inzwischen öffnet, schriebe ihn sonst weg.
    const [, rowID, propID] = JSON.parse(s) as string[], own = JSON.stringify(["cell", rowID, propID, now]), draft = composerDraft(s);
    composerDraft(own).write(draft.read());
    draft.write("");
    return own;
  }).sort((a, b) => keptAt(a)! - keptAt(b)!);
  for (const s of scopes) composerDraft(s).write("");
  return [];
}

/** So lange wartet der Text still auf den ersten Abgleich. */
const QUIET_MS = 5000;
const isSynced = (client: StoreClient) => { const { state, sync } = client.getState().status; return (sync ?? state) === "synced"; };

/** Erfüllt nach einer Runde mit dem Server, die nach diesem Aufruf zu Ende ging. */
async function synced(client: StoreClient): Promise<void> {
  // Der Store-Tab lief schon: Sein „Synced“ kann von vorhin sein.
  if (isSynced(client)) await client.syncNow().catch(() => undefined);
  if (isSynced(client)) return;
  await new Promise<void>((done) => { const off = client.subscribe(() => { if (isSynced(client)) { off(); done(); } }); });
}

const shortly = (text: string) => { const line = text.trim().replace(/\s+/g, " "); return line.length > 60 ? line.slice(0, 59) + "…" : line; };

/** Sobald der Store bereit ist (und sein Journal eingetragen hat). `server`: Der Workspace hat einen. */
export async function restoreCells(client: StoreClient, scopes: readonly string[], server = false): Promise<void> {
  const waiting = scopes.flatMap((s) => { const kept = composerDraft(s).read(); return kept ? [(JSON.parse(kept) as { text: string }).text] : []; }).filter((t) => t.trim());
  if (server && scopes.length) {
    const timer = setTimeout(() => {
      if (waiting.length) client.showNotice(waiting.length === 1 ? `“${shortly(waiting[0]!)}” isn’t in its table cell yet. Based adds it after the next sync.` : `${waiting.length} texts aren’t in their table cells yet. Based adds them after the next sync.`);
    }, QUIET_MS);
    await synced(client);
    clearTimeout(timer);
  }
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
