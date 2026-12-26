// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it, vi } from "vitest";
import { saveCapture } from "./capture.js";
import type { StoreClient } from "../worker/client.js";

// Abnahme 22.12.2026 (H1): die Spracherkennung hing am Dialog des Mac. Aufnahmen vom Handy, von der Uhr und aus
// „Teilen“ gingen durch saveCapture und blieben für immer ohne Text und ohne Namen.
const host = vi.hoisted(() => ({ finishVoiceNote: vi.fn() }));
vi.mock("../editorSlot.js", () => ({ meetingHost: () => host }));
afterEach(() => host.finishVoiceNote.mockReset());

function client() {
  let n = 0;
  return {
    assetPut: vi.fn(async (name: string, data: ArrayBuffer, mime: string) => ({ id: "asset-" + ++n, name, mime, size: data.byteLength })),
    agents: vi.fn(async () => "page-1"),
  } as unknown as StoreClient;
}
const file = (name: string, type: string) => new File([new Uint8Array(900)], name, { type });

it("jede gespeicherte Aufnahme mit Dauer geht zur Spracherkennung: Handy, Uhr, Teilen", async () => {
  host.finishVoiceNote.mockResolvedValue(undefined);
  const c = client();
  expect(await saveCapture(c, { id: "phone", source: "inbox", at: 1, duration: 3, file: file("Voice note 12-33-10.webm", "audio/webm") })).toBe("page-1");
  await saveCapture(c, { id: "watch", source: "watch", at: 2, duration: 5.5, file: file("Watch recording.m4a", "audio/mp4") });
  await saveCapture(c, { id: "share", source: "share", at: 3, duration: 12, file: file("Memo.m4a", "audio/x-m4a") });
  expect(host.finishVoiceNote.mock.calls).toEqual([["page-1", "asset-1"], ["page-1", "asset-2"], ["page-1", "asset-3"]]);
});

it("Text, Bilder und Tondateien ohne Dauer bleiben, was sie sind", async () => {
  const c = client();
  await saveCapture(c, { id: "text", source: "inbox", at: 1, text: "Milch kaufen" });
  await saveCapture(c, { id: "photo", source: "share", at: 2, file: file("Foto.png", "image/png") });
  await saveCapture(c, { id: "song", source: "share", at: 3, file: file("Lied.mp3", "audio/mpeg") });
  expect(host.finishVoiceNote).not.toHaveBeenCalled();
});

it("scheitert die Spracherkennung, ist die Aufnahme trotzdem gespeichert", async () => {
  host.finishVoiceNote.mockRejectedValue(new Error("server unreachable"));
  await expect(saveCapture(client(), { id: "phone", source: "inbox", at: 1, duration: 3, file: file("Voice note.webm", "audio/webm") })).resolves.toBe("page-1");
});

it("eine geteilte Textdatei verdrängt die Notiz dazu nicht und geht auch groß nicht verloren", async () => {
  const c = client();
  const text = (size: number) => new File(["x".repeat(size)], "Log.txt", { type: "text/plain" });
  await saveCapture(c, { id: "a", source: "share", at: 1, text: "Bitte prüfen", file: text(20) });
  await saveCapture(c, { id: "b", source: "share", at: 2, text: "Bitte prüfen", file: text(200 * 1024) });
  await saveCapture(c, { id: "c", source: "share", at: 3, file: text(20) });
  const items = vi.mocked(c.agents).mock.calls.map(([q]) => (q as { item: { text?: string; asset?: { name: string; size?: number } } }).item);
  expect(items.map((i) => [i.text, i.asset?.size])).toEqual([["Bitte prüfen", 20], ["Bitte prüfen", 200 * 1024], ["x".repeat(20), undefined]]);
});
