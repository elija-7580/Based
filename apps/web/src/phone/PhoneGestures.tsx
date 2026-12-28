// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useEffectEvent, useRef } from "react";
import { flushSync } from "react-dom";
import { feel, installHold, openOverlay } from "@based/ui/native";
import { Icon } from "../icons.js";
import { barsPort } from "../mobile/nativeBars.js";
import { installFeel } from "../mobile/nativeFeel.js";
import type { History } from "../shell/router.js";
import { lockGesture, progress, type Origin, type Zone } from "./gesture.js";
import { installPhoneBack } from "./phoneBack.js";
import { installPageSlide, type PageSlide } from "./pageSlide.js";
import { installSheetDrag } from "./sheetDrag.js";
import { PHONE_PLUS, PLUS_HOLD_MS } from "./phoneNew.js";
import { PHONE_SECTION, QUICK_NOTE } from "./phoneEvents.js";

const captions = { back: "Back", forward: "Forward", pages: "Home", agenda: "Agenda",
  search: "Search", create: "Quick note", close: "Hide keyboard" };

/** Langes Drücken öffnet hier das Menü des Rechtsklicks. Zeilen mit eigenen Gesten (Aufgaben, Eingang, Mail) melden sich selbst. */
const HOLDS = ".panel :is(.dbui-card, .dbui-tab, .dbui-vrow, .lib-row[data-object], .drive-row, li[data-object], [role=option][data-object], a[href^='#']), .sidebar :is(.nav-row, .tree-row)";

function blocked(writing: boolean) {
  const root = document.documentElement;
  return root.hasAttribute("data-phone-held") || (window.visualViewport?.scale ?? 1) !== 1 ||
    (writing ? !root.hasAttribute("data-phone-writing") :
      root.hasAttribute("data-phone-typing") || document.getSelection()?.isCollapsed === false) ||
    !!openOverlay(document, "[aria-modal=true], [role=menu]", "dialog[open], .sidebar.peek, :popover-open");
}

function originFor(target: Element, x: number, history: History, quickNote: boolean): Origin | undefined {
  if (!target.closest(".shell[data-phone]") || target.closest(
    "input, textarea, select, [contenteditable], [draggable=true], [role=slider], [role=separator], [role=dialog], [role=alertdialog], [role=menu], .bx2-gutter, .cal-body, .based-switcher"
  )) return;
  const writing = target.closest(".phone-writing");
  if (blocked(!!writing)) return;
  const origin = (zone: Zone, atTop = false) =>
    ({ zone, atTop, width: innerWidth });
  if (writing) return origin("writing");
  if (target.closest(".phone-tabs")) return origin("tabs");
  if (quickNote && target.closest(".phone-speak")) return origin("create");

  const panel = target.closest(".panel");
  if (!panel) return;
  const back = x <= 20, forward = x >= innerWidth - 20;
  let top = !target.closest(".dbui-root"), horizontal = false;
  for (let n: Element | null = target; n; n = n.parentElement) {
    if (n.scrollTop > 0) top = false;
    if (n.scrollWidth > n.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(n).overflowX)) {
      if (back && n.scrollLeft > 0 || forward && n.scrollLeft + n.clientWidth < n.scrollWidth - 1) return;
      horizontal = true;
    }
    if (n === panel) break;
  }
  if (back) return history.canBack ? origin("back") : undefined;
  if (forward) return history.canForward ? origin("forward") : undefined;
  const section = !horizontal && target.closest<HTMLElement>(".home[data-section]:not([data-selected])")?.dataset.section;
  if (section === "pages" || section === "agenda") return origin(section, top);
  return top ? origin("page", true) : undefined;
}

type Drag = Origin & {
  x: number; y: number; time: number; id: number; target: Element;
  fullDistance?: number;
  lock?: Exclude<ReturnType<typeof lockGesture>, "wait" | undefined>;
};

// The same buttons handle taps, VoiceOver and drags. Sample their positions
// only on a horizontal dock drag, including after layout or text-size changes.
function tabAt(drag: Drag, p: Touch) {
  const nav = drag.target.closest(".phone-tabs");
  if (!nav || Math.abs(p.clientX - drag.x) < 14) return;
  for (const tab of nav.querySelectorAll<HTMLButtonElement>(".nav-row")) {
    const rect = tab.getBoundingClientRect();
    if (p.clientX >= rect.left && p.clientX < rect.right && p.clientY >= rect.top - 18 && p.clientY <= rect.bottom + 18)
      return tab.contains(drag.target) ? undefined : tab;
  }
}

export function PhoneGestures({ history, onSearch, onCreate, quickNote, enabled }: {
  history: History; onSearch: () => void; onCreate: ((at: Element) => void) | undefined; quickNote: boolean; enabled: boolean;
}) {
  const hint = useRef<HTMLDivElement>(null);
  const search = useEffectEvent(() => flushSync(onSearch));
  const create = useEffectEvent((hit: Element) => { const at = hit.closest(PHONE_PLUS); if (at) onCreate?.(at); });
  const type = useEffectEvent(() => { if (quickNote) flushSync(() => window.dispatchEvent(new CustomEvent(QUICK_NOTE, { detail: "text" }))); });
  // Drücken, Anheben und Sortieren gelten auch ohne Wischgesten; nur das Wischen hängt am Schalter in den Einstellungen.
  useEffect(() => {
    const uninstallFeel = installFeel();
    const uninstall = installHold(document, HOLDS);
    const uninstallPlus = installHold(document, PHONE_PLUS, { open: create, delay: PLUS_HOLD_MS });
    // Das Mikrofon nimmt beim Tippen auf; gehalten öffnet es die getippte Notiz.
    const uninstallType = installHold(document, "[data-testid=phone-speak]", { open: type, delay: PLUS_HOLD_MS * 2 });
    return () => { uninstallFeel(); uninstall(); uninstallPlus(); uninstallType(); };
  }, []);
  useEffect(() => installPhoneBack(history), [history]);
  // In der iPhone-App bewegen sich Seiten und Blätter; im Browser am Handy macht das der Browser oder niemand.
  const slide = useRef<PageSlide>(undefined);
  useEffect(() => {
    if (!barsPort()) return;
    slide.current = installPageSlide(history);
    const uninstall = installSheetDrag();
    return () => { uninstall(); slide.current?.stop(); slide.current = undefined; };
  }, [history]);
  useEffect(() => {
    document.documentElement.dataset.phoneGestures = enabled ? "on" : "off";
    return () => { delete document.documentElement.dataset.phoneGestures; };
  }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    const badge = hint.current!;
    const label = badge.querySelector("span")!;
    let drag: Drag | undefined;
    let hovered: HTMLButtonElement | undefined;
    // Die Seite am Finger: wo er zuletzt war und wie schnell (Pixel je Millisekunde).
    let pulled: { x: number; time: number; speed: number } | undefined;
    function reset() {
      if (pulled) { pulled = undefined; slide.current?.release(false); }
      drag = undefined;
      hovered?.removeAttribute("data-hover-tab");
      hovered = undefined;
      badge.hidden = true;
      badge.removeAttribute("data-ready");
      document.removeEventListener("touchmove", move, true);
    }
    function begin(e: TouchEvent) {
      reset();
      const p = e.touches[0], target = e.target;
      if (!p || e.touches.length !== 1 || !(target instanceof Element)) return;
      const origin = originFor(target, p.clientX, history, quickNote);
      if (!origin) return;
      drag = { ...origin, x: p.clientX, y: p.clientY, id: p.identifier, time: e.timeStamp, target };
      document.addEventListener("touchmove", move, { capture: true, passive: false });
    }
    function move(e: TouchEvent) {
      const p = e.touches[0], d = drag;
      if (!d || !p || p.identifier !== d.id || e.touches.length !== 1 || !e.cancelable) return reset();
      const x = p.clientX - d.x, y = p.clientY - d.y;
      if (!d.lock) {
        const lock = lockGesture(d, x, y);
        if (lock === "wait") return;
        if (!lock || !d.target.isConnected || blocked(d.zone === "writing")) return reset();
        d.lock = lock;
        if (lock.action === "back" && slide.current?.grab()) pulled = { x: 0, time: e.timeStamp, speed: 0 };
      }
      e.preventDefault();
      const action = d.lock.action;
      if (pulled) {
        if (e.timeStamp > pulled.time) pulled = { x, time: e.timeStamp, speed: (x - pulled.x) / (e.timeStamp - pulled.time) };
        slide.current?.move(x);
        return;
      }
      if (action === "scrub") {
        const next = tabAt(d, p);
        if (next !== hovered) {
          hovered?.removeAttribute("data-hover-tab");
          hovered = next;
          hovered?.setAttribute("data-hover-tab", "");
          if (hovered) feel("selection");
        }
        badge.hidden = !hovered;
        if (!hovered) {
          badge.removeAttribute("data-ready");
          return;
        }
        label.textContent = hovered.querySelector(".nav-row-label")!.textContent;
      } else {
        label.textContent = captions[action];
      }
      const amount = action === "scrub" ? 1 : progress(d.lock, x, y, e.timeStamp - d.time);
      // Once a fast swipe shows the checkmark, holding still must not disarm it.
      // Retreating below the flick distance restores the original threshold.
      if (d.lock.axis === "x" && action !== "scrub" && amount === 1 && Math.abs(x) < d.lock.distance) {
        d.fullDistance = d.lock.distance;
        d.lock.distance = Math.abs(x);
      } else if (d.fullDistance && amount < 1) {
        d.lock.distance = d.fullDistance;
        d.fullDistance = 0;
      }
      if (amount === 1 && !badge.hasAttribute("data-ready") && action !== "scrub") feel("medium");
      badge.hidden = amount === 0;
      badge.toggleAttribute("data-ready", amount === 1);
      badge.dataset.position = action === "close" ? "middle" : d.zone === "tabs" || d.zone === "create" ? "dock" :
        d.zone === "back" || d.zone === "forward" ? d.zone : d.lock.axis === "x" ? "middle" : "top";
      badge.style.setProperty("--pull", String(amount));
    }
    function end(e: TouchEvent) {
      const d = drag, p = e.changedTouches[0], tab = hovered;
      const ready = badge.hasAttribute("data-ready");
      const page = pulled;
      pulled = undefined;
      reset();
      if (page) {
        if (e.cancelable) e.preventDefault();
        // Der Finger kann weiter sein als seine letzte Meldung, und inzwischen kann etwas über der Seite liegen.
        const same = !!d && p?.identifier === d.id && !e.touches.length, x = same ? p.clientX - d.x : 0, time = e.timeStamp - page.time;
        // Wie bei iOS entscheidet zuerst der Schwung, sonst die Mitte des Schirms.
        const speed = Math.abs(x - page.x) > 10 ? (x - page.x) / Math.max(16, time) : time > 80 ? 0 : page.speed;
        slide.current?.release(same && !blocked(false) && (speed > .3 || speed > -.3 && x > innerWidth / 2));
        return;
      }
      if (!d?.lock) return;
      if (e.cancelable) e.preventDefault();
      if (!p || p.identifier !== d.id || e.touches.length || !d.target.isConnected || blocked(d.zone === "writing")) return;
      const action = d.lock.action;
      if (action === "scrub") {
        if (tab && tab === tabAt(d, p)) tab.click();
        return;
      }
      if (!ready || progress(d.lock, p.clientX - d.x, p.clientY - d.y, 0) < 1) return;
      if (action === "search") search();
      else if (action === "back") history.back();
      else if (action === "forward") history.forward();
      else if (action === "create") flushSync(() => window.dispatchEvent(new CustomEvent(QUICK_NOTE, { detail: "text" })));
      else if (action === "close") (document.activeElement as HTMLElement | null)?.blur();
      else {
        // Startseite und Agenda liegen nebeneinander (screens/Home.tsx hört zu).
        if (d.target.closest(`.home[data-section=${d.zone}]:not([data-selected])`)) flushSync(() => window.dispatchEvent(new CustomEvent(PHONE_SECTION, { detail: action })));
      }
    }
    document.addEventListener("touchstart", begin, { capture: true, passive: true });
    document.addEventListener("touchend", end, { capture: true, passive: false });
    document.addEventListener("touchcancel", reset, true);
    document.addEventListener("visibilitychange", reset);
    window.addEventListener("blur", reset);
    window.addEventListener("resize", reset);
    const unsubscribe = history.subscribe(reset);
    return () => {
      reset();
      unsubscribe();
      document.removeEventListener("touchstart", begin, true);
      document.removeEventListener("touchend", end, true);
      document.removeEventListener("touchcancel", reset, true);
      document.removeEventListener("visibilitychange", reset);
      window.removeEventListener("blur", reset);
      window.removeEventListener("resize", reset);
    };
  }, [history, quickNote, enabled]);
  return <div className="phone-pull" ref={hint} hidden aria-hidden="true">
    <span /><Icon name="check" size={16} />
  </div>;
}
