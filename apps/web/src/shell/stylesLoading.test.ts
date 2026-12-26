// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, vi } from "vitest";
import { installStylesLoading } from "./stylesLoading.js";

const link = (rel = "stylesheet") => Object.assign(document.createElement("link"), { rel });
const loading = () => document.documentElement.hasAttribute("data-styles-loading");

test("nur in WebKit", async () => {
  const vendor = vi.spyOn(navigator, "vendor", "get").mockReturnValue("Google Inc.");
  const stop = installStylesLoading(), a = link();
  document.head.append(a);
  await Promise.resolve();
  expect(loading()).toBe(false);
  stop(); a.remove(); vendor.mockRestore();
});

test("<html> ist markiert, solange ein Stylesheet lädt: bis zum letzten, auch bei Fehler oder wenn es wieder verschwindet", async () => {
  const stop = installStylesLoading();
  const a = link(), b = link(), c = link();
  try {
    document.head.append(link("modulepreload"));
    await Promise.resolve();
    expect(loading()).toBe(false);
    document.head.append(a, b, c);
    await vi.waitFor(() => expect(loading()).toBe(true));
    a.dispatchEvent(new Event("load"));
    b.dispatchEvent(new Event("error"));
    expect(loading()).toBe(true);
    c.remove();
    await vi.waitFor(() => expect(loading()).toBe(false));
  } finally { stop(); a.remove(); b.remove(); }
});
