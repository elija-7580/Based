// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Name und Zeichen der eigenen Apps für Stellen, die nur die Adresse kennen (Tab-Leiste, Pfad im Kopf). Der Stand
// kommt mit der Gliederung der Leiste (App.tsx) und wird hier nur weitergereicht.
import { ICON_NAMES, type IconName } from "../icons.js";

export interface AppLook { id: string; name: string; icon: string }

let looks: readonly AppLook[] = [];
const listeners = new Set<() => void>();
const same = (a: readonly AppLook[], b: readonly AppLook[]) => a.length === b.length && a.every((x, i) => x.id === b[i]!.id && x.name === b[i]!.name && x.icon === b[i]!.icon);

export const appLooks = {
  get: () => looks,
  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  set(next: readonly AppLook[]) {
    if (same(looks, next)) return;
    looks = next;
    listeners.forEach((l) => l());
  },
};
export const appLook = (id: string) => looks.find((a) => a.id === id);

/** Zeichen einer App; ein Name aus einer neueren Version zeigt das allgemeine. */
export const appIcon = (name: string | undefined): IconName => (name && ICON_NAMES.has(name) ? (name as IconName) : "apps");
