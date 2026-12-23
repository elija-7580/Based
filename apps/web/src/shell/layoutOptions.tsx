// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useSyncExternalStore } from "react";
import { BasedButton, BasedCheck, BasedSwitcher } from "@based/ui/astryx";

export interface LayoutOptions {
  actions: "compact" | "regular" | "large";
  create: boolean;
  railLabels: boolean;
  calendar: boolean;
  briefing: boolean;
  progress: boolean;
  notes: boolean;
  lastMeeting: boolean;
  projects: boolean;
  view: "all" | "agents" | "tasks";
  /** Ansicht der Bühne auf Home. */
  stage: "overview" | "timeline";
}

const defaults: LayoutOptions = {
  actions: "regular", create: true, railLabels: false, calendar: true, briefing: true, progress: false,
  notes: false, lastMeeting: false, projects: true, view: "all", stage: "overview",
};

export function readLayout(raw: unknown): LayoutOptions {
  const o = raw as Partial<LayoutOptions> | null;
  const result = { ...defaults };
  if (o?.actions === "large" || o?.actions === "compact") result.actions = o.actions;
  if (o?.stage === "timeline") result.stage = o.stage;
  if (o?.view === "agents" || o?.view === "tasks") result.view = o.view;
  for (const key of ["create", "railLabels", "calendar", "briefing", "progress", "notes", "lastMeeting", "projects"] as const) {
    if (typeof o?.[key] === "boolean") result[key] = o[key];
  }
  // The old default wrote notes=true even when only sidebar size changed.
  if (!Object.hasOwn(o ?? {}, "lastMeeting") && o?.notes === true) result.notes = false;
  return result;
}

const key = "based.layout.v1";
const listeners = new Set<() => void>();
let current: LayoutOptions | undefined;
function snapshot() {
  if (!current) {
    try { current = readLayout(JSON.parse(localStorage.getItem(key) ?? "null")); }
    catch { current = defaults; }
  }
  return current;
}
function listen(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export const useLayoutOptions = () => useSyncExternalStore(listen, snapshot);
export function updateLayout(patch: Partial<LayoutOptions>) {
  current = readLayout({ ...snapshot(), ...patch });
  try { localStorage.setItem(key, JSON.stringify(current)); } catch { /* Session only */ }
  listeners.forEach(notify => notify());
}

export const workViews = [{ id: "all", label: "All" }, { id: "agents", label: "Agents" }, { id: "tasks", label: "Tasks" }];
const sizes = [{ id: "compact", label: "Compact" }, { id: "regular", label: "Default" }, { id: "large", label: "Large" }];

export function LayoutOptionsPanel({ area }: { area: "sidebar" | "overview" }) {
  const prefs = useLayoutOptions();
  const check = (id: "create" | "railLabels" | "calendar" | "progress" | "briefing" | "notes" | "lastMeeting" | "projects", label: string) =>
    <BasedCheck label={label} checked={prefs[id]} onChange={on => updateLayout({ [id]: on })} />;
  return <section className="layout-options" data-testid={area + "-layout"}>
    {area === "sidebar" ? <>
      <strong className="t-label">Create and Search</strong>
      <BasedSwitcher label="Shortcut size" value={prefs.actions} items={sizes}
        onChange={v => updateLayout({ actions: v === "large" || v === "compact" ? v : "regular" })} />
      {check("create", "Show Create")}
      {check("railLabels", "Show names when collapsed")}
    </> : <>
      <strong className="t-label">Work list</strong>
      <BasedSwitcher label="Default work view" items={workViews} value={prefs.view}
        onChange={v => updateLayout({ view: v === "agents" || v === "tasks" ? v : "all" })} />
      <p className="t-desc">Decisions that need you stay visible in every view.</p>
      {check("calendar", "Calendar and events")}
      {check("briefing", "Daily briefing")}
      {check("progress", "Work progress")}
      {check("projects", "Projects")}
      {prefs.calendar && check("lastMeeting", "Last meeting")}
      {check("notes", "Quick actions for pages")}
      <div className="form-pull"><BasedButton label="Restore overview" variant="ghost" onClick={() => updateLayout({ ...defaults, create: prefs.create, actions: prefs.actions, railLabels: prefs.railLabels })} /></div>
    </>}
  </section>;
}
