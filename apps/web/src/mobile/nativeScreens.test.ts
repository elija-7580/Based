// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { nativeScreens } from "./nativeScreens.js";

const shell = window as unknown as { basedShell?: unknown; webkit?: unknown };
afterEach(() => { delete shell.basedShell; delete shell.webkit; });

describe("Was eine Hülle zeichnet", () => {
  it("die Apps alles, der Browser nichts", () => {
    expect(nativeScreens()).toBe(false);
    shell.webkit = { messageHandlers: { basedBars: { postMessage: () => Promise.resolve(null) } } };
    expect(nativeScreens()).toBe(false);
    shell.basedShell = { screens: true };
    expect(nativeScreens()).toBe(true);
  });

  it("Android meldet sich genauso an wie das iPhone", () => {
    expect(readFileSync(resolve(import.meta.dirname, "../../../android/app/src/main/assets/bridge.js"), "utf8")).toContain("window.basedShell = { screens: true };");
  });
});
