// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Neues Gerät verbinden (BSD-315, neu 26.12.2026): ein Klick zeigt den QR-Code, das neue Gerät scannt ihn und nennt
// eine Zahl, die man hier antippt. Ohne Kamera: Adresse und kurzer Code zum Tippen. Der Code gilt zwei Minuten und
// einmal; nie steht ein dauerhaftes Token darin (apps/server/src/pairing.ts).
import { useEffect, useMemo, useRef, useState } from "react";
import { BasedButton, BasedField, BasedSwitcher } from "@based/ui/astryx";
import { Row } from "../screens/settings/parts.js";
import { copyText } from "../shell/copyText.js";
import { pairingLink, webPairingLink } from "../shell/pairing.js";
import { qrDataURL } from "../shell/qr.js";
import type { SyncConfig } from "../worker/protocol.js";
import "../screens/pairing.css";

export type Access = () => Promise<SyncConfig | undefined>;
const LIFETIME = 120;
/** So lange fragt die App nach dem Ablauf noch nach, was aus einem bestätigten Gerät wurde. */
const GRACE_MS = 15_000;
/** So oft kommt von selbst ein neuer Code, solange die Seite offen und sichtbar ist (zusammen zehn Minuten). */
const RENEWALS = 4;

const hostOf = (url: string) => { try { return new URL(url).host; } catch { return "this address"; } };

/** Zeigt die Adresse nur auf diesen Rechner? Dann erreicht ein anderes Gerät sie mit dem Link nicht. */
export function loopbackAddress(url: string): boolean {
  try { return /^(localhost|127(?:\.\d+){3}|\[::1\])$/.test(new URL(url).hostname); } catch { return false; }
}

export async function ownerRequest(access: Access, path: string, init: RequestInit = {}) {
  const server = await access();
  if (!server) throw new Error("Connect to your server first.");
  return fetch(server.url.replace(/\/+$/, "") + path, {
    ...init, redirect: "error", signal: AbortSignal.timeout(10000), credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
    headers: { Authorization: "Bearer " + server.token, ...(init.body ? { "Content-Type": "application/json" } : {}) },
  }).catch(() => { throw new Error("Could not reach the server. Check the connection and try again."); });
}

interface Invite { ticket: string; code?: string; until: number }
/** Das Gerät, das gescannt hat. `choices` fehlt bei einem älteren Server: dann wird die Zahl getippt. */
interface Claim { name?: string; choices?: string[] }

export function AddDevice({ address, access, onChange }: { address: string; access: Access; onChange?: () => void }) {
  const [invite, setInvite] = useState<Invite>();
  const [claim, setClaim] = useState<Claim>();
  /** Bestätigt, das Gerät holt gerade seinen Schlüssel. */
  const [approved, setApproved] = useState(false);
  /** Älterer Server ohne `/pairing/status`: er meldet das neue Gerät nicht, also steht das Zahlenfeld gleich da. */
  const [blind, setBlind] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [web, setWeb] = useState(false);
  const [left, setLeft] = useState(LIFETIME);
  const panel = useRef<HTMLDivElement>(null);
  const renewals = useRef(0);
  /** Die Freigabe ist unterwegs, oder ihre Antwort kam nie an: ob das Gerät hereinkam, weiß dann nur der Server. */
  const approval = useRef<"sent" | "unclear" | undefined>(undefined);
  const gone = useRef(false);
  const actions = useRef({ access, onChange });
  actions.current = { access, onChange };

  const post = (path: string, value: unknown) => ownerRequest(actions.current.access, "/pairing/" + path, { method: "POST", body: JSON.stringify(value) });
  const start = async (again = false) => {
    if (busy) return;
    if (!again) renewals.current = 0;
    setBusy(true);
    setNote("");
    try {
      const r = await post("start", { name: "New device", ...(again && invite ? { renews: invite.ticket } : {}) });
      if (r.status === 409) throw new Error("A device is being added from somewhere else, so this code ended.");
      if (!r.ok) throw new Error(r.status === 404 ? "Update your server to add devices." : r.status === 403 ? "Sign in on this device first. Then you can add others." : "Could not create a code. Try again.");
      const data = await r.json().catch(() => undefined) as { ticket?: unknown; code?: unknown } | undefined;
      if (typeof data?.ticket !== "string" || !/^bdp_[\w-]+$/.test(data.ticket)) throw new Error("The server sent an invalid answer. Try again.");
      // Seite schon verlassen: ein Code, den niemand sieht, gilt nicht.
      if (gone.current) return void post("cancel", { ticket: data.ticket }).catch(() => undefined);
      approval.current = undefined;
      setClaim(undefined);
      setApproved(false);
      setTyped("");
      setLeft(LIFETIME);
      setInvite({ ticket: data.ticket, until: Date.now() + LIFETIME * 1000, ...(typeof data.code === "string" ? { code: data.code } : {}) });
    } catch (e) {
      setInvite(undefined);
      setNote(e instanceof Error ? e.message : "Could not create a code. Try again.");
    } finally { setBusy(false); }
  };
  const renew = useRef(start);
  renew.current = start;
  const end = (message = "") => { setInvite(undefined); setClaim(undefined); setApproved(false); setTyped(""); setNote(message); };
  const cancel = async (message = "") => {
    if (!invite || busy) return;
    setBusy(true);
    // Ohne Antwort läuft der Code nach zwei Minuten ab. Hat das Gerät seinen Schlüssel schon, sagt es der Server.
    const late = await post("cancel", { ticket: invite.ticket }).then(async (r) => (await r.json() as { issued?: unknown }).issued === true).catch(() => undefined);
    setBusy(false);
    if (late) actions.current.onChange?.();
    end(late ? "Too late to stop: the device is already connected. Remove it in the list below." : late === undefined && message ? "Could not reach the server. Check the list below for a device you do not know." : message);
  };
  const choose = async (code: string, picked: boolean) => {
    if (busy || !invite) return;
    setBusy(true);
    setNote("");
    approval.current = "sent";
    try {
      const r = await post("approve", { ticket: invite.ticket, code, ...(picked ? { picked } : {}) });
      // Bei „ja“ bleibt sie stehen: die Uhr darf nicht dazwischenkommen, bevor „Connecting…“ gezeichnet ist.
      if (!r.ok) approval.current = undefined;
      if (r.ok) setApproved(true);
      else if (r.status === 400) setNote("That is not the number on the new device. Check it and try again.");
      else end(r.status === 409 ? "That number was not on the new device, so nothing was connected. Try again with a new code." : "This code is no longer active. Nothing was connected.");
    } catch (e) { approval.current = "unclear"; setNote(e instanceof Error ? e.message : "Could not connect the device."); }
    finally { setBusy(false); }
  };

  // Verlässt man die Seite, gilt der angezeigte Code nicht weiter. Ein bestätigtes Gerät darf noch fertig werden.
  const open = useRef<string | undefined>(undefined);
  open.current = approved ? undefined : invite?.ticket;
  useEffect(() => { gone.current = false; return () => {
    gone.current = true;
    if (open.current) void ownerRequest(actions.current.access, "/pairing/cancel", { method: "POST", body: JSON.stringify({ ticket: open.current }) }).catch(() => undefined);
  }; }, []);

  // Der Fokus geht auf die Gruppe, nie auf eine Zahl: Enter darf kein Gerät hereinlassen.
  const step = !invite ? "" : claim ? "claimed" : "waiting";
  useEffect(() => {
    if (!step) return;
    const box = panel.current;
    if (!box) return;
    const show = () => box.scrollIntoView({ block: "nearest" });
    box.focus({ preventScroll: true });
    show();
    // Zeilen darüber (Konto, Mitglieder) kommen erst mit der Antwort des Servers und schieben den Code sonst aus dem Bild;
    // WebKit hält die Stelle nicht von selbst. Sobald jemand selbst scrollt oder tippt, bleibt die Seite, wo sie ist.
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(show);
    for (let el = box.parentElement; el && el !== document.body; el = el.parentElement) watch.observe(el);
    const leave = () => watch.disconnect(), events = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
    for (const e of events) window.addEventListener(e, leave, { passive: true, capture: true });
    return () => { leave(); for (const e of events) window.removeEventListener(e, leave, { capture: true }); };
  }, [step]);

  useEffect(() => {
    if (!invite) return;
    let done = false, issued = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (message: string) => { done = true; end(message); };
    const name = claim?.name ?? "The device";
    const tick = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((invite.until - Date.now()) / 1000));
      setLeft(seconds);
      if (seconds || done || (approval.current === "sent" && !approved)) return;
      const look = (message: string) => { actions.current.onChange?.(); finish(message); };
      // Nach der Freigabe entscheidet der Server, was daraus wurde; die Uhr nur, wenn er gar nicht mehr antwortet.
      if (approved) { if (Date.now() - invite.until > GRACE_MS) look("The device did not finish connecting. Check the list below and try again."); return; }
      if (approval.current === "unclear") return look("The server did not confirm the device. Check the list below to see whether it is connected.");
      if (claim || blind || document.hidden || renewals.current >= RENEWALS) return finish("The code expired. Nothing was connected.");
      done = true;
      renewals.current += 1;
      void renew.current(true);
    }, 1000);
    const progress = async () => {
      try {
        const r = await ownerRequest(actions.current.access, "/pairing/status", { method: "POST", body: JSON.stringify({ ticket: invite.ticket }) });
        if (done) return;
        if (r.status === 404 && approved) {
          actions.current.onChange?.();
          return finish("Approved. Check that the new device is connected.");
        }
        if (r.status === 404) return setBlind(true);
        // Abgelaufen meldet auch die Uhr oben, sie holt dann einen neuen Code.
        if (r.status === 410 && approved) { actions.current.onChange?.(); return finish("Check the list below to see whether the device is connected."); }
        if (r.status === 410 && invite.until - Date.now() > 3000) return finish("This code is no longer active. Nothing was connected.");
        const data = r.ok ? await r.json() as { state?: string; name?: unknown; choices?: unknown } : undefined;
        if (done) return;
        if (data?.state === "reused") return finish("This code was used twice, so nothing was connected. A dropped connection can cause this. If you didn’t enter it yourself, make sure nobody else can see your screen. Then try again.");
        if (data?.state === "claimed" && !claim) {
          setNote("");
          return setClaim({
            ...(typeof data.name === "string" ? { name: data.name } : {}),
            ...(Array.isArray(data.choices) && data.choices.every((c) => typeof c === "string") ? { choices: data.choices as string[] } : {}),
          });
        }
        // Bestätigt, aber die Antwort darauf ging verloren.
        if ((data?.state === "approved" || data?.state === "issued") && !approved) return setApproved(true);
        if (data?.state === "connected") {
          actions.current.onChange?.();
          return finish(`${name} is connected.`);
        }
        if (data?.state === "issued" && !issued) {
          issued = true;
          actions.current.onChange?.();
        }
      } catch { /* Eine kurze Unterbrechung beendet die Verbindung des anderen Geräts nicht. */ }
      if (!done) timer = setTimeout(() => void progress(), 1500);
    };
    timer = setTimeout(() => void progress(), 1000);
    return () => { done = true; clearTimeout(timer); clearInterval(tick); };
  }, [invite, claim, approved, blind]);

  const browserLink = invite ? webPairingLink(location.href, address, invite.ticket) : undefined;
  const link = invite ? (web && browserLink ? browserLink : pairingLink(address, invite.ticket)) : "";
  const qr = useMemo(() => { try { return link ? qrDataURL(link) : undefined; } catch { return undefined; } }, [link]);
  const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;

  const numberField = <BasedField label="Code from new device" inputMode="numeric" autoComplete="off" disabled={busy} value={typed}
    onEnter={() => { if (/^\d{6}$/.test(typed)) void choose(typed, false); }} onChange={(v) => setTyped(v.replace(/\D/g, "").slice(0, 6))} />;
  const approve = <BasedButton label="Approve device" variant="primary" disabled={!/^\d{6}$/.test(typed)} busy={busy} onClick={() => void choose(typed, false)} />;

  return <div className="add-device-box">
    {!invite ? <Row label="Add a device" hint="Scan a code with your phone or tablet. On a computer, type a short code instead.">
      <span data-testid="pair-device-start"><BasedButton label="Add device" busy={busy} onClick={() => void start()} /></span>
    </Row> : <div ref={panel} role="group" aria-label="Add a device" tabIndex={-1} className="add-device" data-testid="tailnet-pairing" data-step={approved ? "approved" : step}>
      {approved ? <div className="add-device-text">
        <strong className="t-section">Connecting…</strong>
        <p className="t-desc">Keep Based open on the new device.</p>
      </div> : claim ? <>
        <div className="add-device-text">
          <strong className="t-section">{claim.choices ? "Which number is on the new device?" : "Enter the number from the new device"}</strong>
          <p className="t-desc">{claim.name ? <>It calls itself <bdi>“{claim.name}”</bdi>. </> : null}Look at its screen. If you did not scan a code just now, choose {claim.choices ? "“None of these”" : "Cancel"}.</p>
        </div>
        {claim.choices ? <div className="add-device-numbers" role="group" aria-label="Number on the new device">
          {claim.choices.map((c) => <BasedButton key={c} label={c} size="lg" disabled={busy} onClick={() => void choose(c, true)} />)}
        </div> : numberField}
        <div className="add-device-actions">
          {claim.choices ? null : approve}
          <BasedButton label={claim.choices ? "None of these" : "Cancel"} variant="ghost" disabled={busy} onClick={() => void cancel("Nothing was connected.")} />
        </div>
      </> : <div className="add-device-code">
        {qr ? <img className="tailnet-qr" src={qr} alt="QR code for the new device" width={224} height={224} /> : null}
        <div className="add-device-text">
          <strong className="t-section">Scan with the new device</strong>
          <p className="t-desc">{web && browserLink ? "Use its camera. Based opens in the browser." : "If the Based app is installed there, use its camera. Or open Based and choose Open an existing workspace, then Scan QR code."}</p>
          {browserLink ? <BasedSwitcher label="Open in" value={web ? "web" : "app"} items={[{ id: "app", label: "Based app" }, { id: "web", label: "Browser" }]} onChange={(id) => setWeb(id === "web")} /> : null}
          {invite.code ? <dl className="add-device-typed" data-testid="pair-typed">
            <dt className="t-desc">No camera? Type this in Based on the new device.</dt>
            <dd className="t-code" data-selectable="">{address}</dd>
            <dd className="add-device-short" data-selectable="" data-testid="pair-short-code">{invite.code}</dd>
          </dl> : null}
          {loopbackAddress(address) ? <p className="t-desc" data-testid="pair-loopback">This address points to {hostOf(address)}, which only works on this computer. To add a phone, connect this device through the server’s network address first.</p> : null}
          {blind ? numberField : null}
          <div className="add-device-actions">
            {blind ? approve : null}
            <BasedButton label="Copy link" onClick={async () => { setNote(await copyText(link) ? "Link copied. It works once." : "Could not copy the link. Scan the code instead."); }} />
            <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={() => void cancel()} />
            <span className="t-meta">Works once · {time}</span>
          </div>
        </div>
      </div>}
    </div>}
    {note ? <p className="t-desc" role="status">{note}</p> : null}
  </div>;
}
