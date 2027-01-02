// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedCheck, BasedIconButton, BasedLinkRow } from "@based/ui/astryx";
import { StatusCircle } from "@based/ui";
import { HOME_FINISHED_MAX, type HomeItem, type HomeList } from "@based/brain/home";
import type { SyncConfig } from "../worker/protocol.js";
import { Icon } from "../icons.js";
import { isGuest } from "../shell/guest.js";
import { readLayout, type LayoutOptions } from "../shell/layoutOptions.js";
import { offerUndo } from "../shell/pageUndo.js";
import { profileKey } from "../shell/profileKey.js";
import { chooseHome } from "./dailyHome.js";
import { sameNamed } from "./HomeList.js";
import { deviceNode, syncConfig } from "../shell/storage.js";

const labels = {
  projects: "Active projects",
  undated: "Tasks without a date",
  recent: "Continue working",
  progress: "Work progress",
};
type Section = keyof typeof labels;
const sections = Object.keys(labels) as Section[];
type Daily = Record<Section | "calendar" | "lastMeeting" | "briefing", boolean> & { order: readonly Section[] };
type Profile = { device: string; server?: SyncConfig; key: string };

export function readDaily(raw: unknown, fallback: LayoutOptions): Daily {
  const { projects, recent, progress, calendar, briefing, lastMeeting } = fallback;
  const result: Daily = { projects, recent, progress, calendar, briefing, lastMeeting, undated: true, order: sections };
  const saved = raw as Partial<Daily> | null;
  if (Array.isArray(saved?.order)) {
    const known = saved.order.filter(id => sections.includes(id));
    result.order = [...new Set([...known, ...sections])];
  }
  for (const id of [...sections, "calendar", "lastMeeting", "briefing"] as const) {
    if (typeof saved?.[id] === "boolean") result[id] = saved[id];
  }
  return result;
}

const changed = "based-daily-layout";
const load = (key: string) => {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") as unknown; }
  catch { return undefined; }
};

/** Only section preferences travel between windows. No task IDs, account details or content. */
export function useDailyLayout(enabled: boolean, fallback: LayoutOptions) {
  const server = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const device = enabled && !isGuest() && !syncConfig.unread() ? deviceNode.get() : undefined;
  const [profile, setProfile] = useState<Profile>();
  const [saved, setSaved] = useState<{ key: string; data: unknown; failed?: boolean }>();
  useEffect(() => {
    if (!device) { setProfile(undefined); return; }
    let generation = 0;
    const resolve = async () => {
      const current = ++generation;
      const id = await profileKey(device, "daily", server).catch(() => undefined);
      if (current === generation) setProfile(id ? { device, server, key: "based.daily." + id } : undefined);
    };
    void resolve();
    window.addEventListener("online", resolve);
    return () => { ++generation; window.removeEventListener("online", resolve); };
  }, [device, server]);
  const key = profile && device === profile.device && server === profile.server ? profile.key : undefined;
  useEffect(() => {
    if (!key) return;
    const refresh = (e?: Event) => {
      if (e instanceof StorageEvent && e.key !== null && e.key !== key) return;
      if (e instanceof CustomEvent && e.detail !== key) return;
      setSaved({ key, data: load(key) });
    };
    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener(changed, refresh);
    return () => { window.removeEventListener("storage", refresh); window.removeEventListener(changed, refresh); };
  }, [key]);
  const active = key && saved?.key === key ? saved : undefined;
  const prefs = readDaily(active?.data, fallback);
  const valid = () => !!active && device === deviceNode.get() && server === syncConfig.get() && !syncConfig.unread() && !isGuest();
  const update = (patch: Partial<Daily>) => {
    if (!valid() || !active) return;
    const before = active.failed ? prefs : readDaily(load(active.key), fallback);
    const after = { ...before, ...patch };
    if (!active.failed && JSON.stringify(before) === JSON.stringify(after)) return;
    const persist = (data: Daily) => {
      if (!valid()) throw new Error("Profile changed.");
      localStorage.setItem(active.key, JSON.stringify(data));
      window.dispatchEvent(new CustomEvent(changed, { detail: active.key }));
    };
    try { persist(after); }
    catch { setSaved({ key: active.key, data: after, failed: true }); return; }
    offerUndo(undefined, async () => persist(before), {
      label: "Daily Home layout", valid, redo: async () => persist(after),
    });
  };
  return { prefs, update, available: !!active, failed: active?.failed };
}

export function DailyLayoutPanel({ layout }: { layout: ReturnType<typeof useDailyLayout> }) {
  const { prefs, update, available, failed } = layout;
  const move = (index: number, by: number, control: HTMLElement) => {
    const order = [...prefs.order];
    const next = index + by;
    if (next < 0 || next >= order.length) return;
    order.splice(next, 0, ...order.splice(index, 1));
    const row = control.closest("li");
    update({ order });
    // When the item reaches the boundary, focus its remaining move button.
    requestAnimationFrame(() => {
      if (row?.isConnected && (document.activeElement === document.body || document.activeElement === control)) {
        const disabled = ":disabled, [aria-disabled=true]";
        (control.matches(disabled) ? row.querySelector<HTMLButtonElement>("button:not(" + disabled + ")") : control)?.focus();
      }
    });
  };
  return <section className="layout-options daily-layout" data-testid="overview-layout">
    <BasedCheck label="Daily Home on desktop" checked onChange={() => chooseHome("classic")} />
    {!available && <p className="t-desc" role="status">A verified profile is needed to save this layout.</p>}
    {failed && <p className="t-desc" role="alert">Couldn’t save your layout. Changes last until you leave Home.</p>}
    <ol aria-label="Daily Home sections">
      {prefs.order.map((id, index) => <li key={id} data-section={id}>
        <BasedCheck label={labels[id]} checked={prefs[id]} disabled={!available} onChange={on => update({ [id]: on })} />
        <BasedIconButton label={"Move " + labels[id] + " up"} icon={<Icon name="up" />} disabled={!available || index === 0} onClick={el => move(index, -1, el)} />
        <BasedIconButton label={"Move " + labels[id] + " down"} icon={<Icon name="down" />} disabled={!available || index === prefs.order.length - 1} onClick={el => move(index, 1, el)} />
      </li>)}
    </ol>
    <strong className="t-label">Agenda</strong>
    <BasedCheck label="Calendar and events" checked={prefs.calendar} onChange={calendar => update({ calendar })} disabled={!available} />
    {prefs.calendar && <BasedCheck label="Last meeting" checked={prefs.lastMeeting} onChange={lastMeeting => update({ lastMeeting })} disabled={!available} />}
    <BasedCheck label="Daily briefing" checked={prefs.briefing} onChange={briefing => update({ briefing })} disabled={!available} />
    <BasedButton label="Restore defaults" variant="ghost" disabled={!available} onClick={() => update(readDaily(null, readLayout(null)))} />
  </section>;
}

/** Preview the same entries as All work without putting undated items on the calendar. */
export function UndatedTasks({ list, onSelect, onAll, onDone }: { list: HomeList; onSelect: (key: string) => void; onAll: () => void; onDone?: ((item: HomeItem) => void) | undefined }) {
  const open = list.groups.find(g => g.id === "open")?.items;
  if (!open?.length) return null;
  // Woher eine Aufgabe kommt, steht nur da, wo zwei gleich heißen.
  const twins = sameNamed(open);
  return <section className="home-continue" aria-label={labels.undated} data-testid="home-undated">
    <header className="daily-needs-head">
      <h2 className="t-heading">{labels.undated}</h2>
      {open.length > 3 && <BasedButton variant="ghost" label="View all" ariaLabel="View all tasks without a date" onClick={onAll} />}
    </header>
    {open.slice(0, 3).map(item => item.kind === "more"
      ? <BasedButton key={item.key} label="Open all work" variant="ghost" onClick={onAll} />
      : <BasedLinkRow key={item.key} label={item.title} icon={<StatusCircle state="open" size={16} />}
          {...(twins.has(item.title) && item.context ? { meta: item.context } : {})} onClick={() => onSelect(item.key)}
          action={onDone && item.canDone ? <BasedIconButton label={"Mark done: " + item.title} tooltip="Mark done" icon={<Icon name="check" size={16} />} onClick={() => onDone(item)} /> : undefined} />)}
  </section>;
}

/** What agents finished in the last day, folded to one row. A row opens its preview (follow up, undo, done). */
export function FinishedWork({ list, onSelect, onHistory }: { list: HomeList; onSelect: (key: string) => void; onHistory: () => void }) {
  const [open, setOpen] = useState(false);
  const items = list.groups.find(g => g.id === "finished")?.items ?? [];
  if (!items.length) return null;
  // The list stops at its limit, failures included: from there on the number is a minimum.
  const cut = list.items.filter(item => item.group === "finished").length >= HOME_FINISHED_MAX;
  return <section className="home-continue" aria-label="Finished work" data-testid="home-finished">
    <BasedLinkRow label={items.length + (cut ? "+" : "") + " finished"} expanded={open} onClick={() => setOpen(v => !v)} icon={<StatusCircle state="done" size={16} />} />
    {open && items.map(item => <BasedLinkRow key={item.key} label={item.title} {...(item.context ? { snippet: item.context } : {})} onClick={() => onSelect(item.key)} />)}
    {open && cut && <BasedLinkRow label="All completed work" onClick={onHistory} />}
  </section>;
}
