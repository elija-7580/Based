// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// #978: Der eine Weg, auf dem ein Knopf das Fenster neu lädt. Erst die offenen Entwürfe, dann warten, bis alles
// geschrieben ist, und zuletzt fragen, wenn trotzdem etwas verloren ginge. Die Fragen stellt Based selbst: In der Mac-App
// gibt es kein `beforeunload`. Direkt laden nur Stellen neu, an denen nichts offen sein kann (Based ist nicht gestartet,
// GuestRevoked), ein geänderter Gastzugang (main.tsx bietet den Text vorher an) und chunkReload, das mit derselben Prüfung
// (`wouldLose`) nur lädt, wenn nichts verloren geht.
import { inTime } from "./draftGuard.js";
import { askThree, askUser } from "./prompts.js";

/** So lange gilt die Freigabe, wenn das Fenster nach dem Versuch einfach offen bleibt. */
const LEAVE_MS = 5_000;
/** Eine Eingabe heißt: Die Seite steht noch. */
const USED = ["pointerdown", "keydown"] as const;

export interface ReloadGuard {
  /** Offene Entwürfe in allen Tabs klären; `false`: bleiben. */
  confirm(): Promise<boolean>;
  flush(): Promise<unknown>;
  /** Der Inhalt steht nur in diesem Fenster, das Gerät hat keine Kopie. */
  onlyHere(): boolean;
  unsaved(): boolean;
}

export interface ReloadOptions {
  /** Öffnet den Export; die Rückfrage bietet ihn dann an. */
  onExport?: () => void;
  /** Letzter Blick direkt vor dem Neuladen; `false`: doch nicht. */
  ready?: () => boolean;
  reload?: () => void;
}

let guard: ReloadGuard | undefined;
let busy = false, leaving = false;
export function installSafeReload(next: ReloadGuard): void { guard = next; }

/** Entschieden: In diesem einen Versuch fragt `beforeunload` nicht noch einmal. Nur dafür, nie für das Urteil, ob etwas offen ist. */
export const isLeaving = (): boolean => leaving;

/**
 * Das Fenster verlassen, ohne noch einmal zu fragen. Das gilt für genau einen Versuch: Hält ihn ein anderer auf (eine
 * laufende Sprachnotiz), scheitert `go`, geschieht nichts oder arbeitet hier jemand weiter, warnt das Fenster wieder wie vorher.
 */
export function leaveNow(go: () => void): void {
  const end = () => {
    leaving = false;
    clearTimeout(timer);
    globalThis.removeEventListener?.("beforeunload", end);
    for (const type of USED) globalThis.removeEventListener?.(type, end, true);
  };
  const timer = setTimeout(end, LEAVE_MS);
  leaving = true;
  // Zuletzt angemeldet, also erst nach allen anderen dran.
  globalThis.addEventListener?.("beforeunload", end);
  for (const type of USED) globalThis.addEventListener?.(type, end, true);
  try { go(); } catch (error) { end(); throw error; }
}

export async function safeReload({ onExport, ready, reload = () => location.reload() }: ReloadOptions = {}): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    if (guard && !await cleared(guard, onExport) || ready?.() === false) return;
    leaveNow(reload);
  } finally { busy = false; }
}

/** Schreiben, was noch unterwegs ist, dann nachsehen. Was scheitert oder nicht fertig wird, kann beim Neuladen verloren gehen. */
async function atRisk(g: ReloadGuard): Promise<"window" | "unsaved" | undefined> {
  const written = await inTime(g.flush().then(() => true, () => false));
  return g.onlyHere() ? "window" : !written || g.unsaved() ? "unsaved" : undefined;
}

/** Ginge beim Neuladen etwas verloren? Ohne Frage, für das Neuladen von selbst (chunkReload.ts). */
export const wouldLose = async (): Promise<boolean> => !!guard && !!await atRisk(guard);

async function cleared(g: ReloadGuard, onExport?: () => void): Promise<boolean> {
  if (!await g.confirm()) return false;
  const risk = await atRisk(g);
  if (!risk) return true;
  const title = "Reload without saving?", okLabel = "Reload anyway", cancelLabel = "Cancel";
  if (risk === "unsaved") return askUser("Some changes aren’t saved yet. Reloading can lose them.", { title, okLabel });
  const text = "Your changes are only in this window. Reloading deletes them.";
  if (!onExport) return askUser(text, { title, okLabel });
  const answer = await askThree(text, { title, okLabel: "Export…", altLabel: okLabel, cancelLabel });
  if (answer === "ok") onExport();
  return answer === "alt";
}
