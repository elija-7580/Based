// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useLayoutEffect, useSyncExternalStore } from "react";

export const PHONE_LAYOUT_QUERY = "(max-width: 40rem), (pointer: coarse) and (max-width: 60rem) and (max-height: 32rem)";
// Ohne matchMedia (Unit-Tests in jsdom) ist es kein Handy.
export const isPhoneLayout = () => window.matchMedia?.(PHONE_LAYOUT_QUERY).matches ?? false;
function subscribe(change: () => void) {
  const media = window.matchMedia?.(PHONE_LAYOUT_QUERY);
  if (!media) return () => undefined;
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}

/** Safari keeps the layout viewport tall behind the keyboard. Chromium may resize both viewports.
 *  Never resize the app for pinch zoom, even if the user is editing. */
export function followKeyboard(win: Window) {
  const root = win.document.documentElement;
  const viewport = win.visualViewport;
  let baseline = win.innerHeight;
  let width = win.innerWidth;
  let frame = 0;
  function sync() {
    const editing = win.document.activeElement?.matches("input, textarea, [contenteditable]:not([contenteditable=false]), .phone-writing button");
    // Gezoomt misst hier niemand neu. Wer nicht mehr schreibt, hat aber auch dann keine Tastatur mehr.
    if (viewport && viewport.scale !== 1 && editing) return;
    if (!editing || width !== win.innerWidth) {
      baseline = win.innerHeight;
      width = win.innerWidth;
    }
    const height = viewport?.height ?? win.innerHeight;
    const typing = !!editing && Math.max(baseline, win.innerHeight) - height > 100;
    root.toggleAttribute("data-phone-typing", typing);
    // Keep the rail mounted across the blur between an editor field and a keyboard-focused action.
    const writing = typing && !!win.document.activeElement?.matches(".bx2-field[data-editable-id][contenteditable=true], .phone-writing button");
    root.toggleAttribute("data-phone-writing", writing);
    root.toggleAttribute("data-phone-compact", writing && height < 280);
    root.toggleAttribute("data-phone-short", writing && height < 150);
    if (typing) {
      const pan = viewport?.offsetTop ?? 0;
      root.style.setProperty("--phone-height", Math.round(height + pan) + "px");
      root.style.setProperty("--phone-viewport", Math.round(height) + "px");
      root.style.setProperty("--phone-pan", Math.round(pan) + "px");
    } else clearKeyboard();
  }
  function clearKeyboard() {
    for (const key of ["--phone-height", "--phone-viewport", "--phone-pan"]) root.style.removeProperty(key);
  }
  function schedule() {
    win.cancelAnimationFrame(frame);
    frame = win.requestAnimationFrame(sync);
  }
  root.setAttribute("data-phone", "");
  sync();
  win.addEventListener("focusin", schedule);
  win.addEventListener("focusout", schedule);
  win.addEventListener("resize", schedule);
  viewport?.addEventListener("resize", schedule);
  viewport?.addEventListener("scroll", schedule);
  return () => {
    win.cancelAnimationFrame(frame);
    win.removeEventListener("focusin", schedule);
    win.removeEventListener("focusout", schedule);
    win.removeEventListener("resize", schedule);
    viewport?.removeEventListener("resize", schedule);
    viewport?.removeEventListener("scroll", schedule);
    root.removeAttribute("data-phone");
    root.removeAttribute("data-phone-typing");
    root.removeAttribute("data-phone-writing");
    root.removeAttribute("data-phone-compact");
    root.removeAttribute("data-phone-short");
    clearKeyboard();
  };
}

/** Nur die Frage „Handy-Layout?“, ohne an der Seite etwas einzustellen. */
export const useIsPhone = () => useSyncExternalStore(subscribe, isPhoneLayout, () => false);

export function usePhoneLayout() {
  const phone = useIsPhone();
  useLayoutEffect(() => phone ? followKeyboard(window) : undefined, [phone]);
  return phone;
}
