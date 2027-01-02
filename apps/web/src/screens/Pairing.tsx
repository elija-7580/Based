// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BasedButton } from "@based/ui/astryx";
import { pairingInbox, parsePairingLink, type Invitation } from "../shell/pairing.js";
import { redeemPairing } from "../shell/join.js";
import { thisDeviceName } from "../shell/account.js";
import { isMobileShell, isTauri } from "../desktop.js";
import { qrReader } from "../shell/qrScan.js";
import type { SyncConfig } from "../worker/protocol.js";
import "./pairing.css";

/** `busy`: Ein Versuch läuft noch. Die Einladung wartet dann im Eingang, statt verloren zu gehen (Astra, 27.12.2026, E14-023). */
export function useInvitation(onLink: (link: Invitation) => void, busy: boolean) {
  const incoming = useSyncExternalStore(pairingInbox.subscribe, pairingInbox.get);
  useEffect(() => {
    if (busy || !incoming || incoming !== pairingInbox.get()) return;
    pairingInbox.clear();
    onLink(incoming);
  }, [incoming, onLink, busy]);
}

/** No claim survives a screen change. A ticket can never turn into an unrelated server login. */
export function usePairing() {
  const [code, setCode] = useState("");
  const current = useRef<AbortController | undefined>(undefined);
  const cancel = () => current.current?.abort();
  useEffect(() => cancel, []);
  const redeem = async (input: SyncConfig) => {
    cancel();
    const controller = new AbortController();
    current.current = controller;
    setCode(""); // nie die Zahl eines früheren Versuchs zeigen
    const timer = setTimeout(() => controller.abort(new DOMException("Expired", "TimeoutError")), 120000);
    try {
      const device = await redeemPairing(input, setCode, controller.signal, undefined, thisDeviceName(undefined, isTauri() || isMobileShell()));
      controller.signal.throwIfAborted();
      return device;
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error(controller.signal.reason?.name === "TimeoutError" ? "Pairing expired. Get a new code on your other device." : "Pairing stopped. Get a new code on your other device to try again.");
      }
      throw error;
    } finally {
      clearTimeout(timer);
      if (current.current === controller) {
        current.current = undefined;
        setCode("");
      }
    }
  };
  return { code, cancel, redeem };
}

export const PAIRING_CODE_TEXT = "Choose this number on your other device. Keep this screen open until it connects.";
/** Der Link aus Kamera oder Zwischenablage, wenn er einer zum einmaligen Koppeln ist. */
export const readPairingLink = (text: string) => parsePairingLink(text)?.token.startsWith("bdp_") ? text : undefined;

/** Nicht jeder Browser lässt die Zwischenablage lesen: Dort gibt es keinen Knopf „Paste pairing link“. */
export const canPasteLink = () => typeof navigator.clipboard?.readText === "function";

export function PairingCode({ code, cancel }: { code: string; cancel(): void }) {
  return <div className="pairing-code" role="status" data-testid="pairing-code">
    <strong className="t-title">{code}</strong>
    <p className="t-desc">{PAIRING_CODE_TEXT}</p>
    <BasedButton label="Cancel pairing" variant="ghost" type="button" onClick={cancel} />
  </div>;
}

/** Decode on-device only (shell/qrScan.ts). Never request a camera until Scan has been pressed. */
export function ScanPairing({ onLink, disabled, form }: { onLink(value: string): void; disabled: boolean; /** Was im Formular steht: Hat es sich geändert, während der Browser fragte, gilt das Getippte (E14-024). */ form: string }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const receive = useRef(onLink);
  receive.current = onLink;
  const typed = useRef(form);
  typed.current = form;
  useEffect(() => {
    if (!open || disabled || !video.current) return;
    const element = video.current;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const stop = () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      element.srcObject = null;
    };
    const close = () => { stop(); setOpen(false); };
    const unavailable = () => {
      if (stopped) return;
      close();
      setError("Camera unavailable. Allow it for Based, or type the address and code shown on your other device.");
    };
    const start = async () => {
      const read = await qrReader();
      if (stopped) return;
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      if (stopped) return stop();
      element.srcObject = stream;
      await element.play();
      const scan = async () => {
        const codes = await read(element);
        if (stopped) return;
        const link = codes.find((text) => parsePairingLink(text)?.token.startsWith("bdp_"));
        if (link) {
          close();
          receive.current(link);
          return;
        }
        timer = setTimeout(() => void scan().catch(unavailable), 250);
      };
      await scan();
    };
    const hidden = () => { if (document.hidden) close(); };
    document.addEventListener("visibilitychange", hidden);
    void start().catch(unavailable);
    return () => { stop(); document.removeEventListener("visibilitychange", hidden); };
  }, [open, disabled]);
  // The camera starts only after a press on Scan, so it must not come back by itself when a failed attempt ends.
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  const paste = async () => {
    const before = form;
    setReading(true);
    setError("");
    try {
      const value = await navigator.clipboard.readText();
      if (!readPairingLink(value)) {
        setError("Copy a single-use pairing link from your other device first.");
        return;
      }
      if (typed.current !== before) return setError("The link wasn’t pasted because you typed something meanwhile. Paste it again to use it.");
      receive.current(value);
    } catch { setError("Paste the link into the address field."); }
    finally { setReading(false); }
  };
  // The Mac app has no camera permission text; asking anyway would end the app. A computer types the short code instead.
  const canScan = !isTauri() && !!navigator.mediaDevices?.getUserMedia;
  const canPaste = canPasteLink();
  if (disabled || (!canScan && !canPaste)) return null;
  return <div className="pairing-scan">
    {open ? <video aria-label="Scan the Based pairing code" playsInline muted ref={video} /> : null}
    {canScan ? <BasedButton type="button" disabled={reading} variant={open ? "ghost" : "secondary"} label={open ? "Close camera" : "Scan QR code"} onClick={() => { setError(""); setOpen(!open); }} /> : null}
    {canPaste && !open ? <BasedButton type="button" variant="ghost" busy={reading} label="Paste pairing link" onClick={() => void paste()} /> : null}
    {error ? <p role="alert" className="t-desc">{error}</p> : null}
  </div>;
}
