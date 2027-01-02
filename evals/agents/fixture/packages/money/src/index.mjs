// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
/** Betrag in Cent kaufmännisch auf ganze Cent runden. */
export function roundCents(value) {
  return Math.sign(value) * Math.round(Math.abs(value));
}

/** Cent als Betrag mit zwei Nachkommastellen, z. B. 1234 → "12.34". */
export function formatAmount(cents) {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(roundCents(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}
