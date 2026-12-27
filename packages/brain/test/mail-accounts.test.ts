// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { accountPlan, calendarOfMail, linkAccounts } from "../src/mail/index.js";

describe("Ein Konto je Anbieter (Etappe 2)", () => {
  it("iCloud: ein Login öffnet Mail und Kalender", () => {
    const p = accountPlan("me@icloud.com")!;
    expect(p.provider).toBe("iCloud");
    expect(p.mail.imap.host).toBe("imap.mail.me.com");
    expect(p.calendar).toEqual({ server: "https://caldav.icloud.com/", name: "iCloud" });
    expect(p.appPassword?.url).toMatch(/apple/);
  });

  it("eigene Domain bei iCloud+ oder Fastmail über den Anbieter", () => {
    expect(accountPlan("hi@example.org", "icloud")!.calendar?.server).toBe("https://caldav.icloud.com/");
    expect(accountPlan("hi@example.org", "fastmail")!.mail.imap.host).toBe("imap.fastmail.com");
    expect(accountPlan("hi@example.org")!.calendar).toBeUndefined();
  });

  it("Gmail: nur Mail (der Kalender braucht die Google-Anmeldung)", () => {
    const p = accountPlan("me@gmail.com")!;
    expect(p.provider).toBe("Gmail");
    expect(p.calendar).toBeUndefined();
  });

  it("ohne gültige Adresse kein Plan", () => {
    expect(accountPlan("nope")).toBeUndefined();
    expect(accountPlan("a@")).toBeUndefined();
  });

  it("ein Kalender gehört nur zum Mailserver desselben Anbieters", () => {
    expect(calendarOfMail("imap.mail.me.com", "https://caldav.icloud.com/")).toBe(true);
    expect(calendarOfMail("imap.mail.me.com", "https://p42-caldav.icloud.com/1/calendars/")).toBe(true);
    expect(calendarOfMail("IMAP.fastmail.com", "https://caldav.fastmail.com/dav/")).toBe(true);
    for (const [mail, calendar] of [
      ["imap.mail.me.com", "https://caldav.fastmail.com/dav/"], ["imap.mail.me.com", "https://caldav.icloud.com.example.org/"],
      ["imap.mail.me.com", "http://caldav.icloud.com/"], ["imap.mail.me.com", "https://caldav.icloud.com:8443/"], ["imap.mail.me.com", "caldav.icloud.com"],
      ["mail.example.org", "https://dav.example.org/"], ["imap.gmail.com", "https://caldav.icloud.com/"],
    ] as const) expect(calendarOfMail(mail, calendar), `${mail} ${calendar}`).toBe(false);
  });

  it("Mail- und Kalenderkonto mit demselben Login sind eine Zeile", () => {
    const list = linkAccounts(
      [{ id: "m1", name: "iCloud", email: "Me@icloud.com", state: "connected" }, { id: "m2", name: "Work", email: "w@example.org" }],
      [{ id: "c1", name: "iCloud", user: "me@icloud.com", server: "https://caldav.icloud.com/" }, { id: "c2", name: "Fastmail", user: "f@fastmail.com", server: "https://caldav.fastmail.com/dav/" }],
    );
    expect(list.map((a) => [a.key, a.mail?.id, a.calendar?.id])).toEqual([["me@icloud.com", "m1", "c1"], ["w@example.org", "m2", undefined], ["f@fastmail.com", undefined, "c2"]]);
  });
});
