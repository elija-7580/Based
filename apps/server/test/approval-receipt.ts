// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect } from "vitest";

/** Prüft den tatsächlichen Verlauf an der Anthropic-Schnittstelle vor der nächsten Modellantwort. */
export function expectReceipt(body: string, id: string, text: string) {
  type Block = { type: string; id?: string; tool_use_id?: string; content?: string };
  const { messages } = JSON.parse(body) as { messages: { content: string | Block[] }[] };
  const blocks = messages.flatMap(m => typeof m.content === "string" ? [] : m.content);
  expect(blocks.filter(b => b.type === "tool_use" && b.id === id)).toHaveLength(1);
  expect(blocks.filter(b => b.type === "tool_result" && b.tool_use_id === id).map(b => b.content)).toEqual([text]);
}
