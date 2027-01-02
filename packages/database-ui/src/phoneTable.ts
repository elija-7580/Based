// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Am Handy steht eine Tabelle als Liste, außer man will sie dort als Tabelle. Eine eigene Datei, damit „/table“ auf
// einer Seite das sagen kann, ohne die Ansichten zu laden (`@based/database-ui/phone-table`).

/** Je Gerät und Ansicht: „Show as table“ am Handy. Die gemeinsame Ansicht bleibt, wie sie ist. */
export const phoneTable = {
  key: (viewID: string) => "based.phoneTable." + viewID,
  get(viewID: string) { try { return localStorage.getItem(this.key(viewID)) === "1"; } catch { return false; } },
  set(viewID: string, on: boolean) { try { if (on) localStorage.setItem(this.key(viewID), "1"); else localStorage.removeItem(this.key(viewID)); } catch { /* nur für diese Sitzung */ } },
};
