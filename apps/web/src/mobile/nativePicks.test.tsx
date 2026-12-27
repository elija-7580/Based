// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
