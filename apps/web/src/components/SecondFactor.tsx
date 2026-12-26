// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Der zweite Schritt einer Anmeldung: das Feld für den Code erscheint erst, wenn der Server danach fragt (er verrät es
// nur nach dem richtigen Passwort). Dieselbe Anfrage geht dann mit Code noch einmal hinaus.
import { BasedField } from "@based/ui/astryx";
import { useRef, useState, type ReactNode } from "react";
import { SecondFactorNeeded } from "../shell/account.js";

export interface SecondFactor {
  needed: boolean;
  /** Mitschicken; `undefined`, solange niemand gefragt hat. */
  value: string | undefined;
  /** Fehlt noch etwas? Für den gesperrten Knopf. */
  missing: boolean;
  /** Fehler der Anfrage in Text; "" heißt: das Feld steht jetzt da, mehr ist nicht zu sagen. */
  explain: (e: unknown, fallback: string) => string;
  reset: () => void;
  /** Was im Feld steht, für die iPhone-App, die es selbst zeichnet. */
  code: string;
  setCode: (code: string) => void;
  field: (o: { disabled: boolean; onEnter?: () => void }) => ReactNode;
}

export function useSecondFactor(): SecondFactor {
  const [needed, setNeeded] = useState(false);
  const [code, setCode] = useState("");
  const asked = useRef(false);
  return {
    needed, value: needed ? code.trim() : undefined, missing: needed && !code.trim(),
    explain: (e, fallback) => {
      if (e instanceof SecondFactorNeeded) {
        const first = !asked.current;
        asked.current = true;
        setNeeded(true);
        setCode("");
        if (first) return "";
      }
      return e instanceof Error && e.message ? e.message : fallback;
    },
    reset: () => { asked.current = false; setNeeded(false); setCode(""); },
    code, setCode,
    field: ({ disabled, onEnter }) => needed ? (
      <BasedField label="Code from your authenticator app" autoComplete="one-time-code" autoFocus value={code} onChange={setCode} disabled={disabled} {...(onEnter ? { onEnter } : {})}
        hint="Six digits. A recovery code works too." />
    ) : null,
  };
}
