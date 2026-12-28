// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import type { StatusInfo } from "../worker/protocol.js";
import { syncDetails } from "./Sidebar.js";

const rows = (status: Partial<StatusInfo>, guest = false) => Object.fromEntries(syncDetails({ canUndo: false, canRedo: false, persistent: !guest, state: "synced", ...status }, "https://sync.example", guest).map((r) => [r.label, r.value]));

it("Gast: „On the server“ nur, wenn der Server alles hat", () => {
  expect(rows({ state: "memory", sync: "synced", detail: "In memory only · sync: synced" }, true)).toEqual({ Stored: "On the server, not on this device", Status: "Synced" });
  expect(rows({ state: "memory", sync: "syncing", unsent: true }, true)).toEqual({ Stored: "Not on the server yet. Keep this window open.", Status: "Syncing…" });
  expect(rows({ state: "offline", unsent: true, detail: "Failed to fetch · In memory only" }, true)).toEqual({ Stored: "Not on the server yet. Keep this window open.", Status: "Offline · Can’t reach the server. Changes are sent when it’s back." });
});

it("die Uhr geht in lesbaren Einheiten vor oder nach", () => {
  expect(rows({ clockSkew: 3 * 86400 }).Clock).not.toMatch(/\d{4,} s/);
});
