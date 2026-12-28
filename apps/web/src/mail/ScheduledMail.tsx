// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { DeliveryEntry, DeliveryState, MailDeliveryApi } from "@based/brain/mail";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { BasedButton, BasedDialog, BasedField, BasedPicker, BasedToast } from "@based/ui/astryx";
import { useEffect, useRef, useState } from "react";
import { deliveryDate, deliveryPreset, deliveryTime, deliveryZone, type DeliveryChoice } from "./delivery.js";
import type { MailStore } from "./store.js";
import "./scheduled.css";

const states: Record<DeliveryState, string> = {
  queued: "Scheduled", sending: "Sending", failed: "Not sent", uncertain: "Check Sent", sent: "Sent", cancelled: "Cancelled",
};

export const DELIVERY_OPTIONS = [
  { id: "10", label: "10 s to undo" }, { id: "30", label: "30 s to undo" },
  { id: "later", label: "Send later" }, { id: "now", label: "Send now", description: "No undo" },
];
export const deliveryNote = (choice: DeliveryChoice) => { const at = deliveryTime(choice); return `${at !== undefined ? deliveryDate(at) + " · " : ""}${deliveryZone()}. Keep the Based server running.`; };

export function DeliveryPicker({ choice, busy, error, onChange }: {
  choice: DeliveryChoice; busy: boolean; error: string; onChange: (choice: DeliveryChoice) => void;
}) {
  return <div className="mail-delivery-controls">
    <div className="mail-delivery-line">
      <BasedPicker label="Delivery" value={choice.mode} defaultValue="10" testID="mail-delivery" onChange={mode => {
        if (!busy) onChange({ ...choice, mode: mode as DeliveryChoice["mode"] });
      }} options={DELIVERY_OPTIONS} />
      {choice.mode === "later" && <>
        <BasedButton label="In one hour" variant="ghost" disabled={busy} onClick={() => onChange(deliveryPreset("hour"))} />
        <BasedButton label="Tomorrow at 09:00" variant="ghost" disabled={busy} onClick={() => onChange(deliveryPreset("tomorrow"))} />
      </>}
    </div>
    {choice.mode === "later" && <>
      <div className="mail-delivery-line">
        <BasedField label="Date" value={choice.day} placeholder="YYYY-MM-DD" disabled={busy} onChange={day => onChange({ ...choice, day })} />
        <BasedField label="Time" value={choice.time} placeholder="HH:MM" disabled={busy} onChange={time => onChange({ ...choice, time })} />
      </div>
      <p className="t-desc">{deliveryNote(choice)}</p>
    </>}
    {error && <p className="mail-form-alert" role="alert">{error}</p>}
  </div>;
}

/** Keep the same undo action available for the full grace period, even after a screen change. */
export function DeliveryToast({ store, until, to }: { store: MailStore; until: number; to?: string | undefined }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => {
      const current = Date.now();
      if (current >= until) store.dismissToast();
      else setNow(current);
    };
    const interval = setInterval(update, 250);
    return () => clearInterval(interval);
  }, [store, until]);
  return <BasedToast open={now < until} testID="mail-toast" action={<BasedButton label="Undo" keys={ACTION_KEYS.undo} variant="ghost" onClick={() => void store.undo()} />}>
    Sending{to ? ` ${to}` : ""} in {Math.max(1, Math.ceil((until - now) / 1000))} s
  </BasedToast>;
}

function DeliveryList({ queue, store, onClose }: { queue: MailDeliveryApi; store: MailStore; onClose: () => void }) {
  const [entries, setEntries] = useState<DeliveryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [revision, refresh] = useState(0);
  const accounts = store.getState().accounts;
  useEffect(() => {
    if (busy) return;
    let active = true, timer: ReturnType<typeof setTimeout>;
    const fetch = async () => {
      try {
        const list = await queue.list();
        if (!active) return;
        setEntries(list);
        if (list.some(row => row.state === "queued" || row.state === "sending")) timer = setTimeout(() => void fetch(), 3000);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : String(e));
      } finally { if (active) setLoading(false); }
    };
    void fetch();
    return () => { active = false; clearTimeout(timer); };
  }, [queue, busy, revision]);
  // Der gedrückte Knopf ist währenddessen gesperrt und verliert den Fokus. Läge er danach auf der Seite, träfe Esc das
  // Gespräch hinter dem Dialog (Astra, 27.12.2026, M211).
  const list = useRef<HTMLDivElement>(null), acted = useRef<string>(undefined);
  useEffect(() => {
    if (busy || !acted.current) return;
    const row = list.current?.querySelector<HTMLElement>(`[data-entry="${CSS.escape(acted.current)}"] button`);
    acted.current = undefined;
    const now = document.activeElement;
    if (!now || now === document.body || now instanceof HTMLDialogElement) (row ?? list.current?.querySelector<HTMLElement>("button"))?.focus();
  }, [busy]);
  const act = async (entry: DeliveryEntry) => {
    acted.current = entry.id;
    setBusy(entry.id);
    setError("");
    try {
      if (entry.state === "queued") {
        await queue.cancel(entry.id);
        if (queue === store.deliveryApi()) {
          void store.refresh();
          setEntries(rows => rows.map(row => row.id === entry.id ? { ...row, state: "cancelled" } : row));
        }
      } else {
        await store.copyDelivery(entry.id, entry.state === "failed");
        onClose();
      }
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(""); refresh(n => n + 1); }
  };
  return <BasedDialog open title="Scheduled mail" subtitle="All accounts · Upcoming and the past seven days" width={600} busy={!!busy} onClose={onClose} testID="mail-scheduled-dialog">
    <div className="mail-delivery-list" ref={list}>
      {error && <p className="mail-form-alert" role="alert">{error}</p>}
      {loading ? <p className="t-desc" role="status">Loading scheduled messages…</p> :
        !entries.length && !error ? <p className="t-desc">No scheduled messages. Choose Delivery → Send later in a draft.</p> : null}
      {entries.map(entry => {
        const canCopy = entry.state === "cancelled" || entry.state === "failed";
        return <article className="mail-delivery-item" key={entry.id} data-entry={entry.id} data-state={entry.state}>
          <div className="mail-delivery-detail">
            <p className="t-meta">{states[entry.state]} · {deliveryDate(entry.at, entry.zone)}</p>
            {entry.zone !== deliveryZone() && <p className="t-meta">Your time · {deliveryDate(entry.at)}</p>}
            <strong>{entry.subject || "No subject"}</strong>
            <p className="t-desc">{accounts.find(a => a.id === entry.accountId)?.email} → {entry.first}
              {entry.recipients > 1 ? " +" + (entry.recipients - 1) : ""}{entry.files ? " · " + entry.files + (entry.files === 1 ? " file" : " files") : ""}</p>
            {entry.reason && <p className="mail-form-alert">{entry.reason}</p>}
          </div>
          {(entry.state === "queued" || canCopy) && <BasedButton label={canCopy ? "Edit copy" : "Cancel send"}
            disabled={!!busy} busy={busy === entry.id} onClick={() => void act(entry)} />}
        </article>;
      })}
      <div className="mail-delivery-line">
        <BasedButton label="Refresh" variant="ghost" disabled={!!busy || loading} onClick={() => { setError(""); refresh(n => n + 1); }} />
      </div>
    </div>
  </BasedDialog>;
}

/** `quiet`: ohne Wartendes kein Knopf; die Liste öffnet dann das Menü „More“ (open/onOpen). `drawn`: Den Knopf zeichnet iOS. */
export function ScheduledMail({ store, open, onOpen: setOpen, quiet, drawn }: { store: MailStore; open: boolean; onOpen: (open: boolean) => void; quiet: boolean; drawn?: boolean }) {
  const queue = store.deliveryApi(), accounts = store.getState().accounts;
  if (!queue || !accounts.some(a => a.delivery)) return null;
  const pending = accounts.reduce((n, a) => n + (a.delivery?.pending ?? 0), 0);
  const attention = accounts.reduce((n, a) => n + (a.delivery?.attention ?? 0), 0);
  return <>
    {drawn || (quiet && !attention && !pending) ? null : <BasedButton label={attention ? "Scheduled · " + attention + " to check" : pending ? "Scheduled " + pending : "Scheduled"}
      onClick={() => setOpen(true)} />}
    {open && <DeliveryList store={store} queue={queue} onClose={() => setOpen(false)} />}
  </>;
}
