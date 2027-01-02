#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Sprach-Wächter: Die Oberfläche von Based ist Englisch (US). Prüft Zeichenketten, Template-Teile und JSX-Text im
// TS-Stack sowie Texte der Tauri-Hüllen (Rust, Info.plist) auf deutsche Wörter; Kommentare, reguläre Ausdrücke und
// Testdateien zählen nicht.
//   node ci/language-guard.mjs          prüfen (rot bei jedem deutschen Text, der nicht in der Ausnahmeliste steht)
//   node ci/language-guard.mjs --list   alle Funde ausgeben, auch die erlaubten
// Bewusst deutsche Texte (Suchwörter, Erkennung deutscher Eingaben, alte gespeicherte Werte) stehen mit Grund in
// ci/language-allowlist.json: je Datei die genauen Texte. Suchwörter in einem Feld `keywords` sind immer erlaubt.
// Ein Eintrag ohne Fund ist ebenfalls rot, damit die Liste nicht veraltet. Läuft in `pnpm lint`, also auch in der CI.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const LIST = join(ROOT, "ci/language-allowlist.json");
const NATIVE = ["apps/desktop/src-tauri", "apps/mobile/src-tauri"];
const SCOPES = ["apps/web/src", "apps/server/src", "apps/cli/src", "apps/clipper/src", "apps/desktop/sidecar", "apps/desktop/portable",
  "packages/brain/src", "packages/core/src", "packages/database-ui/src", "packages/design-tokens/src",
  "packages/editor/src", "packages/sync/src", "packages/ui/src"];

// Nur Wörter, die im Englischen und im Code nicht vorkommen (also nicht: die, war, tag, text, server, in, an, am).
const WORDS = new Set(`
abbrechen aber abgebrochen abgelaufen abgelehnt ablage ablehnen abmelden abo aktive aktivieren aktiviert aktuell
alle allen alles als anderes anhang anlegen anmelden ansicht antwort antworten antwortet anzeigen auf aufgabe
aufgaben aufnahme aufnehmen auftrag aus ausgeschaltet auswahl automatisch beantworten bearbeiten bearbeitet beenden
beendet beim belegt benutzer bereit bereits besprechung bestehende bild bilder bitte bleiben bleibt brauchen
braucht dann dass datei dateien daten datenbank datum deaktiviert dein deine deinem deinen deiner denn dich diese
diesem diesen dieser dieses doch dort drucken durch eigene eigenen ein eine einem einen einer eines eingang
einladung eintrag empfangen entfernen entfernt entwurf erinnerung erlauben erlaubt erledigt erneut erreichbar erst
erstellen erstellt fehlen fehler fehlgeschlagen fehlt fertig fertige festhalten filtern fortsetzen fragen freigabe
freigeben ganz geben gefunden geladen gelesen genehmigen gesendet gespeichert gesperrt gestartet gestern gestoppt
gibt haben heute hier ich idee ideen ihre inhalt installieren jahr jede jeden jeder jedes jetzt kalender kann
kannst kein keine keinem keinen keiner kennwort klein konnte konto kopieren kopiert kunde kunden laden lange leer
lesen mehr mein meine mikrofon mit modell monat morgen muss nach nachricht nachrichten neu neue neuen neuer neues
nicht nichts noch notiz notizen nur oben oder offen ohne ordner passwort pausiert pfad regel regeln schreiben sein
seine seit seite seiten senden setzen sich sie sind sitzung soll sonst speicher speichern sprache sprachmodell
schicht starten stoppen suche suchen tabelle tage teilen termin termine titel umbenennen unbekannt und uns unten unter
verbinde verbinden verbunden verschieben versuche versuchen vom von vor vorhanden vorlage vorschau vorschlag warte
wartet wegen weil weiter weitere wenn werden wie wieder wiederholen wird woche wurde wurden zeit zeiten ziel zu
zuerst zugriff zuletzt zum zur zustimmen zwei zwischen
`.trim().split(/\s+/));
// Einzeln mehrdeutig (Sprachkürzel, Namen, Abkürzungen): zählen erst zu zweit.
const WEAK = new Set("am auch bei bis das dem den der des die du es frage hat ihr im ist lauf ob stelle um wir".split(" "));
// Längere Wörter in Zusammensetzungen („Zielseiten“, „Sprachmodell“): als Endung ab fünf Buchstaben.
const STEMS = [...WORDS].filter((w) => w.length >= 5);
const SUFFIX = /[a-z]{3,}(?:ungen|ung|keit|heit|schaft|ieren|iert)$/;
const SUFFIX_OK = new Set(["samsung", "young", "strung", "sprung", "unsung", "flung", "stung", "swung", "clung", "slung", "overhung", "fahrenheit"]);
const strong = (w) => WORDS.has(w) || (SUFFIX.test(w) && !SUFFIX_OK.has(w)) || (w.length > 8 && STEMS.some((s) => w.endsWith(s)));

/** Klingt der Text deutsch? */
export function isGerman(text) {
  if (text.length < 3) return false; // einzelne Zeichen in Entity- und Umschrift-Tabellen
  if (/[äöüÄÖÜß„]/.test(text)) return true;
  // camelCase, snake_case, Pfade, Kennungen und Adressen sind keine Sätze.
  const words = text.replace(/\$\{\}|https?:\/\/\S+/g, " ").match(/(?<![\w.\-/:$@#])[A-Za-z]+(?![\w\-/:@]|\.\w)/g) ?? [];
  const weak = new Set();
  for (const raw of words) {
    if (raw.length > 1 && raw === raw.toUpperCase()) continue;
    const w = raw.toLowerCase();
    if (strong(w) || (WEAK.has(w) && weak.add(w).size > 1)) return true;
  }
  return false;
}

/** Alle deutschen Texte einer Quelldatei: [{ line, text }]. Template-Ausdrücke erscheinen als ${}. */
export function findGerman(src, file = "x.tsx") {
  const kind = /\.tsx$/.test(file) ? ts.ScriptKind.TSX : /\.(mjs|js)$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, kind);
  const out = [];
  const check = (node, raw) => {
    const text = raw.replace(/\s+/g, " ").trim();
    if (text !== "" && isGerman(text)) out.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, text });
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isPropertyAssignment(node) && node.name.getText(sf) === "keywords") return;
    if (ts.isTemplateExpression(node)) {
      check(node, node.head.text + node.templateSpans.map((s) => "${}" + s.literal.text).join(""));
      node.templateSpans.forEach((s) => visit(s.expression));
      return;
    }
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) check(node, node.text);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Rust-Zeichenketten und <string> in Info.plist; Kommentare fallen vorher weg (Zeilennummern bleiben). */
export function findGermanNative(src, file) {
  const blank = (s) => s.replace(/[^\n]/g, " ");
  const [clean, pattern] = file.endsWith(".plist")
    ? [src.replace(/<!--[\s\S]*?-->/g, blank), /<string>([^<]*)<\/string>/g]
    : [src.replace(/"(?:\\[\s\S]|[^"\\])*"|\/\/[^\n]*/g, (m) => (m.startsWith("//") ? "" : m)), /"((?:\\[\s\S]|[^"\\])*)"/g];
  return [...clean.matchAll(pattern)].map((m) => ({ line: clean.slice(0, m.index).split("\n").length, text: m[1].replace(/\s+/g, " ").trim() }))
    .filter((h) => isGerman(h.text));
}

function walk(dir, want, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name === "target" || name === "gen") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, want, out);
    else if (want.test(name) && !/\.(test|spec)\.|\.d\.ts$/.test(name)) out.push(p);
  }
  return out;
}

export function scan(root = ROOT) {
  const all = (scopes, want, find) => scopes.flatMap((scope) => walk(join(root, scope), want)).sort().flatMap((abs) => {
    const file = relative(root, abs).split(sep).join("/");
    return find(readFileSync(abs, "utf8"), file).map((hit) => ({ file, ...hit }));
  });
  return [...all(SCOPES, /\.(tsx?|mjs|js)$/, findGerman), ...all(NATIVE, /\.(rs|plist)$/, findGermanNative)];
}

/** allowed: { datei: { reason, texts } } → Verstöße und überflüssige Einträge. */
export function compare(hits, allowed) {
  const errors = hits.filter((h) => !allowed[h.file]?.texts.includes(h.text));
  const found = new Set(hits.map((h) => `${h.file}: ${h.text}`));
  const stale = Object.entries(allowed).flatMap(([file, a]) => a.texts.map((t) => `${file}: ${t}`)).filter((e) => !found.has(e));
  return { errors, stale };
}

export const allowlist = () => JSON.parse(readFileSync(LIST, "utf8")).files;

if (import.meta.url === `file://${process.argv[1]}`) {
  const hits = scan();
  if (process.argv.includes("--list")) {
    for (const h of hits) console.log(`${h.file}:${h.line}\t${h.text}`);
    process.exit(0);
  }
  const { errors, stale } = compare(hits, allowlist());
  if (errors.length) console.error("language-guard: deutscher Text in der Oberfläche (Based spricht Englisch, US):\n  " + errors.map((h) => `${h.file}:${h.line} „${h.text.slice(0, 160)}“`).join("\n  ") + "\nÜbersetzen; nur bewusst deutsche Daten mit Grund in ci/language-allowlist.json eintragen.");
  if (stale.length) console.error("language-guard: Ausnahmen ohne Fund, aus ci/language-allowlist.json entfernen:\n  " + stale.join("\n  "));
  if (errors.length || stale.length) process.exit(1);
  console.log(`language-guard OK (${hits.length} erlaubte Stellen)`);
}
