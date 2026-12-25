// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { parseMarkdown } from "@based/core";

const LINE_MAX = 200;
/** Trennzeile einer Tabelle (`| --- | :--: |`). */
const TABLE_RULE = /^[\s|:-]*-[\s|:-]*$/;

/**
 * Ein Ergebnis in einer Zeile, für Listen (Home, „Finished“, Runs, Routinen). Agenten schreiben Markdown; als Text gezeigt
 * standen dort Rauten, Sternchen und nackte based://-Adressen (Elija 24.12.2026: „das ist nicht mal Markdown formatiert“).
 * Genommen wird der erste Satz-Absatz; eine Überschrift nur, wenn sonst nichts da steht. Endet er mit einem Doppelpunkt,
 * folgen die Punkte der Liste. Ganz und formatiert steht das Ergebnis auf der Seite des Laufs.
 */
export function resultLine(text: string | undefined, max = LINE_MAX): string {
  if (!text?.trim()) return "";
  // Eine nackte Adresse sagt niemandem etwas; steht sie in einem Link, bleibt dessen Text.
  const named = text.replace(/(\]\()?`?based:\/\/([a-z]+)\/[A-Za-z0-9-]+`?/g, (all, inLink: string | undefined, kind: string) => (inLink ? all : `linked ${kind}`));
  const lines: { text: string; heading: boolean; item: boolean }[] = [];
  let code = "";
  for (const b of parseMarkdown(named)) {
    if (b.type === "blank" || b.type === "hr") continue;
    if (b.type === "code") { code ||= b.text.trim(); continue; }
    let line = b.runs.map((r) => r.text).join("");
    if (b.type === "p" && line.trimStart().startsWith("|")) {
      if (TABLE_RULE.test(line)) continue;
      line = line.split("|").map((c) => c.trim()).filter(Boolean).join(" · ");
    }
    // Reste am Schnitt: am Lauf steht das Ergebnis gekürzt, Auszeichnungen können offen bleiben.
    line = line.replace(/!?\[([^\]]*)\]\([^)]*$/, "$1").replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
    if (line) lines.push({ text: line, heading: b.type === "h", item: b.type === "li" });
  }
  const at = lines.findIndex((l) => !l.heading);
  let out = (at >= 0 ? lines[at]!.text : code || lines[0]?.text) ?? "";
  if (at >= 0 && out.endsWith(":")) {
    const items: string[] = [];
    for (const l of lines.slice(at + 1)) { if (!l.item) break; items.push(l.text.replace(/[.;,]$/, "")); }
    if (items.length) out += " " + items.join(", ");
  }
  if (out.length <= max) return out;
  const cut = out.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return cut.slice(0, space > max / 2 ? space : undefined).trimEnd() + "…";
}
