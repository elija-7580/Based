// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { deviceIcon } from "./device.js";

it("distinguishes desktop, browser, phones and tablet shells including iPad desktop mode", () => {
  const shell = (userAgent: string, maxTouchPoints = 0) => ({ __TAURI_INTERNALS__: {}, navigator: { userAgent, maxTouchPoints } });
  expect(deviceIcon({})).toBe("browser");
  expect(deviceIcon(shell("Macintosh"))).toBe("computer");
  expect(deviceIcon(shell("Macintosh", 5))).toBe("tablet");
  expect(deviceIcon(shell("iPad"))).toBe("tablet");
  expect(deviceIcon(shell("iPhone"))).toBe("handset");
  expect(deviceIcon(shell("Android Mobile"))).toBe("handset");
  expect(deviceIcon(shell("Android"))).toBe("tablet");
});
