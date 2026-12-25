// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { parseObjectLink } from "@based/core";
import { routeOfObject } from "../shell/objects.js";
import type { Route } from "../shell/router.js";

export interface AnswerSource { key: string; title: string; type: string; route: Route }

/** Beispiele in Code sind keine Quellen. Ein offener Block endet mit seinem Text, die Frage danach zählt wieder. */
const prose = (text: string) => text.replace(/^ {0,3}(```|~~~)[^]*?(?:^ {0,3}\1|$(?![^]))/gm, "").replace(/(`+)[^`]+\1/g, "");

/** Worauf sich eine Antwort stützt: jedes Ding in Based, das sie oder die Frage nennt, einmal, in dieser Reihenfolge. */
export function answerSources(answer: string, question = "", most = 4): AnswerSource[] {
  const found = new Map<string, AnswerSource>();
  for (const [, title, link] of `${prose(answer)}\n${prose(question)}`.matchAll(/(?<!!)\[([^\]]{1,300})\]\((based:\/\/[^\s)]+)\)/g)) {
    const ref = parseObjectLink(link!), route = ref && routeOfObject(ref);
    if (ref && route && !found.has(ref.type + ref.id)) found.set(ref.type + ref.id, { key: ref.type + ref.id, title: title!.replace(/\s+/g, " ").trim(), type: ref.type, route });
  }
  return [...found.values()].slice(0, most);
}
