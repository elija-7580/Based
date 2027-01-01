// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { describe, expect, it } from "vitest";
import { interrupts, readySentences, VoiceCall } from "./call.js";

describe("Sätze zum Sprechen", () => {
  it("nimmt nur fertige Sätze und merkt sich, wo es weitergeht", () => {
    const first = readySentences("Yes, she is free. Should I add", 0, false);
    expect(first).toEqual({ say: ["Yes, she is free."], at: 17 });
    expect(readySentences("Yes, she is free. Should I add it?", first.at, false).say).toEqual([]);
    expect(readySentences("Yes, she is free. Should I add it?", first.at, true).say).toEqual(["Should I add it?"]);
  });
  it("lässt Datum, Zahl und Abkürzung im Satz", () => {
    expect(readySentences("Am 30. Januar um 9.30 Uhr, z. B. bei Dr. Berg. Passt das? ", 0, false).say)
      .toEqual(["Am 30. Januar um 9.30 Uhr, z. B. bei Dr. Berg.", "Passt das?"]);
  });
  it("wartet auf das Ende von Code und spricht ihn nicht vor", () => {
    expect(readySentences("```js\na.b(). c\n", 0, false).say).toEqual([]);
    expect(readySentences("So:\n```js\nrun(). x\n```\nFertig.", 0, true).say).toEqual(["So:", "(code)", "Fertig."]);
  });
  it("spricht Listen Zeile für Zeile ohne Zeichen", () => {
    expect(readySentences("- **Milk**\n- Bread\n", 0, true).say).toEqual(["Milk", "Bread"]);
  });
});

describe("Hineinreden", () => {
  it("hört nicht auf Husten und nicht auf sich selbst", () => {
    expect(interrupts("hm", "She is free from nine.")).toBe(false);
    expect(interrupts("she is free from", "She is free from nine.")).toBe(false);
    expect(interrupts("no take the other", "She is free from nine.")).toBe(true);
    expect(interrupts("Stopp", "She is free from nine.")).toBe(true);
  });
});

function call() {
  const log: string[] = [];
  let finish = () => {};
  let n = 0;
  const it = new VoiceCall({
    say: async (text) => { log.push("say " + text); if (text === "fail") throw new Error("offline"); return "a" + ++n; },
    stop: (a) => log.push("stop " + a),
    speak: (text, done) => { log.push("speak " + text); finish = done; },
    hush: () => log.push("hush"),
    changed: (phase, problem) => log.push(problem ? `${phase}: ${problem}` : phase),
  });
  return { it, log, spoken: () => finish() };
}

describe("Anruf", () => {
  it("spricht den ersten Satz, während die Antwort noch entsteht, und hört danach wieder zu", async () => {
    const { it: c, log, spoken } = call();
    await c.heard("Is Anna free?");
    c.answered("a1", "Yes. She", false);
    c.answered("a1", "Yes. She is.", true);
    spoken();
    spoken();
    expect(log).toEqual(["thinking", "say Is Anna free?", "speaking", "speak Yes.", "speak She is.", "listening"]);
  });
  it("hört beim Hineinreden auf, hält die Antwort an und lässt Spätes liegen", async () => {
    const { it: c, log, spoken } = call();
    await c.heard("Is Anna free?");
    c.answered("a1", "Yes. She", false);
    c.hearing("no I mean Tom");
    spoken();
    c.answered("a1", "Yes. She is free. More.", true);
    expect(log.slice(4)).toEqual(["hush", "stop a1", "listening"]);
    await c.heard("I mean Tom");
    c.answered("a2", "Tom is free.", true);
    expect(log.at(-1)).toBe("speak Tom is free.");
  });
  it("hält eine Antwort an, deren Frage beim Auflegen noch unterwegs war", async () => {
    const { it: c, log } = call();
    const sending = c.heard("Is Anna free?");
    c.end();
    await sending;
    expect(log).toEqual(["thinking", "say Is Anna free?", "ended", "stop a1"]);
    await c.heard("hello there");
    expect(log).toHaveLength(4);
  });
  it("hört nach einem Fehler wieder zu und sagt ihn", async () => {
    const { it: c, log } = call();
    await c.heard("fail");
    expect(log.at(-1)).toBe("listening: offline");
  });
  it("hört wieder zu, wenn die Antwort nichts zum Sprechen hat", async () => {
    const { it: c } = call();
    await c.heard("Do it");
    c.answered("a1", "", true);
    expect(c.phase).toBe("listening");
  });
});
