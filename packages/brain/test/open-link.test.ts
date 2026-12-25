// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MemoryPersistence, WorkspaceStore, createPage, makeBlock } from "@based/core";
import { describe, expect, it, vi } from "vitest";
import { createContact } from "../src/crm/index.js";
import { WorkspaceTools } from "../src/tools.js";

// Objekt-Vertrag, Etappe 3: ein Werkzeug liest jede based://-Adresse mit dem Werkzeug ihrer Art.
describe("open_link", () => {
  const fresh = () => new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });

  it("reads a person and lists the pages that mention her", async () => {
    const store = fresh();
    const lena = createContact(store, { name: "Lena Haddad", email: "lena@example.com" }).id;
    const prep = createPage(store, { title: "Meeting prep" });
    store.transact("mention", (tx) => tx.put({ kind: "block", data: makeBlock({ id: "m1", type: "text", parent: "b:" + prep, sk: "a0", text: [{ t: "Ask " }, { t: "Lena Haddad", mention: { link: { _0: `based://person/${lena}` } } }] as never }, store.now()) }));
    const tools = new WorkspaceTools(store);
    const r = await tools.call("open_link", { link: `based://person/${lena}` });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("Lena Haddad");
    expect(r.text).toMatch(/Mentioned in:\n.*Meeting prep/);
    expect(tools.compact.some((d) => d.spec.name === "open_link")).toBe(true);
  });

  it("points to the right tool for things outside the workspace and refuses non-links", async () => {
    const tools = new WorkspaceTools(fresh());
    expect((await tools.call("open_link", { link: "based://mail/%3Cm1%3E" })).text).toBe('This is a mail. Read it with mail_read {"id": "<m1>"}.');
    expect((await tools.call("open_link", { link: "https://example.com" })).isError).toBe(true);
  });

  it("backlinks search the workspace once, then follow every change", async () => {
    const store = fresh();
    const lena = createContact(store, { name: "Lena Haddad", email: "lena@example.com" }).id;
    const prep = createPage(store, { title: "Meeting prep" }), later = createPage(store, { title: "Follow-up" });
    const mention = (id: string, page: string) => store.transact("mention", (tx) => tx.put({ kind: "block", data: makeBlock({ id, type: "text", parent: "b:" + page, sk: "a0", text: [{ t: "Lena", mention: { link: { _0: `based://person/${lena}` } } }] as never }, store.now()) }));
    mention("m1", prep);
    const tools = new WorkspaceTools(store);
    const read = async () => {
      const out = [(await tools.call("open_link", { link: `based://person/${lena}` })).text, (await tools.call("person_context", { person: lena })).text, (await tools.call("backlinks", { id: lena })).text];
      return ["Meeting prep", "Follow-up"].map((t) => out.map((x) => x.includes(t)));
    };
    expect(await read()).toEqual([[true, true, true], [false, false, false]]);
    const scan = vi.spyOn(store, "scanBlocks"), skeleton = vi.spyOn(store, "skeletonBlocks");
    const linkScans = () => scan.mock.calls.filter(([hints]) => hints.includes("based:")).length;
    mention("m2", later);
    expect(await read()).toEqual([[true, true, true], [true, true, true]]);
    store.transact("remove", (tx) => tx.remove("block:m1"));
    expect(await read()).toEqual([[false, false, false], [true, true, true]]);
    expect(linkScans()).toBe(0);
    expect(skeleton).not.toHaveBeenCalled();
  });
});
