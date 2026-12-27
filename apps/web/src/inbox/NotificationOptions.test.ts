// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { alertsHint } from "./NotificationOptions.js";

it("am iPhone: nicht möglich und nicht erlaubt sind zwei Dinge", () => {
  const phone = { app: false, phone: true };
  expect(alertsHint({ ...phone, supported: false, blocked: false })).toMatch(/can’t send notifications yet/);
  expect(alertsHint({ ...phone, supported: true, blocked: true })).toMatch(/^Blocked\. Allow notifications for Based/);
  expect(alertsHint({ ...phone, supported: true, blocked: false })).toMatch(/asks once/);
});
