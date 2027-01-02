// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// #978: Der eine Weg, auf dem ein Knopf das Fenster neu lädt. Erst die offenen Entwürfe, dann warten, bis alles
// geschrieben ist, und zuletzt fragen, wenn trotzdem etwas verloren ginge. Die Fragen stellt Based selbst: In der Mac-App
// gibt es kein `beforeunload`. Direkt laden nur Stellen neu, an denen nichts offen sein kann (Based ist nicht gestartet,
// GuestRevoked), ein geänderter Gastzugang (main.tsx bietet den Text vorher an) und chunkReload, das nur lädt, wenn nichts offen ist.
import { askThree, askUser } from "./prompts.js";

/** So lange wartet das Neuladen auf den Speicher. Hängt er, entscheidet danach der Nutzer. */
const LIMIT_MS = 10_000;

export interface ReloadGuard {
  /** Offene Entwürfe in allen Tabs klären; `false`: bleiben. */
  confirm(): Promise<boolean>;
  flush(): Promise<unknown>;
  /** Der Inhalt steht nur in diesem Fenster, das Gerät hat keine Kopie. */
  onlyHere(): boolean;
  unsaved(): boolean;
  /** Entschieden: `beforeunload` fragt nicht noch einmal. */
  leave(): void;
}

export interface ReloadOptions {
  /** Öffnet den Export; die Rückfrage bietet ihn dann an. */
  onExport?: () => void;
  /** Letzter Blick direkt vor dem Neuladen; `false`: doch nicht. */
  ready?: () => boolean;
  reload?: () => void;
}

let guard: ReloadGuard | undefined;
let busy = false;
export function installSafeReload(next: ReloadGuard): void { guard = next; }

export async function safeReload({ onExport, ready, reload = () => location.reload() }: ReloadOptions = {}): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    if (guard && !await cleared(guard, onExport) || ready?.() === false) return;
    guard?.leave();
    reload();
  } finally { busy = false; }
}

async function cleared(g: ReloadGuard, onExport?: () => void): Promise<boolean> {
  if (!await g.confirm()) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Ein gescheitertes Schreiben zeigt sich gleich an `unsaved`.
  await Promise.race([g.flush().catch(() => undefined), new Promise((done) => { timer = setTimeout(done, LIMIT_MS); })]);
  clearTimeout(timer);
  const only = g.onlyHere();
  if (!only && !g.unsaved()) return true;
  const title = "Reload without saving?", okLabel = "Reload anyway", cancelLabel = "Cancel";
  if (!only) return askUser("Some changes aren’t saved yet. Reloading can lose them.", { title, okLabel });
  const text = "Your changes are only in this window. Reloading deletes them.";
  if (!onExport) return askUser(text, { title, okLabel });
  const answer = await askThree(text, { title, okLabel: "Export…", altLabel: okLabel, cancelLabel });
  if (answer === "ok") onExport();
  return answer === "alt";
}
