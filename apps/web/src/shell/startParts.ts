// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was gleich nach „store ready“ läuft (Eingang, neue Mail, liegen gebliebene Ideen), sind eigene Pakete. Sie laden nach
// dem ersten Zeichnen, während der Store noch öffnet, statt erst dann, wenn auf sie gewartet wird. Home gehört nicht
// hierher: Es vor dem ersten Zeichnen anzustoßen schob das erste Bild um rund 50 ms nach hinten (gemessen).

export function preloadAfterReady(): void {
  void Promise.allSettled([import("../inbox/ticker.js"), import("../mail/notify.js"), import("../capture/outbox.js")]);
}
