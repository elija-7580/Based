// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { copyText } from "../shell/copyText.js";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedCheck, BasedDialog, BasedField, BasedPicker } from "@based/ui/astryx";
import { syncConfig } from "../shell/storage.js";
import { joinTarget } from "../shell/join.js";
import { isGuest } from "../shell/guest.js";
import type { SyncConfig } from "../worker/protocol.js";
import { availableSlots } from "./availability.js";
import "./booking.css";

type Slot = { startMs: number; endMs: number };
interface Link { id: string; title: string; expiresMs: number; singleUse: boolean; bookings: number }
interface Created extends Link { url: string; count: number }
interface Options { onClose(): void; events: readonly Slot[]; fromMs: number; incomplete?: boolean | undefined }
const day = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const hours = Array.from({ length: 24 }, (_, n) => ({ id: String(n), label: String(n).padStart(2, "0") + ":00" }));
const durations = [15, 30, 45, 60, 90, 120].map((n) => ({ id: String(n), label: n + " min" }));

function grouped(slots: Slot[]) {
  const result = new Map<string, Slot[]>();
  for (const slot of slots) {
    const label = day.format(slot.startMs);
    if (!result.has(label)) result.set(label, []);
    result.get(label)!.push(slot);
  }
  return [...result];
}

/** Copy only explicitly selected intervals, never event summaries, attendees, providers or calendar URLs. */
export function availabilityText(slots: Slot[], duration: number, zone: string) {
  return ["Available times · " + duration + " min · " + zone, ...grouped(slots).map(([label, items]) => {
    const ranges: Slot[] = [];
    for (const s of items) {
      const previous = ranges.at(-1);
      if (previous?.endMs === s.startMs) previous.endMs = s.endMs;
      else ranges.push({ ...s });
    }
    return label + "  " + ranges.map((s) => clock.format(s.startMs) + " – " + clock.format(s.endMs)).join(", ");
  })].join("\n");
}

async function owner<T>(server: SyncConfig, path = "", init: RequestInit = {}): Promise<T> {
  const config = joinTarget(server);
  const response = await fetch(config.url + "/calendar/v1/booking-links" + path, {
    ...init, signal: AbortSignal.timeout(30000), redirect: "error", cache: "no-store", referrerPolicy: "no-referrer", credentials: "omit",
    headers: { Authorization: "Bearer " + config.token, ...(init.body ? { "Content-Type": "application/json" } : {}) },
  }).catch(() => { throw new Error("Server unavailable. Check the connection or copy times as text."); });
  if (response.status === 401 || response.status === 403) throw new Error("Connect with a workspace owner or paired device to manage links.");
  if (response.status === 404) throw new Error("Update your Based server to enable booking links.");
  if (!response.ok) throw new Error(response.status === 409 ? "Those times are no longer free. Refresh your calendar." :
    response.status === 400 ? "Check your title and dates. Keep the selection within the next 180 days." :
      "Could not verify all connected calendars. Check the server and try again.");
  return response.json() as Promise<T>;
}

export function BookingDialog({ events, fromMs, incomplete, onClose }: Options) {
  const saved = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const server = isGuest() ? undefined : saved;
  // Never carry a returned URL or a pending request across a workspace switch.
  return <BookingForm key={server?.url ?? "offline"} {...{ events, fromMs, incomplete, onClose, server }} />;
}

function BookingForm({ server, events, fromMs, incomplete, onClose }: Options & { server: SyncConfig | undefined }) {
  const [title, setTitle] = useState("Meeting");
  const [duration, setDuration] = useState(30);
  const [start, setStart] = useState(9);
  const [end, setEnd] = useState(17);
  const [weekend, setWeekend] = useState(false);
  const [singleUse, setSingleUse] = useState(true);
  const [omit, setOmit] = useState<Set<number>>(() => new Set());
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created>();
  const [links, setLinks] = useState<Link[]>([]);
  const [configured, setConfigured] = useState<boolean>();
  const [revoke, setRevoke] = useState<string>();
  const zone = day.resolvedOptions().timeZone;
  const slots = useMemo(() => availableSlots(events, fromMs, duration, start, end, 7, Date.now(), weekend),
    [events, fromMs, duration, start, end, weekend]);
  const selected = slots.filter((slot) => !omit.has(slot.startMs));
  const changeDuration = (minutes: number) => {
    if (omit.size) {
      const blocked = slots.filter((slot) => omit.has(slot.startMs));
      const future = availableSlots(events, fromMs, minutes, start, end, 7, Date.now(), weekend);
      setOmit(new Set(future.filter((slot) => blocked.some((b) => b.startMs < slot.endMs && slot.startMs < b.endMs)).map((s) => s.startMs)));
    }
    setDuration(minutes);
  };
  const select = (items: Slot[], include: boolean) => setOmit((current) => {
    const next = new Set(current);
    for (const s of items) {
      if (include) next.delete(s.startMs);
      else next.add(s.startMs);
    }
    return next;
  });
  useEffect(() => {
    let active = true;
    if (server) void owner<{ configured: boolean; links: Link[] }>(server).then((data) => {
      if (!active) return;
      setLinks(data.links);
      setConfigured(data.configured);
    }).catch((e: Error) => { if (active) { setConfigured(false); setError(e.message); } });
    return () => { active = false; };
  }, [server]);
  const copy = async (value: string, label: string) => {
    setNote("");
    setManual("");
    if (await copyText(value)) setNote(label + " copied.");
    else { setManual(value); setNote("Select and copy the text below."); }
  };
  const create = async () => {
    if (!server || busy || !configured || !selected.length || incomplete) return;
    setBusy(true); setError(""); setNote(""); setManual("");
    try {
      const link = await owner<Created>(server, "", { method: "POST", body: JSON.stringify({ title, singleUse, slots: selected, zone }) });
      setCreated(link);
      setLinks((current) => [link, ...current]);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not create link."); }
    finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    if (!server || busy) return;
    setBusy(true); setError(""); setManual("");
    try {
      await owner(server, "/" + encodeURIComponent(id), { method: "DELETE" });
      if (created?.id === id) setCreated(undefined);
      setLinks((current) => current.filter((link) => link.id !== id));
      setRevoke(undefined);
      setNote("Access revoked. Confirmed meetings remain on the calendar.");
    } catch { setError("Could not revoke this link. Check the connection and try again."); }
    finally { setBusy(false); }
  };
  return <BasedDialog open title="Share availability" subtitle={zone} width={528} testID="booking-dialog" onClose={onClose} busy={busy}
    actions={<>
      <BasedButton label="Done" variant="ghost" onClick={onClose} disabled={busy} />
      {created ? <BasedButton label="Copy link" variant="primary" onClick={() => void copy(created.url, "Link")} /> : <>
        <BasedButton label="Copy times" disabled={busy || !selected.length} onClick={() => void copy(availabilityText(selected, duration, zone), "Times")} />
        {configured ? <BasedButton label="Create link" variant="primary" busy={busy} onClick={() => void create()}
          disabled={!title.trim() || !!incomplete || !selected.length || selected.length > 256} /> : null}
      </>}
    </>}>
    {created ? <>
      <strong>{created.title} · {created.count} times</strong>
      <span className="t-desc">{created.singleUse ? "One booking" : "Multiple bookings"} · Ends {day.format(created.expiresMs)} at {clock.format(created.expiresMs)}. Copy the link before closing. You can revoke access under Manage links.</span>
      <span className="booking-copy" data-selectable="">{created.url}</span>
    </> : <>
      <div className="booking-options">
        <BasedPicker label="Length" options={durations} value={String(duration)} onChange={(v) => changeDuration(+v)} />
        <BasedPicker label="From" options={hours.slice(0, end)} value={String(start)} onChange={(v) => setStart(+v)} />
        <BasedPicker label="Until" options={hours.slice(start + 1)} value={String(end)} onChange={(v) => setEnd(+v)} />
      </div>
      <BasedCheck label="Include weekends" checked={weekend} onChange={setWeekend} />
      <div className="booking-options">
        <strong>{selected.length} of {slots.length} times</strong>
        {slots.length ? <BasedButton variant="ghost" label={selected.length ? "Clear selection" : "Select all"} onClick={() => select(slots, !selected.length)} /> : null}
      </div>
      <div className="booking-days">
        {grouped(slots).map(([label, items]) => <details key={label}>
          <summary>{label} · {items.filter((s) => !omit.has(s.startMs)).length} of {items.length}</summary>
          <BasedCheck label={"All times on " + label} checked={items.every((s) => !omit.has(s.startMs))} onChange={(v) => select(items, v)} />
          <div className="booking-grid">{items.map((slot) => <BasedCheck key={slot.startMs} label={clock.format(slot.startMs)}
            checked={!omit.has(slot.startMs)} onChange={(v) => select([slot], v)} />)}</div>
        </details>)}
        {!slots.length ? <span className="t-desc">No free times this week. Adjust your hours or choose a later week.</span> : null}
      </div>
      {incomplete ? <span className="t-desc" role="alert">Some calendars could not be checked. Review copied times yourself. Refresh the calendar before creating a link.</span> : null}
      {selected.length > 256 ? <span role="alert">Narrow your selection to 256 times or fewer.</span> : null}
      {!server ? <span className="t-desc">Connect your workspace in Sync &amp; server to create a booking link. You can still copy times as text.</span>
        : configured ? <>
          <BasedField label="Public meeting title" value={title} onChange={setTitle} />
          <BasedCheck label="Close after the first booking" checked={singleUse} onChange={setSingleUse} />
          <span className="t-desc">Anyone with the link can see your title and available times and book in Based. Based and CalDAV are checked again at booking. Calendar subscriptions reflect the current snapshot. No email is sent.</span>
        </> : !error ? <span className="t-desc">{configured === false ? "To create a booking link, turn on the public share gate on your Based server and set its HTTPS address (BASED_SHARE_URL)." : "Checking booking access…"}</span> : null}
    </>}
    {links.length ? <details className="booking-links">
      <summary>Manage links ({links.length})</summary>
      {links.map((link) => <div key={link.id} className="booking-options">
        <span>{link.title} · {link.singleUse && link.bookings ? "Booked" : "Until " + day.format(link.expiresMs)} · {link.bookings} booked</span>
        {revoke === link.id ? <>
          <BasedButton label="Cancel" variant="ghost" onClick={() => setRevoke(undefined)} />
          <BasedButton label="Revoke link" variant="danger" disabled={busy} onClick={() => void remove(link.id)} />
        </> : <BasedButton label="Revoke" variant="ghost" onClick={() => setRevoke(link.id)} />}
      </div>)}
    </details> : null}
    {error ? <span role="alert" className="t-desc">{error}</span> : null}
    {note ? <span role="status" className="t-desc">{note}</span> : null}
    {manual ? <span className="booking-copy" data-selectable="">{manual}</span> : null}
  </BasedDialog>;
}
