// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Adressvorschläge beim Schreiben (Maßstab Apple Mail: frühere Empfänger): aus den Köpfen des Zwischenspeichers,
// wem geschrieben wurde zuerst, automatische Absender nur, wenn ihnen geschrieben wurde, eigene Adressen nie.
import { afterEach, describe, expect, it } from "vitest";
import type { MailService } from "../src/mail/service.js";
import { connected, ME } from "./mail-helpers.js";

let open: MailService[] = [];
afterEach(async () => { for (const s of open) await s.close(); open = []; });

describe("Mail: Adressvorschläge", () => {
  it("frühere Empfänger vor Absendern, nach Namens- oder Adressanfang, ohne mich und ohne no-reply", async () => {
    const { service } = await connected({}, async (box) => {
      await box.deliver({ from: { name: "Jonas Weber", address: "jonas.weber@atelier.test" }, subject: "a", text: "x" });
      await box.deliver({ from: { name: "Johanna Berg", address: "berg@northwind.test" }, subject: "b", text: "x" });
      await box.deliver({ from: { name: "Johanna Berg", address: "berg@northwind.test" }, subject: "c", text: "x" });
      await box.deliver({ from: "no-reply@johnson.test", subject: "d", text: "x" });
      await box.deliver({ from: { name: "Me", address: ME }, to: [{ name: "Jo Sent", address: "sent.only@harbour.test" }], subject: "e", text: "x" }, "Sent");
    });
    open.push(service);
    const jo = await service.correspondents("jo");
    expect(jo.map((p) => p.address)).toEqual(["sent.only@harbour.test", "berg@northwind.test", "jonas.weber@atelier.test"]);
    expect(jo[0]).toEqual({ name: "Jo Sent", address: "sent.only@harbour.test" });
    // Anfang eines Adressteils zählt, die Mitte eines Wortes nicht.
    expect((await service.correspondents("north")).map((p) => p.address)).toEqual(["berg@northwind.test"]);
    expect(await service.correspondents("orthwind")).toEqual([]);
    expect(await service.correspondents("weber jonas")).toEqual([{ name: "Jonas Weber", address: "jonas.weber@atelier.test" }]);
    expect(await service.correspondents("me")).toEqual([]);
    expect(await service.correspondents("")).toEqual([]);
    expect((await service.correspondents("jo", 1)).length).toBe(1);
  });
});
