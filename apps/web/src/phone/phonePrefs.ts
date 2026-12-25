// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was man am Telefon einstellen kann (Einstellungen → Appearance → Phone): welcher Ort neben Home und Inbox in der
// Konsole steht, ob Wischen gilt und ob man Handlungen spürt. Je Gerät; ohne Speicher (privates Fenster) nur für diese Sitzung.
function stored(key: string) {
  const listeners = new Set<() => void>();
  let value: string | null = null, read = false;
  // Ein zweites Fenster hat es geändert.
  if (typeof window !== "undefined") window.addEventListener("storage", (e) => {
    if (e.key !== key && e.key !== null) return;
    read = false;
    for (const fn of listeners) fn();
  });
  return {
    get() {
      if (!read) { read = true; try { value = localStorage.getItem(key); } catch { /* Privates Fenster. */ } }
      return value;
    },
    set(next: string) {
      read = true;
      value = next;
      try { localStorage.setItem(key, next); } catch { /* Privates Fenster. */ }
      for (const fn of listeners) fn();
    },
    subscribe(fn: () => void) { listeners.add(fn); return () => void listeners.delete(fn); },
  };
}

export const phoneShortcut = stored("based.phone.shortcut");
/** „off“ schaltet das Wischen ab, Tippen und langes Drücken bleiben. */
export const phoneGestures = stored("based.phone.gestures");
/** „off“: die iPhone-App vibriert nicht (Apple: Haptik muss sich abschalten lassen). */
export const phoneHaptics = stored("based.phone.haptics");
