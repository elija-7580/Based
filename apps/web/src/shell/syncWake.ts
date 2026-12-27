// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein ausgeblendetes Fenster kann das System anhalten (macOS vor 14, iPhone, Browser-Tabs), der Abgleich steht dann mit.
// Kommt es zurück, läuft gleich eine Runde, statt auf die nächste fällige zu warten.

/** Kürzer weg: Der Abgleich lief weiter, eine Extra-Runde bei jedem Fensterwechsel brächte nichts. */
export const AWAY_MS = 30_000;

export function installSyncWake(win: { document: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener"> }, sync: () => Promise<unknown>, now: () => number = Date.now): () => void {
  let hiddenAt: number | undefined = win.document.visibilityState === "hidden" ? now() : undefined;
  const changed = () => {
    if (win.document.visibilityState === "hidden") {
      hiddenAt ??= now();
      return;
    }
    const away = hiddenAt === undefined ? 0 : now() - hiddenAt;
    hiddenAt = undefined;
    if (away >= AWAY_MS) void sync().catch(() => undefined); // den Fehler meldet der Status
  };
  win.document.addEventListener("visibilitychange", changed);
  return () => win.document.removeEventListener("visibilitychange", changed);
}
