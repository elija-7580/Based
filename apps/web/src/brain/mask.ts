// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Schwärzen für jede Anfrage an ein Modell außer Haus (Einstellungen → Privacy). `AiConfig` legt es um jeden Anbieter
// und jede Engine; ein neuer Aufrufer muss nichts dafür tun. Nur der Chat-Turn bringt seine eigene Wahl je Nachricht mit.
import { Redactor } from "@based/brain";
import { brainSettings } from "./settings.js";

let people: () => Promise<string[]> = async () => [];
/** Zuletzt geladene Namen; `undefined`, solange es noch nie geklappt hat. */
let lastPeople: string[] | undefined;

export const NAMES_UNAVAILABLE = "Based couldn't load the names it should hide. Try again.";

/** Woher die Namen aus dem Gedächtnis kommen; die übrigen stehen in den Einstellungen. */
export function maskPeople(source: () => Promise<string[]>) {
  people = source;
  lastPeople = undefined;
}

export const maskingOn = (): boolean => brainSettings().getState().redact.enabled;

/** Ein frischer Redactor (Platzhalter gelten nur für eine Engine), oder `undefined`, wenn nicht geschwärzt wird. */
export async function privacyMask(): Promise<Redactor | undefined> {
  if (!maskingOn()) return undefined;
  lastPeople = await people().catch(() => lastPeople);
  const s = brainSettings().getState().redact;
  // Ohne die Namen ginge womöglich einer im Klartext raus: lieber gar nicht senden.
  if (!lastPeople && s.kinds.includes("PERSON")) throw new Error(NAMES_UNAVAILABLE);
  return new Redactor({ names: [...(lastPeople ?? []), ...s.names], kinds: new Set(s.kinds) });
}
