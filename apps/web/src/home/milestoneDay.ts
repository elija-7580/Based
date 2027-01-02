// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Datum eines Meilensteins: Eingabe im Dialog ↔ Kalendertag „YYYY-MM-DD“ im Record (docs/data-format.md). Der Tag
// ist ein Kalendertag, kein Zeitpunkt: er wird nie über die Zeitzone des Geräts umgerechnet.

const pad = (n: number) => String(n).padStart(2, "0");
const valid = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 1900 && y <= 2999 && t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

/** „2027-01-31“, „2027-1-31“ oder „31.1.2027“ → „2027-01-31“; `undefined`, wenn es kein Kalendertag ist. */
export function parseDay(text: string): string | undefined {
  const t = text.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  const dot = /^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})$/.exec(t);
  const [y, m, d] = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : dot ? [Number(dot[3]), Number(dot[2]), Number(dot[1])] : [0, 0, 0];
  return valid(y, m, d) ? `${y}-${pad(m)}-${pad(d)}` : undefined;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** „Jan 31, 2027“ – ohne `Date`, damit keine Zeitzone mitredet. */
export function formatDay(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? `${MONTHS[Number(m[2]) - 1] ?? ""} ${Number(m[3])}, ${m[1]}` : day;
}
