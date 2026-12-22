// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Nach einem gescheiterten Schreiben (Platte voll, Datei kurz gesperrt) ist der Store schreibgeschützt, damit Speicher
// und Datei gleich bleiben. Hier endet der Schutz von selbst: es wird in Abständen geprüft, ob die Datei wieder
// Schreiben annimmt. App (Worker) und Server benutzen dieselbe Regel (docs/architecture/README.md, „Speichern“).
import type { WorkspaceStore } from "@based/core";

/** Pausen zwischen den Prüfungen in ms; die letzte gilt weiter. */
const PAUSES = [1_000, 2_000, 5_000, 15_000, 30_000] as const;
/** Scheitert es so bald nach einer Erholung erneut, geht es mit den längeren Pausen weiter. */
const STABLE_MS = 60_000;
// Eine beschädigte Datei wird nicht weiter beschrieben: das heilt kein Warten.
const BROKEN = /malformed|not a database|corrupt/i;

export interface WriteRecovery {
  /** Sofort prüfen, z. B. vor einer Anfrage. `true`: beschreibbar. */
  check(): boolean;
  stop(): void;
}

export function recoverWrites(store: WorkspaceStore, onChange?: (readOnly: boolean) => void): WriteRecovery {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let step = 0;
  let recoveredAt = -Infinity;
  const clear = () => { if (timer) clearTimeout(timer); timer = undefined; };
  const broken = () => BROKEN.test(store.writeFailure?.message ?? "");
  const plan = () => {
    clear();
    if (broken()) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (!store.retryWrites()) plan();
    }, PAUSES[Math.min(step++, PAUSES.length - 1)]);
    // Node: die Prüfung hält den Prozess nicht am Leben.
    (timer as { unref?: () => void }).unref?.();
  };
  const changed = () => {
    if (store.isReadOnly) {
      if (Date.now() - recoveredAt > STABLE_MS) step = 0;
      plan();
    } else {
      recoveredAt = Date.now();
      clear();
    }
    onChange?.(store.isReadOnly);
  };
  store.onWriteFailureChanged = changed;
  if (store.isReadOnly) plan();
  return {
    check: () => !store.isReadOnly || (!broken() && store.retryWrites()),
    stop: () => { clear(); if (store.onWriteFailureChanged === changed) store.onWriteFailureChanged = undefined; },
  };
}
