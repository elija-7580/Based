// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { parseObjectLink, type ObjectLinkRef } from "@based/core";
import { splitFences } from "../chat/answerText.js";
import { routeOfObject } from "../shell/objects.js";
import type { Route } from "../shell/router.js";

export interface AnswerSource { key: string; title: string; type: string; route: Route }

/** Beispiele in Code sind keine Quellen. Ein offener Block endet mit seinem Text, die Frage danach zählt wieder. */
const prose = (text: string) => splitFences(text.replace(/\r\n?/g, "\n")).filter((p) => !p.code).map((p) => p.text).join("\n").replace(/(`+)(?!`)[^]*?[^`]\1(?!`)/g, "");
/** `[Titel](based://…)` oder die bloße Adresse, die im Blatt auch ein Link ist (answerBlocks.ts). */
const LINK = /(?<!!)\[([^\]]{1,300})\]\((based:\/\/[^\s)]+)\)|(?<![\w/(<[])(based:\/\/[a-z][a-z0-9-]*\/[^\s)<>"'\]]*[^\s)<>"'\].,;:!?])/g;

/** Ein Bild, das selbst ein Link ist: Sein Ziel steht im Blatt darunter und zählt wie jedes andere, mit dem Namen des Bilds. */
const PICTURED = /\[!\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)\](?=\()/g;

/** Worauf sich eine Antwort stützt: jedes Ding in Based, das sie oder die Frage nennt, einmal, in dieser Reihenfolge. `nameOf`: wie heißt, was nur mit seiner Adresse dasteht. */
export function answerSources(answer: string, question = "", nameOf: (ref: ObjectLinkRef) => string = (ref) => ref.type, most = 4): AnswerSource[] {
  const found = new Map<string, AnswerSource>();
  for (const [, title, named, bare] of `${prose(answer)}\n${prose(question)}`.replace(PICTURED, (_, alt: string) => `[${alt.trim() || " "}]`).matchAll(LINK)) {
    const ref = parseObjectLink((named ?? bare)!), route = ref && routeOfObject(ref);
    if (ref && route && !found.has(ref.type + ref.id)) found.set(ref.type + ref.id, { key: ref.type + ref.id, title: (title?.trim() || nameOf(ref)).replace(/\s+/g, " ").trim(), type: ref.type, route });
  }
  return [...found.values()].slice(0, most);
}
