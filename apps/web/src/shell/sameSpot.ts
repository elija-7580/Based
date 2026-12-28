// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Worker antwortet manchmal erst nach Sekunden (großer Import, langsames Gerät). Wer inzwischen den Tab oder die
// Seite gewechselt hat, bleibt dort: Eine späte Antwort öffnet nichts mehr über dem, was man gerade tut (Astra E18-022).
import type { Route } from "./router.js";

interface Spot { readonly activeID: string; readonly route: Route }

export interface SpotKeeper {
  /** Vor der Anfrage aufrufen; die Antwort fragt dann, ob man noch am selben Ort ist. */
  mark(): () => boolean;
  /** Diese Seite öffnet die App jetzt selbst: Für andere wartende Antworten gilt das nicht als Weggehen (zweimal ⌥⌘N). */
  opening(pageID: string): void;
}

export function spotKeeper(at: Spot): SpotKeeper {
  let own: string | undefined;
  return {
    mark() {
      const tab = at.activeID, route = JSON.stringify(at.route);
      return () => at.activeID === tab && (JSON.stringify(at.route) === route || (at.route.name === "page" && at.route.id === own));
    },
    opening(pageID) { own = pageID; },
  };
}
