// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { BasedButton } from "@based/ui/astryx";
import type { ReactNode } from "react";
import { routeToHash } from "../shell/router.js";

export const openSync = () => { window.location.hash = routeToHash({ name: "settings", page: "sync" }); };

/** Statt eines Formulars, das ohne Based-Server nichts kann: was fehlt und der Weg dorthin. */
export function NeedsServer({ children, onCancel }: { children: ReactNode; onCancel(): void }) {
  return <div className="conn-form">
    <p className="t-desc">{children}</p>
    <div className="conn-form-actions">
      <BasedButton label="Cancel" variant="ghost" onClick={onCancel} />
      <BasedButton label="Open Sync & server" variant="primary" onClick={openSync} />
    </div>
  </div>;
}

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
