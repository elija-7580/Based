// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eigene Ordner verwalten (Maßstab Apple Mail: Postfach anlegen, umbenennen, löschen). Feste Ordner des Kontos
// (Posteingang, Sent, Drafts, Trash, Junk, Archive) lassen sich hier weder umbenennen noch löschen.
import { afterEach, describe, expect, it } from "vitest";
import type { MailService } from "../src/mail/service.js";
import { connected, until } from "./mail-helpers.js";

let open: MailService[] = [];
afterEach(async () => { for (const s of open) await s.close(); open = []; });

describe("Mail: Ordner verwalten", () => {
  it("anlegen, hinein verschieben, umbenennen (Inhalt bleibt), löschen", async () => {
    const { service, box, account } = await connected({}, async (b) => { await b.deliver({ from: "a@example.org", subject: "Invoice May", text: "x" }); });
    open.push(service);
    const made = await service.createFolder(account.id, "  Invoices ");
    expect(made).toMatchObject({ path: "Invoices", name: "Invoices", role: "other" });
    expect(box.folders.has("Invoices")).toBe(true);
    const mail = (await service.threads({})).threads[0]!;
    await service.move(mail.messageIds, "Invoices");
    await until(async () => (await service.threads({ accountId: account.id, folder: "Invoices" })).threads.length === 1, "moved");

    const renamed = await service.renameFolder(account.id, "Invoices", "Bills");
    expect(renamed).toMatchObject({ path: "Bills", name: "Bills" });
    expect([...box.folders.keys()]).not.toContain("Invoices");
    await until(async () => (await service.threads({ accountId: account.id, folder: "Bills" })).threads[0]?.subject === "Invoice May", "content follows the rename");
    expect((await service.folders(account.id)).map((f) => f.path)).not.toContain("Invoices");

    await service.deleteFolder(account.id, "Bills");
    expect(box.folders.has("Bills")).toBe(false);
    expect((await service.folders(account.id)).map((f) => f.path)).not.toContain("Bills");
  });

  it("lehnt feste Ordner, doppelte und unbrauchbare Namen ab", async () => {
    const { service, account } = await connected();
    open.push(service);
    await expect(service.deleteFolder(account.id, "INBOX")).rejects.toMatchObject({ status: 409 });
    await expect(service.renameFolder(account.id, "Sent", "Out")).rejects.toMatchObject({ status: 409 });
    await expect(service.deleteFolder(account.id, "Nope")).rejects.toMatchObject({ status: 404 });
    await expect(service.createFolder(account.id, "inbox")).rejects.toMatchObject({ status: 409 });
    await expect(service.createFolder(account.id, "a/b")).rejects.toMatchObject({ status: 400 });
    await expect(service.createFolder(account.id, "   ")).rejects.toMatchObject({ status: 400 });
    await service.createFolder(account.id, "Projects");
    await expect(service.createFolder(account.id, "projects")).rejects.toMatchObject({ status: 409 });
  });
});
