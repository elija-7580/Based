// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { HandwritingReader } from "@based/editor";
import { expect, it, vi } from "vitest";
import { prompts } from "../shell/prompts.js";
const copied = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../components/CopyNote.js", () => ({ copyWithNote: copied }));
import { readOnBoard } from "./boardReading.js";

const picture = () => ({ mimeType: "image/png" as const, data: "x" });
const shown = (title: string, text: RegExp) => vi.waitFor(() => { expect(prompts.current()).toMatchObject({ title, text: expect.stringMatching(text) }); return prompts.current()!.id; });
const reader = (read: HandwritingReader["read"]): HandwritingReader => ({ readiness: async () => ({ ready: true, id: "m", model: "Model A", local: false }), read });

it("nennt erst das Modell, zeigt dann den Text und tauscht erst nach der Zusage", async () => {
  const read = vi.fn(async () => "Raum buchen"), convert = vi.fn(() => true);
  const done = readOnBoard(reader(read), picture, convert);
  const ask = await shown("Read handwriting", /picture of the selected strokes to Model A/);
  expect(read).not.toHaveBeenCalled();
  prompts.settle(ask, true);
  const text = await shown("Reads as", /^Raum buchen$/);
  expect(convert).not.toHaveBeenCalled();
  prompts.settle(text, true);
  await done;
  expect(convert).toHaveBeenCalledExactlyOnceWith("Raum buchen");
  expect(prompts.current()).toBeUndefined();
});

it("„Stop“ bricht ab, ohne Nachfrage und ohne Tausch", async () => {
  let signal!: AbortSignal;
  const convert = vi.fn(() => true);
  const done = readOnBoard(reader((_, __, s) => { signal = s; return new Promise(() => undefined); }), picture, convert);
  prompts.settle(await shown("Read handwriting", /sends a picture/), true);
  prompts.settle(await shown("Read handwriting", /is reading/), true);
  await done;
  expect(signal.aborted).toBe(true);
  expect(convert).not.toHaveBeenCalled();
  expect(prompts.current()).toBeUndefined();
});

it("bei einem Modell des Based-Servers steht da, wer das Ziel bestimmt", async () => {
  const read = vi.fn(async () => "");
  const done = readOnBoard({ readiness: async () => ({ ready: true, id: "m", model: "Model A", local: false, server: true }), read }, picture, () => true);
  prompts.settle(await shown("Read handwriting", /to your Based server\. The server provides Model A and decides where the picture goes\.$/), false);
  await done;
  expect(read).not.toHaveBeenCalled();
});

it("ohne passendes Modell kommt der Grund", async () => {
  const done = readOnBoard({ readiness: async () => ({ ready: false, reason: "Add a model." }), read: async () => "" }, picture, () => true);
  prompts.settle(await shown("Read handwriting", /Add a model/), true);
  await done;
});

it("hat sich die Zeichnung geändert, bleibt der gelesene Text sichtbar und lässt sich kopieren", async () => {
  const done = readOnBoard(reader(async () => "Raum buchen"), picture, () => false);
  prompts.settle(await shown("Read handwriting", /sends a picture/), true);
  prompts.settle(await shown("Reads as", /Raum buchen/), true);
  prompts.settle(await shown("Read handwriting", /has changed[^]*Raum buchen/), true);
  await done;
  expect(copied).toHaveBeenCalledExactlyOnceWith("Raum buchen", "Text copied.");
});
