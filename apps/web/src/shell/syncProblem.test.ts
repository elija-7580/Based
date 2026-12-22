// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "vitest";
import { accessDenied, deviceDenied, requestSignInAgain, takeSignInAgain } from "./syncProblem.js";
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
