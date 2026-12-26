// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { MemoryPersistence, WorkspaceStore, type Block, type WireRecord } from "@based/core";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { nativeScreens, type NewerScreen } from "./nativeScreens.js";
import { nativePageFits } from "./pageText.js";

/** Alle neueren Schirme; fehlt hier einer, übersetzt es nicht. */
const NEWER: Record<NewerScreen, true> = { pages: true, board: true, graph: true, views: true, picks: true, mail: true, capture: true, requests: true, start: true, print: true, signin: true };
const shell = window as unknown as { basedShell?: unknown; webkit?: unknown };
const bridge = () => { shell.webkit = { messageHandlers: { basedBars: { postMessage: () => Promise.resolve(null) } } }; };
afterEach(() => { delete shell.basedShell; delete shell.webkit; });

describe("Was eine Hülle zeichnet", () => {
  it("das iPhone alles, der Browser nichts", () => {
    expect(nativeScreens()).toBe(false);
    bridge();
    shell.basedShell = { screens: true };
    expect(nativeScreens()).toBe(true);
    for (const part of Object.keys(NEWER) as NewerScreen[]) expect(nativeScreens(part), part).toBe(true);
  });

  it("Android nennt genau die Schirme, die ihm fehlen", () => {
    bridge();
    const said = /window\.basedShell = \{ screens: true, lacks: (\[[^\]]*\]) \}/.exec(readFileSync(resolve(import.meta.dirname, "../../../android/app/src/main/assets/bridge.js"), "utf8"))![1]!;
    const lacks = JSON.parse(said) as NewerScreen[];
    shell.basedShell = { screens: true, lacks };
    expect(nativeScreens()).toBe(true);
    for (const part of lacks) { expect(part in NEWER, part).toBe(true); expect(nativeScreens(part), part).toBe(false); }
  });

  it("ohne Karten bleibt eine Seite im Web, sobald mehr als Text darauf steht", () => {
    const page = (type: Block["type"], props: Record<string, unknown> = {}) => {
      const block = (id: string, kind: Block["type"], parent: string, more = {}): WireRecord => ({ kind: "block", data: { id, type: kind, parent, sk: "a0", text: "", createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "x" }, ...more } as Block });
      return new WorkspaceStore({ persistence: new MemoryPersistence([block("P", "page", "w"), block("b", type, "b:P", { props })]), node: "n", now: () => 1 });
    };
    for (const [type, props] of [["text"], ["divider"], ["code", { language: "swift" }], ["bookmark", { url: "https://a.example" }], ["image", { url: "https://a.example/a.png" }]] as [Block["type"], Record<string, unknown>?][])
      expect(nativePageFits(page(type, props), "P", false, false), type).toBe(true);
    for (const [type, props] of [["table"], ["video"], ["image"], ["equation"], ["code", { language: "mermaid" }]] as [Block["type"], Record<string, unknown>?][]) {
      expect(nativePageFits(page(type, props), "P", false, false), type).toBe(false);
      expect(nativePageFits(page(type, props), "P"), type).toBe(true);
    }
  });
});
