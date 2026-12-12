// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { objectLink, pageIDOfLink, parseObjectLink } from "../src/index.js";

describe("objectLink", () => {
  it("round-trips every kind, with odd ids and a block", () => {
    for (const ref of [{ type: "page", id: "a1" }, { type: "task", id: "t/1 x" }, { type: "mail", id: "<abc@x.y>" }, { type: "page", id: "p", block: "b 2" }]) {
      expect(parseObjectLink(objectLink(ref))).toEqual(ref);
    }
  });
  it("keeps the old page link form", () => {
    expect(objectLink({ type: "page", id: "abc" })).toBe("based://page/abc");
    expect(parseObjectLink("based://block/xyz")).toEqual({ type: "page", id: "xyz" });
  });
  it("ignores resources and other text", () => {
    for (const s of ["based://pair?url=x", "based://docs/sharing", "https://x.y/#page-1", "based://page/", "hello"]) expect(parseObjectLink(s)).toBeUndefined();
  });
  it("rejects a bad type", () => {
    expect(() => objectLink({ type: "Bad Type", id: "x" })).toThrow();
  });
});

describe("pageIDOfLink", () => {
  it("reads based links and app addresses", () => {
    expect(pageIDOfLink("based://page/abc")).toBe("abc");
    expect(pageIDOfLink("tauri://localhost/#page-abc")).toBe("abc");
    expect(pageIDOfLink("https://mac.tail.ts.net:8448/#page-abc/blk")).toBe("abc");
    expect(pageIDOfLink("based://task/abc")).toBeUndefined();
    expect(pageIDOfLink("https://example.com/page-abc")).toBeUndefined();
  });
});

describe("backlinks to things (Etappe 3)", () => {
  it("a mention of based://<kind>/<id> counts as a link to that thing", async () => {
    const { mentionedPages } = await import("../src/store/links.js");
    const found = mentionedPages([
      { t: "Lena", mention: { link: { _0: "based://person/c1" } } },
      { t: "x", m: { link: "based://call/k%2F1" } },
      { t: "p", m: { link: "based://page/A" } },
      { t: "w", m: { link: "https://example.com" } },
    ] as never);
    expect([...found].sort()).toEqual(["A", "c1", "k/1"]);
  });
});
