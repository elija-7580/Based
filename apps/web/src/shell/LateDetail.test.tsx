// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LateDetail } from "./LateDetail.js";

let host: HTMLElement, root: Root, frames: Map<number, () => void>, drawn: string[], done: string[];
let pick: (id: string, late: boolean) => void;

function Detail({ id }: { id: string }) {
  drawn.push(id);
  return <article>{id}</article>;
}

/** Wie Home und Inbox: `late` steht in einer Ref, die Tasten setzen (hier als Teil des Zustands). */
function List() {
  const [at, setAt] = useState({ id: "a", late: false });
  pick = (id, late) => setAt({ id, late });
  return <><b>{at.id}</b><LateDetail id={at.id} late={at.late}><Detail id={at.id} /></LateDetail></>;
}

const selected = () => host.querySelector("b")!.textContent;
const preview = () => host.querySelector("article")!.textContent;
const move = (id: string) => act(() => pick(id, true));
const key = (name: string) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: name })); });
/** Das nächste Bild: erst die Callbacks des Bilds, dann was danach an der Reihe ist. */
const paint = () => act(async () => {
  for (const [id, run] of [...frames]) { frames.delete(id); run(); }
  await vi.advanceTimersByTimeAsync(0);
});
/** Was die Seite bei einer Taste trifft: das, was in der Vorschau steht, wenn der Bereich sie bekommt. */
const onKey = (e: KeyboardEvent) => { done.push(e.key + ":" + preview()); };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  frames = new Map(); drawn = []; done = [];
  let next = 0;
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => { frames.set(++next, run); return next; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  window.addEventListener("keydown", onKey);
  host = document.createElement("div");
  root = createRoot(host);
  act(() => root.render(<List />));
  drawn = [];
});
afterEach(() => {
  act(() => root.unmount());
  window.removeEventListener("keydown", onKey);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("die Markierung wandert zuerst, die Vorschau folgt nach dem Bild", async () => {
  move("b");
  expect([selected(), preview(), drawn]).toEqual(["b", "a", []]);
  await paint();
  expect([selected(), preview()]).toEqual(["b", "b"]);
});

it("eine Taste, die etwas auslöst, trifft den gewählten Eintrag und nie den vorigen", () => {
  move("b");
  key("e");
  move("c");
  key("Enter");
  expect(done).toEqual(["e:b", "Enter:c"]);
});

it("gehaltene Pfeile und J/K überspringen die Vorschauen dazwischen", async () => {
  for (const [name, id] of [["ArrowDown", "b"], ["ArrowDown", "c"], ["j", "d"]] as const) { key(name); move(id); }
  expect([selected(), preview(), drawn]).toEqual(["d", "a", []]);
  await paint();
  expect([preview(), new Set(drawn)]).toEqual(["d", new Set(["d"])]);
});

it("ein Klick wechselt beides im selben Bild, auch während eine Vorschau aussteht", () => {
  act(() => pick("b", false));
  expect([selected(), preview()]).toEqual(["b", "b"]);
  move("c");
  act(() => pick("d", false));
  expect([selected(), preview()]).toEqual(["d", "d"]);
});

it("ein verborgenes Fenster zeichnet kein Bild, die Vorschau kommt trotzdem", async () => {
  move("b");
  await act(async () => { await vi.advanceTimersByTimeAsync(99); });
  expect(preview()).toBe("a");
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(preview()).toBe("b");
});
