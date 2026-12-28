// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Antwort in Stücken für SwiftUI (mobile/nativeScreens.ts): Absätze, Listen, Überschriften, Code und Tabellen.
// Fett, kursiv und Links innerhalb einer Zeile bleiben Markdown, das liest iOS selbst.
import { ASSET_URL_PREFIX } from "@based/editor";
import { imageSource } from "../chat/answerText.js";
import type { NativeBlock } from "../mobile/nativeScreens.js";

const ITEM = /^(\s*)(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/;
const RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const cellsOf = (line: string) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
/** Ein Bild, auch eines, das selbst ein Link ist. Was in Code steht, bleibt Code. */
const IMAGE = /(`+)(?!`)[^]*?[^`]\1(?!`)|\[!\[([^\]]*)\]\(\s*<?((?:[^\s()<>]|\([^\s()]*\))+)>?[^)]*\)\]\(((?:[^()]|\([^()]*\))*)\)|!\[([^\]]*)\]\(\s*<?((?:[^\s()<>]|\([^\s()]*\))+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;
/** Nackte Adressen werden Links; in einer Überschrift oder Tabelle steht ein Bild als Name. Was in Code steht, bleibt, wie es ist. */
const inline = (s: string) => s.replace(/(`+)(?!`)[^]*?[^`]\1(?!`)|!\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)|(?<![\w/(<[])(based:\/\/[a-z][a-z0-9-]*\/[^\s)<>"'\]]*[^\s)<>"'\].,;:!?])/g, (all: string, code?: string, alt?: string, link?: string) => (code ? all : link ? `[${link}](${link})` : alt ?? ""));

export function answerBlocks(markdown: string): NativeBlock[] {
  const out: NativeBlock[] = [], lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let open: { kind: "text" | "quote"; lines: string[] } | undefined;
  /** Bilder stehen für sich, der Text davor und dahinter bleibt, was er ist. Ohne Text bleibt nur das Bild. */
  const say = (text: string, make: (text: string) => NativeBlock, /** Vor dem ersten Bild. */ lead?: () => void) => {
    let from = 0;
    const words = (to: number) => { const t = text.slice(from, to).trim(); if (t) out.push(make(inline(t))); };
    for (const m of text.matchAll(IMAGE)) {
      const src = m[3] ?? m[6], alt = (m[2] ?? m[5] ?? "").trim(), target = m[4]?.trim(), source = src && imageSource(src, ASSET_URL_PREFIX);
      if (!source || source.kind === "other") continue;
      words(m.index);
      from = m.index + m[0].length;
      lead?.();
      // Eine fremde Adresse lädt erst, wenn man es will: Schon das Laden sagt ihr, dass jemand die Antwort liest.
      out.push({ kind: "image", src: source.src, text: alt, ...(source.kind === "remote" ? { host: source.host } : {}) });
      // Führt das Bild selbst irgendwohin, steht das Ziel als Link darunter: Ein Tipp auf das Bild lädt es nur.
      if (target && target !== src) out.push({ kind: "text", text: `[${alt || "Open link"}](${target})` });
    }
    words(text.length);
  };
  const flush = () => { const { kind, lines: said } = open ?? {}; open = undefined; if (kind) say(said!.join("\n"), (text) => ({ kind, text })); };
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
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line), item = ITEM.exec(line), last = out.at(-1);
    if (heading) { flush(); out.push({ kind: "heading", text: inline(heading[2]!), level: heading[1]!.length }); continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); continue; }
    if (item) {
      flush();
      const box = /^\[([ xX])\]\s+(.*)$/.exec(item[4]!);
      const mark = box ? (box[1] === " " ? "☐" : "☑") : item[3] ? item[3] + "." : "•", depth = Math.min(3, Math.floor(item[1]!.replace(/\t/g, "    ").length / 2));
      // Steht ein Bild mitten im Punkt, geht er danach weiter: kein zweites Zeichen davor.
      let rest = false;
      say(box ? box[2]! : item[4]!, (text) => { const made: NativeBlock = { kind: "item", mark, depth, text, ...(rest ? { rest: true as const } : {}) }; rest = true; return made; },
        // Beginnt der Punkt mit einem Bild, stehen Häkchen und Nummer trotzdem da. Der Strich steht erst vor den Wörtern danach.
        () => { if (!rest && mark !== "•") { out.push({ kind: "item", mark, depth, text: "" }); rest = true; } });
      continue;
    }
    if (line.includes("|") && lines[i + 1]?.includes("|") && RULE.test(lines[i + 1]!)) {
      flush();
      out.push({ kind: "row", cells: cellsOf(line).map(inline), head: true });
      for (i++; lines[i + 1]?.includes("|"); i++) out.push({ kind: "row", cells: cellsOf(lines[i + 1]!).map(inline) });
      continue;
    }
    if (/^\s{0,3}>/.test(line)) { add("quote", line.replace(/^\s{0,3}>\s?/, "")); continue; }
    // Eingerückt unter einem Punkt geht der Punkt weiter.
    if (!open && last?.kind === "item" && /^\s{2,}/.test(line) && lines[i - 1]?.trim()) {
      const { mark, depth } = last;
      if ([...line.matchAll(IMAGE)].some((m) => m[3] ?? m[6])) say(line.trim(), (text) => ({ kind: "item", mark, depth, text, rest: true }));
      else last.text += "\n" + inline(line.trim());
      continue;
    }
    add("text", line);
  }
  flush();
  return out;
}
