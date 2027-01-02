// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { prompts } from "../shell/prompts.js";
import { useNativeForm, useNativePicks, type NativeForm, type NativePick } from "./nativeForm.js";

const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens: { act(part: string, name: string, ...values: unknown[]): unknown } };
let root: Root, sent: NativeForm | null | undefined;
const ran: string[] = [], close = vi.fn();
const pick = (label: string, id?: string): NativePick => ({ label, ...(id ? { id } : {}), run: () => { ran.push(id ?? label); } });

beforeEach(() => {
  ran.length = 0; close.mockClear(); sent = undefined;
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: (m: { part?: string; model?: NativeForm | null }) => { if (m.part === "form") sent = m.model; return Promise.resolve(); } } } };
  root = createRoot(document.createElement("div"));
});
afterEach(() => { root.unmount(); });

function Picks({ choices }: { choices: NativePick[] }) {
  useNativePicks({ id: "around", title: "Pages", sections: [{ title: "Next to it", choices }] }, close);
  return null;
}
const show = (choices: NativePick[]) => flushSync(() => root.render(<Picks choices={choices} />));
const ids = () => sent!.sections[0]!.items.map((x) => x.id);

it("ein Tipp wählt, was dastand, auch wenn darüber etwas dazukam", async () => {
  show([pick("Untitled", "p1"), pick("Untitled", "p2")]);
  await vi.waitFor(() => expect(ids()).toHaveLength(2));
  const [, second] = ids();
  show([pick("New one", "p0"), pick("Untitled", "p1"), pick("Untitled", "p2")]);
  shell.basedScreens.act("form", "press", second);
  expect(ran).toEqual(["p2"]);
  expect(close).toHaveBeenCalledOnce();
});

it("gibt es die Antwort nicht mehr, bleibt die Auswahl offen", async () => {
  show([pick("Plans", "p1"), pick("Notes", "p2")]);
  await vi.waitFor(() => expect(ids()).toHaveLength(2));
  const [first] = ids();
  show([pick("Notes", "p2")]);
  shell.basedScreens.act("form", "press", first);
  expect(ran).toEqual([]);
  expect(close).not.toHaveBeenCalled();
});

it("gleich benannte Antworten ohne Kennung bleiben auseinander", async () => {
  show([pick("Draft"), pick("Draft")]);
  await vi.waitFor(() => expect(new Set(ids()).size).toBe(2));
});

it("nimmt niemand die Zeilen eines Felds, gelten sie nicht als angekommen (R2-004)", async () => {
  const got = vi.fn(), form: NativeForm = { id: "note", title: "Note", sections: [] };
  function Form({ hears }: { hears: boolean }) { useNativeForm(form, { close, ...(hears ? { lines: got } : {}) }); return null; }
  flushSync(() => root.render(<Form hears={false} />));
  await vi.waitFor(() => expect(sent?.id).toBe("note"));
  expect(shell.basedScreens.act("form", "lines", "text", [])).toBe(false);
  flushSync(() => root.render(<Form hears />));
  expect(shell.basedScreens.act("form", "lines", "text", [])).toBe(true);
  expect(got).toHaveBeenCalledOnce();
});

it("ein Knopf, der woandershin führt, fragt bei Angefangenem zuerst (S8-003)", async () => {
  const press = vi.fn();
  const form = (dirty: boolean): NativeForm => ({ id: "task", title: "Task", ...(dirty ? { dirty: true as const } : {}), sections: [{ id: "more", items: [
    { kind: "button", id: "all", label: "All routines", leaves: true }, { kind: "button", id: "stay", label: "Add one" }] }] });
  function Form({ dirty }: { dirty: boolean }) { useNativeForm(form(dirty), { close, press }); return null; }
  const tap = (id: string) => shell.basedScreens.act("form", "press", id) as Promise<unknown>;
  flushSync(() => root.render(<Form dirty />));
  await vi.waitFor(() => expect(sent?.dirty).toBe(true));
  await tap("stay");
  expect(press.mock.calls).toEqual([["stay"]]);
  const kept = tap("all");
  await vi.waitFor(() => expect(prompts.current()?.title).toBe("Discard changes?"));
  prompts.settle(prompts.current()!.id, false);
  await kept;
  expect(press).toHaveBeenCalledTimes(1);
  const left = tap("all");
  await vi.waitFor(() => expect(prompts.current()).toBeTruthy());
  prompts.settle(prompts.current()!.id, true);
  await left;
  expect(press).toHaveBeenLastCalledWith("all");
  flushSync(() => root.render(<Form dirty={false} />));
  await tap("all");
  expect(press).toHaveBeenCalledTimes(3);
});

it("das Mikrofon am Feld fragt das Blatt nach dem Server; ohne Antwort erkennt das Gerät selbst (#1026)", async () => {
  const dictate = vi.fn((action: string) => action === "prepare" ? "this device" : undefined);
  const form: NativeForm = { id: "note", title: "Note", sections: [{ id: "note", items: [{ kind: "text", id: "text", label: "Note", value: "", long: true, dictate: true }] }] };
  function Form({ hears }: { hears: boolean }) { useNativeForm(form, { close, ...(hears ? { dictate } : {}) }); return null; }
  flushSync(() => root.render(<Form hears={false} />));
  await vi.waitFor(() => expect(sent?.id).toBe("note"));
  expect(sent!.sections[0]!.items[0]).toMatchObject({ dictate: true });
  expect(await shell.basedScreens.act("form", "dictate", "prepare", "d1")).toBeNull();
  flushSync(() => root.render(<Form hears />));
  expect(await shell.basedScreens.act("form", "dictate", "prepare", "d1")).toBe("this device");
  expect(await shell.basedScreens.act("form", "dictate", "cancel", "d1")).toBeNull();
  expect(dictate.mock.calls).toEqual([["prepare", "d1"], ["cancel", "d1"]]);
});
