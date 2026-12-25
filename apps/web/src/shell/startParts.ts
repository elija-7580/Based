// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Teile, die der Start sicher braucht, rechtzeitig anstoßen. Sie sind eigene Pakete (kleines Startskript); ohne Anstoß
// lädt der Browser sie erst, wenn React bei ihnen ankommt bzw. wenn der Store bereit ist – also genau dann, wenn
// jemand auf sie wartet.

/** Home vor dem ersten Zeichnen anfordern: Es lädt, während Einstellungen und Schriften noch gelesen werden. */
export function preloadHome(): void {
  void import("../screens/Home.js").catch(() => undefined); // scheitert es hier, meldet es die Ansicht selbst
}

/** Was gleich nach „store ready“ läuft (Eingang, neue Mail, liegen gebliebene Ideen): laden, während der Store öffnet. */
export function preloadAfterReady(): void {
  void Promise.allSettled([import("../inbox/ticker.js"), import("../mail/notify.js"), import("../capture/outbox.js")]);
}

/**
 * Wartet, bis die Startwerte beim Store-Worker sind – höchstens `ms`. Das erste Zeichnen blockiert den Hauptthread für
 * 200 ms und mehr; läge `init` noch dahinter, stünde der Worker so lange still, und auf ihn wartet alles Weitere.
 * Ein zweiter Tab schickt nie welche (der Store läuft im ersten): deshalb die Grenze.
 */
export function atMost(sent: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const done = () => { clearTimeout(timer); resolve(); };
    sent.then(done, done);
  });
}
