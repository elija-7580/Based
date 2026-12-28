// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Anmeldung in zwei Schritten, gleich für jeden Anbieter: Seite des Anbieters öffnen, den dort gezeigten Code
// einfügen. Based sieht dabei nie ein Passwort; Adresse und Code leben nur in diesem Baustein.
import { useEffect, useRef, useState } from "react";
import { BasedButton, BasedField } from "@based/ui/astryx";
import { openExternal } from "../desktop.js";
import { isSignInPage } from "../shell/support.js";

export interface CodeFlow {
  /** Startet die Anmeldung und liefert die Seite des Anbieters; `undefined`, wenn sie schon fertig ist. */
  start(signal: AbortSignal): Promise<string | undefined>;
  /** Reicht den Code aus dem Browser weiter. Ohne `settled` ist die Anmeldung danach fertig. */
  submit(code: string, signal: AbortSignal): Promise<void>;
  /** Wird fertig, sobald die Anmeldung steht (auch ohne Code, z. B. wenn der Browser auf dem Mac zurückkehrt). */
  settled?(signal: AbortSignal): Promise<void>;
  cancel?(): void;
}

/** Ob der Code ankam, ist offen: Die Anmeldung läuft weiter, und der Code bleibt im Feld (Astra, E4-017). */
export class CodeUnclear extends Error {}

export const SIGN_IN_CODE = /^[A-Za-z0-9_\-.~]{8,512}(#[A-Za-z0-9_\-.~]{8,512})?$/;

export function CodeSignIn({ flow, resetKey, intro, site, startLabel, onReady, testID, autoOpen = true }: {
  flow: () => CodeFlow;
  /** Wechselt das Ziel (anderer Server, anderer Anbieter), endet eine laufende Anmeldung. */
  resetKey: string;
  intro: string;
  /** Wo der Code herkommt, z. B. „claude.ai“. */
  site: string;
  startLabel: string;
  onReady: () => void;
  testID?: string;
  /** Aus, wenn der Anbieter den Browser selbst öffnet (Claude Code auf diesem Mac). */
  autoOpen?: boolean;
}) {
  const [url, setUrl] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"starting" | "verifying">();
  const [message, setMessage] = useState("");
  const current = useRef<{ controller: AbortController; flow: CodeFlow } | undefined>(undefined);
  const stop = (text = "") => {
    const running = current.current;
    current.current = undefined;
    if (running) { running.controller.abort(); running.flow.cancel?.(); }
    setBusy(undefined);
    setUrl("");
    setCode("");
    setMessage(text);
  };
  useEffect(() => {
    stop();
    return () => { const r = current.current; current.current = undefined; r?.controller.abort(); r?.flow.cancel?.(); };
  }, [resetKey]);
  const text = (e: unknown) => e instanceof Error && e.message ? e.message : "Sign-in stopped. Check your connection and try again.";
  const open = (href: string) => void openExternal(href).catch(() => setMessage("Could not open the browser. Start again from a device with a browser."));
  async function start() {
    if (current.current) return;
    const running = { controller: new AbortController(), flow: flow() };
    current.current = running;
    const { signal } = running.controller;
    const mine = () => current.current === running && !signal.aborted;
    const done = () => { if (!mine()) return; current.current = undefined; setBusy(undefined); setUrl(""); setCode(""); setMessage(""); onReady(); };
    const fail = (e: unknown) => { if (mine()) stop(text(e)); };
    setBusy("starting");
    setMessage("");
    try {
      const href = await running.flow.start(signal);
      if (!mine()) return;
      if (href === undefined) return done();
      if (!isSignInPage(href)) return fail(undefined);
      setUrl(href);
      setBusy(undefined);
      if (autoOpen) open(href);
      running.flow.settled?.(signal).then(done, fail);
    } catch (e) { fail(e); }
  }
  async function submit() {
    const running = current.current;
    const value = code.trim();
    if (!running || busy || !SIGN_IN_CODE.test(value)) return;
    setBusy("verifying");
    setMessage("");
    try {
      await running.flow.submit(value, running.controller.signal);
      if (current.current !== running) return;
      if (!running.flow.settled) { current.current = undefined; setBusy(undefined); setUrl(""); setCode(""); onReady(); }
    } catch (e) {
      if (current.current !== running) return;
      if (!(e instanceof CodeUnclear)) return stop(text(e));
      setBusy(undefined);
      setMessage(e.message);
    }
  }
  const invalid = code.trim() !== "" && !SIGN_IN_CODE.test(code.trim());
  return <div className="fields" data-testid={testID} data-state={url ? "code" : "start"}>
    <p className="t-desc">{url ? `Sign in at ${site}, then paste the code it shows. Enter your password only there.` : intro}</p>
    {url && <BasedField label={"Code from " + site} value={code} onChange={setCode} autoComplete="off" disabled={busy === "verifying"}
      placeholder="Paste the code" onEnter={() => void submit()} {...(invalid ? { error: "Paste the whole code." } : {})} />}
    <div className="ai-actions">
      {url ? <>
        <BasedButton variant="primary" label="Finish sign-in" busy={busy === "verifying"} disabled={!code.trim() || invalid} onClick={() => void submit()} />
        <BasedButton label={"Open " + site + " again"} disabled={busy === "verifying"} onClick={() => open(url)} />
      </> : <BasedButton variant="primary" label={startLabel} busy={busy === "starting"} onClick={() => void start()} />}
      {(url || busy) && <BasedButton label="Cancel sign-in" variant="ghost" onClick={() => stop()} />}
    </div>
    {message && <p className="t-desc" role="status">{message}</p>}
  </div>;
}
