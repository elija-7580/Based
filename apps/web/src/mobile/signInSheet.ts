// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Anmeldung bei einem Dienst in der iPhone-App. `window.open` öffnet dort nichts, und Google weist eine WebView ab;
// deshalb zeigt die Hülle das Anmeldeblatt von iOS (SignInWindow.swift). Der Code kommt nicht hier an, sondern beim
// Based-Server, der ihn auch einlöst. Dieses Blatt sagt nur, wann es zu ist.
import { barsPort } from "./nativeBars.js";
import { nativeScreens } from "./nativeScreens.js";

export interface SignInSheet { open(url: string): void; close(): void; readonly closed: boolean; /** Zu, weil es gar nicht aufging. */ readonly failed: boolean }

/** Es gibt nur ein Blatt. Wer es zuletzt geöffnet hat, darf es schließen; ein abgelöster Versuch schlösse sonst das des nächsten. */
let latest: object | undefined;

/** `undefined` im Browser und in der Mac-App. */
export function signInSheet(): SignInSheet | undefined {
  const port = barsPort();
  if (!port || !nativeScreens()) return undefined;
  let state: "new" | "open" | "closed" = "new", failed = false;
  const me = {};
  return {
    get closed() { return state === "closed"; },
    get failed() { return failed; },
    open(url) {
      state = "open";
      latest = me;
      const ended = () => { state = "closed"; };
      // Antwortet erst, wenn das Blatt zu ist, gleich wer es geschlossen hat; `false`, wenn iOS es nicht zeigen konnte.
      // Eine ältere Hülle kennt es nicht.
      void port.postMessage({ op: "signin", url }).then((opened) => { failed = opened === false; ended(); }, () => { failed = true; ended(); });
    },
    close() { if (state === "open" && latest === me) void port.postMessage({ op: "signin" }).catch(() => undefined); },
  };
}

/** Eine Web-Adresse im Browser des iPhones öffnen: ein echter Link, denn nur ihm folgt die Hülle nach draußen. */
export function openOutside(href: string) {
  const a = document.createElement("a");
  a.href = href;
  a.rel = "noreferrer noopener";
  a.click();
}
