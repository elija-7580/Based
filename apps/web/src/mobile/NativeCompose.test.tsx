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

const file = (t: Awaited<ReturnType<typeof mount>>, name: string) => t.say("attach", name, "text/plain", btoa(name));
const names = (t: Awaited<ReturnType<typeof mount>>) => t.draft()?.files?.map((f) => f.name) ?? [];

it("entfernt genau die angetippte Datei, auch wenn die Liste davor kürzer wird", async () => {
  const t = await mount();
  for (const name of ["a.txt", "b.txt", "c.txt"]) file(t, name);
  const [a, b] = shown!.files;
  // Beide Tipps stammen aus derselben Liste: Das Blatt hatte die kürzere noch nicht.
  void t.say("detach", a!.id);
  void t.say("detach", b!.id);
  expect(names(t)).toEqual(["c.txt"]);
  void t.say("detach", b!.id);
  expect(names(t)).toEqual(["c.txt"]);
});

it("schließt und sichert nicht, solange noch Dateien gelesen werden", async () => {
  const t = await mount();
  const save = vi.spyOn(t.store, "saveDraft").mockResolvedValue(true);
  void t.say("expect", 2);
  expect(shown!.dirty).toBe(true);
  expect(t.say("leave")).toBe(false);
  expect(t.store.getState().composing).toBe(NEW_DRAFT);
  expect(t.say("save")).toBe(true);
  expect(shown!.saves).toBe(true);
  file(t, "a.txt");
  expect(save).not.toHaveBeenCalled();
  file(t, "b.txt");
  expect(save).toHaveBeenCalledTimes(1);
  expect(names(t)).toEqual(["a.txt", "b.txt"]);
  expect(shown!.saves).toBeUndefined();
});

it("sichert nicht ohne eine Datei, die sich nicht lesen ließ", async () => {
  const t = await mount();
  const save = vi.spyOn(t.store, "saveDraft").mockResolvedValue(true);
  void t.say("expect", 2);
  void t.say("save");
  expect(t.say("attach", "film.mov", "video/quicktime", null)).toBe("One mail takes up to 15 MiB.");
  file(t, "b.txt");
  expect(save).not.toHaveBeenCalled();
  expect(shown!.saves).toBeUndefined();
  expect(names(t)).toEqual(["b.txt"]);
});

it("sichert nicht mehr von selbst, wenn man weiterschreiben will", async () => {
  const t = await mount();
  const save = vi.spyOn(t.store, "saveDraft").mockResolvedValue(true);
  void t.say("expect", 1);
  void t.say("save");
  void t.say("stay");
  expect(shown!.saves).toBeUndefined();
  file(t, "a.txt");
  expect(save).not.toHaveBeenCalled();
  expect(t.store.getState().composing).toBe(NEW_DRAFT);
});

it("nennt eine unlesbare Datei nicht zu groß", async () => {
  const t = await mount();
  void t.say("expect", 1);
  expect(t.say("attach", "note.txt", "unread", null)).toBe("It could not be read. Open it once in its own app, then try again.");
});

it("sagt je Datei, warum sie fehlt, und nimmt die nächste trotzdem", async () => {
  const t = await mount();
  expect(t.say("attach", "x".repeat(256), "text/plain", btoa("x"))).toBe("Choose a file with a name of 1 to 255 characters.");
  expect(file(t, "b.txt")).toBe(true);
  expect(names(t)).toEqual(["b.txt"]);
});

it("nimmt beim Senden Angefangenes mit und sendet nicht, wenn es keine Adresse ist", async () => {
  const t = await mount();
  const send = vi.spyOn(t.store, "send").mockResolvedValue(undefined as never);
  expect(t.say("person", "to", "a@x.example", true)).toBe(true);
  void t.say("set", "typed", "to", "kaputt");
  expect(t.say("send")).toEqual({ wrong: "to" });
  expect(shown!.problems.to).toContain("kaputt");
  expect(send).not.toHaveBeenCalled();
  void t.say("set", "typed", "to", "bob@y.example, ");
  expect(shown!.problems.to).toBeUndefined();
  expect(t.say("send")).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]![1].to.map((a) => a.address)).toEqual(["a@x.example", "bob@y.example"]);
});

it("hält einen gewählten Vorschlag nicht auch noch für Angefangenes", async () => {
  const t = await mount();
  const send = vi.spyOn(t.store, "send").mockResolvedValue(undefined as never);
  void t.say("set", "typed", "to", "ann");
  // „Send“ kommt, bevor das Blatt die Antwort hat und sein Feld leert.
  expect(t.say("person", "to", "Anna <anna@x.example>", true)).toBe(true);
  expect(t.say("send")).toBe(true);
  expect(send.mock.calls[0]![1].to).toEqual([{ name: "Anna", address: "anna@x.example" }]);
});

it("sichert keinen Entwurf ohne die angefangene Adresse", async () => {
  const t = await mount();
  const save = vi.spyOn(t.store, "saveDraft").mockResolvedValue(true);
  void t.say("set", "typed", "to", "anna@");
  expect(shown!.dirty).toBe(true);
  expect(t.say("leave")).toBe(false);
  expect(t.say("save")).toEqual({ wrong: "to" });
  expect(save).not.toHaveBeenCalled();
  void t.say("set", "typed", "to", "anna@x.example");
  expect(t.say("save")).toBe(true);
  expect(save.mock.calls[0]![1].to).toEqual([{ address: "anna@x.example" }]);
});

it("bestätigt den Text nur, wenn der Entwurf ihn übernommen hat", async () => {
  const t = await mount();
  expect(t.say("body", [line("One")])).toBe(0);
  flushSync(() => t.store.updateDraft(NEW_DRAFT, { text: "Two" }));
  expect(shown!.body!.rev).toBe(1);
  expect(t.say("body", [line("Three")])).toBe(1);
  vi.spyOn(t.store, "updateDraft").mockImplementation(() => undefined);
  expect(t.say("body", [line("Four")])).toBeNull();
  expect(t.draft()?.text).toBe("Three");
  expect(shown!.body!.rev).toBe(1);
});

it("zählt gewählte Originalanhänge zu den 15 MiB", async () => {
  const t = await mount(), mib = 1 << 20;
  const original = { id: "m1", files: [{ id: "f1", filename: "plan.pdf", contentType: "application/pdf", size: 8 * mib, inline: false }] };
  flushSync(() => t.store.updateDraft(NEW_DRAFT, { original, included: ["f1"], files: [new File([new Uint8Array(2 * mib)], "a.bin")] }));
  expect(shown!.weight).toBe("10 of 15 MiB");
  void t.say("set", "original", "f1", false);
  expect(shown!.weight).toBe("2 of 15 MiB");
  flushSync(() => t.store.updateDraft(NEW_DRAFT, { original: { ...original, files: [{ ...original.files[0]!, size: 15 * mib }] }, included: ["f1"], files: [] }));
  expect(shown!.weight).toBe("15 of 15 MiB");
  expect(file(t, "b.txt")).toBe("Attachments must total 15 MiB or less.");
});

it("nennt gleichnamige Aufgaben mit ihrer Herkunft", async () => {
  const task = (taskID: string, source: string) => ({ taskID, title: "Follow up", personID: "p", callID: "c", source });
  const t = await mount({ agents: async () => [task("1", "Sales"), task("2", "Purchasing")] } as unknown as StoreClient);
  void t.say("person", "to", "a@x.example", true);
  await vi.waitFor(() => expect(shown!.after?.choices.map((c) => c.label)).toEqual(["Leave tasks open", "Complete Follow up · Sales", "Complete Follow up · Purchasing"]));
});
