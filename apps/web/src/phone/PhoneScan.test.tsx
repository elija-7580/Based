// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Ein Scan von der Ankunft bis zum Main Agent (Issue #1026). Alle Belege sind erfunden; gelesen wird mit einem Ersatz für
// PDF.js, gesendet an einen Ersatz für den Workspace. Kamera und Erkennung prüft nur ein echtes Gerät.
import { fakeDrafts } from "../shell/draftsOnDevice.fake.js";
import { MAIN_AGENT_ID, MAIN_CONVERSATION } from "@based/brain";
import { derivedID } from "@based/core";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NativeForm } from "../mobile/nativeForm.js";
import { QUICK_NOTE } from "./phoneEvents.js";

const disk = vi.hoisted(() => ({ slot: undefined as { file: File; mark: string | undefined } | undefined }));
const pdf = vi.hoisted(() => ({ read: vi.fn() }));
const saveCapture = vi.hoisted(() => vi.fn());
const to = vi.hoisted(() => ({ key: "one", model: "anthropic/one" }));
const agents = vi.hoisted(() => vi.fn());
const client = vi.hoisted(() => ({ subscribe: () => () => {}, agents, getState: () => ({ ready: true, status: { persistent: true }, agents: {} }) }));
vi.mock("../editorSlot.js", () => ({ editorClient: () => client }));
vi.mock("../inbox/capture.js", () => ({ saveCapture }));
vi.mock("../drive/aiTools.js", () => ({ pdfText: pdf.read }));
vi.mock("../chat/agentPictures.js", () => ({ pictureTarget: () => ({ key: to.key, target: { model: to.model } }) }));
vi.mock("./recovery.js", () => ({ recoverVoice: async () => undefined, stageVoice: async () => true, forgetVoice: async () => {} }));
vi.mock("./noteDraft.js", async (original) => ({
  ...await original<object>(),
  keepFile: async (file: File, mark?: string) => { disk.slot = { file, mark }; return true; },
  keptFile: async () => disk.slot,
  dropFile: async () => { disk.slot = undefined; },
}));
const { PhoneCapture } = await import("./PhoneCapture.js");

const PAGES = ["Papierwerk\nRechnung 7319\nDatum 15.12.2026", "Lieferung 4817"];
const NAMED = "2026-12-15 Papierwerk Rechnung 7319";
const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens: { act(part: string, name: string, ...values: unknown[]): Promise<unknown> } };
const say = (name: string, ...values: unknown[]) => shell.basedScreens.act("form", name, ...values);
let root: Root | undefined, sent: NativeForm | undefined, app = fakeDrafts();
const items = () => sent?.sections.flatMap((s) => s.items) ?? [];
const item = (id: string) => items().find((i) => i.id === id) as { label: string; value?: string; detail?: string } | undefined;
const shows = (id: string) => vi.waitFor(() => expect(sent?.id).toBe(id));
const saved = (call: number) => saveCapture.mock.calls[call]![1] as { id: string; text: string; file: File };
const said = () => agents.mock.calls.map((c) => c[0] as { op: string; id: string; text: string; foreign?: boolean }).filter((c) => c.op === "say");

async function start() {
  if (root) flushSync(() => root!.unmount());
  await app.restart();
  sent = undefined;
  root = createRoot(document.createElement("div"));
  flushSync(() => root!.render(<PhoneCapture inbox={false} openRecording={false} writable notifications={[]} openPage={() => {}} openInbox={() => {}} />));
  await new Promise((r) => setTimeout(r, 0));
  window.dispatchEvent(new CustomEvent(QUICK_NOTE, { detail: "text" }));
  await shows("quick-note");
}
async function scan(name = "2026-12-20 Scan.pdf", id = "scan") {
  await say("take", id, name, "application/pdf", 4, 0, "");
  expect(await say("take", id, name, "application/pdf", 4, 0, btoa("%PDF"))).toEqual({ done: true });
  await vi.waitFor(() => expect(item("name")).toBeDefined());
}
const later = <T,>() => { let done = (_: T) => {}; const wait = new Promise<T>((r) => { done = r; }); return { wait, done: (value: T) => done(value) }; };

beforeEach(() => {
  localStorage.clear();
  app = fakeDrafts();
  localStorage.setItem("based.device", JSON.stringify("one"));
  disk.slot = undefined;
  Object.assign(to, { key: "one", model: "anthropic/one" });
  // jsdom liest Dateien je nach Fassung nicht selbst. Der Inhalt ist hier gleichgültig, gelesen wird mit dem Ersatz.
  Object.defineProperty(Blob.prototype, "arrayBuffer", { configurable: true, value: async () => new ArrayBuffer(4) });
  pdf.read.mockReset().mockResolvedValue({ pages: PAGES, pageCount: 2 });
  saveCapture.mockReset().mockImplementation(async (_: unknown, note: { source: string; id: string }) => derivedID("capture-page-v1", note.source, note.id));
  agents.mockReset().mockImplementation(async (ask: { op: string; id: string; text: string; foreign?: boolean }) => (ask.op !== "say" ? undefined
    : { id: ask.id, data: { kind: "chat", conversation: MAIN_CONVERSATION, agentID: MAIN_AGENT_ID, foreign: ask.foreign, instructions: ask.text.trim() } }));
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: (m: { part?: string; model?: NativeForm | null }) => { if (m.part === "form") sent = m.model ?? undefined; return Promise.resolve(); } } } };
});
afterEach(() => { if (root) flushSync(() => root!.unmount()); root = undefined; });

it("benennt einen Scan nach seinem Text und sichert ihn mit der Notiz", async () => {
  await start();
  await say("set", "text", "Für Projekt Atlas prüfen");
  await scan();
  await vi.waitFor(() => expect(item("name")?.value).toBe(NAMED));
  expect(item("name")?.detail).toContain("Suggested from the text");
  expect(item("check")?.label).toBe("Text found on all 2 pages");
  await say("save");
  await shows("quick-note-saved");
  expect(saved(0).text).toBe("Für Projekt Atlas prüfen");
  expect(saved(0).file.name).toBe(NAMED + ".pdf");
  expect(agents, "gesendet wird nichts").not.toHaveBeenCalled();
});

it("nimmt den Namen der Hand, auch nach einem Neustart, und schlägt nichts mehr vor", async () => {
  await start();
  await scan();
  await vi.waitFor(() => expect(item("name")?.value).toBe(NAMED));
  await say("set", "name", "Beleg Atlas");
  await say("leave", "name");
  await vi.waitFor(() => expect(disk.slot?.file.name).toBe("Beleg Atlas.pdf"));
  await start();
  await vi.waitFor(() => expect(item("check")?.label).toBe("Text found on all 2 pages"));
  expect(item("name")?.value).toBe("Beleg Atlas");
  expect(item("name")?.detail).not.toContain("Suggested");
  await say("save");
  await shows("quick-note-saved");
  expect(saved(0).file.name).toBe("Beleg Atlas.pdf");
});

it("benennt nur Scans um, keine gewählte Datei", async () => {
  await start();
  await scan("Vertrag.pdf", "attach");
  await vi.waitFor(() => expect(item("check")?.label).toBe("Text found on all 2 pages"));
  expect(item("name")?.value).toBe("Vertrag");
});

it("sichert auch ohne erkannten Text und bietet dann keine Übergabe an", async () => {
  pdf.read.mockResolvedValue({ pages: ["", " "], pageCount: 2 });
  await start();
  await scan();
  await vi.waitFor(() => expect(item("check")?.label).toBe("No text found. You can still save the PDF."));
  expect(item("give")).toBeUndefined();
  await say("save");
  await shows("quick-note-saved");
  expect(item("give")).toBeUndefined();
});

it("ändert nach einem Sicherungsversuch nichts mehr von selbst: kein zweiter Eintrag", async () => {
  const reading = later<{ pages: string[]; pageCount: number }>();
  pdf.read.mockReturnValueOnce(reading.wait);
  await start();
  await scan();
  saveCapture.mockRejectedValueOnce(new Error("Offline."));
  await say("save");
  await shows("quick-note-retry");
  reading.done({ pages: PAGES, pageCount: 2 });
  await say("close");
  await vi.waitFor(() => expect(sent).toBeUndefined());
  window.dispatchEvent(new CustomEvent(QUICK_NOTE, { detail: "text" }));
  await shows("quick-note");
  await vi.waitFor(() => expect(item("check")?.label).toBe("Text found on all 2 pages"));
  await say("save");
  await shows("quick-note-saved");
  expect(saved(1).id).toBe(saved(0).id);
  expect(saved(1).file.name).toBe("2026-12-20 Scan.pdf");
});

it("ein spätes Leseergebnis kommt nicht in die nächste Notiz", async () => {
  const reading = later<{ pages: string[]; pageCount: number }>();
  pdf.read.mockReturnValueOnce(reading.wait).mockResolvedValue({ pages: ["Für Projekt Atlas prüfen"], pageCount: 1 });
  await start();
  await scan();
  await say("press", "remove");
  await scan("2026-12-21 Scan.pdf");
  reading.done({ pages: PAGES, pageCount: 2 });
  await vi.waitFor(() => expect(item("check")?.label).toBe("Text found on 1 page"));
  expect(item("name")?.value).toBe("2026-12-21 Scan");
});

it("zeigt vor dem Senden, was ankommt, und sendet genau einmal", async () => {
  pdf.read.mockResolvedValue({ pages: [PAGES[0]!, ""], pageCount: 2 });
  await start();
  await say("set", "text", "Für Projekt Atlas prüfen");
  await scan();
  await vi.waitFor(() => expect(item("give")).toBeDefined());
  await say("press", "give");
  await shows("quick-note-handover");
  await vi.waitFor(() => expect(sent!.save).toEqual({ label: "Send" }));
  expect(saveCapture, "gesichert ist schon").toHaveBeenCalledTimes(1);
  expect(said(), "gesendet noch nicht").toHaveLength(0);
  expect(item("message")?.value).toBe("Für Projekt Atlas prüfen");
  expect(item("text")?.label).toContain("Rechnung 7319");
  expect(item("missing")?.label).toBe("No text found on page 2 of 2.");
  expect(item("model")?.value).toBe("anthropic/one");
  await Promise.all([say("save"), say("save")]);
  await shows("quick-note-saved");
  expect(item("given")?.label).toBe("Sent to the main agent");
  expect(item("give"), "kein zweites Mal").toBeUndefined();
  expect(said()).toHaveLength(1);
  expect(said()[0]).toMatchObject({ foreign: true, text: expect.stringContaining("Rechnung 7319") });
});

it("verlangt nach einem Wechsel von Modell oder Konto einen neuen Blick", async () => {
  await start();
  await scan();
  await vi.waitFor(() => expect(item("give")).toBeDefined());
  await say("press", "give");
  await shows("quick-note-handover");
  await vi.waitFor(() => expect(sent!.save).toEqual({ label: "Send" }));
  Object.assign(to, { key: "two", model: "openai/two" });
  await say("save");
  await vi.waitFor(() => expect(sent?.error).toContain("model or account changed"));
  expect(said()).toHaveLength(0);
  expect(item("model")?.value).toBe("openai/two");
  await vi.waitFor(() => expect(sent!.save).toEqual({ label: "Send" }));
  await say("save");
  await shows("quick-note-saved");
  expect(said()).toHaveLength(1);
});

it("behält nach einem Fehler alles und wiederholt mit derselben Kennung", async () => {
  await start();
  await scan();
  await vi.waitFor(() => expect(item("give")).toBeDefined());
  await say("press", "give");
  await shows("quick-note-handover");
  await vi.waitFor(() => expect(sent!.save).toEqual({ label: "Send" }));
  await say("set", "message", "Bitte prüfen");
  agents.mockRejectedValueOnce(new Error("Offline."));
  await say("save");
  await vi.waitFor(() => expect(sent?.error).toBe("Offline."));
  expect(item("message")?.value).toBe("Bitte prüfen");
  await say("save");
  await shows("quick-note-saved");
  const [first, second] = said();
  expect(second!.id).toBe(first!.id);
});

it("Abbrechen sendet nichts, und der Scan bleibt gesichert", async () => {
  await start();
  await scan();
  await vi.waitFor(() => expect(item("give")).toBeDefined());
  await say("press", "give");
  await shows("quick-note-handover");
  await say("close");
  await shows("quick-note-saved");
  expect(said()).toHaveLength(0);
  expect(item("give")?.label).toBe("Give to main agent…");
  await say("close");
  await vi.waitFor(() => expect(sent).toBeUndefined());
  window.dispatchEvent(new CustomEvent(QUICK_NOTE, { detail: "text" }));
  await shows("quick-note");
  expect(item("text")?.value, "die nächste Notiz ist leer").toBe("");
  expect(item("attach")).toBeDefined();
});
