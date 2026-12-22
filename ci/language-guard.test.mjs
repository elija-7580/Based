// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Erkennung des Sprach-Wächters. Den Bestand prüft `pnpm lint`; dieser Test läuft in ci/typecheck/run-ts.sh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { allowlist, compare, findGerman, findGermanNative } from "./language-guard.mjs";

const texts = (src, file) => findGerman(src, file).map((h) => h.text);

test("findet deutsche Texte in Strings, Templates und JSX, auch ohne Umlaut und in Zusammensetzungen", () => {
  assert.deepEqual(texts('throw new Error("Mailkonto fehlt.");', "a.ts"), ["Mailkonto fehlt."]);
  assert.deepEqual(texts("const a = `Lauf ${n} wurde beendet`;", "a.ts"), ["Lauf ${} wurde beendet"]);
  assert.deepEqual(texts('const A = () => <p title="Zielseiten filtern">Bitte warten</p>;'), ["Zielseiten filtern", "Bitte warten"]);
  for (const t of ["Speichern", "Abbrechen", "Sprachmodell", "Nachtschicht", "Gerät", "Auf dem Server", "Verbindung"]) assert.equal(texts(JSON.stringify(t)).length, 1, t);
});

test("Englisch, Code, Kommentare, reguläre Ausdrücke und Suchwörter zählen nicht", () => {
  assert.deepEqual(texts(`
    // Bitte warten
    const re = /termin|einladung/i; /* Datei fehlt */
    const a = ["An unsent recording was recovered.", "Plan details", "in-progress", "Des Moines", "Tag", "It was a hung server", "team-an-das"];
    const b = { keywords: "aufgabe todo" };`, "a.ts"), []);
});

test("prüft auch die Texte der Tauri-Hüllen", () => {
  assert.deepEqual(findGermanNative('// "Fenster fehlt"\n.title("Idee festhalten") // "nicht"\nlet u = "https://a.b"; f("Nicht da");', "a.rs"),
    [{ line: 2, text: "Idee festhalten" }, { line: 3, text: "Nicht da" }]);
  assert.deepEqual(findGermanNative("<!-- <string>nicht hier</string> -->\n<string>Based nimmt Ideen auf.</string>", "Info.plist"), [{ line: 2, text: "Based nimmt Ideen auf." }]);
});

test("Ausnahmen gelten für den genauen Text; veraltete fallen auf", () => {
  const allowed = { "a.ts": { reason: "x", texts: ["heute", "gestern"] } };
  const { errors, stale } = compare([{ file: "a.ts", line: 1, text: "heute" }, { file: "a.ts", line: 2, text: "Datei fehlt" }], allowed);
  assert.deepEqual(errors.map((e) => e.text), ["Datei fehlt"]);
  assert.deepEqual(stale, ["a.ts: gestern"]);
});

test("jede Ausnahme nennt einen Grund", () => {
  for (const [file, a] of Object.entries(allowlist())) assert.ok(a.reason, file);
});
