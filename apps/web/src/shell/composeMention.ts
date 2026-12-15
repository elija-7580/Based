// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { objectLink, type ObjectLinkRef } from "@based/core";

export function startsMention(text: string, cursor: number, event: Pick<InputEvent, "inputType" | "data" | "isComposing">) {
  return !event.isComposing && event.inputType === "insertText" && event.data === "@" && /(?:^|\s)@$/.test(text.slice(0, cursor));
}

export function insertMention(text: string, [start, end]: [number, number], ref: ObjectLinkRef & { title: string }) {
  const title = ref.title.replace(/[\r\n]+/g, " ").replace(/[\\[\]]/g, "\\$&");
  const prefix = text.slice(0, start) + "[" + title + "](" + objectLink(ref).replaceAll("(", "%28").replaceAll(")", "%29") + ")";
  return { text: prefix + text.slice(end), cursor: prefix.length };
}
