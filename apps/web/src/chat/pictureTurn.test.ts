// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: wer ein Bild bekommt und was dabei hinausgeht. Die Antworten sind nachgestellt, kein Modell wird gerufen.
import { ScriptedEngine, type ChatImage, type ScriptStep, type StoredChatEvent } from "@based/brain";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AiConfig, ModelChoice } from "./aiConfig.js";

const masking = vi.hoisted(() => ({ on: false }));
vi.mock("../brain/mask.js", () => ({ maskingOn: () => masking.on }));
const { pictureModel, pictureTurn } = await import("./pictureTurn.js");

const pick = (kind: string, model: string, more: object = {}) => ({ ref: `${kind}/${model}`, kind, model, usable: true, ...more }) as unknown as ModelChoice;
const config = (active: ModelChoice | undefined, models: ModelChoice[] = [], more: object = {}) => ({
  activeModel: () => active, models: () => [...(active ? [active] : []), ...models], isLocal: (c: ModelChoice) => c.kind === "ollama", addressOf: () => "",
  needsApproval: () => false, needsDeviceModel: () => false, serverModel: () => undefined, serverReachable: () => false, planModels: () => undefined, planModel: () => undefined, providers: () => [], ...more,
}) as unknown as AiConfig;
const SEES = pick("openai", "gpt-4.1");

describe("Wer bekommt das Bild?", () => {
  beforeEach(() => { masking.on = false; });

  it("das gewählte Modell, auch wenn über Bilder nichts bekannt ist", () => {
    expect(pictureModel(config(pick("mistral", "x")))).toMatchObject({ ready: true, model: "x · Mistral API", local: false });
  });
  it("bei einem Abo ein verbundenes Modell, das Bilder kann, nie die Sitzung mit eigenen Werkzeugen", () => {
    for (const kind of ["claude", "chatgpt", "acp"]) {
      expect(pictureModel(config(pick(kind, "auto"), [SEES]))).toMatchObject({ ready: true, model: "gpt-4.1 · OpenAI API" });
      expect(pictureModel(config(pick(kind, "auto"), [pick("mistral", "x")]))).toMatchObject({ ready: false, reason: expect.stringContaining("own tools") });
    }
  });
  it("sagt, ob ein Based-Server das Modell stellt", () => {
    expect(pictureModel(config(SEES))).toMatchObject({ server: false });
    expect(pictureModel(config(pick("openai", "gpt-4.1", { source: "server" })))).toMatchObject({ local: false, server: true });
  });
  it("von einem Modell auf dem Gerät geht es nie nach außen", () => {
    expect(pictureModel(config(pick("ollama", "llava"), [SEES]))).toMatchObject({ ready: true, model: "llava · Local", local: true });
  });
  it("geschwärzt wird in Bildern nichts: dann nur ein Modell auf dem Gerät", () => {
    masking.on = true;
    expect(pictureModel(config(SEES))).toMatchObject({ ready: false, reason: expect.stringContaining("cannot hide them in a picture") });
    expect(pictureModel(config(pick("ollama", "llava")))).toMatchObject({ ready: true, local: true });
  });
  it("eine Zustimmung gilt für das Ziel: andere Adresse oder nicht mehr auf dem Gerät heißt neue Kennung", () => {
    const at = (address: string, local: boolean) => pictureModel(config(pick("ollama", "llava"), [], { addressOf: () => address, isLocal: () => local })) as { id: string };
    const mine = at("http://localhost:11434", true).id;
    expect(at("http://localhost:11434", true).id).toBe(mine);
    expect(new Set([mine, at("http://192.0.2.7:11434", true).id, at("http://localhost:11434", false).id]).size).toBe(3);
  });
  it("ohne Modell, und solange das des Servers nicht bestätigt ist, steht der Grund da", () => {
    expect(pictureModel(config(undefined))).toMatchObject({ ready: false, reason: expect.stringMatching(/Connect/) });
    expect(pictureModel(config(SEES, [], { needsApproval: () => true }))).toMatchObject({ ready: false, reason: expect.stringContaining("review") });
  });
});

describe("Ein Aufruf mit Bild", () => {
  const image: ChatImage = { mimeType: "image/png", data: "iVBORw0KGgoAAAANSUhEUg==" };
  const ask = { system: "S", prompt: "P", images: [image] };
  const engine = (script: ScriptStep[], imageInput = true) => Object.assign(new ScriptedEngine({ script }), { imageInput });
  const run = (e: ScriptedEngine, spent: (x: StoredChatEvent[]) => void = () => undefined, signal = new AbortController().signal) => pictureTurn(e, ask, signal, spent);

  it("schickt nur Anweisung und Bild, ohne Verlauf", async () => {
    const e = engine([{ text: "<transcript>Hallo</transcript>" }]);
    expect(await run(e)).toBe("<transcript>Hallo</transcript>");
    expect(e.requests).toEqual([ask]);
  });
  it("ein Modell ohne Bilder bekommt nichts", async () => {
    const e = engine([{ text: "x" }], false);
    await expect(run(e)).rejects.toThrow(/cannot receive images/);
    expect(e.requests).toEqual([]);
  });
  it("Fehler des Anbieters kommt als Meldung, ohne dessen Wortlaut", async () => {
    await expect(run(engine([{ fail: "secret detail" }]))).rejects.toThrow(/^Image request failed/);
  });
  it.each([[429, /limit/], [402, /limit/], [401, /did not accept the key/], [400, /did not accept the picture/], [413, /too large/], [503, /busy or unavailable/]])("HTTP %i sagt, woran es liegt", async (httpStatus, message) => {
    const e = { label: "m", imageInput: true, run: async function* () { yield* []; throw Object.assign(new Error("secret detail"), { httpStatus }); } };
    const failed = pictureTurn(e as never, ask, new AbortController().signal, () => undefined);
    await expect(failed).rejects.toThrow(message);
    await expect(failed).rejects.not.toThrow(/secret/);
  });
  it("leere Antwort ist ein leerer Text", async () => expect(await run(engine([]))).toBe(""));
  it("Abbruch endet als Abbruch", async () => {
    const stop = new AbortController(), p = run(engine([{ hold: true } as never]), undefined, stop.signal);
    stop.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
  });
  it("meldet den Verbrauch fürs Budget, ohne den gelesenen Text", async () => {
    const usage = { type: "usage", inputTokens: 900, outputTokens: 20, costUSD: 0.002 } as StoredChatEvent;
    const e = { label: "m", imageInput: true, run: async function* () { yield usage; yield { type: "text", text: "Geheim" }; yield { type: "result", text: "Geheim", isError: false }; } };
    const spent = vi.fn();
    expect(await pictureTurn(e as never, ask, new AbortController().signal, spent)).toBe("Geheim");
    expect(spent).toHaveBeenCalledExactlyOnceWith([usage]);
  });
});
