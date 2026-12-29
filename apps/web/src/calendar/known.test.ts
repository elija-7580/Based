// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { calendarKey, missingCalendars, rememberCalendars, savedInstead } from "./known.js";
import { quickTarget } from "./QuickEntryLine.js";
import { parseQuickEntry } from "./quickEntry.js";

const work = { id: "https://dav.example/work/", name: "Work", readOnly: false }, home = { id: "https://dav.example/home/", name: "Home", readOnly: false }, based = { id: "based:workspace", name: "Based", readOnly: false };
const known = rememberCalendars([], [work, home, { ...home, id: "x", readOnly: true }], false);

it("remembers writable calendars without their address, and forgets one only when every account answered", () => {
  expect(known.map((c) => c.name)).toEqual(["Work", "Home"]);
  expect(JSON.stringify(known)).not.toContain("dav.example");
  expect(rememberCalendars(known, [{ ...home, name: "Family" }], true).map((c) => c.name)).toEqual(["Work", "Family"]);
  expect(rememberCalendars(known, [home], false).map((c) => c.name)).toEqual(["Home"]);
  expect(rememberCalendars(known, [home, { ...work, readOnly: true }], true).map((c) => c.name)).toEqual(["Home"]);
});

it("says so when the calendar a new event usually goes to is missing", () => {
  expect(missingCalendars(known, [work, home, based], [], true)).toBeUndefined();
  const away = missingCalendars(known, [based], [], true);
  expect(away?.names).toEqual(["Work", "Home"]);
  expect(savedInstead(away, based, true)).toBe("Work is not reachable. This event is saved in Based only.");
  expect(savedInstead(missingCalendars(known, [home, based], [], false), home, false)).toBe("Work has not answered yet. This event is saved in Home.");
  // Ausgeblendet oder nicht der übliche: nichts zu sagen.
  expect(savedInstead(missingCalendars(known, [work, based], [], true), work, false)).toBe("");
  expect(savedInstead(missingCalendars(known, [based], [work, home].map((c) => calendarKey(c.id)), true), based, true)).toBe("");
});

it("quick entry names the missing calendar instead of not knowing it", () => {
  const entry = parseQuickEntry("Lunch tomorrow 12:00 /work", Date.now(), undefined);
  if (entry.kind !== "event") throw new Error("no event");
  expect(quickTarget(entry, [based], undefined, missingCalendars(known, [based], [], true))).toMatch(/^Work is not reachable\./);
  expect(quickTarget(entry, [based])).toMatch(/^No calendar matches/);
});
