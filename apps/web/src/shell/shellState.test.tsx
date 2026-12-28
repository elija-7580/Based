// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShellState } from "../worker/client.js";
import { keepSame, LiveState, onTitles, useSame, useShell, useStatus, useTitle, useTitles } from "./shellState.js";

let host: HTMLElement, root: Root, state: ShellState, draws: number;
const listeners = new Set<() => void>();
const client = { subscribe: (run: () => void) => { listeners.add(run); return () => { listeners.delete(run); }; }, getState: () => state };
/** Eine Nachricht des Workers: der ganze Zustand ist ein neues Objekt, geändert hat sich nur `part`. */
const deliver = (part: Partial<ShellState>) => act(() => { state = { ...state, ...part }; for (const run of [...listeners]) run(); });
const show = (node: ReactNode) => act(() => root.render(node));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state = { ready: true, titles: new Map([["a", "Alpha"], ["b", "Beta"]]), outline: [], status: { state: "idle", canUndo: false, canRedo: false } } as unknown as ShellState;
  draws = 0;
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); expect(listeners.size).toBe(0); vi.unstubAllGlobals(); });

it("ein Titel zeichnet nur, wer ihn zeigt", () => {
  function One() { draws++; return <p>{useTitle(client, "a")}</p>; }
  show(<One />);
  deliver({ titles: new Map([["a", "Alpha"], ["b", "Other"]]) });
  expect([host.textContent, draws]).toEqual(["Alpha", 1]);
  deliver({ titles: new Map([["a", "New"], ["b", "Other"]]) });
  expect([host.textContent, draws]).toEqual(["New", 2]);
});

it("mehrere Titel: neu bei einem davon, auch wenn er erst kommt oder verschwindet", () => {
  function Some() { draws++; const t = useTitles(client, ["a", "c", undefined]); return <p>{t.get("a")}/{t.get("c") ?? "none"}</p>; }
  show(<Some />);
  deliver({ titles: new Map([["a", "Alpha"], ["b", "Other"]]) });
  expect([host.textContent, draws]).toEqual(["Alpha/none", 1]);
  deliver({ titles: new Map([["a", "Alpha"], ["c", ""]]) });
  expect([host.textContent, draws]).toEqual(["Alpha/", 2]);
  deliver({ titles: new Map([["a", "Alpha"]]) });
  expect([host.textContent, draws]).toEqual(["Alpha/none", 3]);
});

it("„Rückgängig möglich“ zeichnet nichts, ein neuer Sync-Stand schon", () => {
  function Sync() { draws++; return <p>{useStatus(client).state}</p>; }
  show(<Sync />);
  deliver({ status: { ...state.status, canUndo: true } });
  expect(draws).toBe(1);
  deliver({ status: { ...state.status, state: "syncing" } as ShellState["status"] });
  expect([host.textContent, draws]).toEqual(["syncing", 2]);
});

it("ein Bereich zeichnet nur für Felder, die er liest, auch wenn er sie erst später liest", () => {
  let seen: ShellState | undefined;
  show(<LiveState client={client}>{(s) => { draws++; seen = s; return <p>{String(s.ready)}</p>; }}</LiveState>);
  deliver({ titles: new Map() });
  deliver({ notice: "x" } as unknown as Partial<ShellState>);
  expect(draws).toBe(1);
  // Ein Klick liest die Titel aus derselben Sicht: frisch, und ab jetzt gehören sie dazu.
  const fresh = state.titles;
  expect(seen!.titles).toBe(fresh);
  deliver({ titles: new Map([["z", "Zulu"]]) });
  expect([draws, seen!.titles.get("z")]).toEqual([2, "Zulu"]);
  deliver({ ready: false });
  expect([host.textContent, draws]).toEqual(["false", 3]);
});

it("ein Ausschnitt mit Vergleich behält sein Objekt, solange er gleich ist", () => {
  const got: unknown[] = [];
  function Names() { got.push(useShell(client, (s) => [...s.titles.values()], (a, b) => a.join() === b.join())); return null; }
  show(<Names />);
  deliver({ titles: new Map(state.titles) });
  expect(got).toHaveLength(1);
  deliver({ titles: new Map([["a", "New"]]) });
  expect(got).toEqual([["Alpha", "Beta"], ["New"]]);
});

it("gleiche Inhalte behalten das alte Objekt", () => {
  const old = [{ id: "a", at: 1 }];
  expect(keepSame([{ id: "a", at: 1 }])(old)).toBe(old);
  const next = [{ id: "a", at: 2 }];
  expect(keepSame(next)(old)).toBe(next);
  const got: unknown[] = [];
  function Kept({ list }: { list: unknown }) { got.push(useSame(list)); return null; }
  show(<Kept list={old} />);
  show(<Kept list={[{ id: "a", at: 1 }]} />);
  expect(got.at(-1)).toBe(old);
  show(<Kept list={next} />);
  expect(got.at(-1)).toBe(next);
});

it("onTitles meldet nur neue Titel und hört auf, wenn man es beendet", () => {
  const run = vi.fn(), stop = onTitles(client, run);
  deliver({ ready: false });
  expect(run).not.toHaveBeenCalled();
  deliver({ titles: new Map() });
  expect(run).toHaveBeenCalledTimes(1);
  stop();
  deliver({ titles: new Map() });
  expect(run).toHaveBeenCalledTimes(1);
});
