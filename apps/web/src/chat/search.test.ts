// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { searchChats } from "./search.js";
import { objectOfRoute, routeOfObject } from "../shell/objects.js";
import { routeFromHash, routeToHash } from "../shell/router.js";

it("matches literal punctuation, older turns and named chats, with round-trip message links", () => {
  const chats = ["Old", "Ü @ [📝]"].map(title => ({ id: title + "/%", title, events: 3, createdAt: 0, updatedAt: 0, usage: { inputTokens: 0, outputTokens: 0, costUSD: 0, estimated: false } }));
  const hits = searchChats(chats, () => [
    { type: "userMessage", text: "ü @ [📝]" }, { type: "text", text: "Ü @ [📝]" }, { type: "userMessage", text: "later" },
  ], "Ü @ [📝]");
  expect(hits).toHaveLength(5);
  expect(hits[0]?.message).toBe("u1");
  const ref = { type: "chat", id: chats[0]!.id, block: hits[1]!.message! };
  expect(objectOfRoute(routeFromHash(routeToHash(routeOfObject(ref)!)))).toEqual(ref);
  expect(searchChats(chats, () => [], "ü", true)).toHaveLength(1);
});
