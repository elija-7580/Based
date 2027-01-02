// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
const KEY = "based.prefs";

/** Einstellungen dieses Geräts lesen. Fehlt etwas oder ist es beschädigt, gelten die Vorgaben. */
export function loadPrefs(defaults) {
  const raw = localStorage.getItem(KEY);
  if (!raw) return { ...defaults };
  try { return { ...defaults, ...JSON.parse(raw) }; } catch { return { ...defaults }; }
}

export function savePrefs(prefs) {
  localStorage.setItem(KEY, JSON.stringify(prefs));
}
