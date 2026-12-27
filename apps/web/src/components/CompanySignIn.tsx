// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Anmelden über die Firma (24.12.2026): Knopf und Wartezustand, gleich auf dem Startbildschirm, in Settings und beim
// Verbinden eines Kontos. Der Ablauf steht in shell/companySignIn.ts.
import { BasedButton, BasedField } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState } from "react";
import { companyLabel, finishCompanySignIn, reserveCompanyWindow, showCompanyPage, waitForCompanyCode, type CompanyFlow } from "../shell/companySignIn.js";
import { askableAddress } from "../shell/join.js";
import type { SyncConfig } from "../worker/protocol.js";

/** Bietet der Server unter dieser Adresse einen Firmen-Login an? Fragt erst, wenn die Adresse steht. */
export function useCompanyLabel(url: string, active: boolean): string | undefined {
  const [found, setFound] = useState<{ url: string; label: string }>();
  useEffect(() => {
    if (!active || !askableAddress(url)) return;
    let live = true;
    const timer = setTimeout(() => void companyLabel(url).then((label) => { if (live) setFound(label ? { url, label } : undefined); }), 400);
    return () => { live = false; clearTimeout(timer); };
  }, [url, active]);
  return active && found?.url === url ? found.label : undefined;
}

export interface CompanySignIn {
  /** Läuft gerade eine Anmeldung im Browser? */
  waiting: boolean;
  busy: boolean;
  error: string;
  /** Direkt aus dem Klick aufrufen. `begin` fragt den Server nach der Adresse des Anbieters. */
  start: (serverURL: string, begin: () => Promise<CompanyFlow>, onError?: (e: unknown) => void) => void;
  cancel: () => void;
  /** Dasselbe wie `panel`, für die iPhone-App: der Satz und, wenn der Code abzutippen ist, das Feld dazu. */
  code: { text: string; field?: { label: string; value: string; placeholder: string; set: (code: string) => void }; send: () => void } | undefined;
  /** Der Rückweg: von selbst oder mit dem Code aus dem Browser. */
  panel: () => React.ReactNode;
}

/** `onDone` bekommt das angemeldete Gerät, oder `undefined`, wenn ein Konto verbunden wurde. */
export function useCompanySignIn(onDone: (device: SyncConfig | undefined) => void | Promise<void>): CompanySignIn {
  const [current, setCurrent] = useState<CompanyFlow & { server: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const abort = useRef<AbortController>(undefined);
  /** Zählt Versuche: was nach „Cancel“, einem neuen Versuch oder dem Schließen noch ankommt, meldet niemanden mehr an. */
  const attempt = useRef(0);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => () => { ++attempt.current; abort.current?.abort(); }, []);

  const finish = useCallback(async (flow: CompanyFlow & { server: string }, given: string) => {
    const mine = attempt.current;
    setBusy(true);
    setError("");
    try {
      const device = await finishCompanySignIn(flow.server, flow.ticket, given);
      if (mine !== attempt.current) return;
      abort.current?.abort();
      setCurrent(undefined);
      await done.current(device);
    } catch (e) {
      if (mine !== attempt.current) return;
      setError(e instanceof Error ? e.message : "Could not finish the company sign-in.");
      // Im Web kam der Code von selbst: ein zweiter Versuch beginnt vorn.
      if (flow.returns) setCurrent(undefined);
    } finally { if (mine === attempt.current) setBusy(false); }
  }, []);

  const start: CompanySignIn["start"] = (server, begin, onError) => {
    if (busy) return;
    setError("");
    setCode("");
    let popup: Window | undefined;
    try { popup = reserveCompanyWindow(); } catch (e) { return setError((e as Error).message); }
    setBusy(true);
    const mine = ++attempt.current;
    void (async () => {
      try {
        const flow = { ...await begin(), server };
        if (mine !== attempt.current) return popup?.close();
        abort.current?.abort();
        const stop = new AbortController();
        abort.current = stop;
        if (flow.returns) {
          void waitForCompanyCode(flow.state, stop.signal).then((given) => finish(flow, given), (e: unknown) => {
            if (stop.signal.aborted) return;
            setError(e instanceof Error ? e.message : "The sign-in was cancelled.");
            setCurrent(undefined);
          });
        }
        await showCompanyPage(flow, popup);
        if (mine === attempt.current) setCurrent(flow);
      } catch (e) {
        popup?.close();
        if (mine !== attempt.current) return;
        if (onError) onError(e); else setError(e instanceof Error ? e.message : "Could not start the company sign-in.");
      } finally { if (mine === attempt.current) setBusy(false); }
    })();
  };
  const cancel = () => { attempt.current++; setBusy(false); abort.current?.abort(); setCurrent(undefined); setCode(""); setError(""); };
  const send = () => { if (current && code.trim() && !busy) void finish(current, code); };

  const text = current?.returns ? "Finish signing in in the other window. Based continues here on its own." : "Finish signing in in your browser. It then shows a code. Type it in here.";
  const label = "Code from the browser", placeholder = "xxxx-xxxx";

  return {
    waiting: !!current, busy, error, start, cancel,
    code: current && { text, send, ...(current.returns ? {} : { field: { label, placeholder, value: code, set: setCode } }) },
    panel: () => !current ? null : current.returns ? <p className="t-desc" role="status" data-testid="company-waiting">{text}</p> : <>
      <p className="t-desc" role="status" data-testid="company-waiting">{text}</p>
      <BasedField label={label} autoComplete="off" autoFocus value={code} onChange={setCode} disabled={busy} placeholder={placeholder} onEnter={send} />
      <BasedButton label="Continue" type="button" variant="primary" busy={busy} disabled={!code.trim()} onClick={send} />
    </>,
  };
}
