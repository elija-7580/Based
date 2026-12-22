// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "vitest";
import { accessDenied, syncProblem } from "./syncProblem.js";

test("ein widerrufenes Gerät liest einen Satz, keine Rohmeldung des Servers", () => {
  const raw = 'HTTP 401 on sync/v2/pull: {"error":"unauthorized"}';
  expect(accessDenied(raw)).toBe(true);
  expect(syncProblem(raw)).toBe("This device no longer has access to the server");
  expect(syncProblem(raw)).not.toContain("{");
});

test("andere Fehler bleiben im Wortlaut, ohne Fehler steht nichts da", () => {
  expect(accessDenied("HTTP 500 on sync/v2/push")).toBe(false);
  expect(syncProblem("HTTP 500 on sync/v2/push")).toBe("HTTP 500 on sync/v2/push");
  expect(syncProblem("Server unreachable")).toBe("Server unreachable");
  expect(syncProblem(undefined)).toBeUndefined();
  expect(accessDenied("HTTP 4010")).toBe(false);
});
