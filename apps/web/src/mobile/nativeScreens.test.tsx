// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { NATIVE_TAP, useNativePart } from "./nativeScreens.js";

let answers: { text: string | undefined; fail(): Promise<void> }[], sent: unknown[], root: Root;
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
  sent = [];
  failed.mockReset();
  Object.assign(window, { basedShell: { screens: true }, webkit: { messageHandlers: { basedBars: { postMessage: (message: { model: { at: string } | null }) => new Promise((_, no) => {
    const { model } = message;
    sent.push(message);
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

type Screens = { act(part: string, name: string, ...values: unknown[]): unknown; from(part: string, seat: string, name: string, ...values: unknown[]): unknown };
const screens = () => (window as unknown as { basedScreens: Screens }).basedScreens;

it("ein Tipp aus A erreicht B auch dann nicht, wenn B eben erst gezeichnet ist (P1-039)", async () => {
  const run = vi.fn();
  let early: unknown;
  // Nach dem Zeichnen, aber bevor `useNativePart` seinen neuen Platz hat.
  const Early = ({ at }: { at: string }) => { useEffect(() => { if (at === "b") early = screens().from("start", "a", "go"); }, [at]); return null; };
  const One = ({ at }: { at: string }) => { useNativePart("start", { at, steps: [] } as never, { go: () => run(at) }); return null; };
  const draw = (at: string) => flushSync(() => root.render(<><Early at={at} /><One at={at} /></>));
  draw("a");
  await gone();
  screens().from("start", "a", "go");
  expect(run.mock.calls).toEqual([["a"]]);
  draw("b");
  await gone();
  expect(early).toBeNull();
  expect(run).toHaveBeenCalledTimes(1);
  screens().from("start", "b", "go");
  expect(run).toHaveBeenLastCalledWith("b");
});

it("nur wovon sich etwas öffnen kann, braucht ein Abbild (P1-037)", async () => {
  const tap = vi.fn();
  window.addEventListener(NATIVE_TAP, tap);
  show("a");
  await gone();
  for (const name of ["refresh", "query", "type", "caret"]) screens().act("start", name);
  expect(tap).not.toHaveBeenCalled();
  screens().act("start", "tap");
  expect(tap).toHaveBeenCalledTimes(1);
  window.removeEventListener(NATIVE_TAP, tap);
});

it("ein Abschnitt, den die offene Seite nicht mehr hat, geht mit ihrem Namen; geht die Seite selbst, steht nur `null` da (B2-044)", async () => {
  const Page = () => { useNativePart("page", { page: "p", title: "Row", links: [] } as never, {}); return null; };
  const Fields = ({ page }: { page: string }) => { useNativePart("fields", { page, fields: [] } as never, {}); return null; };
  const draw = async (page: boolean, fields?: string) => { sent = []; flushSync(() => root.render(<>{page && <Page />}{fields && <Fields page={fields} />}</>)); await gone(); return sent.filter((m) => (m as { model: unknown }).model === null); };
  await draw(true, "p");
  expect(await draw(true)).toEqual([{ op: "part", part: "fields", model: null, page: "p" }]);
  // Beides geht zugleich: Die Seite gleitet weg und bleibt so lange, wie sie war.
  await draw(true, "p");
  const both = await draw(false);
  expect(both).toHaveLength(2);
  expect(both).toEqual(expect.arrayContaining([{ op: "part", part: "page", model: null }, { op: "part", part: "fields", model: null }]));
  // Die Felder einer anderen Seite gehen diese nichts an.
  await draw(true, "q");
  expect(await draw(true)).toEqual([{ op: "part", part: "fields", model: null }]);
});
