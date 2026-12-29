// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { parseXML, XML_LIMITS } from "../src/interop/xml-reader.js";
import { parseOPML } from "../src/interop/opml.js";

it("shares a declaration-free reader while preserving CDATA, quoted delimiters and Unicode", () => {
  const result = parseOPML('<opml><head><title><![CDATA[Öl & Meer]]></title></head><body><outline text="A > B"/></body></opml>');
  expect(result.title).toBe("Öl & Meer");
  expect(result.outlines[0]?.text).toBe("A > B");
  expect(Object.getPrototypeOf(parseXML('<p id="1"/>').children[0]!.attrs)).toBeNull();
  expect(() => parseOPML("<!DOCTYPE opml><opml/>")).toThrow(/unsupported XML/);
});

it("bounds the XML tree before recursive conversion", () => {
  const tree = (n: number) => "<p>".repeat(n) + "</p>".repeat(n);
  expect(() => parseXML(tree(XML_LIMITS.depth))).not.toThrow();
  expect(() => parseXML(tree(XML_LIMITS.depth + 1))).toThrow(/too deep/);
  expect(() => parseXML(" ".repeat(XML_LIMITS.characters + 1))).toThrow(/too large/);
});
