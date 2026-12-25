// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Antwort in Stücken für SwiftUI (mobile/nativeScreens.ts): Absätze, Listen, Überschriften, Code und Tabellen.
// Fett, kursiv und Links innerhalb einer Zeile bleiben Markdown, das liest iOS selbst.
import type { NativeBlock } from "../mobile/nativeScreens.js";

const ITEM = /^(\s*)(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/;
const RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const cellsOf = (line: string) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
/** Nackte Adressen werden Links; Bilder zeigt das Telefon als Namen. */
const inline = (s: string) => s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(?<![\w/(<[])(based:\/\/[a-z][a-z0-9-]*\/[^\s)<>"'\]]*[^\s)<>"'\].,;:!?])/g, "[$1]($1)");

export function answerBlocks(markdown: string): NativeBlock[] {
  const out: NativeBlock[] = [], lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let open: { kind: "text" | "quote"; lines: string[] } | undefined;
  const flush = () => { if (open) out.push({ kind: open.kind, text: inline(open.lines.join("\n")) }); open = undefined; };
  const add = (kind: "text" | "quote", line: string) => { if (open?.kind !== kind) flush(); (open ??= { kind, lines: [] }).lines.push(line); };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!, fence = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      flush();
      const code: string[] = [];
      // Fehlt der schließende Zaun, gehört der Rest dazu.
      while (++i < lines.length && !(lines[i]!.trim().startsWith(fence) && !lines[i]!.trim().slice(fence.length).replaceAll(fence[0]!, ""))) code.push(lines[i]!);
      out.push({ kind: "code", text: code.join("\n") });
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*$/.exec(line), item = ITEM.exec(line), last = out.at(-1);
    if (heading) { flush(); out.push({ kind: "heading", text: inline(heading[2]!), level: heading[1]!.length }); continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); continue; }
    if (item) {
      flush();
      const box = /^\[([ xX])\]\s+(.*)$/.exec(item[4]!);
      out.push({ kind: "item", mark: box ? (box[1] === " " ? "☐" : "☑") : item[3] ? item[3] + "." : "•", depth: Math.min(3, Math.floor(item[1]!.replace(/\t/g, "    ").length / 2)), text: inline(box ? box[2]! : item[4]!) });
      continue;
    }
    if (line.includes("|") && RULE.test(lines[i + 1] ?? "") && lines[i + 1]!.includes("-")) {
      flush();
      out.push({ kind: "row", cells: cellsOf(line).map(inline), head: true });
      for (i++; lines[i + 1]?.includes("|"); i++) out.push({ kind: "row", cells: cellsOf(lines[i + 1]!).map(inline) });
      continue;
    }
    if (/^\s{0,3}>/.test(line)) { add("quote", line.replace(/^\s{0,3}>\s?/, "")); continue; }
    // Eingerückt unter einem Punkt geht der Punkt weiter.
    if (!open && last?.kind === "item" && /^\s{2,}/.test(line) && lines[i - 1]?.trim()) { last.text += "\n" + inline(line.trim()); continue; }
    add("text", line);
  }
  flush();
  return out;
}
