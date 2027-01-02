// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { TOAST_TOUCH_MS } from "@based/ui/astryx";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { offerUndo } from "../shell/pageUndo.js";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import { CopyNote, copyNote, keepName } from "./CopyNote.js";
import { PageUndo } from "./PageUndo.js";

const clipboard = vi.hoisted(() => ({ works: true, got: [] as string[] }));
vi.mock("../shell/copyText.js", () => ({ copyText: async (text: string) => { if (clipboard.works) clipboard.got.push(text); return clipboard.works; } }));

let view: ReturnType<typeof mountView>;
const shown = () => document.querySelector("[data-testid=copy-toast], [data-testid=kept-name]")?.textContent ?? "";
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const press = (label: string) => act(async () => { view.press(label); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  clipboard.works = true;
  clipboard.got = [];
  view = mountView(<CopyNote />);
});
afterEach(async () => {
  await later(TOAST_TOUCH_MS);
  while (view.maybeButton("Dismiss")) await press("Dismiss");
  act(() => view.close());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("hält einen abgelehnten Namen, bis er kopiert ist", async () => {
  const name = "Winter reading ".repeat(20).trim();
  act(() => keepName(name));
  await later(10 * TOAST_TOUCH_MS);
  expect(shown()).toContain("Couldn’t rename to “Winter reading");
  await press("Copy");
  expect(clipboard.got).toEqual([name]);
  expect(shown()).toBe("Name copied.");
  await later(TOAST_TOUCH_MS);
  expect(shown()).toBe("");
});

it("verwirft den Namen erst auf Wunsch", async () => {
  act(() => keepName("Winter reading"));
  await press("Dismiss");
  expect(shown()).toBe("");
  expect(clipboard.got).toEqual([]);
});

it("behält den Namen, wenn das Kopieren scheitert", async () => {
  clipboard.works = false;
  act(() => keepName("Winter reading"));
  const copy = view.maybeButton("Copy")!;
  copy.focus();
  await press("Copy");
  // Derselbe Knopf, damit Tastatur und Vorlesen dort weitergehen.
  expect(document.activeElement).toBe(copy);
  expect(shown()).toContain("Couldn’t copy “Winter reading”. Try again.");
  await later(TOAST_TOUCH_MS);
  expect(shown()).toContain("“Winter reading”");
  // Jeder Versuch ändert den Text, sonst läse niemand das zweite Scheitern vor.
  const first = shown();
  await press("Copy");
  expect(shown()).toContain("Couldn’t copy “Winter reading” after 2 tries. Try again.");
  expect(shown()).not.toBe(first);
  expect(document.activeElement).toBe(copy);
  clipboard.works = true;
  await press("Copy");
  expect(clipboard.got).toEqual(["Winter reading"]);
});

it("verdrängt den Namen weder durch einen zweiten noch durch einen anderen Hinweis", async () => {
  act(() => { keepName("First"); keepName("Second"); copyNote("Link copied."); });
  expect(shown()).toBe("Link copied.");
  await later(TOAST_TOUCH_MS);
  expect(shown()).toContain("“Second”");
  await press("Dismiss");
  expect(shown()).toContain("“First”");
});

it("lässt ein gescheitertes „Undo“ trotz stehendem Namen zu Wort kommen", async () => {
  view.render(<><PageUndo client={{ subscribe: () => () => {} } as unknown as StoreClient} onOpenPage={() => {}} /><CopyNote /></>);
  act(() => keepName("Winter reading"));
  const undo = offerUndo(undefined, () => Promise.reject(new Error("read-only")), { label: "Moved" });
  await act(async () => { await undo(); });
  await later(100);
  expect(document.querySelector("[data-testid=trash-toast]")?.textContent).toBe("Couldn’t undo that.");
});

it("hebt einen leeren Namen nicht auf", async () => {
  act(() => keepName(""));
  expect(shown()).toBe("This name can’t be edited now.");
  await later(TOAST_TOUCH_MS);
  expect(shown()).toBe("");
});
