// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Astras Durchsicht der Aufnahme (E1): was einmal auf der Platte liegt, geht nur mit einer Entscheidung verloren.
import { ASK_SETTLE_MS } from "@based/ui/astryx";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";

const tape = vi.hoisted(() => ({ kept: new Map<string, string>(), open: new Set<string>(), chunk: undefined as unknown as (c: { data: Blob; end: number }) => void, stop: vi.fn(), submit: vi.fn() }));
const discard = async (id: string) => { tape.kept.delete(id); };
vi.mock("../capture/recordingJournal.js", () => ({
  discardRecording: (id: string) => discard(id),
  recoverRecordings: async () => [...tape.kept].filter(([id]) => !tape.open.has(id)).map(([id, name]) => ({ id, at: 1, duration: 1, file: new File(["x"], name) })),
  journalRecording: (_: string, id: string) => { tape.open.add(id); return { append: () => tape.kept.set(id, "Cut " + id), close: async () => { tape.open.delete(id); }, discard: async () => { tape.open.delete(id); await discard(id); } }; },
}));
vi.mock("../meeting/capture.js", () => ({ startBrowserCapture: async (o: { onChunk: typeof tape.chunk }) => { tape.chunk = o.onChunk; return { stop: tape.stop, elapsed: () => 1, pause() {}, resume() {} }; } }));
vi.mock("../capture/outbox.js", () => ({ draftKey: () => "draft", submitIdea: tape.submit }));
vi.mock("../components/viewParts.js", () => ({ VoiceRecording: Object.assign(({ stop }: { stop: () => void }) => <button onClick={stop}>Stop</button>, { preload: async () => undefined }) }));
vi.mock("../shell/storage.js", async (original) => ({ ...await original<object>(), deviceNode: { get: () => "me" } }));

const { VoiceNote, toggleVoiceNote } = await import("./VoiceNote.js");
const { mountCapture } = await import("../capture/window.js");

let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL() {} }));
  tape.kept.clear(); tape.open.clear(); tape.stop.mockReset(); tape.submit.mockReset();
  host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });
const click = (label: string) => act(async () => { [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(label))!.click(); });
const offered = () => document.querySelector("a[download]")?.getAttribute("download");
const client = { agents: async () => "page", subscribe: () => () => undefined, getState: () => shell } as unknown as StoreClient;
const shell = { status: { state: "local", persistent: true } };

it("E1-024: nach jeder Entscheidung kommt die nächste abgerissene Aufnahme", async () => {
  tape.kept.set("a", "A.webm").set("b", "B.webm");
  await act(async () => root.render(<VoiceNote client={client} enabled onSaved={() => {}} />));
  expect(offered()).toBe("A.webm");
  await click("Discard unsaved recording");
  await act(() => new Promise((r) => setTimeout(r, ASK_SETTLE_MS + 20)));
  await click("Discard forever");
  expect(offered()).toBe("B.webm");
});

it.each([["leer", async () => []], ["mit Fehler", async () => { throw new Error("gone"); }]])("E1-008: endet der Rekorder %s, wird das Gesicherte angeboten", async (_, stop) => {
  await act(async () => root.render(<VoiceNote client={client} enabled onSaved={() => {}} />));
  tape.stop.mockImplementation(stop);
  await act(async () => toggleVoiceNote());
  await act(async () => tape.chunk({ data: new Blob(["x"]), end: 1 }));
  await click("Stop");
  expect(offered()).toMatch(/^Cut /);
  expect(tape.kept.size).toBe(1);
});

it("E1-007: auch das kleine Fenster sichert jedes Stück und räumt auf, sobald der Ausgang sie hält", async () => {
  localStorage.clear();
  await act(async () => mountCapture(client, "me"));
  await click("Record");
  await act(async () => tape.chunk({ data: new Blob(["x"]), end: 1 }));
  expect(tape.kept.size).toBe(1);
  tape.stop.mockResolvedValue([]);
  tape.submit.mockRejectedValueOnce(new Error("full")).mockImplementation(async (_c, _e, kept: () => void) => { kept(); throw new Error("busy"); });
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(tape.submit).toHaveBeenCalledOnce();
  expect(tape.kept.size).toBe(1);
  await click("Save again");
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(tape.kept.size).toBe(0);
});

it("E1-023: ein nicht gesicherter Entwurf fragt vor dem Schließen einmal nach", async () => {
  localStorage.clear();
  const close = vi.spyOn(window, "close").mockImplementation(() => {});
  await act(async () => mountCapture(client, "me"));
  const input = document.querySelector<HTMLInputElement>("input")!;
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "AB");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  full.mockRestore();
  await click("Close");
  expect(close).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("not backed up");
  await click("Close");
  expect(close).toHaveBeenCalledOnce();
});
