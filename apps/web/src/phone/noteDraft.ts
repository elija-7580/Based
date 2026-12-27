// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die angefangene Notiz am Handy. Im Browser gehört sie dem Tab. In der iPhone-App endet der Tab mit der App; dort liegt
// sie deshalb auch auf dem Gerät, samt Foto oder Datei, je Kennung des Geräts: Ein neu angelegter Workspace sieht nichts
// vom alten. Sie wird nie synchronisiert und gilt nicht für Gäste.
import { composerDraft } from "../shell/composerDraft.js";
import { isGuest } from "../shell/guest.js";
import { indexedDBKV } from "../shell/secrets.js";
import { deviceNode } from "../shell/storage.js";

const key = () => (isGuest() ? undefined : deviceNode.get());
const TEXT = "based:unsent-note";

export function noteDraft(lasting: boolean) {
  const tab = composerDraft("phone-inbox", { tabOnly: true });
  const device = (next?: string): string => {
    const own = lasting && key(), at = `${TEXT}:${own}`;
    if (!own) return "";
    try {
      if (next) localStorage.setItem(at, next);
      else if (next === "") localStorage.removeItem(at);
      return localStorage.getItem(at) ?? "";
    } catch { return ""; }
  };
  return {
    read: () => tab.read() || device(),
    /** `false`: Auf dem Gerät liegt noch der Stand davor (kein Platz mehr). Endet die App jetzt, fehlt, was danach kam. */
    write(text: string): boolean { tab.write(text); return !lasting || !key() || device(text) === text; },
    acknowledge(sent: string) { tab.acknowledge(sent); if (device() === sent) device(""); },
  };
}

const files = indexedDBKV("based-phone-file-v1");
/** `mark`: dieselbe Marke wie am Entwurf. So bekommt eine andere Notiz die Datei nicht. Ältere Einträge haben keine. */
interface Slot { bytes: ArrayBuffer; name: string; type: string; mark?: string }
// Nacheinander: Ein Löschen darf die Datei nicht überholen, die davor noch geschrieben wird. Für wen es gilt, steht schon beim
// Einreihen fest: Wechselt bis dahin die Kennung des Geräts, trifft es nicht die Datei des neuen Workspace.
let last: Promise<unknown> = Promise.resolve();
const next = <T>(run: () => Promise<T>): Promise<T> => { const done = last.then(run, run); last = done.catch(() => undefined); return done; };

/** `false`: Die Datei liegt nur im Arbeitsspeicher. */
export const keepFile = (file: File, mark?: string, device = key()): Promise<boolean> => next(async () => {
  if (!device) return false;
  try { await files.set(device, { bytes: await file.arrayBuffer(), name: file.name, type: file.type, ...(mark ? { mark } : {}) } satisfies Slot); return true; } catch { return false; }
});
export const keptFile = (device = key()): Promise<{ file: File; mark: string | undefined } | undefined> => next(async () => {
  const slot = device ? await files.get(device).catch(() => undefined) as Slot | undefined : undefined;
  return slot?.bytes ? { file: new File([slot.bytes], slot.name, { type: slot.type }), mark: slot.mark } : undefined;
});
export const dropFile = (device = key()): Promise<void> => next(async () => { if (device) await files.delete(device).catch(() => undefined); });
