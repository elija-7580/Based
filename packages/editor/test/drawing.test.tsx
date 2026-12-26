// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { drawEverything, FIRST_DRAWN, nextSlice, useSlices } from "../../ui/src/drawing.js";

let root: Root, drawn: number, holds: string[];
function List({ count, list = "a", whole = false }: { count: number; list?: string; whole?: boolean }) {
  drawn = Math.min(count, useSlices(count, { list, whole, hold: () => { holds.push("vor"); return () => holds.push("nach"); } }));
  return null;
}
const draw = (el: React.ReactElement) => act(async () => root.render(el));
/** Zeit und Bilder laufen von Hand, in kleinen Schritten: `act` zeichnet erst an seinem Ende. */
const wait = async (ms: number) => { for (let t = 0; t < ms; t += 20) await act(async () => { await vi.advanceTimersByTimeAsync(20); }); };

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance"] });
  holds = [];
  root = createRoot(document.body.appendChild(document.createElement("main")));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.useRealTimers(); });

test("eine kurze Liste steht sofort ganz da, eine lange zuerst mit dem Anfang", async () => {
  await draw(<List count={FIRST_DRAWN * 2} />);
  expect(drawn).toBe(FIRST_DRAWN * 2);
  await draw(<List count={2000} list="b" />);
  expect(drawn).toBe(FIRST_DRAWN);
  await wait(3000);
  expect(drawn).toBe(2000);
});

test("wer alles braucht, bekommt es sofort", async () => {
  await draw(<List count={2000} />);
  act(() => drawEverything());
  expect(drawn).toBe(2000);
  // Danach bleibt es dabei, auch wenn etwas dazukommt
  await draw(<List count={2400} />);
  expect(drawn).toBe(2400);
  await draw(<List count={2000} list="b" whole />);
  expect(drawn).toBe(2000);
});

test("ein Sprungziel auf der schon offenen Liste: alles steht, bevor der Effekt danach sucht", async () => {
  let seen = 0;
  const Jump = ({ to }: { to?: string }) => {
    useEffect(() => { if (to) seen = drawn; }, [to]);
    return <List count={2000} whole={to !== undefined} />;
  };
  await draw(<Jump />);
  expect(drawn).toBe(FIRST_DRAWN);
  await draw(<Jump to="b1500" />);
  expect(seen).toBe(2000);
});

test("Drucken zeichnet den Rest vorher", async () => {
  await draw(<List count={2000} />);
  act(() => { window.dispatchEvent(new Event("beforeprint")); });
  expect(drawn).toBe(2000);
});

test("eine geladene Liste (vorher leer) beginnt mit dem ersten Stück", async () => {
  await draw(<List count={0} />);
  await draw(<List count={2000} />);
  expect(drawn).toBe(FIRST_DRAWN);
});

test("um jedes Stück herum wird die Stelle gehalten", async () => {
  await draw(<List count={300} />);
  await wait(3000);
  expect(drawn).toBe(300);
  expect(holds.length).toBeGreaterThan(1);
  expect(holds.every((h, i) => h === (i % 2 ? "nach" : "vor"))).toBe(true);
});

test("die Stücke wachsen, wenn es schnell geht, und schrumpfen, wenn es stockt", () => {
  expect(nextSlice(60, 10)).toBe(120);
  expect(nextSlice(60, 1000)).toBe(30);
  expect(nextSlice(30, 1000)).toBe(30);
  expect(nextSlice(360, 1)).toBe(360);
});

// Zuletzt: die Uhr beginnt in jedem Test bei null, die gemerkte letzte Eingabe läge sonst in der Zukunft.
test("beim Tippen wartet der Rest, aber nicht ewig", async () => {
  await draw(<List count={2000} />);
  const type = async (ms: number) => { for (let t = 0; t < ms; t += 100) { window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" })); await wait(100); } };
  await type(1000);
  expect(drawn).toBe(FIRST_DRAWN);
  await type(2500);
  expect(drawn).toBeGreaterThan(FIRST_DRAWN);
});
