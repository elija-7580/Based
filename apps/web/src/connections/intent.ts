// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Von woanders verbinden“: ein Bereich (z. B. Drive → Google Drive) merkt sich, welches Angebot geöffnet werden soll,
// und wechselt nach Connections; die Seite öffnet beim nächsten Zeichnen genau diesen Dialog, einmal.
let pending: string | undefined;
const listeners = new Set<(row: string) => void>();

export const connectIntent = {
  /**
   * Kennung des Angebots (`tool:google-drive`) oder ein Teil (`part:calendar`, `part:contacts`, `part:mail`): dann
   * zeigt die Seite nur, was diesen Teil verbindet (leerer Kalender → „Connect a calendar“).
   */
  set(offerID: string) { pending = offerID; },
  /** Eine Zeile zeigen, ohne etwas zu öffnen (Treffer der Einstellungssuche); wirkt auch, wenn die Seite schon offen ist. */
  show(row: string) {
    if (listeners.size) for (const fn of listeners) fn(row);
    else pending = "row:" + row;
  },
  onShow(fn: (row: string) => void): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  },
  take(): string | undefined {
    const id = pending;
    pending = undefined;
    return id;
  },
};
