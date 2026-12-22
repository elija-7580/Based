// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "vitest";
import { accessDenied } from "./syncProblem.js";
import { syncText, TOKEN_REFUSED } from "./syncText.js";

test("ein widerrufenes Gerät liest einen Satz, keine Rohmeldung des Servers", () => {
  const raw = 'HTTP 401 on sync/v2/pull: {"error":"unauthorized"}';
  expect(accessDenied(raw)).toBe(true);
  expect(syncText({ state: "error", detail: raw })).toBe("Sync error · " + TOKEN_REFUSED);
});

test("andere Fehler verlangen keine neue Anmeldung", () => {
  expect(accessDenied("HTTP 500 on sync/v2/push")).toBe(false);
  expect(accessDenied("HTTP 4010")).toBe(false);
  expect(accessDenied(undefined)).toBe(false);
});
