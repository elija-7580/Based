// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
/** Mit Mailkonto in Based schreibt man hier (`open` zeigt Mail), sonst im Mail-Programm des Geräts. */
export async function writeMailTo(emails: readonly string[], open: () => void): Promise<void> {
  const { mailStore } = await import("../mail/store.js");
  if (await mailStore().writeTo(emails)) open();
  else window.location.href = "mailto:" + emails.map(encodeURIComponent).join(",");
}
