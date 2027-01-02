// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { agentDuration } from "@based/ui/astryx";
import { placeNode, type Box } from "./nodePlacement.js";

const pane = { left: 256, right: 900, top: 44, bottom: 600 };
const place = (...blocks: Box[]) => placeNode(pane, blocks, 40, 240, false);
const tools = { left: 319, right: 838, top: 536, bottom: 584 };

it("centres the group on an empty pane and moves to either side of occupied controls", () => {
  expect(place()).toEqual({ x: 458, top: 552, reverse: false, compact: false });
  expect(place({ ...tools, left: 556 })).toMatchObject({ x: 310, reverse: false, compact: false });
  expect(place({ ...tools, right: 580 })).toMatchObject({ x: 826, reverse: true, compact: false });
  expect(place({ ...tools, top: 20, bottom: 90 })).toEqual(place());
});

it("fits just the mark next to the pens, moves again for a new control and restores its place", () => {
  const spot = place(tools);
  expect(spot.compact).toBe(true);
  expect(spot.x + 40).toBeLessThan(tools.left);
  const alsoLeft = { ...tools, left: 256, right: 320 };
  const right = place(tools, alsoLeft);
  expect(right.reverse).toBe(true);
  expect(right.x - 40).toBeGreaterThan(tools.right);
  expect(place(alsoLeft, tools)).toEqual(right);
  expect(place(tools)).toEqual(spot);
});

it("moves above a full-width footer and keeps an active handoff expanded if possible", () => {
  expect(place({ ...tools, left: 256, right: 900, top: 561 }).top + 40).toBeLessThan(561);
  const note = placeNode(pane, [{ ...tools, top: 561 }], 40, 240, true);
  expect(note.compact).toBe(false);
  expect(note.top + 40).toBeLessThan(561);
});

it("uses a free spot in the sidebar when a full table leaves no room", () => {
  const sidebar = { ...pane, left: 0, right: pane.left };
  const spot = placeNode(pane, [pane], 40, 240, false, sidebar);
  expect(spot.x + 40).toBeLessThan(sidebar.right);
  expect(spot.compact).toBe(true);
});

it("keeps the entire Show more button clear when the workspace status fills the sidebar footer", () => {
  const sidebar = { ...pane, left: 0, right: pane.left };
  const footer = { ...sidebar, top: sidebar.bottom - 40 };
  const list = { ...pane, left: pane.left + 32, right: pane.right - 32, bottom: pane.bottom - 84 };
  const more = { ...pane, left: 514, right: 642, top: pane.bottom - 72, bottom: pane.bottom - 40 };
  const hints = { ...pane, top: pane.bottom - 61 };
  const spot = placeNode(pane, [list, more, hints, footer], 40, 120, false, sidebar);
  expect(spot.compact).toBe(true);
  expect(spot.x + 40).toBeLessThan(sidebar.right);
  expect(spot.top + 40).toBeLessThan(footer.top);
});

it("uses milliseconds for both source and minified transition times", () => {
  for (const token of ["350ms", " .35s ", "0.35s"]) expect(agentDuration({ getPropertyValue: () => token })).toBe(350);
  expect(agentDuration({ getPropertyValue: () => "0s" })).toBe(0);
});
