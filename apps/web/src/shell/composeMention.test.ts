// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "vitest";
import { startsMention, insertMention, readMentions, commentBody, commentText } from "./composeMention.js";

test("mention at a word boundary only for direct typing", () => {
  const event = { inputType: "insertText", data: "@", isComposing: false };
  expect(startsMention("ü @!", 3, event)).toBe(true);
  expect(startsMention("name@", 5, event)).toBe(false);
  expect(startsMention("@", 1, { ...event, isComposing: true })).toBe(false);
  expect(startsMention("@", 1, { ...event, inputType: "insertFromPaste" })).toBe(false);
});
test("mention escapes the label, replaces the selection and keeps the suffix", () => {
  const x = insertMention("hi @!", [3, 4], { type: "person", id: "x", title: "ü](" });
  expect(x.text).toBe("hi [ü\\](](based://person/x)!");
  expect(x.cursor).toBe(x.text.length - 1);
});

test("only recognized internal link syntax with escaped titles and opaque IDs", () => {
  for (const type of ["page", "task", "person", "file", "call", "mail"]) {
    const ref = { type, id: "23(45)/67" };
    const title = "Trip [Plan] \\ May";
    const { text, cursor } = insertMention("a @!", [2, 3], { ...ref, title });
    expect([...readMentions(text)]).toEqual([{ ref, label: title, start: 2, end: cursor }]);
  }
  expect([...readMentions("[Pair](based://pair/token) [Name](https://example.com) [bad](based://page/%ff)")]).toEqual([]);
});

test("a copied label cannot trigger an agent but an explicit request still can", () => {
  const text = "@Main agent [@Review & &#64;](based://page/1) and [@Main agent](based://file/2)";
  expect(commentBody(text)).toBe("@Main agent [&#64;Review &amp; &amp;#64;](based://page/1) and [&#64;Main agent](based://file/2)");
  expect(commentBody("[Late @Main agent](based://page/1")).toBe("[Late &#64;Main agent](based://page/1");
  expect(commentBody("[A](based://page/a&b)")).toBe("[A](based://page/a&b)");
  expect([...readMentions(text)][0]?.label).toBe("@Review & &#64;");
});

test("a damaged scheme does not turn a label into an assignment", () => {
  const damaged = "A &#64; [Late @Main agent & &#64;](based:/page/1";
  expect(commentBody(damaged)).not.toContain("@Main");
  expect(commentText(commentBody(damaged))).toBe(damaged);
});
