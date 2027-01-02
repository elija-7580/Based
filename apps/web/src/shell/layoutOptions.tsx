// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useSyncExternalStore } from "react";
import { BasedButton, BasedCheck, BasedSwitcher } from "@based/ui/astryx";
import { chooseHome, classicHome } from "../home/dailyHome.js";

export interface LayoutOptions {
  actions: "compact" | "regular" | "large";
  create: boolean;
  railLabels: boolean;
  calendar: boolean;
  /** `true` is a choice. `false` is not: home/dailyHome.ts decides then, and shows Daily Home unless classic was chosen. */
  daily: boolean;
  briefing: boolean;
  progress: boolean;
  /** „Jump back in“ auf Home. Hieß bis 25. 12. 2026 `notes` und war von selbst aus. */
  recent: boolean;
  lastMeeting: boolean;
  projects: boolean;
  view: "all" | "agents" | "tasks";
  /**
   * Seitenbaum (Teamspaces, Private) in der Leiste. Elija 24.12.2026: „warum es Private überhaupt geben soll, wenn es
   * eh eine Library gibt“ – ohne Haken zeigt die Leiste nur Favorites und Recent, alle Seiten stehen in der Library.
   */
  pageTree: boolean;
  /** Ansicht der Bühne auf Home. */
  stage: "overview" | "timeline";
}

// Build-Schalter BASED_PAGE_TREE_DEFAULT=on (vite.config.ts): nur der E2E-Build zeigt den Seitenbaum ohne eigene Wahl.
declare const __BASED_PAGE_TREE_DEFAULT__: boolean | undefined;
const PAGE_TREE_DEFAULT: boolean = typeof __BASED_PAGE_TREE_DEFAULT__ === "boolean" ? __BASED_PAGE_TREE_DEFAULT__ : false;

const defaults: LayoutOptions = {
  actions: "regular", create: true, railLabels: false, calendar: true, daily: false, briefing: true, progress: false,
  recent: true, lastMeeting: false, projects: true, pageTree: PAGE_TREE_DEFAULT, view: "all", stage: "overview",
};

export function readLayout(raw: unknown): LayoutOptions {
  const o = raw as Partial<LayoutOptions> | null;
  const result = { ...defaults };
  if (o?.actions === "large" || o?.actions === "compact") result.actions = o.actions;
  if (o?.stage === "timeline") result.stage = o.stage;
  if (o?.view === "agents" || o?.view === "tasks") result.view = o.view;
  for (const key of ["create", "railLabels", "calendar", "daily", "briefing", "progress", "recent", "lastMeeting", "projects", "pageTree"] as const) {
    if (typeof o?.[key] === "boolean") result[key] = o[key];
  }
  return result;
}

const key = "based.layout.v1";
const listeners = new Set<() => void>();
let current: LayoutOptions | undefined;
function stored(): LayoutOptions | undefined {
  try { const raw = localStorage.getItem(key); return raw ? readLayout(JSON.parse(raw)) : undefined; }
  catch { return undefined; }
}
const snapshot = () => (current ??= stored() ?? defaults);
/** Ein anderes Fenster hat etwas umgestellt (Astra, E15-012). */
function onStorage(e: StorageEvent) {
  if (e.key !== null && e.key !== key) return;
  current = undefined;
  listeners.forEach(notify => notify());
}
function listen(fn: () => void) {
  if (!listeners.size) window.addEventListener("storage", onStorage);
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
    if (!listeners.size) window.removeEventListener("storage", onStorage);
  };
}
export const currentLayout = (): LayoutOptions => snapshot();
export const useLayoutOptions = () => useSyncExternalStore(listen, snapshot);
export function updateLayout(patch: Partial<LayoutOptions>) {
  // Auf den gespeicherten Stand, nicht auf den gelesenen: Ein anderes Fenster kann inzwischen anderes geändert haben.
  current = readLayout({ ...(stored() ?? snapshot()), ...patch });
  try { localStorage.setItem(key, JSON.stringify(current)); } catch { /* Session only */ }
  listeners.forEach(notify => notify());
}

export const workViews = [{ id: "all", label: "All" }, { id: "agents", label: "Agents" }, { id: "tasks", label: "Tasks" }];

/** „Customize this page“ auf Today. In den Einstellungen stehen dieselben Angaben als Schalter (screens/settings/sections.tsx). */
export function LayoutOptionsPanel() {
  const prefs = useLayoutOptions();
  const classic = useSyncExternalStore(classicHome.subscribe, classicHome.get);
  const check = (id: "calendar" | "progress" | "briefing" | "recent" | "lastMeeting" | "projects", label: string) =>
    <BasedCheck label={label} checked={prefs[id]} onChange={on => updateLayout({ [id]: on })} />;
  return <section className="layout-options" data-testid="overview-layout">
    <BasedCheck label="Daily Home on desktop" checked={prefs.daily || !classic} onChange={on => chooseHome(on ? "daily" : "classic")} />
    <strong className="t-label">Work list</strong>
    <BasedSwitcher label="Default work view" items={workViews} value={prefs.view}
      onChange={v => updateLayout({ view: v === "agents" || v === "tasks" ? v : "all" })} />
    {check("calendar", "Calendar and events")}
    {check("briefing", "Daily briefing")}
    {check("progress", "Work progress")}
    {check("projects", "Projects")}
    {prefs.calendar && check("lastMeeting", "Last meeting")}
    {check("recent", "Recent pages")}
    <div className="form-pull"><BasedButton label="Restore defaults" variant="ghost" onClick={() => updateLayout({ ...defaults, create: prefs.create, actions: prefs.actions, railLabels: prefs.railLabels, pageTree: prefs.pageTree })} /></div>
  </section>;
}
