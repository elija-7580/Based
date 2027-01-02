// BSD-155: kleine Bausteine der Datenbank-Oberfläche: Popover (mit Stapel, Escape, Klick außerhalb),
// Menüeinträge, Icons (2-px-Strich, 24er-Raster, runde Enden), Options-Pillen.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { RUN_ROW_PROPERTIES, RUN_ROW_STATUSES, runRowStatusOption, type PropertySchema } from "@based/core";
import { circleOf, PriorityIcon, priorityOf, StatusCircle, type CircleState } from "@based/ui";
import { useAskGuard } from "@based/ui/astryx";
import { optionTone } from "./logic/values.js";

// MARK: Popover

interface StackEntry { el: HTMLElement; anchor: Element | null; close: (by?: "escape") => void | false }
const stack: StackEntry[] = [];
let listening = false;

/**
 * Abnahme G-3: Über dem obersten Popover liegt eine Auswahl der Shell (modaler Dialog für „@“ in einer Textzelle).
 * Solange sie offen ist, gehören Escape und Klicks ihr; das Popover darunter bleibt offen. Gibt das Freigeben zurück.
 */
let held = 0;
export function holdPopovers(): () => void {
  held++;
  let done = false;
  return () => { if (!done) { done = true; held--; } };
}

/**
 * Hat der letzte Druck auf die Maus ein Popover geschlossen? Dann ist der Klick damit verbraucht: Flächen, die auf einen
 * bloßen Klick etwas anlegen (Tag im Kalender), fragen hier nach. Gilt einmal.
 */
let dismissed = false;
export function dismissedPopover(): boolean {
  const was = dismissed;
  dismissed = false;
  return was;
}

function onPointerDown(e: Event) {
  dismissed = false;
  refused = false;
  if (held) return;
  const top = stack[stack.length - 1];
  const t = e.target as Node | null;
  if (!top || !t) return;
  if (top.el.contains(t) || top.anchor?.contains(t)) return;
  dismissed = true;
  // Bleibt das Feld offen (eine Zahl, die keine ist), gilt der Klick nur ihm: Er öffnet nicht nebenbei das nächste Feld,
  // das diesem den Platz nähme.
  if (top.close() !== false) return;
  refused = true;
  e.preventDefault();
  e.stopPropagation();
}
let refused = false;
function onClick(e: Event) {
  if (!refused) return;
  refused = false;
  e.preventDefault();
  e.stopPropagation();
}
/** Wird gerade ein Zeichen zusammengesetzt (Japanisch, Chinesisch, Akzente)? Dann gehören Enter und Escape der Eingabehilfe. */
export const composing = (e: { keyCode: number; nativeEvent?: { isComposing: boolean }; isComposing?: boolean }): boolean =>
  (e.nativeEvent ?? e).isComposing === true || e.keyCode === 229;
function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape" || held || composing(e)) return;
  const top = stack[stack.length - 1];
  if (!top) return;
  e.stopPropagation();
  e.preventDefault();
  top.close("escape");
}
function listen() {
  if (listening || typeof document === "undefined") return;
  listening = true;
  document.addEventListener("mousedown", onPointerDown, true);
  document.addEventListener("click", onClick, true);
  // Losgelassen, ohne dass ein Klick daraus wurde (Ziehen): Der nächste ist wieder ein gewöhnlicher.
  document.addEventListener("mouseup", () => { setTimeout(() => { refused = false; }, 0); }, true);
  document.addEventListener("keydown", onKey, true);
}

export type Anchor = HTMLElement | DOMRect | { x: number; y: number };

export interface PopoverProps {
  anchor: Anchor;
  /** `escape`: mit der Taste geschlossen; sonst durch einen Klick daneben. `false`: Es bleibt offen, der Klick ist damit verbraucht. */
  onClose: (by?: "escape") => void | false;
  children: ReactNode;
  label?: string;
  className?: string;
  /** Breite wie der Anker (Zellen-Editoren). */
  matchWidth?: boolean;
  /** Über den Anker legen statt darunter (Zellen-Editoren). */
  cover?: boolean;
  role?: string;
  /** Ändert sich der Wert (z. B. die Unterseite der Ansichts-Einstellungen), wird das Popover neu ins Fenster gerückt. */
  layoutKey?: unknown;
}

/**
 * Offenes Top-Layer-Element (modaler Dialog, Drawer), in dem der Anker liegt. Ein Popover am <body> läge darunter
 * und wäre bei einem modalen Dialog nicht bedienbar – es wird deshalb dort hineingehängt und selbst ins Top Layer
 * gehoben (Popover-API), damit weder Transform noch Overflow des Dialogs es verschieben oder abschneiden.
 */
function topLayerHost(anchor: Anchor): HTMLElement | null {
  if (typeof document === "undefined") return null;
  if (anchor instanceof HTMLElement) return anchor.closest<HTMLElement>("dialog[open], [popover]");
  try {
    const modal = document.querySelectorAll<HTMLElement>("dialog:modal");
    return modal[modal.length - 1] ?? null;
  } catch {
    return null;
  }
}

/** BSD-238: Wohin der Fokus in einem neuen Popover gehört – das Feld, sonst der erste Menüeintrag. */
const focusTarget = (el: HTMLElement): HTMLElement | null =>
  el.querySelector<HTMLElement>("[data-autofocus]") ?? el.querySelector<HTMLElement>("input, textarea, select") ?? el.querySelector<HTMLElement>("[role=menuitem]:not(:disabled)");

const rectOf = (a: Anchor): DOMRect => (a instanceof HTMLElement ? a.getBoundingClientRect() : "width" in a ? a : new DOMRect(a.x, a.y, 0, 0));

export function Popover({ anchor, onClose, children, label, className, matchWidth, cover, role = "dialog", layoutKey }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden", top: 0, left: 0 });
  const host = useMemo(() => topLayerHost(anchor), [anchor]);
  const placed = useRef<{ anchor: Anchor; top: number } | null>(null);

  // 28. 12.: Geht am Tablet die Tastatur auf, wird das Fenster niedriger. Das Popover blieb, wo es war, und die Auswahl
  // stand hinter der Tastatur (Astra, N024). Jetzt kommt es mit seinem Anker wieder ins Fenster.
  const [room, setRoom] = useState(0);
  useEffect(() => {
    let high = window.innerHeight, wide = window.innerWidth;
    const moved = () => {
      if (window.innerHeight === high && window.innerWidth === wide) return;
      wide = window.innerWidth;
      high = window.innerHeight;
      if (anchor instanceof HTMLElement && anchor.isConnected && anchor.getBoundingClientRect().bottom > high) anchor.scrollIntoView({ block: "nearest", inline: "nearest" });
      placed.current = null;
      setRoom((n) => n + 1);
    };
    window.addEventListener("resize", moved);
    return () => window.removeEventListener("resize", moved);
  }, [anchor]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (host) try { el.showPopover(); } catch { /* schon offen oder nicht unterstützt */ }
    const r = rectOf(anchor);
    // Gemessen wird der ganze Inhalt, nicht die Höhe, auf die es vorher begrenzt war (Astra, 27.12.2026, M217)
    const limited = el.style.maxHeight;
    el.style.maxHeight = "";
    const w = el.offsetWidth, h = el.offsetHeight;
    el.style.maxHeight = limited;
    const vw = window.innerWidth, vh = window.innerHeight, m = 8;
    let top = cover ? r.top : r.bottom + 4;
    // Neuer Inhalt im offenen Popover: es bleibt, wo es ist, und rückt nur so weit hoch, dass es ins Fenster passt
    // (kein Sprung über den Anker).
    const was = placed.current;
    // 12. 12.: Passt es weder unter noch über den Anker, kommt es auf die Seite mit mehr Platz und scrollt dort –
    // statt den Anker (und die Werkzeugleiste) zu verdecken.
    let maxHeight: number | undefined;
    if (was && was.anchor === anchor) top = Math.max(m, Math.min(was.top, vh - m - h));
    else if (top + h > vh - m) {
      const below = vh - m - top, above = r.top - 4 - m;
      if (cover) top = Math.max(m, vh - m - h);
      else if (above >= h) top = r.top - 4 - h;
      else if (below >= above) maxHeight = below;
      else { maxHeight = above; top = m; }
    }
    // 12. 12.: Ragt es rechts hinaus, schließt es bündig mit der rechten Kante des Ankers ab (wie Notion), statt am
    // Fensterrand zu kleben und über die Karte zu ragen.
    let left = r.left;
    if (left + w > vw - m) left = r.right - w >= m ? r.right - w : vw - m - w;
    left = Math.max(m, Math.min(left, vw - m - w));
    placed.current = { anchor, top };
    setStyle({ top, left, ...(maxHeight !== undefined ? { maxHeight } : {}), ...(matchWidth ? { minWidth: Math.min(Math.max(r.width, 200), vw - 2 * m) } : {}) });
  }, [anchor, cover, matchWidth, host, layoutKey, room]);

  // 26. 12.: Wird der Inhalt später breiter (Liste der Datenbanken einer Relation kommt nach), rückt es nach links,
  // statt aus dem Fenster zu ragen.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => setStyle((s) => {
      const max = Math.max(8, window.innerWidth - 8 - el.offsetWidth);
      return typeof s.left === "number" && s.left > max ? { ...s, left: max } : s;
    }));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // WebKit ignoriert focus() im noch unsichtbaren Editor. Beim Platzieren
  // jedes Textfeld vor der nächsten Taste fokussieren, auch in Zeilendetails.
  // 22.12.2026: Das gilt für jedes Popover, nicht nur für den Textzellen-Editor. Die Datumszelle bekam den Fokus erst
  // ein Bild später (unten, requestAnimationFrame); was bis dahin getippt wurde, ging an die Tabelle und war weg
  // („026-12-25“ statt „2026-12-25“, die Zelle blieb leer – in WebKit unter Last regelmäßig).
  /** Das Popover hatte den Fokus schon: Schließt es sich dabei gleich wieder (Enter war schon getippt), holt es ihn nicht zurück. */
  const given = useRef(false);
  useLayoutEffect(() => {
    if (style.visibility === "hidden") return;
    const el = ref.current;
    const field = el ? focusTarget(el) : null;
    if (!el || !field) return;
    if (el.contains(document.activeElement)) { given.current = true; return; }
    // Erst den Stil lesen: WebKit entscheidet sonst manchmal noch nach dem unsichtbaren Stand und lässt den Fokus fallen.
    void getComputedStyle(field).visibility;
    const got = () => { given.current = true; };
    el.addEventListener("focusin", got, { once: true, capture: true });
    field.focus({ preventScroll: true });
    el.removeEventListener("focusin", got, true);
  }, [style.visibility]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    listen();
    const entry: StackEntry = { el, anchor: anchor instanceof HTMLElement ? anchor : null, close: (by) => {
      // Felder, die beim Verlassen speichern (Beschreibung, Optionsname, Limit …), bekommen ihr „blur“, solange sie noch da
      // sind. Ein Feld, das aus dem Dokument fällt, meldet keins, und das Getippte wäre weg.
      const field = document.activeElement;
      if (field instanceof HTMLElement && field.matches("input, textarea") && el.contains(field)) field.blur();
      return closeRef.current(by);
    } };
    stack.push(entry);
    // ⇧F10 drückt den „⋯“-Knopf der Zeile, der Fokus stand aber auf Karte oder Raster: dorthin geht er zurück. Am Knopf
    // wären Pfeile und Leertaste danach tot, und Enter öffnete wieder das Menü statt der Zeile.
    const from = document.activeElement;
    const caller = anchor instanceof HTMLElement && anchor.matches(".dbui-row-handle, .dbui-card-menu") && from instanceof HTMLElement
      && from.matches("[role$=grid], .dbui-card-open, .dbui-list-title") ? from : null;
    // BSD-238: Fokus ins Popover (Feld, sonst erster Menüeintrag), beim Schließen zurück an den Auslöser.
    const auto = focusTarget(el);
    // Beim ersten Rendern ist das Popover oft noch unsichtbar, den Fokus gibt dann das Platzieren (oben). Hier nicht versuchen:
    // WebKit nahm ihn dabei der Tabelle und ließ ihn auf die Seite fallen, das Getippte war weg (27. 12., 1 von 30 Läufen).
    if (!given.current && el.style.visibility !== "hidden") auto?.focus({ preventScroll: true });
    // Für alle Fälle im nächsten Frame noch einmal.
    const retry = auto && !given.current && document.activeElement !== auto ? requestAnimationFrame(() => { if (!given.current && auto.isConnected && !el.contains(document.activeElement)) auto.focus({ preventScroll: true }); }) : undefined;
    return () => {
      if (retry !== undefined) cancelAnimationFrame(retry);
      given.current = false;
      const i = stack.indexOf(entry);
      if (i >= 0) stack.splice(i, 1);
      const back = caller?.isConnected ? caller : entry.anchor as HTMLElement | null;
      const active = document.activeElement;
      if (back?.isConnected && (!active || active === document.body || el.contains(active) || !active.isConnected)) back.focus({ preventScroll: true });
    };
  }, [anchor]);

  return createPortal(
    <div ref={ref} className={"dbui-popover" + (className ? " " + className : "")} style={style} role={role} aria-label={label} popover={host ? "manual" : undefined}
      onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => { e.stopPropagation(); menuKeys(e); }}>
      {children}
    </div>,
    host ?? document.body,
  );
}

/** Enter in einem Feld, das beim Verlassen speichert: speichern, das Menü bleibt offen. */
export function leaveOnEnter(e: { key: string; keyCode: number; currentTarget: HTMLElement; preventDefault(): void; nativeEvent: { isComposing: boolean } }) {
  if (e.key !== "Enter" || composing(e)) return;
  e.preventDefault();
  e.currentTarget.blur();
}

/** BSD-238: ↑/↓/Home/End wandern zwischen Menüeinträgen (nicht in Feldern, dort bewegen sie die Schreibmarke). */
export function menuKeys(e: { key: string; target: EventTarget; currentTarget: HTMLElement; preventDefault(): void; altKey: boolean; metaKey: boolean; ctrlKey: boolean }) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || e.altKey || e.metaKey || e.ctrlKey) return;
  const t = e.target as HTMLElement;
  if (t.closest("input, textarea, select, [contenteditable='true']") && t.getAttribute("role") !== "menuitem") return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)")];
  if (!items.length) return;
  const i = items.indexOf(t.closest<HTMLElement>("[role=menuitem]") ?? t);
  const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1
    : i < 0 ? (e.key === "ArrowDown" ? 0 : items.length - 1)
    : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
  e.preventDefault();
  items[next]!.focus();
}

/** Zustand für ein Popover an einem Element: `[anchor, open(el), close]`. */
export function usePopover(): [Anchor | null, (a: Anchor) => void, () => void] {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  return [anchor, setAnchor, () => setAnchor(null)];
}

export function MenuItem({ icon, children, onClick, selected, danger, disabled, hint, testID, more, autoFocus, label }: {
  icon?: ReactNode; children: ReactNode; onClick?: (e: MouseEvent<HTMLButtonElement>) => void; selected?: boolean; danger?: boolean; disabled?: boolean; hint?: ReactNode; testID?: string;
  /** Die Zeile öffnet eine Unterseite: Pfeil am Ende. */
  more?: boolean;
  /** Fokus beim Einblenden (Wechsel zwischen Übersicht und Unterseite). */
  autoFocus?: boolean;
  /** Name für Screenreader, wenn der sichtbare Text allein nicht reicht („Back from Layout“). */
  label?: string;
}) {
  return (
    <button type="button" role="menuitem" className={"dbui-menu-item" + (danger ? " danger" : "")} aria-checked={selected} disabled={disabled}
      aria-haspopup={more ? "true" : undefined} aria-label={label} autoFocus={autoFocus} onClick={onClick} data-testid={testID}>
      {icon && <span className="dbui-menu-icon" aria-hidden>{icon}</span>}
      <span className="dbui-menu-label" data-tip={typeof children === "string" ? children : undefined}>{children}</span>
      {hint !== undefined && <span className="dbui-menu-hint">{hint}</span>}
      {selected && <span className="dbui-menu-check" aria-hidden><Icon name="check" /></span>}
      {more && <span className="dbui-menu-icon" aria-hidden><Icon name="chevronRight" size={14} /></span>}
    </button>
  );
}

export const MenuSeparator = () => <div className="dbui-menu-sep" role="separator" />;
export const MenuLabel = ({ children }: { children: ReactNode }) => <div className="dbui-menu-heading">{children}</div>;

// MARK: Icons

const PATHS: Record<string, string> = {
  plus: "M12 5v14M5 12h14",
  check: "M5 12.5l4.5 4.5L19 7.5",
  close: "M6 6l12 12M18 6L6 18",
  chevronDown: "M6 9l6 6 6-6",
  chevronRight: "M9 6l6 6-6 6",
  chevronLeft: "M15 6l-6 6 6 6",
  arrowLeft: "M19 12H5M11 6l-6 6 6 6",
  arrowRight: "M5 12h14M13 6l6 6-6 6",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4",
  filter: "M4 6h16M7 12h10M10 18h4",
  sort: "M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3",
  open: "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  copy: "M8 8h11v11H8zM5 16V5h11",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  eyeOff: "M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.6 6.6C3.8 8.4 2 12 2 12s4 7 10 7a9.7 9.7 0 0 0 5.4-1.6",
  settings: "M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6",
  table: "M4 5h16v14H4zM4 10h16M10 10v9",
  board: "M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v11h-4z",
  list: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
  gallery: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  chart: "M5 20V10M12 20V4M19 20v-7",
  dashboard: "M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  timeline: "M4 7h9M8 12h12M6 17h8",
  lock: "M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3",
  grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01",
  arrowUp: "M12 19V5M6 11l6-6 6 6",
  arrowDown: "M12 5v14M6 13l6 6 6-6",
  group: "M4 5h16M4 12h16M4 19h10",
  text: "M5 6h14M12 6v13",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  formula: "M16 5h-6l-2 14M7 11h7",
  warning: "M12 4l9 16H3zM12 10v4M12 17h.01",
  hash: "M9 4L7 20M17 4l-2 16M4 9h16M3 15h16",
  person: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  file: "M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7zM14 3v4h4",
  form: "M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM9 8h6M9 12h6M9 16h3",
  minus: "M5 12h14",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  pin: "M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  sparkle: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z",
};

export function Icon({ name, size = 16, label }: { name: string; size?: number; label?: string }) {
  return (
    <svg className="dbui-icon" data-icon={"db-" + name} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"
      strokeLinejoin="round" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <path d={PATHS[name] ?? PATHS.more} />
    </svg>
  );
}

export const VIEW_ICONS: Record<string, string> = {
  table: "table", board: "board", list: "list", gallery: "gallery", chart: "chart", dashboard: "dashboard", calendar: "calendar", timeline: "timeline",
  form: "form", map: "pin",
};

export const PROPERTY_ICONS: Record<string, string> = {
  title: "text", text: "text", number: "hash", select: "chevronDown", multiSelect: "list", status: "check", date: "calendar", person: "person",
  files: "file", checkbox: "check", url: "link", email: "link", phone: "link", formula: "formula", relation: "open", rollup: "search",
  createdTime: "calendar", lastEditedTime: "calendar", createdBy: "person", lastEditedBy: "person", button: "plus", uniqueID: "hash", place: "pin",
};

/** Farbe eines Status-Werts → Kreis: grau offen, blau und warm in Arbeit, violett beim Nutzer (Review), grün fertig, rot steht. */
const CIRCLE_OF: Record<string, CircleState> = { gray: "open", blue: "running", orange: "running", pink: "needs", green: "done", red: "failed" };

/** Gehört die Option zur letzten Gruppe ihres Status („Complete“)? */
export const isDoneOption = (prop: PropertySchema | undefined, optionID: string | undefined): boolean =>
  prop?.type === "status" && !!optionID && (prop.statusGroups?.at(-1)?.optionIDs.includes(optionID) ?? false);

// Läufe haben feste Kennungen. Die Optionsfarbe ist dort keine Aussage über den Stand.
const runCircles = new Map(RUN_ROW_STATUSES.map(({ key }) => [runRowStatusOption(key), circleOf(key)]));

/** Kreis eines Status-Werts; grau und abgeschlossen („Canceled“) ist beendet, nicht offen. */
export function circleOfOption(prop: PropertySchema, option: { id: string; color: string | null } | undefined): CircleState {
  if (prop.id === RUN_ROW_PROPERTIES.status && option) {
    const run = runCircles.get(option.id);
    if (run) return run;
  }
  const state = CIRCLE_OF[optionTone(option?.color)] ?? "open";
  return state === "open" && isDoneOption(prop, option?.id) ? "stopped" : state;
}

/** `of`: das Feld der Option. Status zeigt seinen Kreis, „Priority“ ihre Balken, jede andere Auswahl die neutrale Marke. */
export function OptionPill({ name, color, of, onRemove }: { name: string; color: string | null | undefined; of?: PropertySchema | undefined; onRemove?: () => void }) {
  const status = of?.type === "status" ? of : undefined;
  const level = of?.type === "select" && of.name === "Priority" ? priorityOf(name) : undefined;
  return (
    <span className={`dbui-pill tone-${optionTone(color)}${status ? " status" : ""}${status || level ? " mark" : ""}`}>
      {status && <StatusCircle state={circleOfOption(status, status.options?.find((o) => o.name === name) ?? { id: "", color: color ?? null })} size={16} />}
      {level && <PriorityIcon level={level} />}
      <span className="dbui-pill-text" data-tip={name}>{name}</span>
      {onRemove && (
        <button type="button" className="dbui-pill-x" aria-label={`Remove ${name}`} onClick={(e) => { e.stopPropagation(); onRemove(); }}>
          <Icon name="close" size={10} />
        </button>
      )}
    </span>
  );
}

/** Bestätigungsdialog (z. B. Datenverlust beim Typwechsel). */
export function Confirm({ anchor, message, confirmLabel, onConfirm, onClose }: { anchor: Anchor; message: string; confirmLabel: string; onConfirm: () => void; onClose: () => void }) {
  // Fokus auf der Absage: ein gehaltenes oder zweites Enter nahm sonst gleich die Werte mit
  const guard = useAskGuard();
  return (
    <Popover anchor={anchor} onClose={onClose} label="Confirm" role="alertdialog" className="dbui-confirm">
      <p className="dbui-confirm-text">{message}</p>
      <div className="dbui-confirm-actions" role="group" {...guard}>
        <button type="button" className="dbui-btn ghost" data-autofocus onClick={onClose}>Cancel</button>
        <button type="button" className="dbui-btn danger" onClick={() => { onConfirm(); onClose(); }}>{confirmLabel}</button>
      </div>
    </Popover>
  );
}
