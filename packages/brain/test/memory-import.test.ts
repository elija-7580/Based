// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { MEMORY_IMPORT_MAX, parseMemoryImport } from "../src/index.js";

describe("Memories aus einem anderen Assistenten", () => {
  it("liest die verlangte Antwort, auch mit Codezaun und Text drumherum", () => {
    const answer = 'Sure!\n```json\n{"from":"ChatGPT","memories":[{"type":"preference","body":"Prefers short answers in German.","sensitive":false},{"title":"Dog","type":"People","body":"Bello"},{"type":"Profile","body":"Takes medication in the morning."},{"body":"  "},7]}\n```\nAnything else?';
    expect(parseMemoryImport(answer)).toEqual({ from: "ChatGPT", facts: [
      { fact: "Prefers short answers in German.", kind: "Preference", sensitive: false },
      { fact: "Dog: Bello", kind: "People", sensitive: false },
      { fact: "Takes medication in the morning.", kind: "Profile", sensitive: true },
    ] });
  });

  it("liest eine freie Liste mit Überschriften und Datum, ohne den Begleittext", () => {
    const answer = "Here is what I remember about you:\n\n## Preferences\n- [2026-03-01] - Likes tea\n* **Writes** in German\n\n**Work**\n1. Builds a notes app\n\nTell me if something is wrong.";
    expect(parseMemoryImport(answer).facts).toEqual([
      { fact: "Likes tea", kind: "Preference", sensitive: false },
      { fact: "Writes in German", kind: "Preference", sensitive: false },
      { fact: "Builds a notes app", kind: "Work", sensitive: false },
    ]);
  });

  it("wiederholt nichts, was schon da ist, und hält Geheimes zurück", () => {
    const known = [{ title: "Likes tea", body: "" }, { title: "Work", body: "- Builds a notes app." }];
    const facts = parseMemoryImport("- Likes tea.\n- Builds a notes app\n- likes  coffee\n- Likes coffee\n- The Wi-Fi password is hunter2\n- Card 4111 1111 1111 1111", known).facts;
    expect(facts.map((f) => [f.fact, f.sensitive])).toEqual([["likes coffee", false], ["The Wi-Fi password is hunter2", true], ["Card 4111 1111 1111 1111", true]]);
  });

  it("abgebrochene Antwort: nur ganze Einträge, Privates bleibt privat, nie eine Zeile JSON als Tatsache", () => {
    const cut = `Here you go:\n\`\`\`json\n{"from": "ChatGPT", "memories": [\n  {"type": "Preference", "body": "Prefers short {brief} answers."},\n  {"type": "Profile", "body": "Sleeps badly.", "sensitive": true},\n  {"type": "Work", "body": "Builds a notes app and`;
    expect(parseMemoryImport(cut)).toEqual({ from: "ChatGPT", incomplete: true, facts: [
      { fact: "Prefers short {brief} answers.", kind: "Preference", sensitive: false },
      { fact: "Sleeps badly.", kind: "Profile", sensitive: true },
    ] });
    // Ein Fehler in der Mitte kostet nur diesen Eintrag.
    expect(parseMemoryImport('[{"body": "Likes tea."},\n{"body": "Says "hi" a lot."},\n{"body": "Lives in Graz."}]')).toMatchObject({ incomplete: true, facts: [{ fact: "Likes tea." }, { fact: "Lives in Graz." }] });
    for (const text of ['{"from": "ChatGPT", "memories": [{"type": "Work", "body": "Builds', '{“memories”: [\n{“type”: “Work”, “body”: “Builds a notes app”}\n]}'])
      expect(parseMemoryImport(text)).toMatchObject({ incomplete: true, facts: [] });
    expect(parseMemoryImport("- Likes tea [green]").facts).toHaveLength(1);
  });

  it("nennt, wie viele über die Grenze gehen; was schon durchgesehen ist, macht Platz für den Rest", () => {
    const text = JSON.stringify({ memories: Array.from({ length: 250 }, (_, i) => ({ body: `Fact number ${i}` })).concat({ body: "fact number 3" }) });
    const first = parseMemoryImport(text);
    expect([first.facts.length, first.left]).toEqual([MEMORY_IMPORT_MAX, 50]);
    const rest = parseMemoryImport(text, first.facts.map((f) => ({ title: f.fact, body: "" })));
    expect([rest.facts.length, rest.left, rest.facts[0]!.fact]).toEqual([50, undefined, "Fact number 200"]);
  });

  it("leere, kaputte und sehr lange Antworten", () => {
    expect(parseMemoryImport("").facts).toEqual([]);
    expect(parseMemoryImport('{"memories": []}').facts).toEqual([]);
    expect(parseMemoryImport(Array.from({ length: 500 }, (_, i) => `- Fact number ${i}`).join("\n")).facts).toHaveLength(MEMORY_IMPORT_MAX);
  });
});
