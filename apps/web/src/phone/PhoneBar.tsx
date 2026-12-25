// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { unreadCount } from "@based/brain/inbox";
import { BasedAskField, BasedIconButton, BasedNavRow } from "@based/ui/astryx";
import { Icon, type IconName } from "../icons.js";
import { toggleVoiceNote } from "../inbox/VoiceNote.js";
import { PhoneGestures } from "./PhoneGestures.js";
import { withoutSlide } from "./pageSlide.js";
import { PhoneWriting } from "./PhoneWriting.js";
import { PhoneCapture } from "./PhoneCapture.js";
import { openPhoneNew, PHONE_CREATE, PHONE_PLUS, phoneNewEntries } from "./phoneNew.js";
import type { MenuEntry } from "@based/ui/native";
import type { PaletteCommand } from "../components/NewPalette.js";
import { PHONE_ASK, PHONE_SEARCH, PHONE_SECTION, QUICK_NOTE } from "./phoneEvents.js";
import { phoneGestures, phoneShortcut } from "./phonePrefs.js";
import { capsuleNavigation, currentArea, phoneNavigation, PLACE_LABEL, type Area } from "./navigation.js";
import { destination, placeIcon } from "./places.js";
import type { StoreClient } from "../worker/client.js";
import type { History, Route } from "../shell/router.js";
import { usePhoneHistory } from "./usePhoneHistory.js";
import { barsPort, followBars } from "../mobile/nativeBars.js";
import { closeNativeSearch, nativeScreens } from "../mobile/nativeScreens.js";
import { systemSymbol } from "../mobile/systemSymbols.js";
import { scrollBehavior } from "../shell/motion.js";
import "./phone.css";
import "./skin.css";
import "./rows.css";
import "./console.css";
import "./native.css";

// Das Blatt zum Fragen lädt nach dem Start im Hintergrund, damit es beim ersten Tipp sofort da ist.
const loadAsk = () => import("./PhoneAsk.js");
const PhoneAsk = lazy(() => loadAsk().then((m) => ({ default: nativeScreens() ? m.NativeAsk : m.PhoneAsk })));
// Lässt sich der Hinweis nicht laden, fehlt nur er; die Leiste bleibt.
const ModelMissing = lazy(() => import("./ModelMissing.js").catch((): Pick<typeof import("./ModelMissing.js"), "default"> => ({ default: () => null })));

interface PhoneBarProps {
  client?: StoreClient;
  writable?: boolean;
  history: History;
  route: Route;
  titles: ReadonlyMap<string, string>;
  ai: boolean;
  advanced: boolean;
  notifications: Parameters<typeof unreadCount>[0] | undefined;
  onHome: () => void;
  onNavigate: (r: Route) => void;
  onSearch: () => void;
  /** Was sich anlegen lässt; `undefined`: nur lesen. */
  create: readonly PaletteCommand[] | undefined;
}

// Die aktive Stelle ist gefüllt – aber nur, wo das Zeichen dabei lesbar bleibt: Flächen ohne Innenlinien oder mit
// einem Ausschnitt (Tür, Haken, Linie, Klappe). Zahnrad und Kette bleiben Linien; sonst wird daraus ein Fleck.
const cuts: Partial<Record<IconName, IconName>> = { home: "homeDoor", tasks: "tasksCheck", calendar: "calendarRule", mail: "mailFlap", drive: "driveRule" };
const solid: ReadonlySet<IconName> = new Set(["home", "bell", "chat", "agent", "library", "tasks", "calendar", "mail", "drive"]);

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

/**
 * Die Konsole (Elijá, 24.12.2026: „nah an Linear“, gebaut um „kurze anfragen, ideen geben, sachen approven, kurz was
 * nachschauen“; am Abend: „die Ui Elemente mehr wie Notion und linear“): oben das Feld zum Fragen, darunter wie bei
 * Linear eine schwebende Leiste nur mit Zeichen und daneben ein eigener runder Knopf, das Mikrofon für eine Idee. Die
 * Namen liest der Screenreader und zeigt das Streichen über die Leiste. Kein „More“: Orte zeigt die Suche.
 */
export function PhoneBar({ client, writable, history, route, titles, ai, advanced, notifications, onHome, onNavigate, onSearch, create }: PhoneBarProps) {
  usePhoneHistory(history, route);
  const gestures = useSyncExternalStore(phoneGestures.subscribe, phoneGestures.get) !== "off";
  const choice = useSyncExternalStore(phoneShortcut.subscribe, phoneShortcut.get);
  const offline = useSyncExternalStore(subscribeNetwork, () => navigator.onLine === false, () => false);
  useEffect(watchOfflineEditor, []);
  const { tabs } = phoneNavigation({ ai, advanced }, choice);
  // In der iPhone-App sind es andere Reiter: Kapseln oben, die Suche liegt unten (mobile/nativeBars.ts).
  const capsules = capsuleNavigation({ ai, advanced }, choice);
  const quickNote = !!writable && !!create?.length && tabs.includes("notifications");
  const onCreate = (at: Element) => openPhoneNew(at, phoneNewEntries(create ?? [], quickNote));
  const createAt = useEffectEvent((e: Event) => {
    const at = (e as CustomEvent<Element | undefined>).detail ?? [...document.querySelectorAll(PHONE_PLUS)].find(el => el.getClientRects().length)
      ?? document.querySelector(".phone-dock");
    if (at && create?.length) onCreate(at);
  });
  const active = currentArea(route);
  const [missing, setMissing] = useState(false);
  const unread = useMemo(() => unreadCount(notifications ?? []), [notifications]);
  const [asking, setAsking] = useState<{ taskID?: string | undefined }>();
  const searchNow = useEffectEvent(() => onSearch());
  // Das Blatt für Fragen liegt bereit, bevor man tippt. Ohne AI (auch auf beta) wird es nie geladen.
  useEffect(() => {
    if (!ai) return;
    const warm = setTimeout(() => void loadAsk().catch(() => undefined), 1500);
    return () => clearTimeout(warm);
  }, [ai]);
  useEffect(() => {
    const search = () => searchNow();
    const ask = (e: Event) => setAsking({ taskID: (e as CustomEvent<string | undefined>).detail ?? undefined });
    window.addEventListener(PHONE_CREATE, createAt);
    window.addEventListener(PHONE_SEARCH, search);
    window.addEventListener(PHONE_ASK, ask);
    return () => {
      window.removeEventListener(PHONE_CREATE, createAt);
      window.removeEventListener(PHONE_SEARCH, search);
      window.removeEventListener(PHONE_ASK, ask);
    };
  }, []);

  function go(id: Area) {
    if (id === "search") onSearch();
    else if (id === "home" && !ai) onHome();
    else onNavigate(destination(id));
  }

  // In der iPhone-App zeichnet iOS Leiste und Kopf (mobile/nativeBars.ts); was hier steht, bleibt als Quelle im DOM.
  const last = useRef<Area>("home");
  if ((barsPort() ? capsules.tabs as Area[] : tabs).includes(active)) last.current = active;
  const bars = useRef<ReturnType<typeof followBars>>(undefined);
  const barTabs = useEffectEvent(() => ({
    tabs: capsules.tabs.map((id) => ({ id, label: PLACE_LABEL[id], symbol: systemSymbol(placeIcon(id))!, ...(id === "notifications" && unread ? { badge: Math.min(99, unread) } : {}) })),
    tab: last.current, ...(ai && writable ? { ask: missing ? "Ask Based… (no model yet)" : "Ask Based…" } : {}), ...(writable ? { speak: quickNote ? "Record an idea" : "Record a voice note" } : {}),
    workspace: client?.getState().outline?.workspaceName.trim() || "Workspace", ...(writable && create?.length ? { creates: true as const } : {}),
    // Eine Unterhaltung, ein Projekt, ein Agent liegen eine Ebene tiefer: Dort führt „Zurück“ hinaus.
    ...(active !== "search" && capsules.tabs.includes(active) && route.name === destination(active).name && !["id", "thread", "item", "plan", "page"].some((key) => (route as Record<string, unknown>)[key]) ? { root: true as const } : {}),
  }));
  const barTab = useEffectEvent((id: string) => {
    if (id !== "search") closeNativeSearch();
    // Die Agenda ist in der App ein Schritt innerhalb von Home; die Kapsel führt an dessen Anfang.
    if (id === "home") window.dispatchEvent(new CustomEvent(PHONE_SECTION, { detail: "pages" }));
    // Wie in jeder iPhone-App: ein zweiter Tipp auf denselben Ort führt an seinen Anfang.
    if (id === active) document.querySelector(".shell[data-phone] .panel")?.scrollTo({ top: 0, behavior: scrollBehavior() });
    withoutSlide(() => go(id as Area));
  });
  const barSpeak = useEffectEvent((kind: "voice" | "text") => {
    if (quickNote) window.dispatchEvent(new CustomEvent(QUICK_NOTE, { detail: kind }));
    else toggleVoiceNote();
  });
  const barCreate = useEffectEvent(() => phoneNewEntries(create ?? [], quickNote));
  // Alles, was keine eigene Kapsel hat, hinter dem Zeichen des Workspace: ein Tipp, kein Umweg über Home.
  const barPlaces = useEffectEvent((): MenuEntry[] => {
    const entry = (id: Area): MenuEntry => ({ label: PLACE_LABEL[id], icon: placeIcon(id), run: () => barTab(id) });
    const last: Area[] = ["settings", "trash"];
    return [...capsules.places.filter((id) => !last.includes(id)).map(entry), { separator: true }, ...capsules.places.filter((id) => last.includes(id)).map(entry)];
  });
  useLayoutEffect(() => {
    const port = barsPort();
    if (!port) return;
    bars.current = followBars(port, () => barTabs(), { tab: (id) => barTab(id), ask: () => setAsking({}), speak: (kind) => barSpeak(kind), create: () => barCreate(), places: () => barPlaces() });
    return () => bars.current?.stop();
  }, []);
  useEffect(() => { bars.current?.update(); });

  function row(id: Area) {
    const icon = placeIcon(id), selected = active === id;
    return (
      <BasedNavRow key={id} testID={"phone-" + id} label={id === "connections" ? "Connect" : PLACE_LABEL[id]} current={selected}
        icon={<Icon name={icon} size={24} filled={selected && solid.has(icon)} cut={cuts[icon]} />}
        count={id === "notifications" ? Math.min(99, unread) : 0} onClick={() => go(id)} />
    );
  }
  // Auf Home ist das Feld offen da; anderswo bleibt die Konsole eine Zeile hoch, fragen geht dort über den Kopf.
  const field = ai && !!writable && active === "home";
  const page = route.name === "page" ? { id: route.id, title: titles.get(route.id)?.trim() || "this page" } : undefined;

  return (
    <>
      <PhoneWriting />
      <PhoneGestures history={history} quickNote={quickNote} enabled={gestures} onSearch={onSearch} onCreate={create?.length ? onCreate : undefined} />
      <p role="status" className="phone-network" data-testid="phone-network">{offline ? "Offline" : null}</p>
      <footer className="phone-dock">
        <div className="phone-bar" data-ask={field ? "" : undefined}>
          {field ? <BasedAskField testID="phone-ask" label="Ask Based…" note={missing ? "No model yet" : undefined} onClick={() => setAsking({})} /> : null}
          {tabs.includes("notifications") ? (
            <PhoneCapture inbox={active === "notifications"} writable={!!writable} notifications={notifications}
              openRecording={false} openPage={id => onNavigate({ name: "page", id })} openInbox={() => onNavigate(destination("notifications"))} />
          ) : null}
          <div className="phone-row">
          <nav className="phone-tabs" aria-label="Main navigation" data-testid="phone-tabs">
            {tabs.map(row)}
          </nav>
          {/* Eine Idee ist einen Daumen entfernt: tippen nimmt sofort auf, halten öffnet die getippte Notiz. */}
          {writable ? (
            <div className="phone-speak">
              {quickNote ? <BasedIconButton label="Record an idea" testID="phone-speak" icon={<Icon name="mic" size={26} />}
                onClick={() => window.dispatchEvent(new CustomEvent(QUICK_NOTE, { detail: "voice" }))} />
                : <BasedIconButton label="Record a voice note" testID="voice-note" icon={<Icon name="mic" size={26} />} onClick={toggleVoiceNote} />}
            </div>
          ) : null}
          </div>
        </div>
      </footer>
      {ai && writable && client ? <Suspense fallback={null}><ModelMissing client={client} onChange={setMissing} /></Suspense> : null}
      {asking && client ? <Suspense fallback={null}>
        <PhoneAsk key={asking.taskID ?? "new"} client={client} taskID={asking.taskID} page={page} create={create} onClose={() => setAsking(undefined)} onNavigate={onNavigate} />
      </Suspense> : null}
    </>
  );
}
