// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Seitenkopf für alle Bereiche (Elija 13.12.2026, Karte „Sollen alle Bereiche denselben Seitenkopf bekommen?“ → Ja).
// Vorher hatten nur Seiten oben Zurück/Vor und einen Pfad; Bereiche (Inbox, Tasks, Agents, People …) begannen direkt
// mit ihrem Titel, der je Bereich an anderer Stelle stand. Jetzt steht über jedem Bereich dieselbe Zeile wie über einer
// Seite: Zurück/Vor (⌘[ ⌘]) und der Pfad „Bereich / Ort“. Der Bereich darin führt zu seiner Startansicht.
import { hiddenRoute } from "./hiddenRoute.js";
import { BasedMenu, BasedIconButton } from "@based/ui/astryx";
import { useSyncExternalStore } from "react";
import { Icon } from "../icons.js";
import { NAV } from "./sidebarNav.js";
import { routeToHash, type PaneHistory, type Route } from "./router.js";
import { TABS } from "../team/tabs.js";

/** Bereich der Icon-Leiste und Ort darin, für den Pfad. Rein, getestet. */
export function areaCrumbs(route: Route): { area: string; root: Route; mid?: { label: string; route: Route }; place?: string } | undefined {
  const name = (id: string) => NAV.find((n) => n.id === id)?.name ?? id;
  switch (route.name) {
    case "notifications": return { area: name("notifications"), root: { name: "notifications" }, place: "Notifications" };
    case "foryou": return { area: name("notifications"), root: { name: "notifications" }, place: "For you" };
    case "home": return { area: name("home"), root: { name: "home" } };
    case "library": return { area: name("library"), root: { name: "library" }, place: "Pages" };
    case "graph": return { area: name("library"), root: { name: "library" }, place: "Graph" };
    case "drive": return { area: name("library"), root: { name: "library" }, place: "Drive" };
    case "customers": {
      const list = route.view?.startsWith("pipeline") ? "Pipelines" : route.view === "companies" ? "Companies" : route.view === "sales" ? "Follow-ups" : "People";
      return { area: name("customers"), root: { name: "customers" }, place: list };
    }
    // Detailseiten: die Liste als Zwischenglied (ersetzt den eigenen „‹ Customers“-/„‹ Calls“-Knopf der Seite)
    case "customer": return { area: name("customers"), root: { name: "customers" }, place: "Contact" };
    case "tasks": return { area: name("tasks"), root: { name: "tasks" } };
    case "team": return { area: name("team"), root: { name: "team" }, place: !route.tab || route.tab === "agents" ? "Overview" : TABS.find((t) => t.id === route.tab)?.label ?? "Overview" };
    case "agent": return { area: name("team"), root: { name: "team" }, place: "Run" };
    case "project": return { area: name("team"), root: { name: "team" }, place: "Project" };
    // Coding und Chat sind Arbeitsflächen über die ganze Höhe mit eigenem Kopf: ohne gemeinsamen Kopf.
    case "coding": case "chat": return undefined;
    case "mail": return { area: name("mail"), root: { name: "mail" } };
    case "calendar": return { area: name("calendar"), root: { name: "calendar" } };
    case "calls": case "meetings": return { area: name("calendar"), root: { name: "calendar" }, place: "Calls" };
    case "call": return { area: name("calendar"), root: { name: "calendar" }, mid: { label: "Calls", route: { name: "calls" } }, place: "Recording" };
    case "connections": return { area: name("settings"), root: { name: "settings" }, place: "Connections" };
    case "trash": return { area: name("trash"), root: { name: "trash" } };
    default: return undefined;
  }
}

export function SplitMenu({ route, ai, homePage, onSplit }: {
  route: Route; ai: boolean; homePage: string | undefined; onSplit: (r: Route) => void;
}) {
  const items = NAV.flatMap(({ id, name }) => {
    if (id !== "tasks" && id !== "home" && id !== "team" && id !== "library" && id !== "notifications" && id !== "calendar") return [];
    const dest: Route = id === "home" && homePage ? { name: "page", id: homePage } : { name: id };
    if (route.name === id || routeToHash(route) === routeToHash(dest) || hiddenRoute(dest, ai)) return [];
    return [{ label: name, onSelect: () => onSplit(dest) }];
  });
  return items.length ? <BasedMenu label="Split view" items={items} variant="ghost" align="end" /> : null;
}

export function AreaTopbar({ route, history, onNavigate, splitMenu }: {
  route: Route; history: PaneHistory; onNavigate: (r: Route) => void; splitMenu?: React.ReactNode;
}) {
  useSyncExternalStore(history.subscribe, () => `${history.canBack}/${history.canForward}`);
  const raw = areaCrumbs(route);
  if (!raw) return null;
  // „Agents / Agents“, „People / People“: heißt der Ort wie der Bereich, steht nur der Bereich da (15.12.2026).
  const c: NonNullable<ReturnType<typeof areaCrumbs>> = raw.place === raw.area && !raw.mid ? { area: raw.area, root: raw.root } : raw;
  return (
    <header className="topbar area-topbar t-desc" data-testid="area-topbar">
      <div className="history-buttons">
        <BasedIconButton label="Back" tooltip="Back (⌘[)" disabled={!history.canBack} icon={<Icon name="back" size={18} />} onClick={() => history.back()} />
        <BasedIconButton label="Forward" tooltip="Forward (⌘])" disabled={!history.canForward} icon={<Icon name="forward" size={18} />} onClick={() => history.forward()} />
      </div>
      <nav aria-label="Breadcrumb" className="breadcrumb">
        {(c.place ? [{ label: c.area, route: c.root }, ...(c.mid ? [c.mid] : [])] : []).map((l) => (
          <span key={l.label} className="crumb">
            {/* Führt der Teil dorthin, wo man schon ist (Library → Pages), ist er Text statt eines toten Links. */}
            {routeToHash(l.route) === routeToHash(route) ? <span className="crumb-label">{l.label}</span> : (
              <a className="crumb-link" href={"#" + routeToHash(l.route)} onClick={(e) => { e.preventDefault(); onNavigate(l.route); }}>
                <span className="crumb-label">{l.label}</span>
              </a>
            )}
            <span aria-hidden="true">/</span>
          </span>
        ))}
        <span className="crumb-current" aria-current="page">{c.place ?? c.area}</span>
      </nav>
      {splitMenu ? <span className="area-split">{splitMenu}</span> : null}
    </header>
  );
}
