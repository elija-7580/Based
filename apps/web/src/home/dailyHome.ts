// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { currentLayout, updateLayout } from "../shell/layoutOptions.js";
import { resumePages, type RecentEntry } from "../shell/storage.js";

/** Only resume acknowledged edits. Search, page visits and failed saves don't count. */
export function continuingPages(history: readonly RecentEntry[], visibleTitle: (id: string) => string | undefined) {
  return resumePages(history).flatMap(({ id, editedAt }) => {
    if (!editedAt || !Number.isFinite(editedAt) || editedAt <= 0) return [];
    const title = visibleTitle(id)?.trim();
    return title && !/^untitled$/i.test(title) ? [{ id, editedAt, title }] : [];
  }).slice(0, 3);
}

// Die Tagesansicht ist seit 1. 1. 2027 der Standard. `daily: false` in `based.layout.v1` ist keine Wahl: Der alte Standard
// steht in jedem gespeicherten Satz. Gewählt hat, wer „Use classic Home“ nimmt (eigener Merker) oder die Tagesansicht
// früher eingerichtet (`based.daily.*`) und wieder abgeschaltet hat; das zählt einmal, beim ersten Lesen.
const KEY = "based.home.classic";
const listeners = new Set<() => void>();
let session: boolean | undefined;

function readClassic(): boolean {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved !== null) return saved === "true";
    let left = false;
    for (let i = 0; i < localStorage.length; i++) left ||= !!localStorage.key(i)?.startsWith("based.daily.");
    left &&= !currentLayout().daily;
    localStorage.setItem(KEY, String(left));
    return left;
  } catch { return false; }
}
const onStorage = (e: StorageEvent) => { if (e.key === null || e.key === KEY) { session = undefined; listeners.forEach((f) => f()); } };

/** Gilt nur, solange `LayoutOptions.daily` aus ist: an ist immer eine Wahl. */
export const classicHome = {
  get: (): boolean => (session ??= readClassic()),
  subscribe: (notify: () => void) => {
    if (!listeners.size) window.addEventListener("storage", onStorage);
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
      if (!listeners.size) window.removeEventListener("storage", onStorage);
    };
  },
};

export function chooseHome(view: "daily" | "classic"): void {
  session = view === "classic";
  try { localStorage.setItem(KEY, String(session)); } catch { /* Nur für diese Sitzung. */ }
  updateLayout({ daily: !session });
  listeners.forEach((f) => f());
}
