// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { desktopAlerts } from "./alerts.js";

afterEach(() => vi.unstubAllGlobals());

it("fragt die Erlaubnis nicht bei jedem Zeichnen, aber neu nach der Rückkehr ins Fenster und nach dem Einschalten", async () => {
  let asked = 0, permission = "default";
  vi.stubGlobal("Notification", { get permission() { asked++; return permission; }, requestPermission: async () => (permission = "denied") });
  window.dispatchEvent(new Event("focus"));
  for (let i = 0; i < 50; i++) expect(desktopAlerts.blocked()).toBe(false);
  expect(asked).toBe(1);
  expect(await desktopAlerts.set(true)).toBe(false);
  expect(desktopAlerts.blocked()).toBe(true);
  permission = "granted";
  window.dispatchEvent(new Event("focus"));
  expect(desktopAlerts.blocked()).toBe(false);
});

it("E1-036: schaltet ein anderer Tab die Hinweise um, gilt es hier sofort", () => {
  const said = vi.fn(), off = desktopAlerts.subscribe(said);
  for (const value of ["1", "0"]) {
    localStorage.setItem("based.inbox.desktopAlerts", value);
    window.dispatchEvent(new StorageEvent("storage", { key: "based.inbox.desktopAlerts" }));
    expect(desktopAlerts.get()).toBe(value === "1");
  }
  expect(said).toHaveBeenCalledTimes(2);
  off();
});
