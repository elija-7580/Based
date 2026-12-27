// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { missingPage } from "./MissingPage.js";

it("„deleted“ heißt eine fehlende Seite nur, wenn dieses Gerät die Löschung kennt", () => {
  for (const sync of ["local", "syncing", "synced", "offline"] as const) expect(missingPage(sync, true)?.title).toBe("This page was deleted");
  expect(missingPage("synced", undefined)).toBeUndefined();
  for (const sync of ["starting", "syncing"] as const) expect(missingPage(sync, false)).toBeUndefined();
  for (const sync of ["offline", "error"] as const) expect(missingPage(sync, false)?.title).toBe("This page isn’t on this device yet");
  expect(missingPage("synced", false)?.title).toBe("This page isn’t in this workspace yet");
  expect(missingPage("local", false)?.title).toBe("This page isn’t in this workspace");
});
