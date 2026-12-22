// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it, vi } from "vitest";
import { calendarStore } from "../calendar/store.js";
import type { StoreClient } from "../worker/client.js";
import { InboxTicker } from "./ticker.js";

it("ein Termin aus Based kommt auch ohne verbundenen Kalender in den Eingang", async () => {
  const now = Date.now();
  const agents = vi.fn(async (_: unknown) => ({ created: [] }));
  const ticker = new InboxTicker({ agents } as unknown as StoreClient, () => now);
  await ticker.tick();
  expect(agents.mock.lastCall![0]).not.toHaveProperty("extra.events");
  calendarStore().setWorkspace([{ id: "e1", ref: "e1", title: "Dentist", startMs: now, endMs: now + 1_800_000, allDay: false }], true);
  await ticker.tick();
  expect(agents.mock.lastCall![0]).toMatchObject({ op: "inboxSync", extra: { events: [{ id: "e1", title: "Dentist" }] } });
});
