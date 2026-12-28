// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** „ada.lovelace@example.com“ → „Ada Lovelace“: der Name, nie die ganze Adresse. */
export function personOf(login: string | undefined): string | undefined {
  const words = (login?.split("@")[0]?.split("+")[0] ?? "").split(/[._-]+/).filter(Boolean);
  return words.map((w) => { const [first = "", ...rest] = [...w]; return first.toLocaleUpperCase() + rest.join(""); }).join(" ") || undefined;
}

/** Wie eine eingeladene Person auf einer gemeinsamen Seite heißt: ihr Name, aus einer Adresse nur der Name darin. */
export const presenceName = (name: string): string | undefined => (name.includes("@") ? personOf(name) : name.trim())?.slice(0, 60) || undefined;
