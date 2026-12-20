// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Local keyboard preferences. Never dispatch a persisted id directly. Only commands
// offered in the current channel and workspace can be bound or executed.
export interface CreatePrefs {
  direct: string;
  slots: string[];
}

const storageKey = "based.createKeys.v1";
const ids = (commands: readonly { id: string }[]) => new Set(commands.map(c => c.id));

export function defaultBindings(commands: readonly { id: string }[]): CreatePrefs {
  return { direct: "", slots: Array.from({ length: 9 }, (_, i) => commands[i]?.id ?? "") };
}

export function readBindings(commands: readonly { id: string }[]): CreatePrefs {
  const initial = defaultBindings(commands);
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (!stored || typeof stored !== "object" || !("slots" in stored) || !Array.isArray(stored.slots) || stored.slots.length !== 9) return initial;
    const allowed = ids(commands);
    const direct = "direct" in stored && typeof stored.direct === "string" && allowed.has(stored.direct) ? stored.direct : "";
    // Do not silently remap a digit to a different action if AI or another feature is off.
    const slots = stored.slots.map(id => typeof id === "string" && allowed.delete(id) ? id : "");
    return { direct, slots };
  } catch { return initial; }
}

export function bindDigit(current: CreatePrefs, index: number, id: string): CreatePrefs {
  const slots = [...current.slots];
  const swap = id ? slots.indexOf(id) : -1;
  if (swap >= 0) slots[swap] = slots[index] ?? "";
  slots[index] = id;
  return { ...current, slots };
}

export function saveBindings(prefs: CreatePrefs) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(prefs));
    return true;
  } catch { return false; }
}
