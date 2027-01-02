// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

export type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;
export interface NodePlace { x: number; top: number; reverse: boolean; compact: boolean }

const gap = 6;

/** Keep the mark on the inside of a free strip. `x` is the fixed edge of the mark,
 * so revealing an action must never change which button is under the pointer. */
export function placeNode(pane: Box, blocks: readonly Box[], size: number, width: number, active: boolean, sidebar?: Box): NodePlace {
  const centre = (pane.left + pane.right) / 2;
  const foot = pane.bottom - size - 8;
  const row = (top: number, area: Box = pane, full = true): NodePlace | undefined => {
    if (top < area.top || top + size > area.bottom) return;
    const w = full ? width : size;
    const left = area.left + gap, right = area.right - gap;
    const mid = (left + right) / 2;
    const crossed = blocks.filter(b => b.bottom + gap > top && b.top - gap < top + size && b.left < right && b.right > left)
      .sort((a, b) => a.left - b.left);
    let from = left, best: NodePlace | undefined, distance = Infinity;
    const trySpace = (to: number) => {
      if (to - from < w) return;
      const start = Math.max(from, Math.min(mid - w / 2, to - w));
      const d = Math.abs(start + w / 2 - mid);
      if (d >= distance) return;
      distance = d;
      const reverse = start + w / 2 > mid + 1;
      best = { x: reverse ? start + w : start, top, reverse, compact: !full };
    };
    for (const b of crossed) {
      trySpace(b.left - gap);
      from = Math.max(from, b.right + gap);
      if (from >= right) break;
    }
    trySpace(right);
    return best;
  };

  // Prefer sliding to the side. On a crowded board only the mark needs to fit.
  // Leave notices expanded if there is space just above the controls.
  const above = foot - size - gap;
  const place = row(foot) ?? (active ? row(above) : undefined) ?? row(foot, pane, false)
    ?? row(above) ?? row(above, pane, false)
    // The sync status can occupy the rest of the sidebar footer. Try just above it before crossing the list.
    ?? (sidebar && (row(sidebar.bottom - size - gap, sidebar, false)
      ?? row(sidebar.bottom - 2 * (size + gap), sidebar, false)));
  if (place) return place;
  // A full grid can occupy the whole width up to its header.
  for (let top = above - size - gap; top >= pane.top + size; top -= size + gap) {
    const spot = row(top, pane, false);
    if (spot) return spot;
  }
  return row(pane.top + 2, pane, false)
    ?? { x: Math.max(pane.left, centre - size / 2), top: Math.max(0, foot), reverse: false, compact: true };
}
