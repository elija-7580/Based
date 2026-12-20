// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Local keyboard preferences. Never dispatch a persisted id directly. Only commands
// offered in the current channel and workspace can be bound or executed.
export interface CreatePrefs {
  direct: string;
  slots: string[];
  more: string[];
}

const storageKey = "based.createKeys.v1";
const ids = (commands: readonly { id: string }[]) => new Set(commands.map(c => c.id));

export function defaultBindings(commands: readonly { id: string }[]): CreatePrefs {
  return { direct: "", slots: Array.from({ length: 9 }, (_, i) => commands[i]?.id ?? ""), more: commands.slice(9).map(c => c.id) };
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
    // Older preferences contain just nine slots. Append any newly available actions.
    const more: string[] = [];
    if ("more" in stored && Array.isArray(stored.more)) {
      for (const id of stored.more) if (typeof id === "string" && allowed.delete(id)) more.push(id);
    }
    return { direct, slots, more: [...more, ...allowed] };
  } catch { return initial; }
}

export function moveAction(prefs: CreatePrefs, from: number, to: number): CreatePrefs {
  const order = [...prefs.slots, ...prefs.more];
  const id = order[from];
  if (!id || from === to || to < 0 || to >= order.length) return prefs;
  // Dropping onto an empty digit fills the gap without moving its neighbours.
  if (!order[to]) return bindDigit(prefs, to, id);
  order.splice(from, 1);
  order.splice(to, 0, id);
  return { ...prefs, slots: order.slice(0, 9), more: order.slice(9).filter(Boolean) };
}

export function bindDigit(current: CreatePrefs, index: number, id: string): CreatePrefs {
  const slots = [...current.slots];
  const more = [...current.more];
  const old = slots[index];
  if (old === undefined || id === old) return current;
  const swap = id ? slots.indexOf(id) : -1;
  const extra = more.indexOf(id);
  if (swap >= 0) slots[swap] = old;
  else if (extra >= 0) more.splice(extra, 1, ...(old ? [old] : []));
  else if (old) more.unshift(old);
  slots[index] = id;
  return { ...current, slots, more };
}

export function saveBindings(prefs: CreatePrefs) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(prefs));
    return true;
  } catch { return false; }
}
