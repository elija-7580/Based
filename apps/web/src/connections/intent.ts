// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Von woanders verbinden“: ein Bereich (z. B. Drive → Google Drive) merkt sich, welches Angebot geöffnet werden soll,
// und wechselt nach Connections; die Seite öffnet beim nächsten Zeichnen genau diesen Dialog, einmal.
let pending: string | undefined;

export const connectIntent = {
  /** Kennung des Angebots (`tool:google-drive`). */
  set(offerID: string) { pending = offerID; },
  take(): string | undefined {
    const id = pending;
    pending = undefined;
    return id;
  },
};
