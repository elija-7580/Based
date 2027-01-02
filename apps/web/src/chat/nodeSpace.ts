// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { agentDuration } from "@based/ui/astryx";
import { placeNode } from "./nodePlacement.js";

// Watch the controls themselves, not their scroll containers. A toolbar's gaps and a sticky
// footer are occupied, too. The canvas and the empty hours of the calendar are usable space.
const footHints = ".area-keys > .based-hints";
// These lists have no gaps between rows. Keep their bounds even before the next row intersections arrive on scroll.
const lists = ".drive-rows, section.cust-list:not(.cust-section)";
const obstacles = [
  "button", "input", "select", "textarea", "a[href]", "[contenteditable=true]", "[role=button]", "[role=checkbox]",
  ".wb-tools", ".wb-options", ".wb-history", ".wb-corner", ".wb-hint", ".dbui-tfoot", ".dbui-thead",
  footHints, lists, "[role=treeitem]", ".keys-hud", ".app-notice", ".based-toast", ".project-page-dock",
  ".settings-page > *", ".cal-event", ".nf-menu:not([data-agent-menu])", ".shell-cards > *", ".based-row", ".lib-row", ".mail-row", "[role=row]",
].join(",");

/** Only the agent moves. Observing visible items keeps scroll work independent of list length. */
export function followFreeSpace(el: HTMLElement, pane: HTMLElement, reduced: MediaQueryList) {
  const visible = new Set<Element>();
  let frame = 0, move: Animation | undefined, pressing = false;
  let previous: DOMRect | undefined;
  const align = () => {
    frame = 0;
    if (pressing || document.hidden || !el.isConnected) return;
    const rect = pane.getBoundingClientRect(), size = el.offsetHeight;
    if (!rect.width || !size) return;
    const actions = el.querySelector<HTMLElement>(".agent-actions");
    const width = size + (actions ? actions.offsetWidth + parseFloat(getComputedStyle(el).columnGap) : 0);
    const blocks: DOMRect[] = [];
    // The shortcut strip is already laid out while hidden. Holding the modifier must not move any button.
    for (const target of visible) {
      const r = target.getBoundingClientRect();
      if (r.width && r.height && r.bottom > 0 && r.top < innerHeight && (target.matches(footHints) || getComputedStyle(target).visibility === "visible")) blocks.push(r);
    }
    const sidebar = document.querySelector(".sidebar")?.getBoundingClientRect();
    const spot = placeNode(rect, blocks, size, width, el.hasAttribute("data-state"), sidebar);
    const x = spot.x + "px", y = spot.top + "px";
    const wasReversed = el.hasAttribute("data-reverse");
    const changed = wasReversed !== spot.reverse || el.style.getPropertyValue("--node-x") !== x || el.style.getPropertyValue("--node-y") !== y;
    // Follow window resizing immediately. Only slide between free spots in a settled pane.
    const steady = previous && previous.width === rect.width && previous.height === rect.height;
    previous = rect;
    const before = changed && steady && !reduced.matches && typeof el.animate === "function" ? el.getBoundingClientRect() : undefined;
    el.toggleAttribute("data-reverse", spot.reverse);
    el.toggleAttribute("data-compact", spot.compact);
    if (!changed) return;
    el.style.setProperty("--node-x", x);
    el.style.setProperty("--node-y", y);
    move?.cancel();
    if (before) {
      const from = wasReversed ? before.right - size / 2 : before.left + size / 2;
      const dx = from - (spot.x + (spot.reverse ? -size : size) / 2), dy = before.top - spot.top;
      if (Math.hypot(dx, dy) > 2) {
        const style = getComputedStyle(el);
        move = el.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }],
          { duration: agentDuration(style), easing: style.getPropertyValue("--ease-page").trim() });
      }
    }
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(align); };
  const sizes = new ResizeObserver(schedule);
  sizes.observe(pane);
  sizes.observe(el);
  const items = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.target.isConnected) items.unobserve(entry.target);
      if (entry.isIntersecting && entry.target.isConnected) visible.add(entry.target);
      else visible.delete(entry.target);
    }
    schedule();
  });
  const track = (target: Element, added: boolean) => {
    if (added) {
      if (target.parentElement?.closest(lists)) return;
      if (target.matches(lists)) sizes.observe(target);
      items.observe(target);
    } else {
      sizes.unobserve(target);
      items.unobserve(target);
      visible.delete(target);
    }
  };
  const scan = (node: Node, added: boolean) => {
    if (!(node instanceof Element) || node === el) return;
    if (node.matches(obstacles)) track(node, added);
    for (const target of node.querySelectorAll(obstacles)) if (!el.contains(target)) track(target, added);
  };
  const changes = new MutationObserver(records => {
    for (const record of records) {
      if (el.contains(record.target)) { schedule(); continue; }
      if (record.target instanceof Element && record.target.closest(lists)) continue;
      for (const node of record.removedNodes) scan(node, false);
      for (const node of record.addedNodes) scan(node, true);
      if (record.removedNodes.length || record.addedNodes.length) schedule();
    }
  });
  scan(document.body, true);
  changes.observe(document.body, { childList: true, subtree: true });
  const press = () => {
    pressing = true;
    if (move?.playState === "running") move.pause();
  };
  const release = () => {
    if (!pressing) return;
    pressing = false;
    if (move?.playState === "paused") move.play();
    schedule();
  };
  const stop = () => { if (reduced.matches || document.hidden) move?.cancel(); else schedule(); };
  el.addEventListener("pointerdown", press);
  window.addEventListener("pointerup", release, true);
  window.addEventListener("pointercancel", release, true);
  window.addEventListener("blur", release);
  document.addEventListener("scroll", schedule, true);
  document.addEventListener("visibilitychange", stop);
  reduced.addEventListener("change", stop);
  schedule();
  return () => {
    if (frame) cancelAnimationFrame(frame);
    move?.cancel();
    sizes.disconnect();
    items.disconnect();
    changes.disconnect();
    el.removeEventListener("pointerdown", press);
    window.removeEventListener("pointerup", release, true);
    window.removeEventListener("pointercancel", release, true);
    window.removeEventListener("blur", release);
    document.removeEventListener("scroll", schedule, true);
    document.removeEventListener("visibilitychange", stop);
    reduced.removeEventListener("change", stop);
  };
}
