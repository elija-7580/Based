// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import type { MailApi } from "@based/brain/mail";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MailStore, NEW_DRAFT } from "../mail/store.js";
import type { StoreClient } from "../worker/client.js";
import { NativeCompose } from "./NativeCompose.js";
import type { NativeParts } from "./nativeScreens.js";

vi.mock("../components/ObjectPicker.js", async (original) => {
  const hits = [{ type: "page", id: "p1", title: "Plan" }];
  return { ...await original<object>(), useObjectHits: () => ({ hits }) };
});

type Compose = NativeParts["compose"] & { seat: string };
type Screens = { act(part: string, name: string, ...values: unknown[]): unknown; from(part: string, seat: string, name: string, ...values: unknown[]): unknown };
type Shell = { basedShell?: unknown; webkit?: unknown; basedScreens?: Screens };
const shell = window as unknown as Shell, line = (t: string) => ({ kind: "text", runs: [{ t }] });
let shown: Compose | null = null;
let end: () => void = () => undefined;

beforeEach(() => {
  shown = null;
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: async (m: { part?: string; model: Compose | null }) => { if (m.part === "compose") shown = m.model; return true; } } } };
});
afterEach(() => { end(); end = () => undefined; delete shell.webkit; delete shell.basedShell; });

async function mount(client?: StoreClient) {
  const account = { id: "a", name: "a", email: "a@x.example", user: "a", imap: {}, smtp: {}, state: "connected", unread: 0 };
  const store = new MailStore({ api: { accounts: async () => [account], folders: async () => [], threads: async () => ({ threads: [], more: false }) } as unknown as MailApi });
  await store.init();
  store.compose("new");
  const host = document.createElement("main"), root = createRoot(host);
  flushSync(() => root.render(<NativeCompose draftKey={NEW_DRAFT} store={store} client={client} />));
  end = () => { flushSync(() => root.unmount()); store.dispose(); };
  const seat = shown!.seat;
  return { store, say: (name: string, ...values: unknown[]) => shell.basedScreens!.from("compose", seat, name, ...values), draft: () => store.getState().drafts[NEW_DRAFT] };
}

it("schickt den Text immer auch als Zeilen", async () => {
  const t = await mount();
  expect(shown!.body).toEqual({ lines: [{ kind: "text", runs: [] }], rev: 0 });
  flushSync(() => t.store.updateDraft(NEW_DRAFT, { text: "One\n\nTwo" }));
  expect(shown!.text).toBe("One\n\nTwo");
  expect(shown!.body).toEqual({ lines: [line("One"), { kind: "text", runs: [] }, line("Two")], rev: 1 });
});

it("schließt nicht über dem Buchstaben, der mit demselben Tipp kam", async () => {
  const t = await mount();
  void t.say("body", [line("H")]);
  expect(t.say("leave")).toBe(false);
  expect(t.draft()?.text).toBe("H");
  expect(t.store.getState().composing).toBe(NEW_DRAFT);
  void t.say("body", [{ kind: "text", runs: [] }]);
  expect(t.say("leave")).toBe(true);
  expect(t.store.getState().composing).toBeUndefined();
});

it("nimmt nichts an, was einer anderen Nachricht gilt", async () => {
  const t = await mount();
  expect(shell.basedScreens!.from("compose", "other", "body", [line("H")])).toBeNull();
  expect(t.draft()?.text).toBe("");
  expect(t.say("attach", "a.txt", "text/plain", btoa("a"))).toBe(true);
  expect(t.draft()?.files?.map((f) => f.name)).toEqual(["a.txt"]);
});

it("setzt eine Erwähnung in die Zeile ein, die beim Tipp dastand", async () => {
  const t = await mount({} as StoreClient);
  flushSync(() => { void t.say("at", "Hi @P"); });
  await vi.waitFor(() => expect(shown!.suggest?.rows).toHaveLength(1));
  const said = t.say("mention", "page:p1", "Hi @Plan") as { gone: number; text: string };
  expect(said.gone).toBe(5);
  expect(said.text).toContain("Plan");
  expect(t.say("mention", "page:p1", "Hi there")).toBeNull();
});
