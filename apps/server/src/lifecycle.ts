// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Ende des Server-Prozesses: geordnet, mit Zeitgrenze, und nie stumm.
import type { Logger } from "./log.js";

/** Docker schickt nach 10 s SIGKILL. Vorher selbst enden, damit das Log sagt, woran es lag. */
export const STOP_LIMIT_MS = 8_000;
/** In der Mac-App drängt niemand, und die Sicherung beim Beenden darf bei großen Workspaces dauern. */
export const LOCAL_STOP_LIMIT_MS = 60_000;

export interface LifecycleOptions {
  log: Logger;
  close: () => Promise<unknown>;
  exit?: (code: number) => void;
  limitMs?: number;
}

/** Wo ein Fehler entstand, ohne seine Meldung: sie kann Inhalte des Nutzers enthalten. */
export function errorPlace(e: unknown): { error: string; code?: string; at?: string } {
  if (!(e instanceof Error)) return { error: typeof e };
  const at = e.stack?.split("\n").find((l) => /^\s+at /.test(l))?.trim().replace(/^at /, "").replace(/(?:file:\/\/)?\/[^\s)]*\/((?:apps|packages|node_modules)\/)/, "$1");
  const code = (e as NodeJS.ErrnoException).code;
  return { error: e.name, ...(code ? { code } : {}), ...(at ? { at } : {}) };
}

export function lifecycle(o: LifecycleOptions) {
  const exit = o.exit ?? ((code: number) => process.exit(code));
  let stopping = false;
  const stop = (reason: string, code = 0) => {
    if (stopping) return;
    stopping = true;
    o.log.info("stopping", { signal: reason });
    const limit = setTimeout(() => {
      o.log.error("stopping took too long, exiting now", { ms: o.limitMs ?? STOP_LIMIT_MS });
      exit(1);
    }, o.limitMs ?? STOP_LIMIT_MS);
    void Promise.resolve().then(o.close).then(
      () => { clearTimeout(limit); exit(code); },
      (e: unknown) => { clearTimeout(limit); o.log.error("stopping failed", { ...errorPlace(e) }); exit(1); },
    );
  };
  return {
    stop,
    /** Vergessenes Promise: betrifft eine Aufgabe, nicht den Server. Festhalten und weiterlaufen. */
    rejected: (e: unknown) => o.log.error("unhandled rejection", { ...errorPlace(e) }),
    /** Unbekannter Zustand: geordnet beenden, Docker bzw. die App startet neu. */
    crashed: (e: unknown) => { if (stopping) return; o.log.error("uncaught exception", { ...errorPlace(e) }); stop("uncaught exception", 1); },
  };
}
