// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { availabilityText } from "./BookingDialog.js";
import { availableSlots } from "./availability.js";

it("copies only selected windows, separates gaps, and excludes private event data", () => {
  const from = new Date(2032, 1, 2, 0, 0).getTime();
  const privateEvent = { title: "Secret client", startMs: from + 10 * 3600000, endMs: from + 11 * 3600000 };
  const slots = availableSlots([privateEvent], from, 30, 9, 12, 1, from, true);
  const snapshot = structuredClone(slots);
  const text = availabilityText(slots, 30, "Europe/Vienna");
  expect(slots.length).toBe(4);
  expect(text).toContain("Europe/Vienna");
  expect(text).not.toContain(privateEvent.title);
  expect(text.match(/ – /g)).toHaveLength(2);
  expect(slots).toEqual(snapshot);
});
