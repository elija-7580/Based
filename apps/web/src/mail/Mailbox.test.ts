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

describe("Mail: Ziehen in einen Ordner", () => {
  it("nimmt die Auswahl mit, wenn die gezogene Zeile dazugehört, sonst nur sie", async () => {
    const { dragPayload, readDrag } = await import("./MailSidebar.js");
    const rows = [{ id: "1", accountId: "a" }, { id: "2", accountId: "a" }, { id: "3", accountId: "b" }];
    expect(readDrag(dragPayload("1", "a", new Set(["1", "2", "3"]), rows))).toEqual({ accountId: "a", ids: ["1", "2", "3"], others: ["b"] });
    expect(readDrag(dragPayload("1", "a", new Set(["1", "2"]), rows))).toEqual({ accountId: "a", ids: ["1", "2"] });
    expect(readDrag(dragPayload("1", "a", new Set(["2"]), rows))).toEqual({ accountId: "a", ids: ["1"] });
  });

  it("liest nichts aus fremden oder kaputten Daten", async () => {
    const { readDrag } = await import("./MailSidebar.js");
    for (const raw of ["", "{", "[]", '{"accountId":1,"ids":["x"]}', '{"accountId":"a","ids":[]}', '{"accountId":"a","ids":[1]}']) expect(readDrag(raw)).toBeUndefined();
  });
});
