// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { parseObjectLink } from "@based/core";
import { routeOfObject } from "../shell/objects.js";
import type { Route } from "../shell/router.js";

export interface AnswerSource { title: string; type: string; route: Route }

/** Worauf sich eine Antwort stützt: jedes Ding in Based, das sie oder die Frage nennt, einmal, in dieser Reihenfolge. */
export function answerSources(answer: string, question = "", most = 4): AnswerSource[] {
  const found = new Map<string, AnswerSource>();
  for (const [, title, link] of `${answer}\n${question}`.matchAll(/(?<!!)\[([^\]]+)\]\((based:\/\/[^\s)]+)\)/g)) {
    const ref = parseObjectLink(link!), route = ref && routeOfObject(ref);
    if (ref && route && !found.has(ref.type + ref.id)) found.set(ref.type + ref.id, { title: title!, type: ref.type, route });
  }
  return [...found.values()].slice(0, most);
}
