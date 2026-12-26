// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { useNativePart } from "./nativeScreens.js";

let answers: { text: string | undefined; fail(): Promise<void> }[], root: Root;
const failed = vi.fn();
const gone = () => new Promise((done) => setTimeout(done));
function Start({ at }: { at: string }) {
  useNativePart("start", { at, steps: [] } as never, {}, () => failed(at));
  return null;
}
const show = (...at: string[]) => { flushSync(() => root.render(at.map((x, i) => <Start key={i} at={x} />))); };
const parts = () => answers.filter((a) => a.text);

beforeEach(() => {
  answers = [];
  failed.mockReset();
  Object.assign(window, { basedShell: { screens: true }, webkit: { messageHandlers: { basedBars: { postMessage: ({ model }: { model: { at: string } | null }) => new Promise((_, no) => {
    answers.push({ text: model?.at, fail: async () => { no(new Error("Unreadable part.")); await gone(); } });
  }) } } } });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => { flushSync(() => root.unmount()); await gone(); });

it("eine späte Absage an A trifft nicht B (P1-011)", async () => {
  show("a");
  show("b");
  await parts()[0]!.fail();
  expect(failed).not.toHaveBeenCalled();
  await parts()[1]!.fail();
  expect(failed.mock.calls).toEqual([["b"]]);
});

it("ein abgelehnter Stand geht noch einmal hinaus, wenn ihn der nächste Besitzer zeigt, ein angenommener nicht (P1-011)", async () => {
  show("a");
  show("a", "a");
  expect(parts()).toHaveLength(1);
  await parts()[0]!.fail();
  expect(failed).toHaveBeenCalledTimes(1);
  show("a", "a", "a");
  expect(parts()).toHaveLength(2);
});
