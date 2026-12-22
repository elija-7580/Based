// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

export type Zone = "tabs" | "create" | "writing" | "back" | "forward" | "pages" | "agenda" | "ask" | "page";
type Action = Exclude<Zone, "tabs" | "page" | "writing"> | "search" | "format" | "blocks" | "scrub" | "close";
export type Origin = { zone: Zone; atTop: boolean; width: number; formatting: boolean };
type Lock = { action: Action; axis: "x" | "y"; sign: number; distance: number };

// Decide once, before taking ownership from the browser. An ambiguous start
// belongs to the scroll view for the entire touch, even if it later turns.
export function lockGesture(origin: Origin, x: number, y: number): Lock | "wait" | undefined {
  const { zone } = origin;
  const dx = Math.abs(x), dy = Math.abs(y);
  if (Math.max(dx, dy) < 7) return "wait";
  if (dy >= 2 * dx) {
    if (y < 0 && (zone === "tabs" || zone === "create"))
      return { action: zone === "tabs" ? "search" : "create", axis: "y", sign: -1, distance: 58 };
    if (y > 0 && origin.atTop && ["pages", "agenda", "ask", "page"].includes(zone))
      return { action: "search", axis: "y", sign: 1, distance: 76 };
    if (y > 0 && zone === "writing") return { action: "close", axis: "y", sign: 1, distance: 40 };
    return;
  }
  if (dx < 2 * dy) return;
  const left = x < 0;
  const slide = (action: Action, distance = Math.max(56, Math.min(88, origin.width * .18))): Lock =>
    ({ action, axis: "x", sign: Math.sign(x), distance });
  if (zone === "tabs") return slide("scrub", 14);
  if (zone === "writing" && left !== origin.formatting) return slide(left ? "format" : "blocks", 48);
  if (zone === "back" && !left || zone === "forward" && left) return slide(zone, 64);
  if (zone === "pages" && left || zone === "ask" && !left) return slide("agenda");
  if (zone === "agenda") return slide(left ? "ask" : "pages");
}

// A short, purposeful flick only counts on horizontal navigation. Recheck
// direction and distance on lift, without granting a second velocity bonus.
export function progress(lock: Lock, x: number, y: number, elapsed: number) {
  const along = (lock.axis === "x" ? x : y) * lock.sign;
  const across = Math.abs(lock.axis === "x" ? y : x);
  if (along <= 0 || along < across * 1.5) return 0;
  if (lock.axis === "x" && elapsed >= 30 && elapsed <= 140 && along >= 40 && along / elapsed >= .65) return 1;
  return Math.min(1, along / lock.distance);
}
