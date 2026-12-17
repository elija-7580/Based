// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { unreadCount } from "@based/brain/inbox";
import { BasedDialog, BasedIconButton, BasedNavRow } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { routeIcon, routeTitle } from "../components/TabBar.js";
import { currentArea, phoneNavigation, type Area } from "./navigation.js";
import type { History, Route } from "../shell/router.js";
import "./phone.css";

interface PhoneBarProps {
  history: History;
  route: Route;
  titles: ReadonlyMap<string, string>;
  homePage: string | undefined;
  ai: boolean;
  advanced: boolean;
  notifications: Parameters<typeof unreadCount>[0] | undefined;
  onHome: () => void;
  onNavigate: (r: Route) => void;
  onSearch: () => void;
  onCreate: (() => void) | undefined;
}

const labels: Record<Area, string> = {
  home: "Home", notifications: "Inbox", tasks: "Tasks", library: "Library", search: "Search",
  projects: "Projects", chat: "Chat", team: "Agents", drive: "Drive", graph: "Graph", coding: "Coding",
  foryou: "For you", mail: "Mail", calendar: "Calendar", calls: "Meetings", customers: "Contacts",
  connections: "Connections", settings: "Settings", trash: "Trash",
};

function destination(id: Exclude<Area, "search">): Route {
  if (id === "projects") return { name: "team", tab: "projects" };
  if (id === "calls") return { name: "meetings" };
  if (id === "customers") return { name: "customers", view: "people" };
  return { name: id };
}

// Check again on return from suspension. Connectivity alone cannot confirm a successful sync.
const connectionEvents = ["offline", "online", "pageshow"] as const;
function subscribeNetwork(update: () => void) {
  for (const event of connectionEvents) window.addEventListener(event, update);
  document.addEventListener("visibilitychange", update);
  return () => {
    for (const event of connectionEvents) window.removeEventListener(event, update);
    document.removeEventListener("visibilitychange", update);
  };
}

export function PhoneBar({ history, route, titles, homePage, ai, advanced, notifications, onHome, onNavigate, onSearch, onCreate }: PhoneBarProps) {
  const [open, setOpen] = useState(false);
  const offline = useSyncExternalStore(subscribeNetwork, () => navigator.onLine === false, () => false);
  const { tabs, more } = phoneNavigation({ ai, advanced });
  const active = currentArea(route, homePage);
  const unread = useMemo(() => unreadCount(notifications ?? []), [notifications]);
  const windows = useSyncExternalStore(history.subscribe, () => history.tabs);
  useEffect(() => setOpen(false), [route]);

  function go(id: Area) {
    setOpen(false);
    if (id === "home") onHome();
    else if (id === "search") onSearch();
    else onNavigate(destination(id));
  }

  function row(id: Area) {
    const icon = id === "search" ? "search" : id === "projects" ? "teamspace" : id === "customers" ? "person" : routeIcon(destination(id));
    return (
      <BasedNavRow key={id} testID={"phone-" + id} label={labels[id]} current={active === id}
        icon={<Icon name={icon} size={tabs.includes(id) ? 22 : 20} filled={active === id} cut={id === "home" ? "homeDoor" : undefined} />}
        count={id === "notifications" ? Math.min(99, unread) : 0} onClick={() => go(id)} />
    );
  }

  return (
    <>
      <p role="status" className="phone-network" data-testid="phone-network">{offline ? "Offline" : null}</p>
      <div className="phone-bar">
        <nav className="phone-tabs" aria-label="Main navigation" data-testid="phone-tabs">
          {tabs.map(row)}
          <BasedNavRow label="More" current={open || !tabs.includes(active)} icon={<Icon name="more" size={22} />}
            testID="phone-more" onClick={() => setOpen(true)} />
        </nav>
        {onCreate ? (
          <div className="phone-create">
            <BasedIconButton label="Create" testID="phone-create" icon={<Icon name="plus" size={24} />} onClick={onCreate} />
          </div>
        ) : null}
      </div>
      {open ? (
        <BasedDialog open title="More" onClose={() => setOpen(false)} testID="phone-menu">
          {!tabs.includes("search") ? <div className="phone-search">{row("search")}</div> : null}
          {more.map(group => (
            <section className="phone-group" key={group.title}>
              <h2>{group.title}</h2>
              <div>{group.items.map(row)}</div>
            </section>
          ))}
          {windows.length > 1 ? (
            <section className="phone-group">
              <h2>Open tabs</h2>
              <div>{windows.map(tab => (
                <BasedNavRow key={tab.id} label={routeTitle(tab.route, titles)} current={tab.id === history.activeID}
                  icon={<Icon name={routeIcon(tab.route)} />} onClick={() => { setOpen(false); history.activate(tab.id); }} />
              ))}</div>
            </section>
          ) : null}
        </BasedDialog>
      ) : null}
    </>
  );
}
