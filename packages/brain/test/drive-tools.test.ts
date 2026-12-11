// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { DriveStore, MemoryPersistence, WorkspaceStore } from "@based/core";
import { WorkspaceTools } from "../src/tools.js";

describe("Drive in der Werkzeug-Schicht (Agenten, Server, MCP)", () => {
  it("legt Ordner an, benennt um, verschiebt, Stern, Papierkorb und zurück; endgültig löschen fragt", () => {
    let t = 1;
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 0.001) });
    const tools = new WorkspaceTools(store, { fileInfo: (ref) => (ref === "h1" ? { name: "offer.pdf", mime: "application/pdf", size: 10 } : undefined) });
    const ok = (name: string, args: Record<string, unknown>) => {
      const r = tools.callSync(name, args as never);
      expect(r.isError, r.text).toBe(false);
      return r.text;
    };
    const id = (text: string) => /\(id: ([^)]+)\)/.exec(text)![1]!;
    const contracts = id(ok("drive_create_folder", { name: "Contracts" }));
    const year = id(ok("drive_create_folder", { name: "2026", parent: contracts }));
    const offer = id(ok("drive_add_file", { ref: "based-asset:h1" }));
    expect(ok("drive_rename", { id: offer, name: "Offer Acme.pdf" })).toBe("Renamed “offer.pdf” to “Offer Acme.pdf”.");
    expect(ok("drive_move", { ids: [offer], folder: year })).toBe("Moved “Offer Acme.pdf” to “2026”.");
    ok("drive_star", { ids: [offer] });
    expect(ok("drive_list", { query: "acme" })).toContain("- Offer Acme.pdf (id: " + offer + ") · pdf · 1 KB · starred · in Contracts / 2026");
    expect(tools.callSync("drive_move", { ids: [contracts], folder: year } as never).isError).toBe(true);
    expect(tools.callSync("drive_add_file", { ref: "nope" } as never).isError).toBe(true);

    // Papierkorb und zurück: direkt; endgültig löschen nur nach Freigabe
    ok("drive_trash", { ids: [contracts] });
    expect(ok("drive_list", {})).toBe("The Drive is empty.");
    expect(tools.callSync("drive_delete_forever", { ids: [offer] } as never).text).toContain("“Offer Acme.pdf” is not in the Trash");
    const asked = ok("drive_delete_forever", { ids: [contracts] });
    expect(asked).not.toContain("Deleted for good");
    expect(new DriveStore(store).item(contracts)).toBeDefined();
    ok("drive_restore", { ids: [contracts] });
    expect(ok("drive_list", {})).toContain("[folder] Contracts");
    expect(tools.isDestructive("drive_delete_forever")).toBe(true);
  });
});
