// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gesten einer Zeile am Telefon (Elijá, 22.12.2026: „Wischen bei Aufgaben, Mails und Datenbankzeilen, langes Drücken,
// Sortieren mit dem Finger“). Ein Baustein für alle Listen, damit sich jede Zeile gleich anfühlt:
//   · Wischen nach links erledigt oder räumt weg, nach rechts kommt die zweite Aktion. Der Finger zieht die Zeile mit,
//     dahinter steht, was beim Loslassen geschieht; erst ab der Schwelle geschieht es.
//   · Langes Drücken öffnet dasselbe Menü wie der Rechtsklick (`contextmenu`). iOS schickt dieses Ereignis beim
//     Drücken nicht, deshalb erzeugt es dieser Baustein; Android schickt es selbst, dort wird das doppelte geschluckt.
//   · Lässt sich die Zeile verschieben, hebt langes Drücken sie an: ziehen sortiert, loslassen ohne Bewegung öffnet
//     das Menü.
// Die Liste sagt nur, was eine Zeile kann (`at`). Aussehen: `data-swipe`, `data-swipe-side`, `data-swipe-label`,
// `data-swipe-tone`, `--swipe` und `data-lifted` an der Zeile, dazu ein Abbild `.row-ghost`, das am Finger hängt. Die
// Stile stehen in der Haut des Telefons. Mit `data-phone-gestures="off"` am Dokument wischt keine Zeile mehr.
import { useEffect, useRef, type RefObject } from "react";
import { feel } from "./feel.js";

/** Ab dieser Strecke in CSS-Pixeln gilt das Loslassen. */
export const SWIPE_READY = 96;
/** So lange liegt der Finger still, bis „langes Drücken“ gilt. */
export const HOLD_MS = 450;
/** Rand des Bildschirms: dort beginnt Zurück und Vorwärts, keine Zeile wischt. */
const EDGE = 20;
/** Weg der ganzen Zeile aus dem Bild (`--duration-fast`). */
const LEAVE_MS = 160;

export interface SwipeAction {
  label: string;
  /** Farbe der Fläche: erledigt (grün), weg (rot) oder neutral. */
  tone?: "done" | "danger" | "plain";
  /** Die Zeile verschwindet danach aus der Liste: sie gleitet ganz hinaus, statt zurückzufedern. */
  leaves?: boolean;
  run: () => void;
}

export interface RowSort {
  move: (x: number, y: number) => void;
  drop: () => void;
  cancel: () => void;
}

export interface RowGesture {
  left?: SwipeAction | undefined;
  right?: SwipeAction | undefined;
  /** Beim Anheben gerufen; fehlt es, öffnet langes Drücken gleich das Menü. */
  lift?: (() => RowSort) | undefined;
  /** Eigenes Menü statt des Rechtsklick-Menüs an der Stelle. */
  menu?: ((x: number, y: number) => void) | undefined;
}

export interface RowGestureOptions {
  /** Auswahl der Zeilen unter dem Behälter. */
  row: string;
  /** Was die Zeile kann; `hit` ist die berührte Stelle. `undefined`: die Berührung gehört nicht der Zeile. */
  at: (row: HTMLElement, hit: Element) => RowGesture | undefined;
  /** Klasse um das Abbild der angehobenen Zeile, wenn ihre Stile an einem Behälter hängen; `null`: kein Abbild. */
  ghost?: string | null;
  /** Die angehobene Zeile folgt dem Finger auch zur Seite (Board). */
  free?: boolean;
}

/** Was eine Bewegung bedeutet: noch offen, senkrecht (Rollen) oder waagrecht (Wischen). */
export function swipeAxis(dx: number, dy: number): "wait" | "scroll" | "swipe" {
  if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return "wait";
  return Math.abs(dx) > Math.abs(dy) * 1.5 ? "swipe" : "scroll";
}

/** Tempo des Rollens, wenn der Finger beim Sortieren nahe am Rand der Liste liegt (Pixel je Bild). */
export function edgeSpeed(at: number, start: number, end: number): number {
  const zone = Math.min(72, (end - start) / 4);
  if (at < start + zone) return -Math.ceil((Math.min(zone, start + zone - at) / zone) * 14);
  if (at > end - zone) return Math.ceil((Math.min(zone, at - end + zone) / zone) * 14);
  return 0;
}

/** Hier gehört das Drücken dem Element selbst: Text, Regler und Menüs. */
const OWN_TOUCH = "input:not([type=checkbox]), textarea, select, [role=slider], [role=separator], [role=menu], .nf-menu";
const ownsTouch = (el: Element) => !!el.closest(OWN_TOUCH) || (el.closest("[contenteditable]")?.getAttribute("contenteditable") ?? "false") !== "false";

/** Berührungen, die schon einer Zeile gehören: das allgemeine lange Drücken lässt sie in Ruhe. */
const claimed = new WeakSet<Event>();
let ownMenu = false;

/** Woran man eine Zeile wiedererkennt, wenn sie neu gezeichnet wurde. */
const NAMED = ["data-row-id", "data-object", "data-thread", "data-key", "data-block-id"];
const nameOf = (el: Element | undefined): [string, string] | undefined => {
  const key = NAMED.find((a) => el?.hasAttribute(a));
  return key ? [key, el!.getAttribute(key)!] : undefined;
};
const sameName = (el: Element | null, name: [string, string] | undefined) => {
  for (let n = el; n && name; n = n.parentElement) if (n.getAttribute(name[0]) === name[1]) return true;
  return false;
};

/**
 * Das Menü gehört dem, was gedrückt wurde. Wurde die Stelle inzwischen neu gezeichnet, gilt `owner` (die Zeile), sonst
 * was jetzt dort liegt, aber nur, wenn es nachweislich dasselbe ist: sonst öffnete sich das Menü der nachgerückten Zeile.
 */
function openMenuAt(target: Element, x: number, y: number, owner?: Element, name = nameOf(owner)) {
  let at: Element | null | undefined = [target, owner].find((el) => el?.isConnected);
  if (!at) {
    at = document.elementFromPoint(x, y);
    if (!at || !sameName(at, name)) return;
  }
  if (!at) return;
  ownMenu = true;
  try { at.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 2 })); }
  finally { ownMenu = false; }
}

/**
 * Rollt den Bereich unter dem Finger, solange der Finger nahe an dessen Rand liegt. Meldet, ob sich etwas bewegt hat.
 * Liegt der Finger nicht über der Liste (schwebende Leiste, Rand), gilt der Bereich der angehobenen Zeile.
 */
function scrollAtEdge(x: number, y: number, sideways: boolean, root: Element, row: Element): boolean {
  let down = false, across = !sideways, moved = false;
  const under = document.elementFromPoint(Math.max(0, Math.min(innerWidth - 1, x)), Math.max(0, Math.min(innerHeight - 1, y)));
  for (let n: Element | null = under && root.contains(under) ? under : row.isConnected ? row : root; n && !(down && across); n = n.parentElement) {
    const tall = !down && n.scrollHeight > n.clientHeight + 1, wide = !across && n.scrollWidth > n.clientWidth + 1;
    if (!tall && !wide) continue;
    const style = getComputedStyle(n), r = n.getBoundingClientRect();
    if (tall && /auto|scroll/.test(style.overflowY)) {
      const was = n.scrollTop;
      n.scrollTop += edgeSpeed(y, Math.max(0, r.top), Math.min(innerHeight, r.bottom));
      down = n.scrollTop !== was;
      moved ||= down;
    }
    if (wide && /auto|scroll/.test(style.overflowX)) {
      const was = n.scrollLeft;
      n.scrollLeft += edgeSpeed(x, Math.max(0, r.left), Math.min(innerWidth, r.right));
      across = n.scrollLeft !== was;
      moved ||= across;
    }
  }
  return moved;
}

/** Abbild der Zeile, das am Finger hängt: über allem, damit keine Liste und keine Spalte es abschneidet. */
function ghostOf(row: HTMLElement, className: string | undefined): HTMLElement {
  const box = row.getBoundingClientRect(), holder = document.createElement("div");
  holder.className = "row-ghost" + (className ? " " + className : "");
  holder.setAttribute("aria-hidden", "true");
  // Zeilen ohne eigenen Innenabstand (Datenbankseite) stehen als Karte etwas breiter, sonst klebte der Text am Rand.
  const air = Math.max(0, 12 - parseFloat(getComputedStyle(row).paddingInlineStart));
  holder.style.width = `${box.width + 2 * air}px`;
  holder.style.insetInlineStart = `${box.left - air}px`;
  holder.style.insetBlockStart = `${box.top}px`;
  const copy = row.cloneNode(true) as HTMLElement;
  if (air) copy.style.paddingInline = "12px";
  else copy.style.paddingInline = getComputedStyle(row).paddingInline;
  for (const el of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) for (const name of ["id", "data-row-id", "data-testid", "data-object"]) el.removeAttribute(name);
  copy.inert = true;
  holder.append(copy);
  (row.closest(".shell") ?? document.body).append(holder);
  return holder;
}

/**
 * Eine Berührung verfolgen. Die Zuhörer hängen am berührten Element, nicht am Behälter: rollt eine virtualisierte
 * Zeile aus dem DOM, kommen ihre Ereignisse trotzdem noch hier an.
 */
function follow(first: TouchEvent, on: { move: (x: number, y: number, e: TouchEvent) => void; end: (e: TouchEvent, x?: number, y?: number) => void; cancel: () => void }): () => void {
  const target = first.target as EventTarget;
  const id = first.touches[0]!.identifier;
  const move = (e: Event) => {
    const t = (e as TouchEvent).touches[0];
    if (!t || t.identifier !== id || (e as TouchEvent).touches.length !== 1) { on.cancel(); return; }
    on.move(t.clientX, t.clientY, e as TouchEvent);
  };
  const end = (e: Event) => {
    const lifted = [...(e as TouchEvent).changedTouches ?? []];
    const t = lifted.find((x) => x.identifier === id);
    // Ein anderer Finger ging hoch: das ist kein Loslassen dieser Geste.
    if (lifted.length && !t) { on.cancel(); return; }
    on.end(e as TouchEvent, t?.clientX, t?.clientY);
  };
  target.addEventListener("touchmove", move, { passive: false });
  target.addEventListener("touchend", end, { passive: false });
  target.addEventListener("touchcancel", on.cancel);
  window.addEventListener("blur", on.cancel);
  return () => {
    target.removeEventListener("touchmove", move);
    target.removeEventListener("touchend", end);
    target.removeEventListener("touchcancel", on.cancel);
    window.removeEventListener("blur", on.cancel);
  };
}

/** Android meldet langes Drücken selbst, iOS beginnt dabei das Ziehen des Systems: solange ein Finger verfolgt wird, gilt nur unseres. */
function swallow(e: Event) {
  if (ownMenu) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}
function swallowSystem(): () => void {
  window.addEventListener("contextmenu", swallow, true);
  window.addEventListener("dragstart", swallow, true);
  return () => { window.removeEventListener("contextmenu", swallow, true); window.removeEventListener("dragstart", swallow, true); };
}

/** Ab dieser Strecke nach dem langen Drücken wählt der Finger im Menü, statt es nur geöffnet zu haben. */
const SLIDE_FROM = 10;

/**
 * Halten, ziehen, loslassen (Elijá, 24.12.2026: „lange drücken mit so gesten“): Öffnet langes Drücken ein Based-Menü,
 * bleibt der Finger liegen und zieht zum Eintrag; Loslassen führt ihn aus. Wer sich nicht bewegt, lässt das Menü offen
 * und tippt wie gewohnt; ebenso, wer daneben loslässt (wie iOS). Den Eintrag markiert das Menü selbst (`mousemove`).
 */
function slideMenu(x0: number, y0: number) {
  let moved = false, at: HTMLElement | undefined;
  const open = () => document.querySelector<HTMLElement>(".nf-menu[role=menu]");
  const entryAt = (x: number, y: number) => {
    const under = document.elementFromPoint(x, y)?.closest<HTMLElement>(".nf-menu[role=menu] [data-nf-act]");
    return under && under.getAttribute("aria-disabled") !== "true" ? under : undefined;
  };
  return {
    move(x: number, y: number) {
      if (!moved && Math.hypot(x - x0, y - y0) < SLIDE_FROM) return;
      moved = true;
      const next = entryAt(x, y);
      if (next === at) return;
      at = next;
      if (at) { at.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: y })); feel("selection"); }
      else open()?.dispatchEvent(new MouseEvent("mouseleave"));
    },
    /** Es zählt, wo der Finger losließ, nicht was er zuletzt überfuhr: daneben losgelassen bleibt das Menü offen. */
    end(x?: number, y?: number) {
      if (!at?.isConnected) return;
      if (x === undefined || y === undefined || entryAt(x, y) === at) at.click();
      else open()?.dispatchEvent(new MouseEvent("mouseleave"));
    },
  };
}

const keepStill = () => { /* fester, nicht passiver Zuhörer: ohne ihn darf WebKit das Rollen nicht mehr abgeben */ };

/** Gesten für alle Zeilen unter `root`. Liefert die Funktion zum Abbauen. */
export function installRowGestures(root: HTMLElement, options: () => RowGestureOptions): () => void {
  let stop: (() => void) | undefined;

  const start = (first: TouchEvent) => {
    stop?.();
    const t = first.touches[0], hit = first.target;
    // Eine Liste in einer Liste: die innere hat die Berührung schon, sonst täten beide etwas.
    if (claimed.has(first)) return;
    if (!t || first.touches.length !== 1 || !(hit instanceof Element) || ownsTouch(hit)) return;
    if (t.clientX <= EDGE || t.clientX >= innerWidth - EDGE) return;
    const { row: selector, at, ghost: ghostClass, free } = options();
    const row = hit.closest<HTMLElement>(selector);
    if (!row || !root.contains(row)) return;
    const can = at(row, hit);
    if (!can) return;
    const gesture = document.documentElement.dataset.phoneGestures === "off" ? { ...can, left: undefined, right: undefined } : can;
    claimed.add(first);

    const x0 = t.clientX, y0 = t.clientY;
    let phase: "wait" | "swipe" | "held" | "sort" = "wait";
    const slide = slideMenu(x0, y0);
    let dx = 0, side: SwipeAction | undefined, sort: RowSort | undefined, ghost: HTMLElement | undefined, frame = 0, px = x0, py = y0;

    const paint = () => {
      row.style.setProperty("--swipe", `${dx}px`);
      row.dataset.swipeSide = dx < 0 ? "left" : "right";
      row.dataset.swipeLabel = side?.label ?? "";
      row.dataset.swipeTone = side?.tone ?? "plain";
      const ready = Math.abs(dx) >= SWIPE_READY;
      if (ready && row.dataset.swipe !== "ready") feel("medium");
      row.dataset.swipe = ready ? "ready" : "";
    };
    const clear = () => {
      row.style.removeProperty("--swipe");
      for (const key of ["swipe", "swipeSide", "swipeLabel", "swipeTone"]) delete row.dataset[key];
    };
    const autoscroll = () => {
      frame = 0;
      if (phase !== "sort" || !scrollAtEdge(px, py, !!free, root, row)) return;
      sort?.move(px, py);
      frame = requestAnimationFrame(autoscroll);
    };
    const done = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      unfollow();
      release();
      ghost?.remove();
      delete row.dataset.lifted;
      delete document.documentElement.dataset.phoneHeld;
      stop = undefined;
    };
    const cancel = () => {
      const s = sort;
      done();
      clear();
      s?.cancel();
    };
    const timer = setTimeout(() => {
      if (phase !== "wait") return;
      feel("medium");
      document.documentElement.dataset.phoneHeld = "";
      phase = "held";
      if (gesture.lift) { if (ghostClass !== null) ghost = ghostOf(row, ghostClass); row.dataset.lifted = ""; return; }
      menu();
    }, HOLD_MS);
    const name = nameOf(row);
    const menu = () => (gesture.menu ? gesture.menu(x0, y0) : openMenuAt(hit, x0, y0, row, name));
    /** Gilt die gezeigte Aktion noch? Die Zeile kann sich unter dem Finger geändert haben (gesperrt, schon erledigt, weg). */
    const still = (act: SwipeAction): SwipeAction | undefined => {
      if (!row.isConnected || (name && row.getAttribute(name[0]) !== name[1])) return undefined;
      const now = options().at(row, hit.isConnected ? hit : row)?.[dx < 0 ? "left" : "right"];
      return now?.label === act.label ? now : undefined;
    };

    const unfollow = follow(first, {
      cancel,
      move(x, y, e) {
        px = x; py = y;
        if (phase === "wait") {
          const axis = swipeAxis(x - x0, y - y0);
          if (axis === "wait") return;
          const wanted = x < x0 ? gesture.left : gesture.right;
          if (axis === "scroll" || !wanted || !e.cancelable) { cancel(); return; }
          clearTimeout(timer);
          phase = "swipe";
        }
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
        if (phase === "swipe") {
          dx = x - x0;
          side = dx < 0 ? gesture.left : gesture.right;
          // Auf der Seite ohne Aktion gibt die Zeile nicht nach.
          if (!side) dx = 0;
          paint();
          return;
        }
        if (phase === "held" && !gesture.lift) { slide.move(x, y); return; }
        if (phase === "held" && gesture.lift && Math.hypot(x - x0, y - y0) >= 8) {
          sort = gesture.lift();
          phase = "sort";
        }
        if (phase !== "sort") return;
        if (ghost) ghost.style.translate = `${free ? x - x0 : 0}px ${y - y0}px`;
        sort!.move(x, y);
        if (!frame) frame = requestAnimationFrame(autoscroll);
      },
      end(e, x, y) {
        const was = phase, s = sort;
        // Wer die Zeile bis zum Loslassen zurückzieht, bricht ab, auch wenn die letzte Bewegung noch weiter außen lag.
        const kept = x === undefined || (dx < 0 ? x0 - x : x - x0) >= SWIPE_READY;
        const act = was === "swipe" && kept && side && Math.abs(dx) >= SWIPE_READY ? still(side) : undefined;
        // Nach einer Geste folgt kein Klick auf die Zeile.
        if (was !== "wait" && e.cancelable) e.preventDefault();
        if (was !== "wait") e.stopPropagation();
        done();
        if (was === "held") { if (gesture.lift) menu(); else slide.end(x, y); return; }
        if (was === "sort") { s?.drop(); return; }
        if (was !== "swipe") return;
        if (!act) { clear(); return; }
        if (!act.leaves || matchMedia("(prefers-reduced-motion: reduce)").matches) { clear(); act.run(); return; }
        row.dataset.swipe = "leave";
        row.style.setProperty("--swipe", dx < 0 ? "-100%" : "100%");
        setTimeout(() => { act.run(); requestAnimationFrame(clear); }, LEAVE_MS);
      },
    });
    const release = swallowSystem();
    stop = cancel;
  };

  root.addEventListener("touchstart", start, { passive: true });
  root.addEventListener("touchmove", keepStill, { passive: false });
  return () => {
    stop?.();
    root.removeEventListener("touchstart", start);
    root.removeEventListener("touchmove", keepStill);
  };
}

/** Gesten einer Liste. `root` muss von Anfang an im DOM stehen; `undefined` schaltet sie ab (Rechner, Einstellung aus). */
export function useRowGestures(root: RefObject<HTMLElement | null>, options: RowGestureOptions | undefined) {
  const latest = useRef(options);
  latest.current = options;
  const on = options !== undefined;
  useEffect(() => {
    const el = root.current;
    return el && on ? installRowGestures(el, () => latest.current!) : undefined;
  }, [root, on]);
}

/**
 * Langes Drücken überall sonst (Karten, Seiten der Bibliothek, Dateien, Personen, Reiter): öffnet das Menü, das der
 * Rechtsklick dort öffnet. Text bleibt Text: in Feldern und im Editor wählt langes Drücken weiter Wörter aus.
 * Mit `open` öffnet ein Knopf sein eigenes Menü (Plus am Telefon), auf Wunsch schneller (`delay`).
 */
export function installHold(target: Document, holds: string, { open = openMenuAt, delay = HOLD_MS }: { open?: (hit: Element, x: number, y: number, owner: Element, name: [string, string] | undefined) => void; delay?: number } = {}): () => void {
  let stop: (() => void) | undefined;
  const start = (first: TouchEvent) => {
    stop?.();
    const t = first.touches[0], hit = first.target;
    if (claimed.has(first) || !t || first.touches.length !== 1 || !(hit instanceof Element)) return;
    if (ownsTouch(hit) || !hit.closest(holds)) return;
    let held = false;
    const x0 = t.clientX, y0 = t.clientY;
    const slide = slideMenu(x0, y0), owner = hit.closest(holds) ?? hit, name = nameOf(owner);
    const done = () => {
      clearTimeout(timer);
      unfollow();
      release();
      delete document.documentElement.dataset.phoneHeld;
      stop = undefined;
    };
    const timer = setTimeout(() => {
      held = true;
      feel("medium");
      document.documentElement.dataset.phoneHeld = "";
      open(hit, x0, y0, owner, name);
    }, delay);
    const unfollow = follow(first, {
      cancel: done,
      move(x, y, e) {
        if (!held) { if (Math.hypot(x - x0, y - y0) >= 8) done(); return; }
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
        slide.move(x, y);
      },
      end(e, x, y) {
        const was = held;
        if (was) { if (e.cancelable) e.preventDefault(); e.stopPropagation(); }
        done();
        if (was) slide.end(x, y);
      },
    });
    const release = swallowSystem();
    stop = done;
  };
  target.addEventListener("touchstart", start, { passive: true });
  target.addEventListener("touchmove", keepStill, { passive: false });
  return () => {
    stop?.();
    target.removeEventListener("touchstart", start);
    target.removeEventListener("touchmove", keepStill);
  };
}
