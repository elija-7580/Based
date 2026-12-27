// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, it } from "vitest";
import { MemoryPersistence, WorkspaceStore, type Block, type HistoryVersion, type WireRecord } from "@based/core";
import type { NativeForm } from "./nativeForm.js";
import { NativeHistory } from "./NativeHistory.js";

const block = (id: string, type: string, text: unknown, parent: string): WireRecord =>
  ({ kind: "block", data: { id, type, parent, sk: "a0", text, createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "x" } } as unknown as Block });

it("nennt eine erwähnte Seite so, wie sie damals im Text hieß, statt „Untitled“", () => {
  const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens: { act(part: string, name: string, ...values: unknown[]): unknown } };
  let sent: NativeForm | null | undefined;
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: (m: { part?: string; model?: NativeForm | null }) => { if (m.part === "form") sent = m.model; return Promise.resolve(); } } } };
  // Wie vom Server: nur die Seite selbst, nicht die, auf die sie zeigt.
  const preview = new WorkspaceStore({ persistence: new MemoryPersistence([block("P", "page", "Questions", "w"), block("t", "text", [{ t: "See ", m: {} }, { t: "Launch plan", m: {}, mention: { page: { _0: "L" } } }], "b:P")]), node: "n", now: () => 1 });
  const root = createRoot(document.createElement("div")), nothing = () => undefined;
  flushSync(() => root.render(<NativeHistory lines={[{ version: { id: 1 } as HistoryVersion, day: "Today", time: "12:36", detail: "" }]} loading={false} failed={undefined} unsaved={undefined} selected={1} latest preview={preview} page={preview.blocks.get("P")} missing={0} changed={0} busy={false} onSelect={nothing} onRestore={nothing} onClose={nothing} />));
  flushSync(() => { shell.basedScreens.act("form", "press", "1"); });
  const words = JSON.stringify(sent);
  expect(words).toContain("Launch plan");
  expect(words).not.toContain("Untitled");
  root.unmount();
});
