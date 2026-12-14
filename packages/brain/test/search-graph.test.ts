// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agent-Parität S17/S18: `related { depth }` (Graph um eine Seite) und `search` ohne Suchwort (Library: sortieren,
// Dubletten). Die Library- und Graph-Ansicht kann der Mensch, die KI jetzt auch.
import { describe, expect, it } from "vitest";
import { WorkspaceTools } from "../src/index.js";
import { memoryStore } from "./helpers.js";

function setup() {
  const store = memoryStore();
  const tools = new WorkspaceTools(store);
  const ok = (name: string, input: Record<string, unknown> = {}) => {
    const r = tools.callSync(name, input as never);
    expect(r.isError, r.text).toBe(false);
    return r.text;
  };
  const idIn = (text: string) => /\(id: ([^)]+)\)/.exec(text)![1]!;
  return { store, ok, idIn };
}

describe("related mit Tiefe", () => {
  it("findet Seiten zwei Schritte weiter, mit „via“", () => {
    const { ok, idIn } = setup();
    const a = idIn(ok("create_page", { title: "Project" }));
    const b = idIn(ok("create_page", { title: "Research", parent: a }));
    idIn(ok("create_page", { title: "Interview notes", parent: b }));
    const one = ok("related", { id: a });
    expect(one).toContain("Research");
    expect(one).not.toContain("Interview notes");
    const two = ok("related", { id: a, depth: 2 });
    expect(two).toMatch(/2 steps away:\n.*Interview notes.* — via “Research”/);
  });
});

describe("search ohne Suchwort", () => {
  it("listet nach Titel sortiert und findet Dubletten", () => {
    const { ok } = setup();
    for (const t of ["Beta", "Alpha", "Meeting", "Meeting"]) ok("create_page", { title: t });
    const byTitle = ok("search", { sort: "title", kind: "page" }).split("\n").map((l) => /Alpha|Beta|Meeting/.exec(l)?.[0]).filter(Boolean);
    expect(byTitle.slice(0, 2)).toEqual(["Alpha", "Beta"]);
    const dups = ok("search", { duplicates: true });
    expect(dups).toMatch(/^“Meeting” \(2×\):/);
    expect(dups).not.toContain("Alpha");
  });
});
