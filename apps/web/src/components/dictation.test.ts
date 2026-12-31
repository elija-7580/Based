// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { describe, expect, it, vi } from "vitest";
import { insertSpeech, listen, speechInput, type SpeechInput } from "./dictation.js";

function fakeInput(): SpeechInput {
  return {
    lang: "", continuous: true, interimResults: false,
    onstart: null, onend: null, onerror: null, onresult: null,
    start: vi.fn(), stop: vi.fn(), abort: vi.fn(),
  };
}
const events = () => ({ preview: vi.fn(), finish: vi.fn() });
const result = (transcript: string, isFinal: boolean) => ({ isFinal, 0: { transcript } });

describe("dictation", () => {
  it("offers native keyboard input if the browser API or secure context is missing", () => {
    const browser = { isSecureContext: true, webkitSpeechRecognition: class {} };
    expect(speechInput(browser as unknown as Window)).toBe(browser.webkitSpeechRecognition);
    expect(speechInput({ isSecureContext: true } as Window)).toBeUndefined();
    browser.isSecureContext = false;
    expect(speechInput(browser as unknown as Window)).toBeUndefined();
  });

  it("replaces just the selection and respects punctuation", () => {
    expect(insertSpeech("Bild fehlt.", 5, 10, " ist da ")).toEqual({ text: "Bild ist da.", cursor: 11 });
    expect(insertSpeech("Bitte", 5, 5, "prüfen")).toEqual({ text: "Bitte prüfen", cursor: 12 });
    expect(insertSpeech("Termine", 0, 0, "Neue")).toEqual({ text: "Neue Termine", cursor: 4 });
  });

  it("only commits the final version once, including after a manual stop", () => {
    const api = fakeInput(), callbacks = events();
    const session = listen(api, "de-AT", callbacks);
    expect(api.lang).toBe("de-AT");
    expect(api.continuous).toBe(true);
    api.onresult?.({ results: [result("Termin", true), result("am Mo", false)] });
    expect(callbacks.preview).toHaveBeenLastCalledWith("Termin am Mo");
    session.stop();
    expect(api.stop).toHaveBeenCalledOnce();
    expect(callbacks.finish).not.toHaveBeenCalled();
    api.onresult?.({ results: [result("Termin", true), result("am Montag", true)] });
    const end = api.onend!;
    end(); end();
    expect(callbacks.finish).toHaveBeenCalledExactlyOnceWith("Termin am Montag", undefined);
  });

  it("ignores delayed results after cancellation or a change of chat", () => {
    const api = fakeInput(), callbacks = events();
    const session = listen(api, "de", callbacks);
    const resultHandler = api.onresult!, end = api.onend!;
    session.abort();
    resultHandler({ results: [result("other chat", true)] });
    end();
    expect(api.abort).toHaveBeenCalledOnce();
    expect(callbacks.preview).not.toHaveBeenCalled();
    expect(callbacks.finish).not.toHaveBeenCalled();
  });

  it("provides recovery guidance when microphone permission is denied", () => {
    const api = fakeInput(), callbacks = events();
    listen(api, "de", callbacks);
    api.onerror?.({ error: "not-allowed" });
    expect(callbacks.finish).toHaveBeenCalledExactlyOnceWith("", expect.stringContaining("Allow microphone"));
  });

  it("stops a pending microphone setup without accepting a late start or result", () => {
    const api = fakeInput(), callbacks = events();
    const session = listen(api, "en", callbacks);
    const lateStart = api.onstart!, lateResult = api.onresult!, lateEnd = api.onend!;
    session.stop();
    lateStart();
    lateResult({ results: [result("late", true)] });
    lateEnd();
    expect(api.abort).toHaveBeenCalledOnce();
    expect(callbacks.preview).not.toHaveBeenCalled();
    expect(callbacks.finish).toHaveBeenCalledExactlyOnceWith("");
  });
});

it("continues beyond a minute and keeps only confirmed words through pauses", () => {
  vi.useFakeTimers();
  try {
    const api = fakeInput(), callbacks = events();
    const run = listen(api, "de-AT", callbacks);
    vi.advanceTimersByTime(65_000);
    expect(api.stop).not.toHaveBeenCalled();
    api.onresult!({ results: [result("Guten Morgen.", true), result("Rest", false)] });
    api.onend!();
    vi.advanceTimersByTime(200);
    expect(api.start).toHaveBeenCalledTimes(2);
    api.onerror!({ error: "no-speech" });
    api.onend!();
    vi.advanceTimersByTime(200);
    expect(api.start).toHaveBeenCalledTimes(3);
    api.onresult!({ results: [result("Call Anna.", true)] });
    expect(callbacks.preview).toHaveBeenLastCalledWith("Guten Morgen. Call Anna.");
    api.onend!();
    run.stop();
    vi.runAllTimers();
    expect(api.start).toHaveBeenCalledTimes(3);
    expect(callbacks.finish).toHaveBeenCalledExactlyOnceWith("Guten Morgen. Call Anna.", undefined);
  } finally { vi.useRealTimers(); }
});

it("cancels a scheduled restart and bounds immediate empty exits", () => {
  vi.useFakeTimers();
  try {
    const api = fakeInput(), callbacks = events();
    const run = listen(api, "de", callbacks);
    api.onend!();
    run.abort();
    vi.runAllTimers();
    expect(api.start).toHaveBeenCalledOnce();
    expect(callbacks.finish).not.toHaveBeenCalled();
    listen(api, "de", callbacks);
    for (let i = 0; i < 3; i++) { api.onend!(); vi.advanceTimersByTime(200); }
    expect(callbacks.preview).not.toHaveBeenCalled();
    expect(callbacks.finish).toHaveBeenCalledExactlyOnceWith("", expect.stringContaining("stopped"));
  } finally { vi.useRealTimers(); }
});
