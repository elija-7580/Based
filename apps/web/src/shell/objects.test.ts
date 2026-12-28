// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { internalLinks } from "../chat/ChatMessages.js";
import { linkOf, objectAt, objectFromLink, objectMenu, objectOfRoute, readObjectAttr, registerObjectActions, registerObjectLead, routeOfObject } from "./objects.js";
import { routeToHash } from "./router.js";

describe("object links", () => {
  it("opens what it copies, for every kind with a page", () => {
    for (const ref of [{ type: "request", id: "req-a" }, { type: "page", id: "p1" }, { type: "person", id: "c1" }, { type: "call", id: "k1" }, { type: "mail", id: "<m@x>" }, { type: "file", id: "f1" }, { type: "run", id: "r1" }, { type: "project", id: "j1" }, { type: "plan", id: "n1" }]) {
      const back = objectFromLink(linkOf(ref));
      expect(back).toEqual(ref);
      expect(routeOfObject(back!)).toBeDefined();
    }
  });
  it("reads the old window address of the Mac app and web addresses", () => {
    expect(objectFromLink("tauri://localhost/#page-abc")).toEqual({ type: "page", id: "abc" });
    expect(objectFromLink("https://host.ts.net:8448/#customer-c9", "https://host.ts.net:8447")).toEqual({ type: "person", id: "c9" });
    expect(objectFromLink("https://example.com/about")).toBeUndefined();
    // C16-2: „#…“ auf einer fremden Seite ist kein Ding in Based.
    expect(objectFromLink("https://example.com/docs#project-setup", "https://host.ts.net:8447")).toBeUndefined();
    expect(objectFromLink("https://example.com/#company-overview")).toBeUndefined();
    expect(objectFromLink("two words")).toBeUndefined();
  });
  it("round-trips routes", () => {
    for (const r of [{ name: "page", id: "a" }, { name: "call", id: "b" }, { name: "mail", thread: "t" }] as const) {
      expect(routeToHash(routeOfObject(objectOfRoute(r)!)!)).toBe(routeToHash(r));
    }
  });
  it("keeps colons in ids", () => {
    expect(readObjectAttr("mail:<a:b@c>")).toEqual({ type: "mail", id: "<a:b@c>" });
    expect(readObjectAttr("nocolon")).toBeUndefined();
  });
  it("turns based links in chat answers into app jumps", () => {
    expect(internalLinks("[Anna](based://person/c1) and [Doc](based://page/p1)")).toBe("[Anna](#customer-c1) and [Doc](#page-p1)");
  });
});

describe("object menu", () => {
  const ctx = { open: () => undefined, copy: () => undefined };
  it("puts open first, own actions and copy link next, destructive last", () => {
    const off = registerObjectActions("mail", () => [{ label: "Delete", destructive: true, run: () => undefined }, { label: "Archive", run: () => undefined }]);
    const el = document.createElement("div");
    const labels = objectMenu({ type: "mail", id: "t" }, el, ctx).map((e) => ("separator" in e ? "|" : e.label));
    expect(labels).toEqual(["Open", "|", "Archive", "Copy link", "|", "Delete"]);
    off();
  });
  it("puts the groups of the area right after open, until they are taken away", () => {
    const entry = (label: string) => ({ label, run: () => undefined });
    const off = registerObjectLead("mail", () => [[entry("Reply"), entry("Forward")], [entry("Archive")]]);
    const labels = () => objectMenu({ type: "mail", id: "t" }, document.createElement("div"), ctx).map((e) => ("separator" in e ? "|" : e.label));
    expect(labels()).toEqual(["Open", "|", "Reply", "Forward", "|", "Archive", "|", "Copy link"]);
    off();
    expect(labels()).toEqual(["Open", "|", "Copy link"]);
  });
  it("offers tabs and split for pages only", () => {
    const labels = objectMenu({ type: "page", id: "p" }, document.createElement("div"), ctx).map((e) => ("separator" in e ? "|" : e.label));
    expect(labels).toEqual(["Open", "Open in new tab", "Open in split view", "|", "Copy link"]);
  });
  it("finds the row under the pointer, and an app link inside a row wins", () => {
    document.body.innerHTML = `<div data-object="page:p1"><span id="t">x</span><a id="l" href="#customer-c1">Anna</a></div>`;
    expect(objectAt(document.getElementById("t"))?.ref).toEqual({ type: "page", id: "p1" });
    expect(objectAt(document.getElementById("l"))?.ref).toEqual({ type: "person", id: "c1" });
  });
});

describe("Review 3: gemeinsame Befehle in eigenen Menüs", () => {
  it("sharedObjectActions liefert die angemeldeten Befehle und Copy link, ohne Open und ohne Löschen", async () => {
    const { registerObjectActions, setObjectContext, sharedObjectActions } = await import("./objects.js");
    const copied: string[] = [];
    setObjectContext({ open: () => undefined, copy: (t) => { copied.push(t); } });
    const off = registerObjectActions("file", () => [{ label: "Connected…", run: () => undefined }, { label: "Delete", destructive: true, run: () => undefined }]);
    const el = {} as HTMLElement;
    const labels = sharedObjectActions({ type: "file", id: "f1" }, el).map((a) => a.label);
    expect(labels).toEqual(["Connected…", "Copy link"]);
    sharedObjectActions({ type: "file", id: "f1" }, el).at(-1)!.run();
    expect(copied[0]).toContain("f1");
    off();
    setObjectContext(undefined);
    expect(sharedObjectActions({ type: "file", id: "f1" }, el)).toEqual([]);
  });
});
