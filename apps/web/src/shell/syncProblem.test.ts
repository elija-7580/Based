// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "vitest";
import { accessDenied, deviceDenied, requestSignInAgain, syncProblem, takeSignInAgain } from "./syncProblem.js";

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

test("der Hinweis über jeder Ansicht gilt nur für das abgewiesene Gerät, nicht für jeden Sync-Fehler", () => {
  expect(deviceDenied({ state: "error", detail: 'HTTP 401 on sync/v2/pull: {"error":"unauthorized"}' })).toBe(true);
  expect(deviceDenied({ state: "error", detail: "HTTP 500 on sync/v2/push" })).toBe(false);
  expect(deviceDenied({ state: "offline", detail: "HTTP 401 on sync/v2/pull" })).toBe(false);
  expect(deviceDenied({ state: "synced" })).toBe(false);
});

test("„Sign in again…“ im Hinweis öffnet den Dialog genau einmal", () => {
  expect(takeSignInAgain()).toBe(false);
  requestSignInAgain();
  expect(takeSignInAgain()).toBe(true);
  expect(takeSignInAgain()).toBe(false);
});
