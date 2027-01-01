// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// The shared SQLite pool reserves 14 files. Three sets of database, history, YDocs
// and backup leave room for journals. These local slots never grant server access.
export const slots = [1, 2, 3] as const;
export type Slot = typeof slots[number];

export function selectedSlot(search: string): Slot {
  const params = new URLSearchParams(search);
  const value = params.get("workspace");
  return slots.find(id => String(id) === value) ?? 1;
}

// Fixed for the document's lifetime, including pagehide and pending writes.
export const activeSlot = selectedSlot(globalThis.location?.search ?? "");
export function workspaceKey(key: string, slot = activeSlot): string {
  // Prefix, never append: draft and recovery code enumerates keys by prefix.
  return slot === 1 ? key : "w" + slot + "-" + key;
}

export function workspaceAddress(path: string, slot: Slot = activeSlot): string {
  return path + (slot === 1 ? "" : "?workspace=" + slot);
}

interface SwitchGuard {
  confirm(): Promise<boolean>;
  flush(): Promise<unknown>;
  blocked(): boolean;
  otherTabs(): Promise<boolean>;
  notice(message: string): void;
  open(slot: Slot): void;
}

export let switchWorkspace: ((slot: Slot) => Promise<void>) | undefined;
export function installWorkspaceSwitch(guard: SwitchGuard) {
  let busy = false;
  switchWorkspace = async (slot) => {
    if (busy || slot === activeSlot) return;
    busy = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (!await guard.confirm()) return;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Workspace switch timed out")), 10_000);
      });
      // The pool is exclusive even when two workers ask for different filenames.
      await Promise.race([guard.flush(), timeout]);
      if (await Promise.race([guard.otherTabs(), timeout])) {
        guard.notice("Close the other Based tabs before switching workspaces.");
      } else if (guard.blocked()) {
        guard.notice("Save your changes on this device before switching workspaces.");
      } else {
        guard.open(slot);
      }
    } catch {
      guard.notice("Couldn’t switch workspaces. Try again after saving your changes.");
    } finally {
      clearTimeout(timer);
      busy = false;
    }
  };
}

export function workspaceFiles(slot: Slot) {
  const name = (key: string) => workspaceKey(key, slot);
  return {
    database: name("based.sqlite"), history: name("history.sqlite"), ydocs: name("ydocs.sqlite"),
    assets: name("assets"), imports: name("based-assets"), channel: name("based-store"),
  };
}
