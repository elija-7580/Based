// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Ein Scan oder Foto von der Ankunft bis zum Main Agent (Issue #1026). Alle Belege sind erfunden; gelesen wird mit einem
// Ersatz für PDF.js, diktiert, gesendet und gesichert an Ersatz. Kamera, Mikrofon und Erkennung prüft nur ein echtes Gerät.
import { fakeDrafts } from "../shell/draftsOnDevice.fake.js";
import { MAIN_AGENT_ID, MAIN_CONVERSATION, type ConfirmedSelection } from "@based/brain";
import { derivedID } from "@based/core";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { attachmentLogin } from "../chat/attachmentTarget.js";
import { serverRuntime } from "../chat/serverRuntime.js";
import type { NativeForm } from "../mobile/nativeForm.js";
import { PictureDraft, picturesFor } from "../components/PictureDraft.js";
import { syncConfig } from "../shell/storage.js";
import { QUICK_NOTE } from "./phoneEvents.js";

const disk = vi.hoisted(() => ({ slot: undefined as { file: File; mark: string | undefined } | undefined }));
const pdf = vi.hoisted(() => ({ read: vi.fn() }));
const saveCapture = vi.hoisted(() => vi.fn());
const to = vi.hoisted(() => ({ key: "one", model: "anthropic/one" as string | undefined, account: undefined as string | undefined, refused: undefined as string | undefined }));
/** Ersatz für den Bildweg des Gesprächs und für das Diktat der Hülle. */
const pictures = vi.hoisted(() => vi.fn()), spell = vi.hoisted(() => vi.fn());
const agents = vi.hoisted(() => vi.fn());
const client = vi.hoisted(() => ({ subscribe: () => () => {}, agents, getState: () => ({ ready: true, status: { persistent: true }, agents: {} }) }));
const at = vi.hoisted(() => ({ client }));
vi.mock("../editorSlot.js", () => ({ editorClient: () => at.client }));
vi.mock("../inbox/capture.js", () => ({ saveCapture }));
vi.mock("../drive/aiTools.js", () => ({ pdfText: pdf.read }));
vi.mock("../chat/agentPictures.js", () => ({ sendAgentPictures: pictures }));
vi.mock("../mobile/nativeDictation.js", () => ({ useNativeDictation: () => spell }));
vi.mock("./handoverTarget.js", () => {
  const handoverTarget = (workspace: object) => ({ key: to.key, stamp: "stamp-" + to.key, workspace, model: to.model, account: to.account, place: "This device",
    selection: to.model ? { model: to.model, ...(to.account ? { account: to.account } : {}), main: {} } : undefined,
    pictures: { key: to.key, target: { model: to.model } }, refused: to.refused });
  return { handoverTarget, useHandoverTarget: (workspace: object, open: boolean) => (open ? handoverTarget(workspace) : undefined), useAccountName: (account?: string) => account };
});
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
const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens: { act(part: string, name: string, ...values: unknown[]): Promise<unknown>; from(part: string, seat: string, name: string, ...values: unknown[]): unknown } };
const say = (name: string, ...values: unknown[]) => shell.basedScreens.act("form", name, ...values);
let root: Root | undefined, sent: NativeForm | undefined, app = fakeDrafts();
const items = () => sent?.sections.flatMap((s) => s.items) ?? [];
const item = (id: string) => items().find((i) => i.id === id) as { label: string; value?: string; detail?: string } | undefined;
/** Welches Blatt dasteht. Hinter dem Doppelpunkt steht die Kennung dieses Öffnens (noteForm.ts). */
const shows = (id: string) => vi.waitFor(() => expect(sent?.id.split(":")[0]).toBe(id));
const SEND = { label: "Send" }, WAITS = { label: "Send", disabled: true };
const sendable = () => vi.waitFor(() => expect(sent?.save).toEqual(SEND));
const settle = () => new Promise((done) => setTimeout(done, 0));
const saved = (call: number) => saveCapture.mock.calls[call]![1] as { id: string; text: string; file: File };
interface Ask { op: string; id: string; text: string; foreign?: boolean; selection?: ConfirmedSelection }
const said = () => agents.mock.calls.map((c) => c[0] as Ask).filter((c) => c.op === "say");
/** Der Lauf, den der Main Agent zu einer Nachricht anlegt. */
const turn = (ask: Ask, status = "queued") => ({ id: ask.id, data: { kind: "chat", conversation: MAIN_CONVERSATION, agentID: MAIN_AGENT_ID, foreign: ask.foreign, instructions: ask.text.trim(), status, model: ask.selection?.model, account: ask.selection?.account } });

const draw = (writable = true) => flushSync(() => root!.render(<PhoneCapture inbox={false} openRecording={false} writable={writable} notifications={[]} openPage={() => {}} openInbox={() => {}} />));
async function open() {
  window.dispatchEvent(new CustomEvent(QUICK_NOTE, { detail: "text" }));
  await shows("quick-note");
}
async function shut() {
  await say("close");
  await vi.waitFor(() => expect(sent).toBeUndefined());
}
async function start() {
  if (root) flushSync(() => root!.unmount());
  await app.restart();
  sent = undefined;
  root = createRoot(document.createElement("div"));
  draw();
  await settle();
  await open();
}
async function scan(name = "2026-12-20 Scan.pdf", id = "scan") {
  await say("take", id, name, "application/pdf", 4, 0, "");
  expect(await say("take", id, name, "application/pdf", 4, 0, btoa("%PDF"))).toEqual({ done: true });
  await vi.waitFor(() => expect(item("name")).toBeDefined());
}
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
async function photo(name = "Tafel.png", type = "image/png") {
  const size = atob(PNG).length;
  await say("take", "attach", name, type, size, 0, "");
  expect(await say("take", "attach", name, type, size, 0, PNG)).toEqual({ done: true });
  await vi.waitFor(() => expect(item("file")?.label).toBe(name));
}
/** Was der Ersatz für die Zeichenfläche liefert: Kennung einer PNG-Datei und „clean copy“. */
const CLEAN = "iVBORw0KGgpjbGVhbiBjb3B5";
/** jsdom kann keine Bilder zeichnen. Was wirklich in der Kopie steht, prüft e2e/phone-native-photo.spec.ts im Browser. */
function camera() {
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 40, height: 30, close: () => {} })));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect: () => {}, drawImage: () => {} } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done, type) => { done(new Blob([Uint8Array.from(atob(CLEAN), (c) => c.charCodeAt(0))], { type: type ?? "" })); });
}
/** Öffnet den gemeinsamen Entwurf und wartet, bis er gesendet werden kann. */
async function give() {
  await vi.waitFor(() => expect(item("give")).toBeDefined());
  await say("press", "give");
  await shows("quick-note-handover");
  await sendable();
}
const posted = (call: number) => pictures.mock.calls[call] as [PictureDraft, string, { key: string; target: { model: string } }, undefined, { id: string; handOff?: true }];
const later = <T,>() => { let done = (_: T) => {}; const wait = new Promise<T>((r) => { done = r; }); return { wait, done: (value: T) => done(value) }; };

beforeEach(() => {
  localStorage.clear();
  app = fakeDrafts();
  localStorage.setItem("based.device", JSON.stringify("one"));
  disk.slot = undefined;
  Object.assign(to, { key: "one", model: "anthropic/one", account: undefined, refused: undefined });
  at.client = client;
  camera();
  pictures.mockReset().mockResolvedValue(undefined);
  spell.mockReset().mockReturnValue(undefined);
  // jsdom liest Dateien je nach Fassung nicht selbst. Der Inhalt ist hier gleichgültig, gelesen wird mit dem Ersatz.
  Object.defineProperty(Blob.prototype, "arrayBuffer", { configurable: true, value: async () => new ArrayBuffer(4) });
  pdf.read.mockReset().mockResolvedValue({ pages: PAGES, pageCount: 2 });
  saveCapture.mockReset().mockImplementation(async (_: unknown, note: { source: string; id: string }) => derivedID("capture-page-v1", note.source, note.id));
  agents.mockReset().mockImplementation(async (ask: Ask) => (ask.op === "say" ? turn(ask) : undefined));
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: (m: { part?: string; model?: NativeForm | null }) => { if (m.part === "form") sent = m.model ?? undefined; return Promise.resolve(); } } } };
});
afterEach(() => { if (root) flushSync(() => root!.unmount()); root = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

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
  await give();
  expect(saveCapture, "gesichert ist noch nichts").not.toHaveBeenCalled();
  expect(said(), "gesendet noch nicht").toHaveLength(0);
  expect(item("message")?.value).toBe("Für Projekt Atlas prüfen");
  expect(item("text")?.label).toContain("Rechnung 7319");
  expect(item("missing")?.label).toBe("No text found on page 2 of 2.");
  expect(item("model")?.value).toBe("anthropic/one");
  await Promise.all([say("save"), say("save")]);
  await shows("quick-note-saved");
  expect(item("given")?.label).toBe("Sent to the main agent");
  expect(item("give"), "kein zweites Mal").toBeUndefined();
  expect(saveCapture, "und der Scan liegt in der Inbox").toHaveBeenCalledTimes(1);
  expect(saved(0).file.name).toBe(NAMED + ".pdf");
  expect(said()).toHaveLength(1);
  expect(said()[0]).toMatchObject({ foreign: true, text: expect.stringContaining("Rechnung 7319"), selection: { model: "anthropic/one", main: {} } });
});

it("gibt nach einem Wechsel des Ziels nichts hinaus, bevor dem gezeigten Ziel zugestimmt ist", async () => {
  await start();
  await scan();
  await give();
  Object.assign(to, { key: "two", model: "openai/two", account: "Work" });
  await say("save");
  await vi.waitFor(() => expect(sent?.error).toBe("The destination changed. Check where it goes, then confirm it."));
  expect(sent!.save).toEqual(WAITS);
  expect([item("model")?.value, item("account")?.value]).toEqual(["openai/two", "Work"]);
  await say("save");
  await say("press", "confirm:stamp-one");
  await settle();
  expect(sent!.save, "ein später Tipp auf das alte Ziel gilt nicht").toEqual(WAITS);
  expect(said()).toHaveLength(0);
  await say("press", "confirm:stamp-two");
  await sendable();
  expect(items().some((i) => i.id.startsWith("confirm"))).toBe(false);
  await say("save");
  await shows("quick-note-saved");
  expect(said()).toHaveLength(1);
  expect(said()[0]!.selection, "der Auftrag läuft mit dem, was dabeistand").toEqual({ model: "openai/two", account: "Work", main: {} });
});

it("sendet einen Scan nicht, solange hier niemand sagen kann, welches Modell ihn läse", async () => {
  to.model = undefined;
  await start();
  await scan();
  await vi.waitFor(() => expect(item("give")).toBeDefined());
  await say("press", "give");
  await shows("quick-note-handover");
  await vi.waitFor(() => expect(sent?.error).toBe("Based can’t tell which model would read this. Choose a model for the main agent first."));
  expect(sent!.save).toEqual(WAITS);
  await say("save");
  await settle();
  expect(said()).toHaveLength(0);
  expect(saveCapture).not.toHaveBeenCalled();
});

it("behält alles, wenn das Modell erst beim Übergeben ein anderes ist", async () => {
  await start();
  await say("set", "text", "Für Projekt Atlas prüfen");
  await scan();
  await give();
  agents.mockRejectedValueOnce(new Error("The main agent’s model or account changed. Check where this goes, then confirm it."));
  await say("save");
  await vi.waitFor(() => expect(sent?.error).toContain("model or account changed"));
  expect(sent!.id).toMatch(/^quick-note-handover/);
  expect(item("message")?.value).toBe("Für Projekt Atlas prüfen");
  expect(saveCapture).not.toHaveBeenCalled();
});

it("meldet einen Auftrag, der schon mit einem früheren Modell angekommen ist, statt ihn als gesendet zu zeigen", async () => {
  await start();
  await scan();
  await give();
  agents.mockImplementationOnce(async (ask: Ask) => turn({ ...ask, selection: { model: "anthropic/old", main: {} } }));
  await say("save");
  await vi.waitFor(() => expect(sent?.error).toContain("already reached the main agent with an earlier model or account"));
  expect(sent?.error, "und wie es doch noch einmal geht").toContain("change its text");
  expect(said()).toHaveLength(1);
  expect(saveCapture).not.toHaveBeenCalled();
});

it.each([["failed", "its run failed"], ["cancelled", "its run was canceled"]])("zeigt einen Scan nicht als gesendet, wenn sein Lauf schon zu Ende ist (%s), und sendet erst mit dem nächsten Tipp neu", async (status, reason) => {
  const runs = new Map<string, ReturnType<typeof turn>>();
  agents.mockImplementation(async (ask: Ask) => {
    if (ask.op === "say" && !runs.has(ask.id)) runs.set(ask.id, turn(ask, runs.size ? "queued" : status));
    return runs.get(ask.id);
  });
  await start();
  await scan();
  await give();
  await say("save");
  await vi.waitFor(() => expect(sent?.error).toContain(reason));
  await settle();
  expect(sent!.id).toMatch(/^quick-note-handover/);
  expect(said(), "von selbst geht nichts hinaus").toHaveLength(1);
  expect(saveCapture).not.toHaveBeenCalled();
  await sendable();
  await say("save");
  await shows("quick-note-saved");
  expect(item("given")?.label).toBe("Sent to the main agent");
  const first = said()[0]!.id;
  expect([...runs.keys()]).toEqual([first, derivedID("message-retry-v1", first)]);
  expect(saveCapture).toHaveBeenCalledTimes(1);
});

it("wechselt das Ziel zwischen Anzeige und Zusage noch einmal, gilt die Zusage nicht", async () => {
  await start();
  await photo();
  await give();
  Object.assign(to, { key: "two", model: "openai/two" });
  draw();
  await vi.waitFor(() => expect(item("confirm:stamp-two")).toBeDefined());
  Object.assign(to, { key: "three", model: "openai/three" });
  await say("press", "confirm:stamp-two");
  await vi.waitFor(() => expect(item("confirm:stamp-three")).toBeDefined());
  expect(sent!.save).toEqual(WAITS);
  await say("press", "confirm:stamp-three");
  await sendable();
  await say("save");
  await shows("quick-note-saved");
  expect(pictures).toHaveBeenCalledTimes(1);
  expect(posted(0)[0].matches("three"), "angehängt ist das Foto nur für das neue Ziel").toBe(true);
  expect(posted(0)[2].target.model).toBe("openai/three");
});

it("nach einem Fehler und einem Wechsel geht der alte Anhang nicht still an das neue Konto", async () => {
  await start();
  await photo();
  await give();
  pictures.mockRejectedValueOnce(new Error("Offline. Pictures kept."));
  await say("save");
  await vi.waitFor(() => expect(sent?.error).toBe("Offline. Pictures kept."));
  Object.assign(to, { key: "two", account: "Other" });
  await say("save");
  await say("save");
  await vi.waitFor(() => expect(sent?.error).toContain("destination changed"));
  expect(pictures, "nur der erste Versuch, an das alte Ziel").toHaveBeenCalledTimes(1);
  await say("press", "confirm:stamp-two");
  await sendable();
  await say("save");
  await shows("quick-note-saved");
  expect(posted(1)[0]).not.toBe(posted(0)[0]);
  expect(posted(1)[4].id, "dieselbe Nachricht: Der Server erkennt sie wieder").toBe(posted(0)[4].id);
});

/** Der echte Bildweg vor einem Ersatz für den Server. Der kennt wie picture-turns.ts jede Nachricht an ihrer Kennung. */
async function pictureServer() {
  const { sendAgentPictures } = await vi.importActual<typeof import("../chat/agentPictures.js")>("../chat/agentPictures.js");
  const login = { url: "https://workspace.example", token: "test" }, line = { cut: false };
  const arrived = new Map<string, { model: string; text: string }>();
  vi.spyOn(syncConfig, "get").mockReturnValue(login);
  vi.spyOn(serverRuntime(), "owns").mockReturnValue(true);
  pictures.mockImplementation(async (draft: PictureDraft, text: string, target: Parameters<typeof sendAgentPictures>[2], context: undefined, delivery: { id: string; handOff?: true }) =>
    sendAgentPictures(draft, text, target && { ...target, login: attachmentLogin(login) }, context, delivery));
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const { id, model, text } = JSON.parse(String(init.body)) as { id: string; model: string; text: string }, earlier = arrived.get(id);
    if (!earlier) arrived.set(id, { model, text });
    if (line.cut) throw new Error("lost receipt");
    return earlier && earlier.model !== model
      ? Response.json({ error: "This picture message already arrived with another model or account." }, { status: 409 }) : Response.json({ id, status: "queued" });
  }));
  return { line, arrived: () => [...arrived.values()] };
}

it("meldet ein Foto, das vor dem Wechsel des Ziels schon ankam, statt es zu wiederholen, und sendet erst geänderten Text neu", async () => {
  const { line, arrived } = await pictureServer(), first = { model: "anthropic/one", text: "Tafel aus Atlas" };
  await start();
  await say("set", "text", first.text);
  await photo();
  await give();
  line.cut = true;
  await say("save");
  await vi.waitFor(() => expect(sent?.error).toContain("Check the conversation before retrying."));
  expect(arrived(), "angekommen ist es, nur die Antwort fehlt").toEqual([first]);
  line.cut = false;
  Object.assign(to, { key: "two", model: "openai/two" });
  await say("save");
  await vi.waitFor(() => expect(item("confirm:stamp-two")).toBeDefined());
  await say("press", "confirm:stamp-two");
  // Auch der zweite Tipp mit denselben Worten bleibt bei dieser einen Nachricht.
  for (const attempts of [2, 3]) {
    await sendable();
    await say("save");
    await vi.waitFor(() => expect(pictures.mock.settledResults.map((r) => r.type)).toEqual(Array(attempts).fill("rejected")));
    await vi.waitFor(() => expect(sent?.error).toContain("already reached the main agent with an earlier model or account"));
  }
  expect(sent?.error).toContain("change its text");
  expect(arrived(), "keine zweite Nachricht").toEqual([first]);
  expect(saveCapture).not.toHaveBeenCalled();
  await say("set", "message", "Tafel aus Atlas, bitte ordnen");
  await sendable();
  await say("save");
  await shows("quick-note-saved");
  expect(arrived()).toEqual([first, { model: "openai/two", text: "Tafel aus Atlas, bitte ordnen" }]);
  expect(saveCapture).toHaveBeenCalledTimes(1);
});

it("in einem anderen Workspace wird nichts gesendet, auch nicht mit Zusage", async () => {
  await start();
  await say("set", "text", "Tafel aus Atlas");
  await photo();
  await give();
  at.client = { ...client };
  draw();
  await vi.waitFor(() => expect(sent?.error).toBe("The workspace changed. Cancel, then start again from the note."));
  expect(sent!.save).toEqual(WAITS);
  expect(items().some((i) => i.id.startsWith("confirm"))).toBe(false);
  await say("press", "confirm:stamp-one");
  await say("save");
  await say("close");
  await shows("quick-note");
  expect(item("text")?.value).toBe("Tafel aus Atlas");
  expect(pictures).not.toHaveBeenCalled();
  expect(saveCapture).not.toHaveBeenCalled();
});

it("ohne Schreibrecht wird nichts gesendet, und mit ihm geht es weiter", async () => {
  await start();
  await photo();
  await give();
  draw(false);
  await vi.waitFor(() => expect(sent?.error).toBe("This workspace is read-only right now. Nothing was sent."));
  expect(sent!.save).toEqual(WAITS);
  await say("save");
  expect(pictures).not.toHaveBeenCalled();
  draw(true);
  await sendable();
  await say("save");
  await shows("quick-note-saved");
  expect(pictures).toHaveBeenCalledTimes(1);
});

it("behält nach einem Fehler alles und wiederholt mit derselben Kennung", async () => {
  await start();
  await scan();
  await give();
  await say("set", "message", "Bitte prüfen");
  agents.mockRejectedValueOnce(new Error("Offline."));
  await say("save");
  await vi.waitFor(() => expect(sent?.error).toBe("Offline."));
  expect(item("message")?.value).toBe("Bitte prüfen");
  expect(saveCapture).not.toHaveBeenCalled();
  await say("save");
  await shows("quick-note-saved");
  const [first, second] = said();
  expect(second!.id).toBe(first!.id);
});

it("Abbrechen führt zur Notiz zurück: nichts gesendet, nichts gesichert, nichts verloren", async () => {
  await start();
  await scan();
  await give();
  await say("set", "message", "Für Projekt Atlas prüfen");
  await say("close");
  await shows("quick-note");
  expect(item("text")?.value).toBe("Für Projekt Atlas prüfen");
  expect(item("name")).toBeDefined();
  await shut();
  await open();
  expect(item("text")?.value, "auch nach dem Schließen").toBe("Für Projekt Atlas prüfen");
  expect(item("name")).toBeDefined();
  expect(said()).toHaveLength(0);
  expect(saveCapture).not.toHaveBeenCalled();
});

it("macht aus Foto und Diktat einen Entwurf und sendet ihn erst mit dem Knopf, genau einmal", async () => {
  const chat = picturesFor(client);
  await chat.addFiles([new File([Uint8Array.from(atob(PNG), (c) => c.charCodeAt(0))], "Chat.png", { type: "image/png" })], "chat");
  const before = chat.snapshot();
  await start();
  await say("set", "text", "Tafel aus Atlas");
  await photo();
  await give();
  expect(item("message")?.value).toBe("Tafel aus Atlas");
  expect(item("document")?.label).toBe("Tafel.png");
  await say("set", "message", "Tafel aus Atlas, bitte ordnen");
  await settle();
  expect(pictures, "vor dem Knopf geht nichts hinaus").not.toHaveBeenCalled();
  await Promise.all([say("save"), say("save")]);
  await shows("quick-note-saved");
  expect(pictures).toHaveBeenCalledTimes(1);
  const [draft, message, target, context, delivery] = posted(0);
  expect(draft.snapshot().images, "die Kopie, nicht die Datei der Kamera").toEqual([{ mimeType: "image/png", data: CLEAN }]);
  expect([message, target.key, context]).toEqual(["Tafel aus Atlas, bitte ordnen", "one", undefined]);
  expect(delivery).toMatchObject({ id: expect.any(String), handOff: true });
  expect(draft, "nicht der Bildentwurf des Gesprächs").not.toBe(chat);
  expect(chat.snapshot()).toBe(before);
  expect([saved(0).text, saved(0).file.name]).toEqual(["Tafel aus Atlas, bitte ordnen", "Tafel.png"]);
  expect(saved(0).file.size, "in der Notiz bleibt das Original").toBe(atob(PNG).length);
  expect(item("given")?.label).toBe("Sent to the main agent");
  expect(item("give")).toBeUndefined();
  expect(agents).not.toHaveBeenCalled();
});

it("sagt, wenn dort keine Bilder ankommen, und sendet nicht", async () => {
  to.refused = "Choose an image model. Pictures kept.";
  await start();
  await photo();
  await say("press", "give");
  await shows("quick-note-handover");
  await vi.waitFor(() => expect(sent?.error).toBe("Choose an image model. Pictures kept."));
  expect(sent!.save).toEqual(WAITS);
  await say("save");
  await settle();
  expect(pictures).not.toHaveBeenCalled();
});

it.each([["IMG_0001.heic", "image/heic"], ["IMG_0002.jpg", "image/jpeg"]])("ein Foto ohne saubere Kopie wird nicht gesendet, auch nicht das Original, aber gesichert: %s", async (name, type) => {
  vi.mocked(createImageBitmap).mockRejectedValue(new Error("cannot decode"));
  await start();
  await photo(name, type);
  await say("press", "give");
  await shows("quick-note-handover");
  await vi.waitFor(() => expect(sent?.error).toBe("Couldn’t make a copy of this photo without its location and other hidden details. Nothing was sent. Try a PNG or JPEG."));
  expect(sent!.save).toEqual(WAITS);
  await say("save");
  await settle();
  expect(saveCapture).not.toHaveBeenCalled();
  await say("close");
  await shows("quick-note");
  await say("save");
  await shows("quick-note-saved");
  expect([saved(0).file.name, saved(0).file.size]).toEqual([name, atob(PNG).length]);
  expect(pictures).not.toHaveBeenCalled();
});

it("auch nach einem Neustart ist es dieselbe Nachricht: kein zweiter Lauf", async () => {
  await start();
  await say("set", "text", "Tafel aus Atlas");
  await photo();
  await give();
  pictures.mockRejectedValueOnce(new Error("Check the conversation before retrying."));
  await say("save");
  await vi.waitFor(() => expect(sent?.error).toBe("Check the conversation before retrying."));
  await start();
  await vi.waitFor(() => expect(item("file")?.label).toBe("Tafel.png"));
  expect(item("text")?.value).toBe("Tafel aus Atlas");
  expect(pictures, "der Neustart sendet nichts von selbst").toHaveBeenCalledTimes(1);
  await give();
  await say("save");
  await shows("quick-note-saved");
  expect(posted(1)[4].id).toBe(posted(0)[4].id);
});

it("scheitert nach dem Senden das Sichern, wiederholt „Retry“ nur das Sichern", async () => {
  await start();
  await photo();
  await give();
  saveCapture.mockRejectedValueOnce(new Error("Offline."));
  await say("save");
  await shows("quick-note-retry");
  expect(item("given")?.label).toBe("Sent to the main agent");
  await say("press", "retry");
  await shows("quick-note-saved");
  expect(item("given")).toBeDefined();
  expect(pictures).toHaveBeenCalledTimes(1);
  expect(saved(1).id).toBe(saved(0).id);
});

it("gibt auch eine schon gesicherte Notiz weiter, ohne sie ein zweites Mal zu sichern", async () => {
  await start();
  await photo();
  await say("save");
  await shows("quick-note-saved");
  await give();
  await say("close");
  await shows("quick-note-saved");
  await give();
  await say("save");
  await shows("quick-note-saved");
  expect(item("given")).toBeDefined();
  expect(pictures).toHaveBeenCalledTimes(1);
  expect(saveCapture).toHaveBeenCalledTimes(1);
});

it("ein Scan, der nach dem Schließen fertig wird, kommt nicht in das neue Blatt", async () => {
  const scanned = ["2026-12-20 Scan.pdf", "application/pdf", 8] as const;
  await start();
  const old = sent!.id;
  expect(await shell.basedScreens.from("form", old, "take", "scan", ...scanned, 0, "")).toEqual({});
  expect(await shell.basedScreens.from("form", old, "take", "scan", ...scanned, 0, btoa("%PDF"))).toEqual({});
  await shut();
  await open();
  expect(sent!.id).not.toBe(old);
  // Das letzte Stück, einmal mit der Kennung des alten Blatts und einmal ohne sie, wie aus einer älteren Hülle.
  expect(await shell.basedScreens.from("form", old, "take", "scan", ...scanned, 4, btoa("-1.7"))).toBeNull();
  expect(await say("take", "scan", ...scanned, 4, btoa("-1.7"))).toEqual({ say: "“2026-12-20 Scan.pdf” couldn’t be added. Try again." });
  // Auch ein ganzer neuer Anlauf für das alte Blatt endet dort.
  expect(await shell.basedScreens.from("form", old, "take", "scan", ...scanned, 0, "")).toBeNull();
  expect(await shell.basedScreens.from("form", old, "set", "text", "Alt")).toBeNull();
  await settle();
  expect(item("attach")).toBeDefined();
  expect(item("text")?.value).toBe("");
  expect(disk.slot).toBeUndefined();
});

it("die Kennung des Blatts bleibt gleich, solange es offen ist", async () => {
  await start();
  const { id } = sent!;
  await say("set", "text", "Tafel");
  await vi.waitFor(() => expect(item("text")?.value).toBe("Tafel"));
  await photo();
  expect(sent!.id).toBe(id);
  await give();
  const message = sent!.id;
  await say("set", "message", "Tafel aus Atlas");
  await vi.waitFor(() => expect(item("message")?.value).toBe("Tafel aus Atlas"));
  expect(sent!.id).toBe(message);
  await say("close");
  await shows("quick-note");
  expect(sent!.id).toBe(id);
});

it("sichert und übergibt erst, wenn das Diktat ganz im Feld steht", async () => {
  const words = later<{ text: string }>();
  spell.mockReturnValueOnce(words.wait);
  await start();
  await photo();
  const spoken = say("dictate", "start", "text");
  await say("save");
  await vi.waitFor(() => expect(sent?.error).toBe("Finish dictating first. Your words are still being added."));
  await say("press", "give");
  await settle();
  expect(sent!.id).toMatch(/^quick-note:/);
  words.done({ text: "Tafel aus Atlas" });
  expect(await spoken).toEqual({ text: "Tafel aus Atlas" });
  // Erkannt, aber noch nicht im Feld.
  await say("save");
  await say("press", "give");
  await settle();
  expect(sent!.id).toMatch(/^quick-note:/);
  expect(saveCapture).not.toHaveBeenCalled();
  await say("set", "text", "Tafel aus Atlas");
  await vi.waitFor(() => expect(sent?.error).toBeUndefined());
  await give();
  expect(item("message")?.value).toBe("Tafel aus Atlas");
});

it("sendet erst, wenn das Diktat in der Nachricht steht", async () => {
  const words = later<{ text: string }>();
  await start();
  await photo();
  await give();
  spell.mockReturnValueOnce(words.wait);
  const spoken = say("dictate", "start", "message");
  await say("save");
  await vi.waitFor(() => expect(sent?.error).toContain("Finish dictating first."));
  words.done({ text: "Bitte ordnen" });
  await spoken;
  await say("save");
  await settle();
  expect(pictures).not.toHaveBeenCalled();
  await say("set", "message", "Bitte ordnen");
  await say("save");
  await shows("quick-note-saved");
  expect(posted(0)[1]).toBe("Bitte ordnen");
});

it("war nichts zu hören, geht es nach kurzer Zeit weiter", async () => {
  spell.mockResolvedValueOnce({ error: "No speech found." });
  await start();
  await say("set", "text", "Milch");
  await say("dictate", "start", "text");
  await say("save");
  expect(saveCapture).not.toHaveBeenCalled();
  await vi.waitFor(async () => { await say("save"); expect(saveCapture).toHaveBeenCalledTimes(1); }, { timeout: 4_000, interval: 100 });
});

it("ein Diktat aus dem alten Blatt hält das neue nicht auf und schreibt nichts hinein", async () => {
  const words = later<{ text: string }>();
  spell.mockReturnValueOnce(words.wait);
  await start();
  const old = sent!.id, spoken = say("dictate", "start", "text");
  await shut();
  await open();
  words.done({ text: "Alt" });
  await spoken;
  expect(await shell.basedScreens.from("form", old, "set", "text", "Alt")).toBeNull();
  expect(item("text")?.value).toBe("");
  await say("set", "text", "Neu");
  await say("save");
  await shows("quick-note-saved");
  expect(saved(0).text).toBe("Neu");
});
