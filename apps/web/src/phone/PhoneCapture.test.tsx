// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { fakeDrafts } from "../shell/draftsOnDevice.fake.js";
import { derivedID } from "@based/core";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NativeForm } from "../mobile/nativeForm.js";
import { QUICK_NOTE } from "./phoneEvents.js";

type Slot = { file: File; mark: string | undefined };
const disk = vi.hoisted(() => ({ slot: undefined as { file: File; mark: string | undefined } | undefined, wait: undefined as Promise<unknown> | undefined, keep: undefined as (() => Promise<boolean>) | undefined }));
const saveCapture = vi.hoisted(() => vi.fn());
const client = vi.hoisted(() => ({ subscribe: () => () => {}, getState: () => ({ ready: true, status: { persistent: true } }) }));
vi.mock("../editorSlot.js", () => ({ editorClient: () => client }));
vi.mock("../inbox/capture.js", () => ({ saveCapture }));
vi.mock("./recovery.js", () => ({ recoverVoice: async () => undefined, stageVoice: async () => true, forgetVoice: async () => {} }));
vi.mock("./noteDraft.js", async (original) => ({
  ...await original<object>(),
  keepFile: async (file: File, mark?: string) => { if (disk.keep) return disk.keep(); disk.slot = { file, mark }; return true; },
  keptFile: async () => { const slot = disk.slot; await disk.wait; return slot; },
  dropFile: async () => { disk.slot = undefined; },
}));
const record = vi.hoisted(() => ({ finished: undefined as ((file: File, seconds: number, id: string) => void) | undefined }));
vi.mock("./voiceNote.js", () => ({ recordNote: async (_: AbortSignal, finished: (file: File, seconds: number, id: string) => void) => { record.finished = finished; return { stop: () => {}, elapsed: () => 1, paused: () => false, unkept: () => false }; } }));
const { PhoneCapture } = await import("./PhoneCapture.js");

const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens: { act(part: string, name: string, ...values: unknown[]): Promise<unknown> } };
const say = (name: string, ...values: unknown[]) => shell.basedScreens.act("form", name, ...values);
let root: Root | undefined, sent: NativeForm | undefined;
const items = () => sent?.sections.flatMap((s) => s.items) ?? [], text = () => (items().find((i) => i.id === "text") as { value?: string } | undefined)?.value, file = () => items().find((i) => i.id === "file")?.label;
/** Welches Blatt dasteht, ohne die Kennung dieses Öffnens. */
const sheet = () => sent?.id.split(":")[0];
const settle = () => new Promise((r) => setTimeout(r, 0));
const draw = (writable = true) => flushSync(() => root!.render(<PhoneCapture inbox={false} openRecording={false} writable={writable} notifications={[]} openPage={() => {}} openInbox={() => {}} />));
let app = fakeDrafts();
/** Wie nach einem Neustart der App: Der Tab ist weg, was auf dem Gerät liegt, bleibt. */
async function start() {
  if (root) flushSync(() => root!.unmount());
  await app.restart();
  sent = undefined;
  root = createRoot(document.createElement("div"));
  draw();
  await settle();
  window.dispatchEvent(new CustomEvent(QUICK_NOTE, { detail: "text" }));
  await vi.waitFor(() => expect(sheet()).toBe("quick-note"));
}
const attach = async (name: string) => { await say("take", "attach", name, "text/plain", 2, 0, ""); expect(await say("take", "attach", name, "text/plain", 2, 0, btoa("hi"))).toEqual({ done: true }); };

beforeEach(() => {
  localStorage.clear();
  app = fakeDrafts();
  localStorage.setItem("based.device", JSON.stringify("one"));
  Object.assign(disk, { slot: undefined, wait: undefined, keep: undefined });
  saveCapture.mockReset().mockImplementation(async (_: unknown, item: { source: string; id: string }) => derivedID("capture-page-v1", item.source, item.id));
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: (m: { part?: string; model?: NativeForm | null }) => { if (m.part === "form") sent = m.model ?? undefined; return Promise.resolve(); } } } };
});
afterEach(() => { if (root) flushSync(() => root!.unmount()); root = undefined; });

it("sichert erst, wenn die Datei der Notiz wieder da ist", async () => {
  await start();
  await say("set", "text", "Receipt");
  await attach("a.txt");
  await vi.waitFor(() => expect(file()).toBe("a.txt"));
  let arrive = () => {};
  disk.wait = new Promise<void>((r) => { arrive = r; });
  await start();
  expect(text()).toBe("Receipt");
  expect(sent!.save).toEqual({ label: "Save", disabled: true });
  await say("save");
  expect(saveCapture).not.toHaveBeenCalled();
  arrive();
  await vi.waitFor(() => expect(sent!.save).toEqual({ label: "Save" }));
  expect(file()).toBe("a.txt");
  await say("save");
  await vi.waitFor(() => expect(sheet()).toBe("quick-note-saved"));
  expect(saveCapture.mock.calls[0]![1]).toMatchObject({ text: "Receipt", file: expect.any(File) });
});

it("eine späte Datei kommt nicht in die nächste Notiz", async () => {
  await start();
  await say("set", "text", "One");
  await attach("a.txt");
  const old = disk.slot as Slot | undefined;
  await say("press", "remove");
  await say("set", "text", "Two");
  disk.slot = old;
  await start();
  expect(text()).toBe("Two");
  expect(file()).toBeUndefined();
  expect(sent!.save).toEqual({ label: "Save" });
});

it("eine Datei ohne Text behält nach einem Neustart ihre Kennung: kein zweiter Eintrag", async () => {
  await start();
  await attach("a.txt");
  await vi.waitFor(() => expect(file()).toBe("a.txt"));
  saveCapture.mockRejectedValueOnce(new Error("Offline"));
  await say("save");
  await vi.waitFor(() => expect(sheet()).toBe("quick-note-retry"));
  await start();
  await vi.waitFor(() => expect(file()).toBe("a.txt"));
  await say("save");
  await vi.waitFor(() => expect(sheet()).toBe("quick-note-saved"));
  const [first, second] = saveCapture.mock.calls.map((c) => (c[1] as { id: string }).id);
  expect(second).toBe(first);
  await start();
  expect(file()).toBeUndefined();
  expect(text()).toBe("");
});

it("scheitert das Zwischenlegen, endet das Blatt nicht in „Saving…“", async () => {
  await start();
  await attach("a.txt");
  await vi.waitFor(() => expect(file()).toBe("a.txt"));
  disk.keep = () => Promise.reject(new Error("quota"));
  saveCapture.mockRejectedValueOnce(new Error("Offline."));
  await say("save");
  await vi.waitFor(() => expect(sheet()).toBe("quick-note-retry"));
  expect(sent!.error).toBe("Offline. Only in memory. Download before leaving.");
  await say("press", "retry");
  await vi.waitFor(() => expect(sheet()).toBe("quick-note-saved"));
});

it("eine leere Aufnahme sagt es, sobald das offene Blatt zu ist", async () => {
  await start();
  await say("press", "record");
  await vi.waitFor(() => expect(record.finished).toBeDefined());
  await vi.waitFor(() => expect(sent).toBeUndefined());
  window.dispatchEvent(new CustomEvent(QUICK_NOTE, { detail: "text" }));
  await vi.waitFor(() => expect(sheet()).toBe("quick-note"));
  record.finished!(new File([], "voice.m4a"), 0, crypto.randomUUID());
  await settle();
  expect(sheet()).toBe("quick-note");
  await say("close");
  await vi.waitFor(() => expect({ id: sheet(), error: sent?.error }).toEqual({ id: "quick-note-error", error: "No audio recorded. Check your microphone." }));
});

it("bietet zu einer nicht gesicherten Notiz mit Datei auch ihren Text an", async () => {
  await start();
  await say("set", "text", "Beleg 17");
  await attach("a.txt");
  await vi.waitFor(() => expect(file()).toBe("a.txt"));
  saveCapture.mockRejectedValueOnce(new Error("Offline."));
  await say("save");
  await vi.waitFor(() => expect(sheet()).toBe("quick-note-retry"));
  expect(items().map((i) => i.id)).toEqual(expect.arrayContaining(["copy", "copy-text"]));
  const made: File[] = [], names: string[] = [];
  Object.assign(URL, { createObjectURL: (f: File) => { made.push(f); return "blob:x"; }, revokeObjectURL: () => {} });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
  await say("press", "copy");
  await say("press", "copy-text");
  click.mockRestore();
  expect(names).toEqual(["a.txt", "Note.txt"]);
  expect(made[1]!.size).toBe(8);
});

it("darf der Workspace inzwischen nur gelesen werden, bleibt die Notiz liegen und sagt es (R4-010)", async () => {
  await start();
  await say("set", "text", "Beleg 17");
  draw(false);
  await say("save");
  await vi.waitFor(() => expect({ id: sheet(), error: sent?.error }).toEqual({ id: "quick-note-retry", error: "This workspace is read-only right now. Your note stays on this device." }));
  expect(saveCapture).not.toHaveBeenCalled();
  draw();
  await say("press", "retry");
  await vi.waitFor(() => expect(sheet()).toBe("quick-note-saved"));
  expect(saveCapture.mock.calls[0]![1]).toMatchObject({ text: "Beleg 17" });
});

it("eine gesicherte Datei heißt danach nicht Sprachnotiz (R4-014)", async () => {
  await start();
  await attach("a.txt");
  await vi.waitFor(() => expect(file()).toBe("a.txt"));
  await say("save");
  await vi.waitFor(() => expect(sheet()).toBe("quick-note-saved"));
  expect(JSON.stringify(sent)).not.toMatch(/recording|voice/i);
});
