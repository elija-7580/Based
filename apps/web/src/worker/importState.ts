// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Stand eines Hintergrundimports auf diesem Gerät, je Workspace. Die erste Fassung legte ihn für alle Workspaces unter
// demselben Schlüssel ab. Wem so ein Stand gehört, steht nicht darin: übernommen wird er nur, wenn es auf diesem Gerät nie
// einen zweiten Workspace gab. Sonst bleibt er unbenutzt, denn seine Seiten und Zeitmarken gälten womöglich für fremde Daten.
import { activeSlot, slots, workspaceKey, type Slot } from "../shell/localWorkspace.js";

/** Lokale Ablage (localStorage). */
export interface ImportStateStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const importStorage = (): ImportStateStorage | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export class ImportStateSlot {
  readonly key: string;
  constructor(private readonly storage: () => ImportStateStorage | undefined, name: string, private readonly oldKey: string, private readonly slot: Slot = activeSlot) {
    this.key = workspaceKey(name, slot);
  }

  read(): string | undefined {
    try {
      const kv = this.storage();
      return kv ? kv.getItem(this.key) ?? this.adopt(kv) : undefined;
    } catch { return undefined; }
  }

  /** `false`: nicht abgelegt (Speicher voll oder gesperrt), nach einem Neustart fehlt der Stand. */
  write(value: string): boolean {
    try {
      const kv = this.storage();
      kv?.setItem(this.key, value);
      return kv !== undefined;
    } catch { return false; }
  }

  clear() {
    try {
      const kv = this.storage();
      kv?.removeItem(this.key);
      if (kv && this.ownsOld(kv)) kv.removeItem(this.oldKey);
    } catch { /* nichts zu tun */ }
  }

  /** Es gibt einen Stand aus der ersten Fassung, der sich keinem Workspace zuordnen lässt. */
  get unclaimed(): boolean {
    try {
      const kv = this.storage();
      return kv !== undefined && this.read() === undefined && kv.getItem(this.oldKey) !== null;
    } catch { return false; }
  }

  /** Jeder geöffnete Workspace hinterlegt seine Gerätekennung: daran ist ein zweiter zu erkennen. */
  private ownsOld(kv: ImportStateStorage) {
    return this.slot === 1 && !slots.some((s) => s !== 1 && kv.getItem(workspaceKey("based.device", s)) !== null);
  }

  private adopt(kv: ImportStateStorage): string | undefined {
    if (!this.ownsOld(kv)) return undefined;
    const old = kv.getItem(this.oldKey);
    if (old === null) return undefined;
    // Jetzt zuordnen: später kann ein zweiter Workspace dazukommen. Passt er nicht doppelt hinein, bleibt es beim alten Ort.
    try { kv.setItem(this.key, old); kv.removeItem(this.oldKey); } catch { /* siehe oben */ }
    return old;
  }
}
