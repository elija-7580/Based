// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Seitenkopf für alle Bereiche (Elija 13.12.2026, Karte „Sollen alle Bereiche denselben Seitenkopf bekommen?“ → Ja).
// Vorher hatten nur Seiten oben Zurück/Vor und einen Pfad; Bereiche (Inbox, Tasks, Agents, People …) begannen direkt
// mit ihrem Titel, der je Bereich an anderer Stelle stand. Jetzt steht über jedem Bereich dieselbe Zeile wie über einer
// Seite: Zurück/Vor (⌘[ ⌘]) und der Pfad „Bereich / Ort“. Der Bereich darin führt zu seiner Startansicht.
import { commandVisible } from "./beta.js";
import { hiddenRoute } from "./hiddenRoute.js";
import { BasedMenu, BasedIconButton, BasedPageHeader, BasedSwitcher, visibleKeys } from "@based/ui/astryx";
import { useContext, useSyncExternalStore, type MouseEvent } from "react";
import { Icon } from "../icons.js";
import { NAV } from "./sidebarNav.js";
import { routeToHash, type PaneHistory, type Route } from "./router.js";
import "./breadcrumbs.css";
import { ActivePane, areaSlot, useAreaHead, useAreaSidebarShown } from "./areaSidebar.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { TABS } from "../team/tabs.js";
import { DRIVE_TABS } from "../drive/tabs.js";
import { driveSources } from "../drive/cloudTypes.js";
import { useCallKind } from "../calls/kind.js";
import { appLook, appLooks } from "../apps/look.js";
import { CALENDAR_PLACES, calendarPlace } from "./areaPlaces.js";

/** Bereich der Icon-Leiste und Ort darin, für den Pfad. Rein, getestet. */
export function areaCrumbs(route: Route, /** Die offene Aufnahme ist eine Sprachnotiz (calls/kind.ts). */ voice = false): { area: string; root: Route; mid?: { label: string; route: Route }; place?: string } | undefined {
  const name = (id: string) => NAV.find((n) => n.id === id)?.name ?? id;
  switch (route.name) {
    case "notifications":
    case "foryou": return { area: name("notifications"), root: { name: "notifications" },
      place: route.name === "foryou" && route.at ? "Suggestion lists" : "Notifications" };
    case "home": return { area: name("home"), root: { name: "home" } };
    case "library": return { area: name("library"), root: { name: "library" } };
    case "templates": return { area: name("library"), root: { name: "library" }, place: "Templates" };
    case "graph": return { area: name("library"), root: { name: "library" }, place: "Graph" };
    case "drive": return { area: name("library"), root: { name: "library" }, place: DRIVE_TABS.find(t => t.id === route.view)?.label ?? (route.source ? driveSources[route.source] : "Drive") };
    case "apps": return { area: name("library"), root: { name: "library" }, place: "Apps" };
    case "app": return { area: "Apps", root: { name: "apps" }, place: appLook(route.id)?.name ?? "App" };
    case "customers": {
      const list = route.view?.startsWith("pipeline") ? "Pipelines" : route.view === "companies" ? "Companies" : route.view === "sales" ? "Follow-ups" : "People";
      return { area: name("library"), root: { name: "library" }, place: list,
        ...(list === "People" ? {} : { mid: { label: name("customers"), route: { name: "customers" } } }) };
    }
    // Detailseiten: die Liste als Zwischenglied (ersetzt den eigenen „‹ Customers“-/„‹ Calls“-Knopf der Seite)
    case "customer": return { area: name("library"), root: { name: "library" }, ...(route.kind === "company"
      ? { mid: { label: "Companies", route: { name: "customers", view: "companies" } }, place: "Company" }
      : { mid: { label: name("customers"), route: { name: "customers" } }, place: "Person" }) };
    case "tasks": return { area: name("tasks"), root: { name: "tasks" } };
    case "team": return route.plan ? { area: name("team"), root: { name: "team" }, place: "Plans" } : route.tab === "projects" ? { area: "Projects", root: { name: "team", tab: "projects" } } : { area: name("team"), root: { name: "team" }, place: !route.tab || route.tab === "agents" ? "Agents" : TABS.find((t) => t.id === route.tab)?.label ?? "Agents" };
    case "agent": return { area: name("team"), root: { name: "team" }, mid: { label: "Runs", route: { name: "team", tab: "runs" } }, place: "Run" };
    case "project": return { area: "Projects", root: { name: "team", tab: "projects" }, place: "Overview" };
    case "coding": return { area: name("coding"), root: { name: "coding" } };
    case "chat": return undefined;
    case "mail": return { area: name("mail"), root: { name: "mail" } };
    case "calendar": return { area: name("calendar"), root: { name: "calendar" } };
    case "meetings": return commandVisible("calls")
      ? { area: name("calendar"), root: { name: "calendar" }, place: "Meetings" }
      : { area: name("library"), root: { name: "library" }, place: "Meetings" };
    case "calls": return { area: name("calendar"), root: { name: "calendar" }, place: route.voice ? "Voice notes" : "Meetings" };
    case "call": return { area: name("calendar"), root: { name: "calendar" }, mid: voice ? { label: "Voice notes", route: { name: "calls", voice: true } } : { label: "Meetings", route: { name: "meetings" } }, place: "Details" };
    case "connections": return { area: name("settings"), root: { name: "settings" }, place: "Connections" };
    case "trash": return { area: name("trash"), root: { name: "trash" } };
    default: return undefined;
  }
}

/** Bereiche ohne eigenen Titel im Inhalt: der Ort im Pfad ist ihre Überschrift (Agents, 21.12.2026). */
const ownTitle = new Set(["home", "project", "agent", "customer", "call"]);
const titled = (route: Route) => !ownTitle.has(route.name) && !(route.name === "team" && !!route.plan) && !(route.name === "drive" && !!route.file);

/** Zeigen beide denselben Ort? Projects und Agents, Meetings und Voice notes teilen sich nur die Ansicht (Astra, E15-019). */
function samePlace(a: Route, b: Route): boolean {
  const [x, y] = [areaCrumbs(a), areaCrumbs(b)];
  return routeToHash(a) === routeToHash(b) || (!!x && !!y && x.area === y.area && x.place === y.place && x.mid?.label === y.mid?.label);
}

export function SplitMenu({ route, ai, homePage, onSplit }: {
  route: Route; ai: boolean; homePage: string | undefined; onSplit: (r: Route) => void;
}) {
  const items = NAV.flatMap(({ id, name }) => {
    if (id !== "tasks" && id !== "home" && id !== "team" && id !== "library" && id !== "notifications" && id !== "calendar" && id !== "mail" && id !== "customers" && id !== "calls") return [];
    const dest: Route = id === "calls" ? { name: "meetings" } : id === "home" && homePage ? { name: "page", id: homePage } : { name: id };
    if ((id === "calls" && hiddenRoute({ name: "calls" }, ai)) || samePlace(route, dest) || hiddenRoute(dest, ai)) return [];
    return [{ label: id === "calls" ? "Meetings" : name, onSelect: () => onSplit(dest) }];
  });
  if (ai && !(route.name === "team" && route.tab === "projects")) items.unshift({ label: "Projects", onSelect: () => onSplit({ name: "team", tab: "projects" }) });
  if (ai && route.name !== "chat") items.push({ label: "Chat", onSelect: () => onSplit({ name: "chat" }) });
  return items.length ? <BasedMenu label="Split view" icon={<Icon name="split" size={16} />} items={items} variant="ghost" align="end" /> : null;
}

export function HistoryButtons({ history }: { history: PaneHistory }) {
  return (
    <>
        <BasedIconButton label="Back" tooltip={`Back (${visibleKeys("Mod+[")})`} disabled={!history.canBack} icon={<Icon name="back" size={18} />} onClick={() => history.back()} />
        <BasedIconButton label="Forward" tooltip={`Forward (${visibleKeys("Mod+]")})`} disabled={!history.canForward} icon={<Icon name="forward" size={18} />} onClick={() => history.forward()} />
    </>
  );
}

export function AreaTopbar({ route, history, onNavigate, splitMenu }: {
  route: Route; history: PaneHistory; onNavigate: (r: Route) => void; splitMenu?: React.ReactNode;
}) {
  useSyncExternalStore(history.subscribe, () => `${history.canBack}/${history.canForward}`);
  const sideShown = useAreaSidebarShown();
  const phone = useIsPhone();
  // Steht der Bereich schon als Kopf über seiner Spalte daneben, nennt der Pfad ihn nicht noch einmal (Elijá 26.12.2026).
  const head = useAreaHead();
  const active = useContext(ActivePane);
  const place = useSyncExternalStore(areaSlot.subscribe, areaSlot.place, () => "");
  const voice = useCallKind(route.name === "call" ? route.id : undefined) === "voiceNote";
  useSyncExternalStore(appLooks.subscribe, appLooks.get);
  const crumbs = areaCrumbs(route, voice);
  if (!crumbs) return null;
  // Am Telefon heißt der Eingang im Kopf wie in der Leiste darunter.
  const inbox = route.name === "notifications" || (route.name === "foryou" && !route.at);
  const raw: typeof crumbs = phone && inbox ? { area: crumbs.area, root: crumbs.root } : crumbs;
  // „Agents / Agents“, „People / People“: heißt der Ort wie der Bereich, steht nur der Bereich da (15.12.2026).
  const c: NonNullable<ReturnType<typeof areaCrumbs>> = raw.place === raw.area && !raw.mid ? { area: raw.area, root: raw.root } : raw;
  const named = head === c.area;
  // Hat der Bereich in der Route keinen Ort, nennt ihn seine Spalte: „Inbox“ statt zweimal „Mail“ (Elija 01.01.2027).
  // Ein Lauf heißt wie seine Arbeit, auch ohne Spalte; die nicht aktive Hälfte kennt ihn nicht und sagt „Run“.
  const title = (route.name === "agent" && active && place) || (c.place ?? (named && place ? place : c.area));
  const go = (event: MouseEvent<HTMLAnchorElement>, target: Route) => {
    event.preventDefault();
    if (routeToHash(target) !== routeToHash(route) || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      onNavigate(target);
      return;
    }
    // Scope the jump to this pane, including in split view.
    const panel = event.currentTarget.closest(".panel");
    // Library opens with the heading focused. A second visit via its breadcrumb
    // takes the user straight to the search field, keeping any active filters.
    const search = route.name === "library" && panel?.querySelector<HTMLInputElement>('.lib-search input[type="search"]');
    if (search) {
      search.focus();
      return;
    }
    const heading = panel?.querySelector<HTMLElement>("h1, [role=heading]");
    if (heading) {
      if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
    const content = panel?.querySelector<HTMLElement>(".content");
    content?.scrollTo({ top: 0 });
    panel?.scrollTo({ top: 0 });
  };
  const here = <a href={"#" + routeToHash(route)} className="crumb-destination" title={title} onClick={e => go(e, route)}>{title}</a>;
  return (
    <BasedPageHeader className="topbar area-topbar t-desc" testID="area-topbar" title={title}
      current={titled(route) ? <h1 className="area-title" {...(route.name === "library" ? { "data-route-focus": "", tabIndex: -1 } : {})}>{here}</h1> : here}
      history={<HistoryButtons history={history} />} path={
        (c.place ? [...(named ? [] : [{ label: c.area, route: c.root }]), ...(c.mid ? [c.mid] : [])] : []).map((l) => (
          <span key={l.label} className="crumb">
            <a className="crumb-link" aria-label={l.label} title={l.label} href={"#" + routeToHash(l.route)} onClick={e => go(e, l.route)}>
              <span className="crumb-label">{l.label}</span>
            </a>
            <span className="crumb-sep" aria-hidden="true">/</span>
          </span>
        ))
      }>
      {/* Orte eines Bereichs stehen in seiner Leiste; nur ohne Leiste übernimmt der Umschalter hier. */}
      {!sideShown && commandVisible("calls") && (route.name === "calendar" || route.name === "meetings" || route.name === "calls") &&
        <span className="time-navigation"><BasedSwitcher label="Calendar areas" value={calendarPlace(route) ?? "calendar"} items={CALENDAR_PLACES.map(({ id, label }) => ({ id, label }))}
          onChange={v => onNavigate(CALENDAR_PLACES.find(p => p.id === v)?.route ?? { name: "calendar" })} /></span>}
      <span className="area-actions" data-area-actions="" />
      {splitMenu ? <span className="area-split">{splitMenu}</span> : null}
      <span className="area-more" data-area-more="" />
    </BasedPageHeader>
  );
}
