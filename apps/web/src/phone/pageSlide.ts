// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Seiten schieben sich wie in jeder iPhone-App (Elijá, 25.12.2026: „die spielt sich nicht nativ an“): tiefer kommt von
// rechts, zurück geht nach rechts weg, und beim Wischen vom Rand hängt die Seite am Finger, die vorige liegt darunter.
// Based zeichnet nur eine Fläche und tauscht ihren Inhalt. Die Seite, die gerade nicht mehr oder noch nicht da ist,
// steht deshalb als Abbild daneben (`data-slide`): eine Kopie des DOM, taub für Finger und VoiceOver, nur so lange,
// wie die Bewegung dauert. Nur in der iPhone-App; Regeln: docs/design/elements.md, „In der iPhone-App“.
import { sameRoute, type History } from "../shell/router.js";
import { MOTION, reducedMotion } from "../shell/motion.js";
import { NATIVE_TAP } from "../mobile/nativeScreens.js";

const LIVE = ".shell[data-phone] .panel:not([data-slide])";
/** Bereiche, in denen sich etwas ohne eigene Adresse über die Liste legt (shell/backSteps.ts). */
const LAYERED = ".inbox, .agents-view, .chat-page";
/** Diese Seite zeichnet SwiftUI hinter dem Web (mobile/nativeScreens.ts): ihr Abbild ist durchsichtig. */
const NATIVE = "[data-native-page]";
/** Die Seite darunter rückt nur ein Stück mit, wie bei iOS. */
const PARALLAX = -30;
/** Neben einem Schirm aus SwiftUI rückt eine Seite des Webs ganz zur Seite: Er liegt hinter ihr und kann sich nicht davorschieben. */
const beside = (other: Element | undefined) => (other?.querySelector(NATIVE) ? -100 : PARALLAX);
const KEPT = 6;

/** `answered`: losgelassen; der Wechsel, der jetzt kommt, ist die Antwort. `cancel`: Vorher ging es schon woanders hin, der Zug gilt nicht mehr. */
interface Drag { live: HTMLElement; under: Shot | undefined; x: number; answered: (() => void) | undefined; cancel: (() => void) | undefined }
interface Shot { node: HTMLElement; scroll: { el: Element; top: number; left: number }[] }

/**
 * Abbild der Fläche, wie sie gerade aussieht: gerollt, ausgefüllt, in ihren Farben. Was außerhalb des Schirms liegt,
 * bleibt leer und behält nur seine Größe; sonst zeichnet das iPhone eine lange Liste ein zweites Mal und stockt.
 */
function capture(live: HTMLElement): Shot {
  const scroll: Shot["scroll"] = [];
  const frame = live.closest(".main")!.getBoundingClientRect(), at = live.getBoundingClientRect();
  const copyOf = (el: Element): Element | undefined => {
    if (el.matches("dialog, iframe, [popover]")) return;
    const box = el.getBoundingClientRect(), copy = el.cloneNode(false) as HTMLElement;
    for (const name of ["id", "data-testid", "name", "autofocus"]) copy.removeAttribute(name);
    const below = box.height > 0 && box.top > frame.bottom;
    if (box.height && (box.bottom < frame.top || box.top > frame.bottom) && el instanceof HTMLElement && !el.matches("td, th, tr")) {
      if (below) copy.dataset.below = "";
      copy.style.cssText += `;box-sizing:border-box;flex:none;block-size:${el.offsetHeight}px`;
      return copy;
    }
    if (el.scrollTop || el.scrollLeft) scroll.push({ el: copy, top: el.scrollTop, left: el.scrollLeft });
    // Was getippt wurde, steht nicht im DOM; ein Bild auf einer Zeichenfläche auch nicht.
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement && el.type !== "file") { (copy as HTMLInputElement).value = el.value; return copy; }
    if (el instanceof HTMLCanvasElement) { if (el.width && el.height) (copy as HTMLCanvasElement).getContext("2d")?.drawImage(el, 0, 0); return copy; }
    if (el instanceof SVGSVGElement) { for (const child of el.childNodes) copy.append(child.cloneNode(true)); return copy; }
    // Diese Regeln hängen am Bereich, der gleich nicht mehr offen ist (`data-route`).
    if (el.matches(".area-topbar, .area-topbar .breadcrumb")) {
      const css = getComputedStyle(el);
      copy.style.cssText += `;display:${css.display}!important;visibility:${css.visibility};padding-inline-start:${css.paddingInlineStart}`;
    }
    for (const child of el.childNodes) {
      const made = child instanceof Element ? copyOf(child) : child instanceof Text ? child.cloneNode() : undefined;
      if (made) copy.append(made);
      // Eines unter dem Schirm genügt: Die folgenden rücken nichts Sichtbares.
      if (made instanceof HTMLElement && made.dataset.below !== undefined) break;
    }
    if (el instanceof HTMLSelectElement) (copy as unknown as HTMLSelectElement).value = el.value;
    return copy;
  };
  const node = copyOf(live) as HTMLElement, css = getComputedStyle(live);
  for (const name of ["--bg", "--phone-fade"]) node.style.setProperty(name, css.getPropertyValue(name));
  Object.assign(node.style, { left: `${at.left - frame.left}px`, top: `${at.top - frame.top}px`, width: `${live.offsetWidth}px`, height: `${live.offsetHeight}px` });
  node.dataset.slide = "";
  node.inert = true;
  node.setAttribute("aria-hidden", "true");
  return { node, scroll };
}

export interface PageSlide {
  /** Der Finger zieht vom linken Rand. `false`: Hier gibt es nichts zu schieben. */
  grab(): boolean;
  /** So weit ist der Finger, in Pixeln. */
  move(x: number): void;
  /** Losgelassen: zurück zur vorigen Seite oder wieder an ihren Platz. */
  release(back: boolean): void;
  /** Ein Wechsel ohne Bewegung (anderer Ort in der Leiste). */
  still(change: () => void): void;
  stop(): void;
}

let current: PageSlide | undefined;
/** Orte der Leiste liegen nebeneinander, nicht hintereinander: Sie wechseln ohne Bewegung. */
export const withoutSlide = (change: () => void) => { if (current) current.still(change); else change(); };

export function installPageSlide(history: History): PageSlide {
  const shots = new Map<string, Shot>();
  /** Zu jeder Stelle die, von der man kam: Ihr Abbild liegt beim Wischen darunter. */
  const cameFrom = new Map<string, string>();
  let at = history.place;
  let quiet = false;
  let fresh: { shot: Shot; time: number } | undefined;
  let finish: (() => void) | undefined;
  /** Nach einem Wechsel des Bereichs schließen und öffnen sich Ebenen von selbst; das ist kein eigener Schritt. */
  let settled = 0;
  let drag: Drag | undefined;
  const find = () => document.querySelector<HTMLElement>(LIVE);
  const keep = (key: string, shot: Shot) => {
    shots.delete(key);
    shots.set(key, shot);
    for (const old of shots.keys()) { if (shots.size <= KEPT) break; shots.delete(old); }
    // Ohne Abbild nützt auch die Herkunft nichts mehr; sonst wüchse sie mit jeder Seite.
    for (const [to, from] of cameFrom) if (!shots.has(from)) cameFrom.delete(to);
  };
  const show = (live: HTMLElement, { node, scroll }: Shot, layer: "over" | "under") => {
    node.dataset.slide = layer;
    live.closest(".main")!.append(node);
    for (const { el, top, left } of scroll) { el.scrollTop = top; el.scrollLeft = left; }
  };
  const play = (el: HTMLElement, from: number, to: number, share = 1) => el.animate(
    [{ transform: `translateX(${from}%)` }, { transform: `translateX(${to}%)` }],
    { duration: Math.max(MOTION.fast, MOTION.page * share), easing: MOTION.easePage, fill: "both" });

  /** Wartet, bis React die neue Seite in die Fläche gesetzt hat, höchstens `limit` Millisekunden. */
  function ready(live: HTMLElement, limit: number, then: () => void): () => void {
    let frame = 0, done = false;
    const go = () => { if (done) return; stop(); then(); };
    const seen = new MutationObserver(() => { cancelAnimationFrame(frame); if (!live.querySelector(".screen-loading")) frame = requestAnimationFrame(go); });
    const timer = setTimeout(go, limit);
    const stop = () => { done = true; seen.disconnect(); clearTimeout(timer); cancelAnimationFrame(frame); };
    seen.observe(live, { childList: true, subtree: true });
    return stop;
  }

  function run(live: HTMLElement, direction: 1 | -1, old: Shot, under: Shot | undefined, waits: boolean) {
    finish?.();
    const moves: Animation[] = [];
    let cancel: (() => void) | undefined, late: (() => void) | undefined;
    const end = () => {
      if (finish !== end) return;
      finish = undefined;
      cancel?.(); late?.();
      for (const m of moves) m.cancel();
      delete live.dataset.sliding;
      old.node.remove(); under?.node.remove();
    };
    finish = end;
    const forward = () => {
      live.dataset.sliding = "over";
      old.node.dataset.slide = "under";
      moves.push(play(old.node, 0, beside(live)), play(live, 100, 0));
      moves[1]!.finished.then(end, () => undefined);
    };
    if (direction > 0) {
      // Durch ein durchsichtiges Abbild sähe man die neue Seite, bevor sie kommt.
      if (waits && old.node.querySelector(NATIVE)) live.dataset.sliding = "waiting";
      // Bis die neue Seite steht, deckt das Abbild der alten den Wechsel zu.
      show(live, old, "over");
      if (waits) cancel = ready(live, 300, forward); else forward();
      return;
    }
    show(live, old, "over");
    let there = !waits;
    if (waits) late = ready(live, 500, () => { there = true; if (moves.every((m) => m.playState === "finished")) end(); });
    if (under) show(live, under, "under"); else live.dataset.sliding = "under";
    moves.push(play(old.node, 0, 100), play(under?.node ?? live, beside(old.node), 0));
    moves[0]!.finished.then(() => { if (there || !under) end(); else old.node.remove(); }, () => undefined);
  }

  const clean = (d: Drag) => {
    if (drag !== d) return;
    drag = undefined;
    d.live.style.transform = "";
    delete d.live.dataset.sliding;
    if (d.under) { d.under.node.remove(); d.under.node.style.transform = ""; }
  };

  const changed = () => {
    const next = history.place, before = at;
    if (next.key === before.key) return;
    at = next;
    const live = find();
    const moved = next.key.slice(0, next.key.lastIndexOf(":")) !== before.key.slice(0, before.key.lastIndexOf(":"));
    const now = performance.now();
    if (moved) settled = now + 500;
    if (drag?.cancel) drag.cancel();
    else if (drag?.answered) { drag.answered(); return; }
    if (!live) return;
    // Mitten in der vorigen Bewegung: erst an ihr Ende, sonst entsteht das Abbild an der falschen Stelle.
    finish?.();
    // Ein Wechsel des Bereichs meldet sich, bevor React zeichnet; eine Ebene erst danach, ihr Abbild stammt vom Tipp.
    const shot = fresh && now - fresh.time < (moved ? 100 : 1000) ? fresh.shot : moved ? capture(live) : undefined;
    fresh = undefined;
    const direction = Math.sign(next.depth - before.depth) as -1 | 0 | 1;
    if (!moved && now < settled) return;
    if (shot && direction >= 0) { keep(before.key, shot); cameFrom.set(next.key, before.key); }
    if (!shot || !direction || quiet || reducedMotion() || document.querySelector("dialog[open] .row-peek-body")) return;
    run(live, direction, shot, direction < 0 ? shots.get(next.key) : undefined, moved);
  };
  const tapped = () => {
    const live = find();
    if (!finish && !drag && live?.querySelector(LAYERED)) fresh = { shot: capture(live), time: performance.now() };
  };
  document.addEventListener("click", tapped, true);
  window.addEventListener(NATIVE_TAP, tapped);
  const unsubscribe = history.subscribe(changed);

  const slide: PageSlide = {
    grab() {
      const live = find();
      if (!live || drag || reducedMotion() || !history.canBack) return false;
      finish?.();
      const from = cameFrom.get(at.key), under = from === undefined ? undefined : shots.get(from);
      const d: Drag = drag = { live, under, x: 0, answered: undefined, cancel: () => clean(d) };
      if (under) show(live, under, "under");
      live.dataset.sliding = "over";
      slide.move(0);
      return true;
    },
    move(x) {
      if (!drag || drag.answered) return;
      drag.x = Math.max(0, Math.min(drag.live.offsetWidth, x));
      const part = drag.x / drag.live.offsetWidth;
      drag.live.style.transform = `translateX(${drag.x}px)`;
      if (drag.under) drag.under.node.style.transform = `translateX(${PARALLAX * (1 - part)}%)`;
    },
    release(back) {
      const d = drag;
      if (!d || d.answered) return;
      const { live, under } = d, part = d.x / live.offsetWidth * 100;
      const moves: Animation[] = [], held = history.route, done = () => clean(d);
      /** Bewegt beide Flächen an ihr Ziel und lässt sie dort stehen. */
      const settle = (start: number, to: number) => {
        const share = Math.abs(to - start) / 100, page = play(live, start, to, share);
        const below = under && play(under.node, PARALLAX * (1 - start / 100), PARALLAX * (1 - to / 100), share);
        moves.push(page, ...(below ? [below] : []));
        return page.finished.then(() => {
          live.style.transform = `translateX(${to}%)`;
          if (under) under.node.style.transform = `translateX(${PARALLAX * (1 - to / 100)}%)`;
          page.cancel(); below?.cancel();
        });
      };
      d.answered = () => undefined;
      // Öffnet sich unterwegs eine andere Seite, bleibt sie: Der Schritt zurück galt der, die der Finger hielt.
      d.cancel = () => { for (const m of moves) m.cancel(); done(); };
      if (!back) { void settle(part, 0).then(done, done); return; }
      void settle(part, 100).then(() => {
        if (drag !== d) return;
        // Auch eine Seite, die an derselben Stelle steht statt darüber (`replace`).
        if (!sameRoute(history.route, held)) { done(); return; }
        d.cancel = undefined;
        // Hält ein Entwurf auf („Save or discard?“), kommt keine Antwort, und die Seite fährt wieder herein.
        const none = setTimeout(() => { d.answered = () => undefined; void settle(100, 0).then(done, done); }, 400);
        d.answered = () => { clearTimeout(none); d.answered = () => undefined; ready(live, 400, done); };
        history.back();
      }, done);
    },
    still(change) { quiet = true; try { change(); } finally { quiet = false; } },
    stop() {
      if (drag) (drag.cancel ?? drag.answered)?.();
      finish?.();
      unsubscribe();
      document.removeEventListener("click", tapped, true);
      window.removeEventListener(NATIVE_TAP, tapped);
      if (current === slide) current = undefined;
    },
  };
  current = slide;
  return slide;
}
