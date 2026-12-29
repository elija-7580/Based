// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Abnahme „Gast“, Runde 3: Papierkorb eines Gastes und die Seite, die es bei ihm nicht mehr gibt.
import { describe, expect, it } from "vitest";
import { guestGone, guestHasNothing, guestKeepsTrash, guestKnownTitle, guestStillComing, guestTrashHint, noteGuestTitle, setGuestAccess } from "./guest.js";
import { restoreTargets } from "./guestTrash.js";

const page = (role: string) => ({ id: "root", title: "Offer for Acme", role });

describe("Papierkorb eines Gastes", () => {
  it("gibt es nur an Servern, die ihm das selbst Gelöschte lassen; der Besitzer hat diese Zeile nie", () => {
    expect(guestKeepsTrash()).toBe(false); // kein Gast
    setGuestAccess({ pages: [page("edit")] });
    expect(guestKeepsTrash()).toBe(false); // älterer Server: kein `ownTrash`
    setGuestAccess({ pages: [page("edit")], ownTrash: true });
    expect(guestKeepsTrash()).toBe(true);
    setGuestAccess(undefined); // Server nicht erreichbar
    expect(guestKeepsTrash()).toBe(false);
  });

  it("der Satz über der Liste sagt, wessen Seiten dort liegen und was er damit tun kann", () => {
    setGuestAccess({ kind: "link", pages: [page("edit")], ownTrash: true });
    expect(guestTrashHint()).toBe("Pages deleted through this link. Restore them here; only the owner can delete them forever.");
    setGuestAccess({ kind: "user", pages: [page("edit")], ownTrash: true });
    expect(guestTrashHint()).toBe("Pages you deleted. Restore them here; only the owner can delete them forever.");
    setGuestAccess({ kind: "user", pages: [page("full")], ownTrash: true });
    expect(guestTrashHint()).toBe("Pages you deleted. They stay here until you delete them forever.");
  });

  it("Zurückholen nimmt für Gäste die gelöschten Seiten darüber mit, für den Besitzer nicht", async () => {
    const above: Record<string, string[]> = { leaf: ["mid", "root"], mid: ["root"], lone: ["root"] };
    const client = { command: async <T,>(c: unknown) => above[(c as { id: string }).id] as T };
    const trash = [{ id: "leaf" }, { id: "mid" }, { id: "lone" }];
    expect(await restoreTargets(client, ["leaf"], trash, true)).toEqual(["leaf", "mid"]);
    expect(await restoreTargets(client, ["lone"], trash, true)).toEqual(["lone"]);
    expect(await restoreTargets(client, ["leaf"], trash, false)).toEqual(["leaf"]);
    // Lassen sich die Seiten darüber nicht ermitteln, scheitert es, statt eine halbe Auswahl zu melden (Astra, E15-015).
    const failing = { command: async <T,>(): Promise<T> => { throw new Error("unknown op"); } };
    await expect(restoreTargets(failing, ["leaf"], trash, true)).rejects.toThrow("unknown op");
  });
});

describe("Die offene Seite gibt es beim Gast nicht mehr", () => {
  it("der zuletzt gesehene Titel bleibt; die geteilte Seite nennt schon der Server", () => {
    setGuestAccess({ pages: [page("edit")] }, "root");
    expect(guestKnownTitle("root")).toBe("Offer for Acme");
    expect(guestKnownTitle("sub")).toBeUndefined();
    noteGuestTitle("sub", "Appendix A");
    noteGuestTitle("sub", "  "); // ein leerer Titel überschreibt den bekannten nicht
    expect(guestKnownTitle("sub")).toBe("Appendix A");
  });

  it("nach dem Neuladen gilt sie erst als weg, wenn der Server geantwortet hat; eine schon gezeigte sofort", () => {
    setGuestAccess({ pages: [page("edit")] }, "root");
    expect(["starting", "syncing", "offline", "synced", "error"].map((s) => guestStillComing("root", s))).toEqual([true, true, true, false, false]);
    noteGuestTitle("root", "");
    expect(guestStillComing("root", "syncing")).toBe(false);
  });

  it("nur eine Unterseite fehlt: zurück zur geteilten Seite; sonst hinaus", () => {
    expect(guestGone({ known: true, home: { title: "Offer for Acme" } })).toEqual({
      title: "The owner deleted this page", description: "The rest of “Offer for Acme” is still shared with you.", action: "home", label: "Back to “Offer for Acme”",
    });
    expect(guestGone({ known: true })).toEqual({
      title: "The owner deleted this page", description: "This link has nothing to show until they restore it.", action: "leave", label: "Open Based",
    });
    expect(guestGone({ known: true, home: { title: "" } }).label).toBe("Back to the shared page");
  });

  it("eine Seite, die der Tab nie gesehen hat, nennt er nicht „gelöscht“", () => {
    expect(guestGone({ known: false }).title).toBe("This page isn’t shared with you");
    expect(guestGone({ known: false, home: { title: "Offer for Acme" } })).toMatchObject({ action: "home", description: "It may have been moved or deleted. “Offer for Acme” is still shared with you." });
  });

  it("ein Zugang, der keine Seite mehr nennt (Zugriff entzogen), ist nichts zum Öffnen; ein unerreichbarer Server schon", () => {
    expect(guestHasNothing({ pages: [] })).toBe(true);
    expect(guestHasNothing({ pages: [{ id: "root", title: "Offer", role: "view" }] })).toBe(false);
    expect(guestHasNothing(undefined)).toBe(false);
  });
});
