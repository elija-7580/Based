// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "vitest";
import { startsMention, insertMention, readMentions, commentBody, commentText, editShownMentions, shownMentions } from "./composeMention.js";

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

const anna = "[Anna](based://person/a)", plan = "[Weekend \\[plan\\]](based://page/p)";

test("the field shows a mention as @title and keeps the link while typing around it", () => {
  const text = "Ask " + anna + " about " + plan;
  expect(shownMentions(text)).toBe("Ask @Anna about @Weekend [plan]");
  expect(editShownMentions(text, "Ask @Anna about @Weekend [plan]!")).toEqual({ text: text + "!", cursor: 32 });
  expect(editShownMentions(text, "Ask @Anna now about @Weekend [plan]").text).toBe("Ask " + anna + " now about " + plan);
  expect(editShownMentions(anna, "@@Anna")).toEqual({ text: "@" + anna, cursor: 1 });
  expect(editShownMentions("@" + anna, "@Anna").text).toBe(anna);
  expect(editShownMentions(anna + anna, "@Anna@@Anna").text).toBe(anna + "@" + anna);
});

test("deleting in a mention removes all of it, writing into it makes it plain text", () => {
  expect(editShownMentions("Ask " + anna + " now", "Ask @Ann now")).toEqual({ text: "Ask  now", cursor: 4 });
  expect(editShownMentions("Ask " + anna + " now", "Aska now")).toEqual({ text: "Ask now", cursor: 3 });
  expect(editShownMentions(anna, "@AnXna")).toEqual({ text: "@AnXna", cursor: 4 });
  expect(editShownMentions(anna + " and " + plan, "").text).toBe("");
});

test("a picked or pasted reference becomes a mention, the cursor stands behind it", () => {
  expect(editShownMentions("Ask @an now", "Ask " + anna + " now")).toEqual({ text: "Ask " + anna + " now", cursor: 9 });
});

test("any other edit shows exactly what was typed", () => {
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const bits = ["a", "@", " ", "An", anna, plan, "[", "n"];
  for (let i = 0; i < 4000; i++) {
    const text = Array.from({ length: rnd(6) }, () => bits[rnd(bits.length)]).join("");
    const shown = shownMentions(text), at = rnd(shown.length + 1), end = Math.min(shown.length, at + rnd(4));
    const added = ["x", "@", "A", "", "nn"][rnd(5)]!;
    const value = shown.slice(0, at) + added + shown.slice(end);
    const next = editShownMentions(text, value);
    if (added === "x" || value.length >= shown.length) expect([text, shownMentions(next.text)]).toEqual([text, value]);
    else expect(shownMentions(next.text).length).toBeLessThanOrEqual(value.length);
    expect(next.cursor).toBeLessThanOrEqual(shownMentions(next.text).length);
  }
});
