// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { RETRY_LIMIT } from "./limits.mjs";

/** Bei gleichzeitigen Änderungen gewinnt die höhere Uhr, bei Gleichstand die größere Geräte-ID. */
export function pickWinner(a, b) {
  if (a.clock !== b.clock) return a.clock > b.clock ? a : b;
  return a.device > b.device ? a : b;
}

export async function sendWithRetry(send) {
  for (let attempt = 1; ; attempt++) {
    try { return await send(); } catch (error) { if (attempt >= RETRY_LIMIT) throw error; }
  }
}
