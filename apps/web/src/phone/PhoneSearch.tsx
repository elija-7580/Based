// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useEffectEvent, useRef } from "react";
import { flushSync } from "react-dom";
import { openOverlay } from "@based/ui/native";
import { BasedIconButton } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";

export function PhoneSearchButton({ onSearch }: { onSearch: () => void }) {
  return <BasedIconButton label="Search" testID="phone-search" icon={<Icon name="search" size={20} />} onClick={onSearch} />;
}

// A pull must begin at rest. Never claim a scroll that merely reaches the top,
// an edge-back gesture, a text selection or a second finger.
const threshold = 76;
function blocked() {
  return document.documentElement.hasAttribute("data-phone-typing") || (window.visualViewport?.scale ?? 1) !== 1
    || document.getSelection()?.isCollapsed === false
    || !!openOverlay(document, "[aria-modal=true], [role=menu]", "dialog[open], .sidebar.peek, :popover-open");
}

export function PhonePullSearch({ route, onSearch }: { route: Route; onSearch: () => void }) {
  const hint = useRef<HTMLDivElement>(null);
  const open = useEffectEvent(() => flushSync(onSearch));
  useEffect(() => {
    const badge = hint.current!;
    let start: { x: number; y: number; id: number } | undefined;
    let ready = false;
    function reset() {
      start = undefined;
      ready = false;
      badge.hidden = true;
      document.removeEventListener("touchmove", move, true);
    }
    function begin(e: TouchEvent) {
      reset();
      const p = e.touches[0], target = e.target;
      if (!p || e.touches.length !== 1 || p.clientX <= 20 || p.clientX >= innerWidth - 20 ||
          !(target instanceof Element) || !target.closest(".shell[data-phone] .panel") ||
          target.closest('input, textarea, select, [contenteditable], [draggable=true], [role=slider], [role=separator], [role=dialog], .dbui-root, .bx2-gutter') ||
          blocked()) return;
      for (let node: Element | null = target; node; node = node.parentElement) {
        if (node.scrollTop > 0) return;
        if (node.matches(".panel")) break;
      }
      start = { x: p.clientX, y: p.clientY, id: p.identifier };
      document.addEventListener("touchmove", move, { capture: true, passive: false });
    }
    function move(e: TouchEvent) {
      const p = e.touches[0];
      if (!start || !p || p.identifier !== start.id || e.touches.length !== 1 || !e.cancelable) return reset();
      const dy = p.clientY - start.y, dx = Math.abs(p.clientX - start.x);
      if (Math.max(Math.abs(dy), dx) < 6) { ready = false; badge.hidden = true; return; }
      if (dy <= 0 || dy < 2 * dx) return reset();
      e.preventDefault();
      ready = dy >= threshold;
      badge.hidden = false;
      badge.toggleAttribute("data-ready", ready);
      badge.style.setProperty("--pull", String(Math.min(1, dy / threshold)));
    }
    function end(e: TouchEvent) {
      const p = e.changedTouches[0];
      const search = ready && start && p && !e.touches.length && p.identifier === start.id &&
        p.clientY - start.y >= threshold && !blocked();
      reset();
      if (search) open();
    }
    document.addEventListener("touchstart", begin, { capture: true, passive: true });
    document.addEventListener("touchend", end, true);
    document.addEventListener("touchcancel", reset, true);
    return () => {
      reset();
      document.removeEventListener("touchstart", begin, true);
      document.removeEventListener("touchend", end, true);
      document.removeEventListener("touchcancel", reset, true);
    };
  }, [route]);
  return <div className="phone-pull" ref={hint} hidden aria-hidden="true">
    <Icon name="search" size={18} /><span>Pull to search</span><span>Release to search</span>
  </div>;
}
