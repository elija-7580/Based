// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { importPendingSource, isBoardPage, pageFormat, trashedRoot, type WorkspaceStore } from "@based/core";

/** Eine verknüpfte Ansicht braucht eine beschreibbare Dokumentseite als Elternblock.
 * Auch beim Speichern prüfen, da die Seite seit Öffnen der Auswahl gesperrt sein kann. */
export function canEmbedDatabase(store: WorkspaceStore, id: string): boolean {
  const page = store.blocks.get(id);
  return !store.isReadOnly && page?.type === "page" && !isBoardPage(page) && !trashedRoot(store, page.id)
    && !pageFormat(store, page.id).locked && importPendingSource(page) === undefined;
}
