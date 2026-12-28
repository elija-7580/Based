// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Gedächtnis, Worker-Seite: Schreibproben, eigene Entscheidungen mit Undo und was eine Chat-Nachricht mitbekommt.
import { createPage, MemoryPersistence, WorkspaceStore } from "@based/core";
import { WorkspaceTools } from "@based/brain";
import { describe, expect, it } from "vitest";
import { BrainHost } from "./brain.js";

function setup() {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  const host = new BrainHost(store);
  store.observe((ch) => host.noteChange(ch));
  const tools = new WorkspaceTools(store);
  const page = (title: string, md: string) => {
    const id = createPage(store, { title });
    if (md) tools.callSync("append_markdown", { page_id: id, markdown: md });
    return id;
  };
  return { store, host, page };
}

describe("BrainHost: memory", () => {
  it("takes no writing samples from pages an agent wrote", () => {
    const t = setup();
    const ai = t.page("Report", "Written by an agent. ".repeat(20));
    t.store.transact("origin", (tx) => tx.update(ai, (b) => { b.origin = "ai"; }));
    expect(t.host.handle({ op: "styleSamples" })).toBe("");
  });

  it("a chat message carries what the user decided, and what else fits the question", () => {
    const t = setup();
    expect(t.host.handle({ op: "chatContext", query: "Which server?" })).toBe("");
    t.host.handle({ op: "saveOwn", title: "Server provider", kind: "Decision", body: "Servers run at Hetzner." });
    t.host.handle({ op: "saveMemory", title: "Anna", kind: "People", body: "Anna looks after the server backups." });
    t.host.handle({ op: "saveMemory", title: "Tea", kind: "Notes", body: "The office has green tea." });
    const context = t.host.handle({ op: "chatContext", query: "Which server should the backups use?" }) as string;
    expect(context).toContain("Servers run at Hetzner.");
    expect(context).toContain("Anna looks after");
    expect(context).not.toContain("green tea");
    expect(context.indexOf("Hetzner")).toBeLessThan(context.indexOf("Anna looks after"));
  });

  it("a new decision replaces the old one, and undo brings it back", () => {
    const t = setup();
    const old = t.host.handle({ op: "saveOwn", title: "Server provider", kind: "Decision", body: "Servers run at Hetzner." }) as { id: string };
    const now = t.host.handle({ op: "saveOwn", title: "Server provider", kind: "Decision", body: "Servers run at Infomaniak.", replaces: old.id }) as { id: string; replacedID?: string };
    expect(now.replacedID).toBe(old.id);
    const context = () => t.host.handle({ op: "chatContext", query: "server" }) as string;
    expect(context()).toContain("Infomaniak");
    expect(context()).not.toContain("Hetzner");
    t.host.handle({ op: "undoOwn", id: now.id, replacedID: old.id });
    expect(context()).toContain("Hetzner");
    expect(context()).not.toContain("Infomaniak");
  });

  it("collects writing samples and answers what a writing call should know", () => {
    const t = setup();
    t.page("Essay", "Ich schreibe kurz und direkt. ".repeat(20));
    expect(t.host.handle({ op: "styleSamples" })).toContain("Ich schreibe kurz und direkt.");
    expect(t.host.handle({ op: "personal", query: "anything" })).toBe("");
    t.host.handle({ op: "saveStyle", body: "- Short and direct." });
    expect(t.host.handle({ op: "personal", query: "anything" })).toContain("- Short and direct.");
  });
});
