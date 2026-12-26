// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Anmeldung bei einem Dienst in den Apps. `window.open` öffnet dort nichts, und Google weist eine WebView ab;
// deshalb zeigt die Hülle das Anmeldeblatt von iOS (SignInWindow.swift) oder den Browser von Android. Der Code kommt nicht hier an, sondern beim
// Based-Server, der ihn auch einlöst. Dieses Blatt sagt nur, wann es zu ist.
import { barsPort } from "./nativeBars.js";
import { nativeScreens } from "./nativeScreens.js";

export interface SignInSheet { open(url: string): void; close(): void; readonly closed: boolean }

/** `undefined` im Browser und in der Mac-App. */
export function signInSheet(): SignInSheet | undefined {
  const port = barsPort();
  if (!port || !nativeScreens()) return undefined;
  let state: "new" | "open" | "closed" = "new";
  return {
    get closed() { return state === "closed"; },
    open(url) {
      state = "open";
      const ended = () => { state = "closed"; };
      // Antwortet erst, wenn das Blatt zu ist, gleich wer es geschlossen hat. Eine ältere Hülle kennt es nicht.
      void port.postMessage({ op: "signin", url }).then(ended, ended);
    },
    close() { if (state === "open") void port.postMessage({ op: "signin" }).catch(() => undefined); },
  };
}

/** Eine Web-Adresse im Browser des iPhones öffnen: ein echter Link, denn nur ihm folgt die Hülle nach draußen. */
export function openOutside(href: string) {
  const a = document.createElement("a");
  a.href = href;
  a.rel = "noreferrer noopener";
  a.click();
}
