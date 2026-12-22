// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { MailFolder } from "@based/brain/mail";
import { deleteWarning, ownMailbox } from "./Mailbox.js";

const folder = (path: string, role: MailFolder["role"], accountId = "a"): MailFolder => ({ accountId, path, name: path, role, unread: 0, total: 0 });

describe("Mail: eigene Ordner", () => {
  it("nur selbst angelegte Ordner gelten als eigene", () => {
    const folders = [folder("INBOX", "inbox"), folder("Junk", "junk"), folder("Bills", "other"), folder("Bills", "other", "b")];
    expect(ownMailbox({ folders, selection: { view: "Bills", accountId: "b", q: "", unreadOnly: false } })?.accountId).toBe("b");
    expect(ownMailbox({ folders, selection: { view: "inbox", accountId: "a", q: "", unreadOnly: false } })).toBeUndefined();
    expect(ownMailbox({ folders, selection: { view: "Junk", accountId: "a", q: "", unreadOnly: false } })).toBeUndefined();
  });

  it("die Rückfrage nennt, wie viel auf dem Mailserver verschwindet", () => {
    expect(deleteWarning(0)).toContain("empty");
    expect(deleteWarning(1)).toContain("The message in it is deleted on the mail server");
    expect(deleteWarning(12)).toContain("All 12 messages");
  });
});
