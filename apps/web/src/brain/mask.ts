// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Schwärzen für jede Anfrage an ein Modell außer Haus (Einstellungen → Privacy). `AiConfig` legt es um jeden Anbieter
// und jede Engine; ein neuer Aufrufer muss nichts dafür tun. Nur der Chat-Turn bringt seine eigene Wahl je Nachricht mit.
import { Redactor } from "@based/brain";
import { brainSettings } from "./settings.js";

let people: () => Promise<string[]> = async () => [];

/** Woher die Namen aus dem Gedächtnis kommen; die übrigen stehen in den Einstellungen. */
export function maskPeople(source: () => Promise<string[]>) {
  people = source;
}

export const maskingOn = (): boolean => brainSettings().getState().redact.enabled;

/** Ein frischer Redactor (Platzhalter gelten nur für eine Engine), oder `undefined`, wenn nicht geschwärzt wird. */
export async function privacyMask(): Promise<Redactor | undefined> {
  if (!maskingOn()) return undefined;
  const known = await people().catch(() => []);
  const s = brainSettings().getState().redact;
  return new Redactor({ names: [...known, ...s.names], kinds: new Set(s.kinds) });
}
