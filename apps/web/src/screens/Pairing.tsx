// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BasedButton } from "@based/ui/astryx";
import { pairingInbox, parsePairingLink, type Invitation } from "../shell/pairing.js";
import { redeemPairing } from "../shell/join.js";
import type { SyncConfig } from "../worker/protocol.js";
import "./pairing.css";

export function useInvitation(onLink: (link: Invitation) => void) {
  const incoming = useSyncExternalStore(pairingInbox.subscribe, pairingInbox.get);
  useEffect(() => {
    if (!incoming || incoming !== pairingInbox.get()) return;
    pairingInbox.clear();
    onLink(incoming);
  }, [incoming, onLink]);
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
    const timer = setTimeout(() => controller.abort(new DOMException("Expired", "TimeoutError")), 120000);
    try {
      const device = await redeemPairing(input, setCode, controller.signal);
      controller.signal.throwIfAborted();
      return device;
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error(controller.signal.reason?.name === "TimeoutError" ? "Pairing expired. Create a fresh link." : "Pairing stopped. Create a fresh link to try again.");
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

export const PAIRING_CODE_TEXT = "Enter these six digits on the device that created the link. Keep this screen open until it connects.";
/** Der Link aus Kamera oder Zwischenablage, wenn er einer zum einmaligen Koppeln ist. */
export const readPairingLink = (text: string) => parsePairingLink(text)?.token.startsWith("bdp_") ? text : undefined;

export function PairingCode({ code, cancel }: { code: string; cancel(): void }) {
  return <div className="pairing-code" role="status" data-testid="pairing-code">
    <strong className="t-title">{code}</strong>
    <p className="t-desc">{PAIRING_CODE_TEXT}</p>
    <BasedButton label="Cancel pairing" variant="ghost" type="button" onClick={cancel} />
  </div>;
}

interface Detector {
  detect(image: HTMLVideoElement): Promise<Array<{ rawValue: string }>>;
}
type Scanner = new (opts: { formats: string[] }) => Detector;

/** Decode on-device only. Never request a camera until Scan has been pressed. */
export function ScanPairing({ onLink, disabled }: { onLink(value: string): void; disabled: boolean }) {
  const Detector = (globalThis as typeof globalThis & { BarcodeDetector?: Scanner }).BarcodeDetector;
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const receive = useRef(onLink);
  receive.current = onLink;
  useEffect(() => {
    if (!open || disabled || !Detector || !video.current) return;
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
      setError("Camera unavailable. Paste the pairing link instead.");
    };
    const start = async () => {
      const scanner = new Detector({ formats: ["qr_code"] });
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      if (stopped) return stop();
      element.srcObject = stream;
      await element.play();
      const scan = async () => {
        const codes = await scanner.detect(element);
        if (stopped) return;
        const link = codes.find((entry) => parsePairingLink(entry.rawValue)?.token.startsWith("bdp_"));
        if (link) {
          close();
          receive.current(link.rawValue);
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
  }, [Detector, open, disabled]);
  const paste = async () => {
    setReading(true);
    setError("");
    try {
      const value = await navigator.clipboard.readText();
      if (!readPairingLink(value)) {
        setError("Copy a single-use pairing link from your other device first.");
        return;
      }
      receive.current(value);
    } catch { setError("Paste the link directly into the server address field."); }
    finally { setReading(false); }
  };
  const canScan = !!Detector && !!navigator.mediaDevices?.getUserMedia;
  const canPaste = typeof navigator.clipboard?.readText === "function";
  if (disabled || (!canScan && !canPaste)) return null;
  return <div className="pairing-scan">
    {open ? <video aria-label="Scan the Based pairing code" playsInline muted ref={video} /> : null}
    {canScan ? <BasedButton type="button" disabled={reading} variant="ghost" label={open ? "Close camera" : "Scan QR code"} onClick={() => { setError(""); setOpen(!open); }} /> : null}
    {canPaste && !open ? <BasedButton type="button" variant="ghost" busy={reading} label="Paste pairing link" onClick={() => void paste()} /> : null}
    {error ? <p role="alert" className="t-desc">{error}</p> : null}
  </div>;
}
