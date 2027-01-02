// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { copyText } from "../shell/copyText.js";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedCheck, BasedConfirm, BasedInlineForm, BasedField, BasedPicker } from "@based/ui/astryx";
import { markUnanswered, noReply, OpenOperations, unanswered, withOperation } from "@based/brain/calendar";
import { syncConfig } from "../shell/storage.js";
import { joinTarget } from "../shell/join.js";
import { isGuest } from "../shell/guest.js";
import { routeToHash } from "../shell/router.js";
import type { SyncConfig } from "../worker/protocol.js";
import { availableSlots, choose, NO_CHOICE, refit, type Choice, type Slot } from "./availability.js";
import { clock } from "./planner.js";
import { useNativeForm, type NativeForm } from "../mobile/nativeForm.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import "./booking.css";

interface Link { id: string; title: string; expiresMs: number; singleUse: boolean; bookings: number }
interface Created extends Link { url: string; count: number }
interface Options { onClose(): void; events: readonly Slot[]; fromMs: number; incomplete?: boolean | undefined;
  /** Fehlt nur, was jemand selbst angehalten hat: „“Team” is“ und der Weg zurück. */
  paused?: { names: string; resume(): void } | undefined }
// Tag und Uhrzeit wie im Kalender daneben, nicht in der Schreibweise des Geräts (Befund 63: „From: 09:00“ über „09:00 AM“).
const day = new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", month: "short" });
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
    return label + "  " + ranges.map((s) => clock(s.startMs) + " – " + clock(s.endMs)).join(", ");
  })].join("\n");
}

async function owner<T>(server: SyncConfig, path = "", init: RequestInit = {}): Promise<T> {
  const config = joinTarget(server);
  const response = await fetch(config.url + "/calendar/v1/booking-links" + path, {
    ...init, signal: AbortSignal.timeout(30000), redirect: "error", cache: "no-store", referrerPolicy: "no-referrer", credentials: "omit",
    headers: { Authorization: "Bearer " + config.token, ...(init.body ? { "Content-Type": "application/json" } : {}) },
  }).catch(() => { throw markUnanswered(new Error("Server unavailable. Check the connection or copy times as text.")); });
  if (response.status === 401 || response.status === 403) throw new Error("Connect with a workspace owner or paired device to manage links.");
  if (response.status === 404) throw new Error("Update your Based server to enable booking links.");
  if (!response.ok) {
    const told = await response.json().catch(() => ({})) as { error?: unknown; uncertain?: unknown };
    if (noReply(response.status, told)) throw markUnanswered(new Error("Server unavailable. Check the connection or copy times as text."));
    if (told.uncertain === true && typeof told.error === "string") throw new Error(told.error);
  }
  if (!response.ok) throw new Error(response.status === 409 ? "Those times are no longer free. Refresh your calendar." :
    response.status === 400 ? "Check your title and dates. Keep the selection within the next 180 days." :
      "Could not verify all connected calendars. Check the server and try again.");
  return response.json() as Promise<T>;
}

const operations = new OpenOperations();

export function BookingDialog({ events, fromMs, incomplete, paused, onClose }: Options) {
  const saved = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const server = isGuest() ? undefined : saved;
  // Never carry a returned URL or a pending request across a workspace switch.
  return <BookingForm key={server?.url ?? "offline"} {...{ events, fromMs, incomplete, paused, onClose, server }} />;
}

function BookingForm({ server, events, fromMs, incomplete, paused, onClose }: Options & { server: SyncConfig | undefined }) {
  const [title, setTitle] = useState("Meeting");
  const [duration, setDuration] = useState(30);
  const [start, setStart] = useState(9);
  const [end, setEnd] = useState(17);
  const [weekend, setWeekend] = useState(false);
  const [singleUse, setSingleUse] = useState(true);
  const [choice, setChoice] = useState<Choice>(NO_CHOICE);
  const [lost, setLost] = useState(0);
  const { omit } = choice;
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created>();
  const [links, setLinks] = useState<Link[]>([]);
  const [configured, setConfigured] = useState<boolean>();
  const [revoke, setRevoke] = useState<string>();
  const zone = day.resolvedOptions().timeZone;
  const [at, setAt] = useState(() => Date.now());
  const slots = useMemo(() => availableSlots(events, fromMs, duration, start, end, 7, Math.max(at, Date.now()), weekend),
    [events, fromMs, duration, start, end, weekend, at]);
  // Beginnt die erste angebotene Zeit, ist sie vorbei: das Formular kann lange offen stehen.
  const soonest = slots[0]?.startMs;
  useEffect(() => {
    if (soonest === undefined) return;
    const timer = setTimeout(() => setAt(Date.now()), Math.min(Math.max(0, soonest - Date.now()), 3_600_000));
    return () => clearTimeout(timer);
  }, [soonest, at]);
  const selected = slots.filter((slot) => !omit.has(slot.startMs));
  // Andere Länge, andere Uhrzeiten: was gewählt war und noch passt, bleibt gewählt; was wegfällt, steht unter der Anzahl.
  // Dasselbe gilt, wenn der Kalender daneben auf eine andere Woche geht oder sich seine Termine ändern.
  const [fitted, setFitted] = useState({ slots, fromMs });
  if (fitted.slots !== slots) {
    setFitted({ slots, fromMs });
    if (choice.seen.size) {
      const next = refit(fitted.slots, slots, choice);
      setChoice(next);
      // In einer anderen Woche ist nichts verloren gegangen, die Wahl steht in ihrer Woche noch da.
      if (fitted.fromMs !== fromMs) setLost(0);
      else if (next.lost) setLost(next.lost);
    }
  }
  const change = (next: { duration?: number; start?: number; end?: number; weekend?: boolean }) => {
    const to = { duration, start, end, weekend, ...next };
    setLost(0);
    setDuration(to.duration); setStart(to.start); setEnd(to.end); setWeekend(to.weekend);
  };
  const select = (items: Slot[], include: boolean) => { setLost(0); setChoice((current) => choose(slots, current, items, include)); };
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
  /** Was von der Auswahl jetzt noch in der Zukunft liegt (nach dem Ruhezustand läuft kein Wecker nach). */
  const upcoming = () => {
    const left = selected.filter((s) => s.startMs > Date.now());
    if (left.length < selected.length) setAt(Date.now());
    if (!left.length && selected.length) setError("These times have passed. Choose others.");
    return left;
  };
  const copyTimes = () => { setError(""); const left = upcoming(); if (left.length) void copy(availabilityText(left, duration, zone), "Times"); };
  const create = async () => {
    if (!server || busy || !configured || !selected.length || incomplete) return;
    const left = upcoming();
    if (!left.length) return;
    setBusy(true); setError(""); setNote(""); setManual("");
    try {
      const body = JSON.stringify({ title, singleUse, slots: left, zone });
      const link = await operations.run([server.url, body], (op) => owner<Created>(server, withOperation("", op), { method: "POST", body }));
      setCreated(link);
      setLinks((current) => [link, ...current]);
    } catch (e) { setError(unanswered(e) ? "Server did not answer. The link may already exist. Create it again to get the same one." : e instanceof Error ? e.message : "Could not create link."); }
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
  const canCreate = !!title.trim() && !incomplete && !!selected.length && selected.length <= 256 && !busy;
  const none = "No free times this week in these hours.";
  const gone = lost ? lost === 1 ? "1 chosen time no longer fits. Choose another one." : lost + " chosen times no longer fit. Choose others." : "";
  const unsure = paused ? paused.names + " paused, so times may clash. Resume to create a link." : "Some calendars could not be checked, so times may clash. Refresh the calendar to create a link.";
  const offline = "Booking links need your Based server.";
  const open = "Anyone with the link sees the title and free times and can book. No email is sent. Events from calendar subscriptions can be out of date.";
  const setup = configured === false ? "Booking links need the public share gate and its HTTPS address (BASED_SHARE_URL) on your Based server." : "Checking booking access…";
  const madeNote = created ? `${created.singleUse ? "One booking" : "Multiple bookings"} · Ends ${day.format(created.expiresMs)} at ${clock(created.expiresMs)}. Copy the link now, it is not shown again.` : "";
  const linkText = (link: Link) => `${link.singleUse && link.bookings ? "Booked" : "Until " + day.format(link.expiresMs)} · ${link.bookings} booked`;

  const native = nativeScreens();
  const sheet = (): NativeForm => ({
    id: created ? "booking:" + created.id : "booking", title: "Share availability", close: created ? "Done" : "Cancel", ...(busy ? { busy: true as const } : {}), ...(error ? { error } : {}),
    ...(created ? { lead: { title: created.title, lines: [created.count + " times", madeNote] } } : {}),
    sections: [
      ...(created ? [{ id: "link", items: [{ kind: "info" as const, id: "url", label: "Link", value: created.url }, { kind: "button" as const, id: "share", label: "Share link", symbol: "square.and.arrow.up", role: "primary" as const }] }] : [
        { id: "hours", note: zone, items: [
          { kind: "pick" as const, id: "length", label: "Length", value: String(duration), choices: durations }, { kind: "pick" as const, id: "from", label: "From", value: String(start), choices: hours.slice(0, end) },
          { kind: "pick" as const, id: "until", label: "Until", value: String(end), choices: hours.slice(start + 1) }, { kind: "toggle" as const, id: "weekend", label: "Include weekends", on: weekend }] },
        { id: "times", title: `${selected.length} of ${slots.length} times`, ...(incomplete ? { note: unsure } : !slots.length ? { note: none } : gone ? { note: gone } : {}),
          items: grouped(slots).map(([label, items]) => ({ kind: "chips" as const, id: "day", label, choices: items.map((s) => ({ id: String(s.startMs), label: clock(s.startMs), on: !omit.has(s.startMs) })) })).map((it, i) => ({ ...it, id: "day" + i })) },
        { id: "text", items: [...(paused ? [{ kind: "button" as const, id: "resume", label: "Resume", symbol: "play" }] : []), { kind: "button" as const, id: "times", label: "Share times as text", symbol: "text.bubble", ...(selected.length ? {} : { disabled: true as const }) }] },
        ...(server && configured ? [{ id: "public", title: "Booking link", note: selected.length > 256 ? "Narrow your selection to 256 times or fewer." : open, items: [
          { kind: "text" as const, id: "title", label: "Public meeting title", value: title, placeholder: "Meeting" }, { kind: "toggle" as const, id: "single", label: "Close after the first booking", on: singleUse },
          { kind: "button" as const, id: "create", label: "Create link", symbol: "link", role: "primary" as const, ...(canCreate ? {} : { disabled: true as const }) }] }] : error ? [] : [{ id: "public", note: server ? setup : offline, items: [] }])]),
      ...(links.length ? [{ id: "links", title: "Manage links", items: links.map((link) => ({ kind: "button" as const, id: "revoke:" + link.id, label: "Revoke " + link.title, detail: linkText(link), role: "danger" as const })) }] : []),
    ],
  });
  useNativeForm(native ? sheet() : undefined, {
    close: onClose,
    press: (id) => {
      if (id === "share" && created) return { share: created.url };
      if (id === "times") { const left = upcoming(); return left.length ? { share: availabilityText(left, duration, zone) } : undefined; }
      if (id === "create") void create();
      else if (id === "resume") paused?.resume();
      else if (id.startsWith("revoke:")) setRevoke(id.slice(7));
    },
    set: (id, value, on) => {
      if (id === "length") change({ duration: +value });
      else if (id === "from") change({ start: +value });
      else if (id === "until") change({ end: +value });
      else if (id === "weekend") change({ weekend: !!value });
      else if (id === "title") setTitle(String(value));
      else if (id === "single") setSingleUse(!!value);
      else if (id.startsWith("day")) select(slots.filter((s) => s.startMs === +value), !!on);
    },
  });
  if (native) return <BasedConfirm open={!!revoke} title="Revoke this link?" description="Nobody can book through it any more. Confirmed meetings stay on the calendar." actionLabel="Revoke link" busy={busy}
    onClose={() => setRevoke(undefined)} onConfirm={() => remove(revoke!)} />;

  return <BasedInlineForm title="Share availability" subtitle={zone} testID="booking-dialog" onClose={onClose} busy={busy}
    actions={<>
      <BasedButton label="Done" variant="ghost" onClick={onClose} disabled={busy} />
      {created ? <BasedButton label="Copy link" variant="primary" onClick={() => void copy(created.url, "Link")} /> : <>
        <BasedButton label="Copy times" disabled={busy || !selected.length} onClick={copyTimes} />
        {configured ? <BasedButton label="Create link" variant="primary" busy={busy} onClick={() => void create()}
          disabled={!canCreate && !busy} /> : null}
      </>}
    </>}>
    {created ? <>
      <strong>{created.title} · {created.count} times</strong>
      <span className="t-desc">{madeNote}</span>
      <span className="booking-copy" data-selectable="">{created.url}</span>
    </> : <>
      <div className="booking-options">
        <BasedPicker label="Length" options={durations} value={String(duration)} onChange={(v) => change({ duration: +v })} />
        <BasedPicker label="From" options={hours.slice(0, end)} value={String(start)} onChange={(v) => change({ start: +v })} />
        <BasedPicker label="Until" options={hours.slice(start + 1)} value={String(end)} onChange={(v) => change({ end: +v })} />
      </div>
      <BasedCheck label="Include weekends" checked={weekend} onChange={(v) => change({ weekend: v })} />
      <div className="booking-options">
        <strong>{selected.length} of {slots.length} times</strong>
        {slots.length ? <BasedButton variant="ghost" label={selected.length ? "Clear selection" : "Select all"} onClick={() => select(slots, !selected.length)} /> : null}
      </div>
      {gone ? <span className="t-desc" role="status" data-testid="booking-gone">{gone}</span> : null}
      <div className="booking-days">
        {grouped(slots).map(([label, items]) => <details key={label}>
          <summary>{label} · {items.filter((s) => !omit.has(s.startMs)).length} of {items.length}</summary>
          <BasedCheck label={"All times on " + label} checked={items.every((s) => !omit.has(s.startMs))} onChange={(v) => select(items, v)} />
          <div className="booking-grid">{items.map((slot) => <BasedCheck key={slot.startMs} label={clock(slot.startMs)}
            checked={!omit.has(slot.startMs)} onChange={(v) => select([slot], v)} />)}</div>
        </details>)}
        {!slots.length ? <span className="t-desc">{none}</span> : null}
      </div>
      {incomplete ? <span className="t-desc" role="alert">{unsure}</span> : null}
      {incomplete && paused ? <BasedButton label="Resume" onClick={paused.resume} /> : null}
      {selected.length > 256 ? <span role="alert">Narrow your selection to 256 times or fewer.</span> : null}
      {!server ? <div className="booking-offline"><span className="t-desc">{offline}</span>
        {isGuest() ? null : <BasedButton label="Open Sync & server" variant="ghost" onClick={() => { onClose(); window.location.hash = routeToHash({ name: "settings", page: "sync" }); }} />}</div>
        : configured ? <>
          <BasedField label="Public meeting title" value={title} onChange={setTitle} />
          <BasedCheck label="Close after the first booking" checked={singleUse} onChange={setSingleUse} />
          <span className="t-desc">{open}</span>
        </> : !error ? <span className="t-desc">{setup}</span> : null}
    </>}
    {links.length ? <details className="booking-links">
      <summary>Manage links ({links.length})</summary>
      {links.map((link) => <div key={link.id} className="booking-options">
        <span>{link.title} · {linkText(link)}</span>
        {revoke === link.id ? <>
          <span className="t-desc">Nobody can book through it any more. Booked meetings stay.</span>
          <BasedButton label="Cancel" variant="ghost" onClick={() => setRevoke(undefined)} />
          <BasedButton label="Revoke link" variant="danger" disabled={busy} onClick={() => void remove(link.id)} />
        </> : <BasedButton label="Revoke" variant="ghost" onClick={() => setRevoke(link.id)} />}
      </div>)}
    </details> : null}
    {error ? <span role="alert" className="t-desc">{error}</span> : null}
    {note ? <span role="status" className="t-desc">{note}</span> : null}
    {manual ? <span className="booking-copy" data-selectable="">{manual}</span> : null}
  </BasedInlineForm>;
}
