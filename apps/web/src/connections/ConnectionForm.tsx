// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { BasedButton } from "@based/ui/astryx";
import type { ReactNode } from "react";

/** Formular im Dialog: Felder untereinander, Aktionen rechts unten, die primäre zuletzt. */
export function ConnectionForm({ children, submit, busy = false, disabled = false, onSubmit, onCancel, cancel = "Cancel", waits = false }: { children: ReactNode; submit: string; busy?: boolean; /** Wartet auf den Menschen (Anmeldung im Browser): Abbrechen geht auch währenddessen. */ waits?: boolean; disabled?: boolean; onSubmit: () => void; onCancel?: (() => void) | undefined; cancel?: string }) {
  return (
    // noValidate: die Meldung des Browsers („Please enter a URL“) ist ein fremdes Element und stand nur beim ersten
    // Versuch da; Fehler zeigt jedes Formular selbst am Feld.
    <form className="conn-form" noValidate onSubmit={(e) => { e.preventDefault(); if (!busy && !disabled) onSubmit(); }}>
      <div className="conn-fields">{children}</div>
      <div className="conn-form-actions">
        {onCancel ? <BasedButton label={cancel} variant="ghost" onClick={onCancel} disabled={busy && !waits} /> : null}
        <BasedButton type="submit" label={submit} variant="primary" busy={busy} disabled={disabled} />
      </div>
    </form>
  );
}
