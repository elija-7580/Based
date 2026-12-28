// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Der Server verlangt einen zweiten Faktor, und dieses Konto hat noch keinen (28.12.2026): einrichten, während man sich
// anmeldet. Nach dem Passwort kommen QR und Schlüssel, dann einmal die Wiederherstellungs-Codes, danach läuft dieselbe
// Anmeldung mit dem Pass des Servers noch einmal.
import { useRef, useState, type ReactNode } from "react";
import { enrollTwoFactor, TwoFactorSetupNeeded, type TwoFactorSetup as Setup } from "../../shell/account.js";
import { RecoveryCodes, ScanSetup, setupImage } from "./SignInSecurity.js";

export interface TwoFactorSetup {
  /** War das der Fehler, der hierher führt? Dann übernimmt die Einrichtung; sonst `false`. */
  begin: (url: string, e: unknown) => boolean;
  cancel: () => void;
  dialogs: ReactNode;
  /** Für die iPhone-App, die den Schritt selbst zeichnet (mobile/nativeStart.ts). */
  now: { secret: string; code: string; setCode: (code: string) => void; submit: () => void; busy: boolean; error: string; codes: string[] | undefined; finish: () => void } | undefined;
}

/** `retry` wiederholt die Anmeldung; der Pass gehört dorthin, wo sonst der Code steht. */
export function useTwoFactorSetup(retry: (pass: string) => void): TwoFactorSetup {
  const [setup, setSetup] = useState<Setup & { url: string }>();
  const [qr, setQr] = useState<string>();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ recoveryCodes: string[]; pass: string }>();
  // Antworten gehören zu genau einem Ticket: nach „Cancel“ oder einer neuen Anmeldung gelten sie nicht mehr.
  const current = useRef<string>(undefined);
  const cancel = () => { current.current = undefined; setSetup(undefined); setQr(undefined); setCode(""); setBusy(false); setError(""); setDone(undefined); };
  const begin = (url: string, e: unknown) => {
    if (!(e instanceof TwoFactorSetupNeeded)) return false;
    cancel();
    const { ticket, uri } = e.setup;
    current.current = ticket;
    setSetup({ ...e.setup, url });
    void setupImage(uri).then((image) => { if (current.current === ticket) setQr(image); });
    return true;
  };
  const submit = () => {
    if (!setup || busy || done || !code.trim()) return;
    const mine = () => current.current === setup.ticket;
    setBusy(true);
    setError("");
    void enrollTwoFactor(setup.url, setup.ticket, code).then(
      (r) => { if (mine()) setDone(r); },
      (e: unknown) => { if (mine()) { setError(e instanceof Error ? e.message : "Could not turn on two-step sign-in."); setCode(""); } },
    ).finally(() => { if (mine()) setBusy(false); });
  };
  const finish = () => { if (!done) return; cancel(); retry(done.pass); };
  return {
    begin, cancel,
    now: setup && { secret: setup.secret, code, setCode, submit, busy, error, codes: done?.recoveryCodes, finish },
    dialogs: !setup ? null : done ? <RecoveryCodes codes={done.recoveryCodes} twoFactor onClose={finish} />
      : <ScanSetup secret={setup.secret} qr={qr} action="Turn on and sign in" code={code} onCode={setCode} busy={busy} error={error} onClose={cancel} onSubmit={submit}
          subtitle="This workspace requires two-step sign-in. Use the app you already have, for example Apple Passwords, Google Authenticator or 1Password. Then enter the six digits it shows." />,
  };
}
