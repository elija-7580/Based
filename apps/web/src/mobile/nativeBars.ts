// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Leiste, Kopf, Menüs und Rückfragen der iPhone-App sind Elemente von iOS (Elijá, 24.12.2026: „Kann man da nicht
// einfach die nativen Elemente nehmen? Wie bei publit“). Diese Datei ist die Web-Seite davon: Sie liest den Kopf, den
// ein Bereich ohnehin zeichnet, schickt ihn als Beschreibung an die Hülle (apps/mobile/ios/App/NativeBars.swift) und
// drückt den Knopf, den man dort antippt. Bereiche brauchen deshalb nichts Eigenes für das iPhone.
// Regeln: docs/design/elements.md, „Telefon“.
import { weekStartForLocale } from "@based/core";
import { pickEntry, setSystemUI, systemItems, systemMenuOf, type MenuEntry, type SystemMenuItem } from "@based/ui/native";
import { appearanceStore, type Appearance } from "../appearance.js";
import { scrollBehavior } from "../shell/motion.js";
import { weekStartPref } from "../shell/storage.js";
import { phoneGestures, phoneHaptics } from "../phone/phonePrefs.js";
import { settleTicks } from "./nativeTicks.js";
import { systemSymbol } from "./systemSymbols.js";

type Theme = Appearance["theme"];
export interface BarTab { id: string; label: string; symbol: string; badge?: number }
export interface BarAction { id: string; label: string; symbol?: string; menu?: boolean; on?: boolean; disabled?: boolean; /** Legt etwas an: steht in der Hülle unten rechts statt oben. */ create?: true }
export interface BarRect { x: number; y: number; width: number; height: number }
export interface BarHead { title: string; subtitle?: string; showsTitle: boolean; back?: string; /** „Zurück“ führt einen Schritt innerhalb des Bereichs zurück (die Agenda auf Home). */ step?: true; actions: BarAction[]; covered: boolean; /** Etwas liegt schon darüber, aber noch steht nicht fest, ob iOS es zeichnet: So lange zählt kein Tipp. */ settles?: true; /** Schirm, den SwiftUI zeichnet (nativeScreens.ts); was dort noch vom Web kommt, liegt in `islands`. */ screen?: string; islands?: BarRect[]; /** Der erste Start und die Tour: keine Leisten. */ plain?: true; /** Mehrere Zeilen werden gewählt: Ihre Leiste steht statt der unteren Zeile. */ picks?: true }
export interface BarRecording { label: string; time?: string; action?: string; live: boolean }
export interface BarState extends BarHead { tabs: BarTab[]; tab: string; ask?: string; speak?: string; /** Gehalten bietet das Mikrofon auch die getippte Notiz an. */ types?: true; recording?: BarRecording; /** Gewählte Farbe; „system“ überlässt sie iOS. Aufgelöst geschickt, hinge die App nach dem ersten Mal fest. */ look: Theme; /** Haptik abgeschaltet. */ still?: true; /** „Swipe gestures“ ist aus: Dann wischen auch Kapseln und Ränder nicht. */ swipes?: false; /** Erster Tag der Woche (0 ist Sonntag), wie ihn der Kalender hat: für jede Datumsauswahl der Hülle (Android, #682). */ weekStart?: number; /** Name des Workspace: sein Zeichen steht oben links und öffnet die übrigen Orte (`places`). */ workspace?: string; /** Der Workspace auf diesem Gerät: Ihm gehört, was die Hülle an Angefangenem behält. Fehlt bei Gästen. */ room?: string; /** Der offene Schirm ist der Anfang seines Reiters: oben stehen die Kapseln statt „Zurück“. */ root?: true; /** Es lässt sich etwas anlegen (Menü `create`). */ creates?: true }
export interface BarHandlers { tab(id: string): void; ask(): void; speak(kind: "voice" | "text"): void; create(): readonly MenuEntry[]; places(): readonly MenuEntry[] }

interface Port { postMessage(message: unknown): Promise<unknown> }
export const barsPort = (): Port | undefined =>
  (window as Window & { webkit?: { messageHandlers?: { basedBars?: Port } } }).webkit?.messageHandlers?.basedBars;

/** Vor dem ersten Rendern: Menüs und Rückfragen kommen ab jetzt vom System. */
export function installSystemUI(port = barsPort()) {
  if (!port) return;
  setSystemUI({
    symbol: systemSymbol,
    menu: async (items, at) => { const i = await port.postMessage({ op: "menu", items, at }); return typeof i === "number" && i >= 0 ? i : undefined; },
    confirm: async (ask) => await port.postMessage({ op: "confirm", ask }) === true,
  });
}

const HEAD_BUTTONS = ":is(.area-actions, .area-more, .page-tools, .phone-home-tools) button";
/** Eine Zeile „an der Seite“ ist ein Popover ohne `open`; am Telefon nimmt auch sie den ganzen Schirm. Ein geschlossenes Popover von Astryx steht mit `aria-modal` weiter im Baum. */
const MODAL = ":is(dialog[open], [aria-modal=true]:not(dialog, [popover]:not(:popover-open) *), dialog:has(.row-peek-body):not([popover]:not(:popover-open))):not([data-native-sheet])";
/** Was über einem Schirm aus SwiftUI liegt und einen Tipp braucht: Hinweise mit „Undo“, wartende Aufnahmen. */
const ISLAND = ".based-toast, .app-notice, .vh-toast";
/** Auswahl und Blätter einer Liste (Filter, Sort …): über einem Schirm aus SwiftUI bekommt das Web dafür alle Finger. */
const OVER = ".dbui-popover:not([data-native-sheet], [popover]:not(:popover-open))";
/** Am ersten Wort erkennt man, was anlegt; jeder Bereich nennt es gleich (elements.md, „Knöpfe und Menüs“). */
const CREATES = /^(new|compose)\b/i;
const ids = new WeakMap<Element, string>();
let count = 0;
const idOf = (el: Element) => { let id = ids.get(el); if (!id) ids.set(el, id = "b" + ++count); return id; };
/** Der Name des Bereichs, wo ihn jemand liest: Projekt und Agent halten den im Kopf versteckt und zeigen ihren eigenen. */
const TITLES = [".topbar .area-title", ".project-page-title h1", ".title-input", ".settings-screen .kit h1", ".settings-leave strong, .settings-title h1", ".topbar .crumb-current"];
const drawn = (el: Element | null | undefined): el is HTMLElement => !!el && el.getClientRects().length > 0;
/** Was in einem Feld steht, sagt `value`; `textContent` wäre dort der Stand vom ersten Zeichnen. Auch Knöpfe haben `value`, aber leer. */
const text = (el: Element | null | undefined) => (el?.matches("input, textarea") ? (el as HTMLInputElement).value : el?.textContent)?.trim() ?? "";
/** Der Name eines Knopfs ohne die Taste, die am Desktop daneben steht („Assign task N“). */
const nameOf = (el: Element) => {
  const own = el.cloneNode(true) as Element;
  for (const key of own.querySelectorAll("kbd, .based-kbd, [aria-hidden=true]")) key.remove();
  const seen = text(own), label = el.getAttribute("aria-label");
  return label && !(seen && label.startsWith(seen)) ? label : seen;
};

/** Was der Kopf des offenen Bereichs gerade sagt. `buttons` merkt sich, welcher Knopf zu welcher Kennung gehört. */
export function readHead(buttons: Map<string, HTMLElement>, asks: boolean, doc: Document = document): BarHead {
  buttons.clear();
  const panel = doc.querySelector(".shell[data-phone] .panel:not([data-slide])");
  const home = panel?.querySelector(".phone-home-head");
  const add = (el: HTMLElement) => { const id = idOf(el); buttons.set(id, el); return id; };
  // Eine offene Nachricht hat ihre Knöpfe bei sich; „New idea“ und „More“ gehören zur Liste.
  const list = !panel?.querySelector(".inbox[data-open]");
  const actions = [...list && panel?.querySelectorAll<HTMLElement>(HEAD_BUTTONS) || []].filter((el) => drawn(el) && !(asks && el.dataset.testid === "topbar-ai")).map((el): BarAction => {
    const icon = el.querySelector<SVGElement>("svg[data-icon]");
    const label = nameOf(el);
    const base = systemSymbol(icon?.dataset.icon, label);
    const symbol = base && icon?.dataset.filled !== undefined ? base + ".fill" : base;
    return { id: add(el), label, ...(symbol ? { symbol } : {}),
      ...(el.dataset.testid === "phone-head-create" || systemMenuOf(el) ? { menu: true } : {}),
      ...(el.dataset.testid === "phone-head-create" || CREATES.test(label) ? { create: true as const } : {}),
      ...(el.getAttribute("aria-pressed") === "true" ? { on: true } : {}),
      ...((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true" ? { disabled: true } : {}) };
  });
  // Erst der Schritt innerhalb des Bereichs (offene Nachricht, Abschnitt der Einstellungen), dann der Verlauf.
  const way = (buttons: string) => [...panel?.querySelectorAll<HTMLButtonElement>(buttons) ?? []].find((el) => drawn(el) && !el.disabled && el.getAttribute("aria-disabled") !== "true");
  const step = way(":is(.inbox-back, .settings-back, .settings-leave, [data-native-back]) button"), back = step ?? way(".history-buttons button[aria-label=Back]");
  // Der große Titel steht im Inhalt. Erst wenn er unter den Kopf gerollt ist, steht der Name oben.
  const titles = TITLES.flatMap((name) => [...panel?.querySelectorAll(name) ?? []]);
  const big = home?.querySelector("h1") ?? titles.find((el) => drawn(el) && getComputedStyle(el).visibility !== "hidden") ?? titles.find(drawn) ?? titles[0];
  const small = home?.querySelector("small");
  // Ein Gespräch zeichnet seinen Namen nirgends: In der Hülle steht er oben.
  const named = panel?.querySelector<HTMLElement>("[data-native-title]")?.dataset.nativeTitle;
  const title = named ?? (home ? text(big).slice(0, text(big).length - text(small).length) : text(big));
  const screen = doc.querySelector<HTMLElement>("[data-native-page=search]") ?? panel?.querySelector<HTMLElement>("[data-native-page]");
  const top = parseFloat(getComputedStyle(doc.documentElement).getPropertyValue("--bar-top")) || 0;
  return { title, ...(small ? { subtitle: text(small) } : {}), showsTitle: named !== undefined || !drawn(big) || big.getBoundingClientRect().bottom <= top + 4,
    ...(back ? { back: add(back) } : {}), ...(step ? { step: true as const } : {}), actions, covered: !!doc.querySelector(MODAL) || !!screen && !!doc.querySelector(OVER), ...(screen ? { screen: screen.dataset.nativePage! } : {}), ...(screen?.dataset.nativePicks !== undefined ? { picks: true as const } : {}), ...(panel?.querySelector(".welcome") ? { plain: true as const } : {}) };
}

/** Wo über dem Schirm von SwiftUI ein Hinweis liegt. Sein Platz hängt am Schirm (phone/native.css, `data-native-screen`): erst den setzen, dann messen. */
const readIslands = (doc: Document = document): BarRect[] => [...doc.querySelectorAll(ISLAND)].filter(drawn).map((el) => el.getBoundingClientRect())
  .map(({ x, y, width, height }) => ({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }));

export function readRecording(doc: Document = document): BarRecording | undefined {
  const bar = doc.querySelector<HTMLElement>(".based-recording");
  if (!bar) return;
  const time = text(bar.querySelector(".based-recording-time")), action = text(bar.querySelector("button"));
  return { label: text(bar.querySelector(".based-recording-label")), ...(time ? { time } : {}), ...(action ? { action } : {}), live: bar.dataset.tone === "live" };
}

type Given = Pick<BarState, "tabs" | "tab" | "ask" | "speak" | "types" | "workspace" | "room" | "root" | "creates">;

/** Hält die Leisten der Hülle auf dem Stand der Seite, bis die zurückgegebene Funktion läuft. */
/** So lange (ms) darf ein Dialog brauchen, bis feststeht, ob iOS ihn zeichnet. Etwas mehr, als NativePanel.tsx sammelt. */
const HOLD = 100;
/** So lange (ms) bleibt der letzte Schirm der Hülle stehen, während der nächste lädt. Danach sagt das Web selbst, dass es lädt. */
const WAIT = 600;
const PAGE = "[data-native-page=search], .shell[data-phone] .panel:not([data-slide]) [data-native-page]";
const LOADS = ".shell[data-phone] .panel:not([data-slide]) :is(.screen-loading, .page-opening)";

export function followBars(port: Port, given: () => Given, on: BarHandlers) {
  const root = document.documentElement;
  const buttons = new Map<string, HTMLElement>();
  // `taken`: Die Hülle hat schon einmal Leisten gezeichnet. `freed`: Sie kann es nicht, also zeigt das Web seine eigenen.
  let sent = "", frame = 0, misses = 0, over = 0, held = 0, taken = false, freed = false, stopped = false, again: ReturnType<typeof setTimeout> | undefined, late: ReturnType<typeof setTimeout> | undefined;
  // Je Knopf das Menü, das iOS dafür zuletzt geholt hat: Zwei Menüs dicht hintereinander vertauschen ihre Zeilen nicht.
  const open = new Map<string, readonly MenuEntry[]>();
  // Zwischen zwei Schirmen lädt der nächste. Bis dahin liegt das Web durchsichtig über dem letzten, statt kurz „Opening…“ darüberzulegen.
  const waits = (screen: boolean) => {
    const loads = !screen && !freed && (held > 0 || !!root.dataset.nativeScreen) && [...document.querySelectorAll(LOADS)].some(drawn);
    if (loads && !held) { held = performance.now(); setTimeout(soon, WAIT); } else if (!loads) held = 0;
    root.toggleAttribute("data-native-waits", loads && performance.now() - held < WAIT);
  };
  const send = () => {
    frame = 0;
    if (stopped) return;
    const now = given();
    const head = readHead(buttons, !!now.ask);
    // Ein Projekt und der Chat haben ihr eigenes Eingabefeld samt Mikrofon: kein zweites darunter.
    if (drawn(document.querySelector(".shell[data-phone] .panel:not([data-slide]) .composer-field"))) { delete now.ask; delete now.speak; }
    // Die Suche ist in SwiftUI ein eigener Tab mit ihrem Feld, darunter steht kein zweites.
    if (head.screen?.startsWith("chat:")) { delete now.ask; delete now.speak; }
    // Sie liegt über dem Schirm, von dem man kam. Dessen „Zurück“ gehört nicht ihr: Sie schließt sich selbst.
    if (head.screen === "search") { now.tab = "search"; delete now.ask; delete now.speak; delete head.back; }
    // Einen Schritt tiefer steht oben „Zurück“ statt der Kapseln, sonst führte aus der Agenda nichts Sichtbares hinaus.
    else if (head.step) delete now.root;
    delete head.step;
    waits(!!head.screen);
    if (head.screen && !freed) root.dataset.nativeScreen = head.screen; else delete root.dataset.nativeScreen;
    // Fast jeder Dialog wird gleich ein Blatt von iOS (NativePanel.tsx). Bis das feststeht, bleibt der Schirm: Sonst zuckte er für ein Bild weg.
    if (head.covered && head.screen && !root.hasAttribute("data-bars-covered")) {
      over ||= performance.now();
      if (performance.now() - over < HOLD) { head.covered = false; head.settles = true; clearTimeout(late); late = setTimeout(soon, HOLD); }
    } else over = 0;
    // Unter einem Blatt verschwinden die Leisten; der Inhalt dahinter soll dabei nicht springen.
    if (head.covered !== root.hasAttribute("data-bars-covered")) {
      const css = getComputedStyle(root);
      for (const key of ["--bar-top", "--bar-bottom"]) {
        if (head.covered) root.style.setProperty(key, css.getPropertyValue(key));
        else root.style.removeProperty(key);
      }
      root.toggleAttribute("data-bars-covered", head.covered);
    }
    const islands = head.screen ? readIslands() : [];
    if (islands.length) head.islands = islands;
    const recording = readRecording();
    const state: BarState = { ...now, ...head, ...(recording ? { recording } : {}), look: appearanceStore.get().theme, ...(phoneHaptics.get() === "off" ? { still: true as const } : {}), ...(phoneGestures.get() === "off" ? { swipes: false as const } : {}), weekStart: weekStartPref.get() ?? weekStartForLocale() };
    const next = JSON.stringify(state);
    if (next === sent) return;
    sent = next;
    void port.postMessage({ op: "bars", state }).then(() => {
      misses = 0; taken = true;
      if (freed && !stopped) { freed = false; root.setAttribute("data-native-bars", ""); soon(); }
    }, () => {
      if (stopped) return;
      sent = "";
      // Beim Start kann die Hülle noch nicht bereit sein. Bleibt sie stumm, holt es die nächste Änderung nach.
      if (++misses <= 5) { clearTimeout(again); again = setTimeout(soon, 300 * misses); }
      // Hat sie noch nie eine gezeichnet, gäbe es sonst gar keine Leiste.
      else if (!taken && !freed) { freed = true; root.removeAttribute("data-native-bars"); root.removeAttribute("data-native-waits"); delete root.dataset.nativeScreen; }
    });
  };
  const soon = () => { frame ||= requestAnimationFrame(send); };
  const api = {
    tab: (id: string) => { settleTicks(); on.tab(id); }, ask: on.ask, speak: on.speak,
    press: (id: string) => { settleTicks(); const el = buttons.get(id); if (drawn(el) && el.getAttribute("aria-disabled") !== "true") el.click(); },
    /** Knopf im Kopf, oder eines der beiden Menüs, die es überall gibt: `create` und `places`. */
    menu: (id: string): SystemMenuItem[] => {
      const el = buttons.get(id);
      const entries = id === "create" ? on.create() : id === "places" ? on.places() : !el ? [] : el.dataset.testid === "phone-head-create" ? on.create() : systemMenuOf(el) ?? [];
      // Ein Menü, das ohne Wahl zuging, meldet sich nicht: Ist sein Knopf fort, braucht es niemand mehr.
      for (const old of open.keys()) if (!buttons.has(old) && old !== "create" && old !== "places") open.delete(old);
      open.set(id, entries);
      return systemItems(entries);
    },
    pick: (id: string, index: number) => { const entries = open.get(id); open.delete(id); if (entries) pickEntry(entries, index); },
    // Ein Tipp auf die Uhr führt an den Anfang. Based rollt in Flächen der Seite, die iOS nicht kennt.
    top: () => {
      const at = [...document.querySelectorAll("dialog[open]")].at(-1) ?? document.querySelector(".shell[data-phone] .panel");
      for (const el of at ? [at, ...at.querySelectorAll("*")] : []) if (el.scrollTop > 0) el.scrollTo({ top: 0, behavior: scrollBehavior() });
    },
    recording: () => document.querySelector<HTMLElement>(".based-recording button")?.click(),
  };
  root.setAttribute("data-native-bars", "");
  (window as Window & { basedBars?: typeof api }).basedBars = api;
  const seen = new MutationObserver(() => {
    // Das Warten gilt noch vor dem nächsten Bild: Kommt der Ladezustand mitten in einem, läuft `send` erst im nächsten, und dieses eine zeigte das Web.
    if (!held && !freed && root.dataset.nativeScreen && !document.querySelector(PAGE)) waits(false);
    soon();
  });
  seen.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["open", "aria-label", "aria-pressed", "aria-disabled", "disabled", "data-open", "data-filled", "data-icon", "data-route", "data-tone", "aria-modal", "data-native-page", "data-native-title", "data-native-back", "data-native-picks", "data-native-sheet"] });
  const theme = new MutationObserver(soon);
  theme.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  document.addEventListener("scroll", soon, { capture: true, passive: true });
  document.addEventListener("input", soon, { capture: true, passive: true });
  window.addEventListener("resize", soon);
  // Ein Popover geht auf und zu, ein Hinweis rückt an seinen Platz, ohne dass sich am DOM etwas ändert.
  document.addEventListener("toggle", soon, true);
  const settled = (e: Event) => { if (e.target instanceof Element && e.target.matches(ISLAND)) soon(); };
  document.addEventListener("transitionend", settled);
  const quiet = [phoneHaptics.subscribe(soon), phoneGestures.subscribe(soon), weekStartPref.subscribe(soon)];
  send();
  return { update: soon, stop() {
    stopped = true;
    for (const end of quiet) end();
    cancelAnimationFrame(frame); clearTimeout(again); clearTimeout(late);
    seen.disconnect(); theme.disconnect();
    document.removeEventListener("scroll", soon, { capture: true });
    document.removeEventListener("input", soon, { capture: true });
    window.removeEventListener("resize", soon);
    document.removeEventListener("toggle", soon, true);
    document.removeEventListener("transitionend", settled);
    delete (window as Window & { basedBars?: typeof api }).basedBars;
    for (const key of ["--bar-top", "--bar-bottom"]) root.style.removeProperty(key);
    root.removeAttribute("data-native-bars"); root.removeAttribute("data-native-waits"); delete root.dataset.nativeScreen; root.removeAttribute("data-bars-covered");
    void port.postMessage({ op: "bars", state: null }).catch(() => undefined);
  } };
}
