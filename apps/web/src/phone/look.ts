// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Drei Richtungen fürs Telefon zur Wahl (Elijá, 24.12.2026: „drei Richtungen nebeneinander“). Nur zum Vergleichen auf
// dem Branch: Nach der Wahl bleibt eine Fassung, dieser Schalter verschwindet. Setzen mit
// localStorage["based.phone.look"] = "sheet" | "console" | "desk".
export type PhoneLook = "sheet" | "console" | "desk";

export const PHONE_SEARCH = "based:phone-search";
/** Die Eingabe für den Main Agent öffnen, von jeder Seite aus. */
export const PHONE_ASK = "based:phone-ask";

export function readLook(): PhoneLook {
  let v: string | null = null;
  try { v = localStorage.getItem("based.phone.look"); } catch { /* Private browsing. */ }
  return v === "console" || v === "desk" ? v : "sheet";
}
