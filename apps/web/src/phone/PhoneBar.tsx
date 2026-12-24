// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from "react";
import { unreadCount } from "@based/brain/inbox";
import { BasedDialog, BasedIconButton, BasedNavRow, BasedPicker, BasedSwitcher } from "@based/ui/astryx";
import { Icon, type IconName } from "../icons.js";
import { toggleVoiceNote } from "../inbox/VoiceNote.js";
import { PhoneGestures } from "./PhoneGestures.js";
import { PhoneWriting } from "./PhoneWriting.js";
import { routeIcon, routeTitle } from "../components/TabBar.js";
import { PhoneCapture } from "./PhoneCapture.js";
import { QUICK_NOTE } from "./PhoneQuickActions.js";
import { openPhoneNew, PHONE_CREATE, PHONE_PLUS, phoneNewEntries } from "./phoneNew.js";
import type { PaletteCommand } from "../components/NewPalette.js";
import { PHONE_ASK, PHONE_SEARCH, readLook } from "./look.js";
import { currentArea, phoneNavigation, type Area } from "./navigation.js";
import type { History, Route } from "../shell/router.js";
import { usePhoneHistory } from "./usePhoneHistory.js";
import "./phone.css";
import "./skin.css";
import "./rows.css";
import "./looks.css";

interface PhoneBarProps {
  writable?: boolean;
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
  /** Was sich anlegen lässt; `undefined`: nur lesen. */
  create: readonly PaletteCommand[] | undefined;
}

const labels: Record<Area, string> = {
  home: "Home", notifications: "Inbox", tasks: "Tasks", library: "Library", search: "Search",
  projects: "Projects", chat: "Chat", team: "Agents", drive: "Drive", graph: "Graph", coding: "Coding",
  foryou: "For you", mail: "Mail", calendar: "Calendar", calls: "Meetings", customers: "Contacts",
  connections: "Connections", settings: "Settings", trash: "Trash",
};

// Die aktive Stelle ist gefüllt – aber nur, wo das Zeichen dabei lesbar bleibt: Flächen ohne Innenlinien oder mit
// einem Ausschnitt (Tür, Haken, Linie, Klappe). Zahnrad und Kette bleiben Linien; sonst wird daraus ein Fleck.
const cuts: Partial<Record<IconName, IconName>> = { home: "homeDoor", tasks: "tasksCheck", calendar: "calendarRule", mail: "mailFlap", drive: "driveRule" };
const solid: ReadonlySet<IconName> = new Set(["home", "bell", "chat", "agent", "library", "tasks", "calendar", "mail", "drive"]);

const shortcutKey = "based.phone.shortcut";

function readShortcut() {
  try { return localStorage.getItem(shortcutKey); }
  catch { return null; }
}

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

// The offline line takes space even when the keyboard replaces the tabs. If either
// the available space or the text size changes, keep the insertion point above it.
function watchOfflineEditor() {
  if (typeof ResizeObserver === "undefined") return;
  let reading = false;
  const resize = new ResizeObserver(() => {
    if (reading || navigator.onLine || window.visualViewport?.scale !== 1 || !document.documentElement.hasAttribute("data-phone-typing")) return;
    const field = document.activeElement;
    const panel = field?.closest<HTMLElement>(".panel");
    const selection = document.getSelection();
    if (!field || !panel || !selection?.rangeCount || !selection.isCollapsed || !field.contains(selection.focusNode)) return;
    const caret = selection.getRangeAt(0).getBoundingClientRect();
    const bottom = caret.height ? caret.bottom : field.getBoundingClientRect().bottom;
    const overflow = bottom - panel.getBoundingClientRect().bottom;
    if (overflow > 0) panel.scrollTop += Math.ceil(overflow);
  });
  function watch() {
    resize.disconnect();
    if (navigator.onLine || reading) return;
    const field = document.activeElement;
    const panel = field?.closest(".panel");
    if (field?.matches(".page-body [contenteditable=true]") && panel) {
      resize.observe(panel);
      resize.observe(field);
    }
  }
  function follow() {
    reading = false;
    watch();
  }
  const pause = () => { reading = true; };
  // A network transition must not end a manual scroll. Resume only on input or focus.
  watch();
  for (const event of connectionEvents) window.addEventListener(event, watch);
  document.addEventListener("focusin", follow);
  document.addEventListener("input", follow);
  document.addEventListener("touchmove", pause, { passive: true });
  document.addEventListener("wheel", pause, { passive: true });
  return () => {
    resize.disconnect();
    for (const event of connectionEvents) window.removeEventListener(event, watch);
    document.removeEventListener("focusin", follow);
    document.removeEventListener("input", follow);
    document.removeEventListener("touchmove", pause);
    document.removeEventListener("wheel", pause);
  };
}

export function PhoneBar({ writable, history, route, titles, homePage, ai, advanced, notifications, onHome, onNavigate, onSearch, create }: PhoneBarProps) {
  usePhoneHistory(history, route);
  const [gestures, setGestures] = useState(() => {
    try { return localStorage.getItem("based.phone.gestures") !== "off"; } catch { return true; }
  });
  const [open, setOpen] = useState(false);
  const offline = useSyncExternalStore(subscribeNetwork, () => navigator.onLine === false, () => false);
  useEffect(watchOfflineEditor, []);
  const [choice, setChoice] = useState(readShortcut);
  const { tabs, more, shortcut, options } = phoneNavigation({ ai, advanced }, choice);
  const quickNote = !!writable && !!create?.length && tabs.includes("notifications");
  const onCreate = (at: Element) => openPhoneNew(at, phoneNewEntries(create ?? [], quickNote));
  const createAt = useEffectEvent((e: Event) => {
    const at = (e as CustomEvent<Element | undefined>).detail ?? [...document.querySelectorAll(PHONE_PLUS)].find(el => el.getClientRects().length)
      ?? document.querySelector(PHONE_PLUS);
    if (at && create?.length) onCreate(at);
  });
  useEffect(() => {
    window.addEventListener(PHONE_CREATE, createAt);
    return () => window.removeEventListener(PHONE_CREATE, createAt);
  }, []);
  function choose(id: string) {
    setChoice(id);
    try { localStorage.setItem(shortcutKey, id); } catch { /* Private browsing: session only. */ }
  }
  const overview = !!homePage && ai;
  const onOverview = overview && route.name === "home";
  const active = currentArea(route, homePage);
  const unread = useMemo(() => unreadCount(notifications ?? []), [notifications]);
  const windows = useSyncExternalStore(history.subscribe, () => history.tabs);
  useEffect(() => setOpen(false), [route]);
  // Der Kopf einer Wurzelseite (Suche, Plus) ruft die Hülle über Ereignisse; die Leiste selbst trägt nur Orte und das Mikrofon.
  const searchNow = useEffectEvent(() => onSearch());
  useEffect(() => {
    const search = () => searchNow();
    window.addEventListener(PHONE_SEARCH, search);
    return () => window.removeEventListener(PHONE_SEARCH, search);
  }, []);
  const look = readLook();
  useEffect(() => { document.documentElement.dataset.look = look; }, [look]);
  const ask = () => {
    if (route.name === "home") { window.dispatchEvent(new CustomEvent(PHONE_ASK)); return; }
    onNavigate({ name: "home" });
    setTimeout(() => window.dispatchEvent(new CustomEvent(PHONE_ASK)), 80);
  };

  function go(id: Area) {
    setOpen(false);
    if (id === "home") onHome();
    else if (id === "search") onSearch();
    else onNavigate(destination(id));
  }

  function row(id: Area) {
    const icon = id === "search" ? "search" : id === "projects" ? "teamspace" : id === "customers" ? "person" : routeIcon(destination(id));
    const selected = !onOverview && active === id;
    const label = tabs.includes(id) && id === "connections" ? "Connect" : labels[id];
    return (
      <BasedNavRow key={id} testID={"phone-" + id} label={label} current={selected}
        icon={<Icon name={icon} size={tabs.includes(id) ? 22 : 20} filled={selected && solid.has(icon)} cut={cuts[icon]} />}
        count={id === "notifications" ? Math.min(99, unread) : 0} onClick={() => go(id)} />
    );
  }

  return (
    <>
      <PhoneWriting />
      <PhoneGestures history={history} quickNote={quickNote} enabled={gestures} onSearch={onSearch} onCreate={create?.length ? onCreate : undefined} />
      <p role="status" className="phone-network" data-testid="phone-network">{offline ? "Offline" : null}</p>
      <footer className="phone-dock">
        <div className="phone-bar">
          {look === "sheet" && route.name !== "home" ? <BasedIconButton label="Home" testID="phone-home" icon={<Icon name="home" size={24} filled cut="homeDoor" />} onClick={() => go("home")} /> : null}
          {look !== "desk" ? <button type="button" className="lk-ask" data-testid="phone-ask" onClick={ask}>{route.name === "page" ? "Ask about this page…" : "Ask Based…"}</button> : null}
          {look === "sheet" ? null : <nav className="phone-tabs" aria-label="Main navigation" data-testid="phone-tabs">
            {tabs.map(row)}
            <BasedNavRow label="More" current={open || onOverview || !tabs.includes(active)} icon={<Icon name="more" size={22} />}
              testID="phone-more" onClick={() => setOpen(true)} />
          </nav>}
          {create?.length ? (
            <div className="phone-create">
              <BasedIconButton label="Create" testID="phone-create" icon={<Icon name="plus" size={24} />}
                onClick={() => window.dispatchEvent(new CustomEvent(PHONE_CREATE))} />
            </div>
          ) : null}
          {/* Eine Idee ist einen Daumen entfernt: das Mikrofon nimmt sofort auf (Elija, 22.12.2026). */}
          {quickNote ? (
            <div className="phone-speak">
              <BasedIconButton label="Record an idea" testID="phone-speak" icon={<Icon name="mic" size={24} />}
                onClick={() => window.dispatchEvent(new CustomEvent(QUICK_NOTE, { detail: "voice" }))} />
            </div>
          ) : null}
        </div>
        {tabs.includes("notifications") ? (
          <PhoneCapture inbox={active === "notifications"} writable={!!writable} notifications={notifications}
            openRecording={active === "library" || active === "calls"} openPage={id => onNavigate({ name: "page", id })} openInbox={() => onNavigate(destination("notifications"))} />
        ) : writable ? (
          <BasedIconButton label="Record a voice note" testID="voice-note" icon={<Icon name="mic" />} onClick={toggleVoiceNote} />
        ) : null}
        {open ? (
          <BasedDialog open title="More" onClose={() => setOpen(false)} testID="phone-menu">
            <div className="phone-menu-search">
              <BasedNavRow label="Search" testID="phone-menu-search" icon={<Icon name="search" size={20} />} onClick={() => go("search")} />
              <span className="t-meta">{gestures ? "Swipe up from any tab" : "Find pages across your workspace"}</span>
            </div>
            {[...more].sort((x, y) => Number(x.title === "Manage") - Number(y.title === "Manage")).map(group => (
              <section className="phone-group" key={group.title}>
                {group.title !== "Manage" ? <h2>{group.title}</h2> : null}
                <div>{group.items.map(row)}
                  {overview && group.title === "Workspace" ? (
                    <BasedNavRow label="Overview" testID="phone-overview" current={onOverview}
                      icon={<Icon name="auto" size={20} />} onClick={() => { setOpen(false); onNavigate({ name: "home" }); }} />
                  ) : null}
                </div>
              </section>
            ))}
            {shortcut ? (
              <div className="phone-shortcut">
                <BasedPicker label="Pinned tab" value={shortcut} testID="phone-shortcut"
                  options={options.map(id => ({ id, label: labels[id] }))} onChange={choose} />
              </div>
            ) : null}
            {windows.length > 1 ? (
              <section className="phone-group">
                <h2>Open tabs</h2>
                <div>{windows.map(tab => (
                  <BasedNavRow key={tab.id} label={routeTitle(tab.route, titles)} current={tab.id === history.activeID}
                    icon={<Icon name={routeIcon(tab.route)} />} onClick={() => { setOpen(false); history.activate(tab.id); }} />
                ))}</div>
              </section>
            ) : null}
            <details className="phone-guide">
              <summary>Gestures</summary>
              <BasedSwitcher label="Swipe shortcuts" fill value={gestures ? "on" : "off"}
                items={[{ id: "on", label: "On" }, { id: "off", label: "Off" }]}
                onChange={value => {
                  setGestures(value === "on");
                  try { localStorage.setItem("based.phone.gestures", value); } catch { /* Session only. */ }
                }} />
              <dl>
                <dt>Find a page</dt><dd>Swipe up from any tab or pull down at the top of a page.</dd>
                {quickNote && <><dt>Quick note</dt><dd>Swipe up from the plus button.</dd></>}
                <dt>Switch tabs</dt><dd>Slide along the bar. Lift on the tab you want.</dd>
                <dt>Home</dt><dd>Swipe sideways between Pages, Agenda and Ask.</dd>
                <dt>History</dt><dd>Swipe in from the left edge to go back, or from the right to go forward.</dd>
                <dt>Rows</dt><dd>Swipe left to finish or clear a row: complete a task, archive mail, mark a notification done. Swipe right for its date, for unread mail, or to open it.</dd>
                <dt>Touch and hold</dt><dd>Opens the menu of a row, card or link. In lists, on boards and at a to-do’s checkbox, keep holding and drag to move it.</dd>
                {writable && <><dt>Writing</dt><dd>Swipe left on the toolbar for formatting. Swipe right for block tools. Swipe down to hide the keyboard.</dd></>}
              </dl>
              <p className="t-meta">Slide back to where you started to cancel.</p>
            </details>
          </BasedDialog>
        ) : null}
      </footer>
    </>
  );
}
