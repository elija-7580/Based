// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PHONE_LAYOUT_QUERY } from "../phone/usePhoneLayout.js";
import { nativeScreens, nativeSeat, nativeTone, pageLead } from "./nativeScreens.js";

const shell = window as unknown as { basedShell?: unknown; webkit?: unknown };
afterEach(() => { delete shell.basedShell; delete shell.webkit; });

it("Eine Seite trägt in jeder Liste die Farbe ihrer Karte auf Home", () => {
  for (const id of ["a", "b", "page-7"]) {
    expect(pageLead("🚀", false, id)).toEqual({ emoji: "🚀", tone: nativeTone(id) });
    expect(pageLead(undefined, true, id)).toMatchObject({ tone: nativeTone(id) });
  }
  // Auf der Karte selbst ist die Farbe schon der Grund.
  expect(pageLead("🚀", false)).toEqual({ emoji: "🚀" });
});

describe("Was eine Hülle zeichnet", () => {
  it("die Apps alles, der Browser nichts", () => {
    expect(nativeScreens()).toBe(false);
    shell.webkit = { messageHandlers: { basedBars: { postMessage: () => Promise.resolve(null) } } };
    expect(nativeScreens()).toBe(false);
    shell.basedShell = { screens: true };
    expect(nativeScreens()).toBe(true);
  });

  it("Android zeichnet genau dort, wo der Workspace seine Ansicht fürs Handy hat", () => {
    const bridge = readFileSync(resolve(import.meta.dirname, "../../../android/app/src/main/assets/bridge.js"), "utf8");
    expect(bridge).toContain(`matchMedia("${PHONE_LAYOUT_QUERY}")`);
    expect(bridge).toContain("window.basedShell = { get screens() { return small.matches; } };");
  });
});

it("dasselbe Postfach eines anderen Kontos ist ein anderer Platz", () => {
  const inbox = { page: "mail", views: [{ id: "inbox", on: true }] };
  expect(nativeSeat("list", { ...inbox, scope: "a" })).not.toBe(nativeSeat("list", { ...inbox, scope: "b" }));
  // Mit nur einem Konto bleibt er, wie er war.
  expect(nativeSeat("list", inbox)).toBe("mail\ninbox");
});
