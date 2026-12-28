// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { beforeEach, describe, expect, it, vi } from "vitest";

const add = vi.fn(async (_: { server: string }) => undefined);
let state: { server?: unknown; loaded?: boolean; accounts: unknown[]; problems: unknown[]; failed?: boolean };
vi.mock("../calendar/caldav.js", () => ({ caldavStore: () => ({ getState: () => state, add }) }));
const { missingCalendar, renewCalendar } = await import("./linkedAccounts.js");

const user = "ada@example.com", icloud = "https://caldav.icloud.com/", other = "https://dav.example.org/";
const accounts = [{ id: "own", name: "iCloud", user, server: icloud }, { id: "other", name: "Work", user, server: other }];
const problem = (account: string) => ({ account, error: "offline" });

describe("Neues Mail-Passwort im Kalender", () => {
  beforeEach(() => { add.mockReset(); add.mockResolvedValue(undefined); });

  it("gilt nur für den Kalender desselben Anbieters, auch wenn ein anderer denselben Anmeldenamen hat", async () => {
    state = { accounts, problems: [problem("own"), problem("other")] };
    expect(await renewCalendar("imap.mail.me.com", [user, ""], "new")).toBe("");
    expect(add.mock.calls.map(([a]) => a.server)).toEqual([icloud]);
  });

  it("lässt einen Kalender in Ruhe, von dem keine eigene Störung bekannt ist", async () => {
    state = { accounts, problems: [], failed: true };
    expect(await renewCalendar("imap.mail.me.com", [user], "new")).toBe("");
    state = { accounts, problems: [problem("other")] };
    await renewCalendar("imap.mail.me.com", [user], "new");
    expect(add).not.toHaveBeenCalled();
  });

  it("meldet, wenn der Kalender das Passwort nicht nimmt", async () => {
    state = { accounts, problems: [problem("own")] };
    add.mockRejectedValue(new Error("no"));
    expect(await renewCalendar("imap.mail.me.com", [user], "new")).toBe("The calendar did not accept this password.");
  });

  it("verbindet den Kalender, wenn er bei iCloud noch fehlt, und sagt, warum es nicht ging", async () => {
    const known = { server: {}, loaded: true, problems: [] };
    state = { ...known, accounts: [accounts[1]] };
    expect(missingCalendar("imap.mail.me.com", [user])?.server).toBe(icloud);
    expect(await renewCalendar("imap.mail.me.com", [user, ""], "new")).toBe("Connected your iCloud calendars.");
    expect(add).toHaveBeenCalledWith({ name: "iCloud", server: icloud, user, password: "new" });
    add.mockRejectedValue(new Error("Use an app-specific password."));
    expect(await renewCalendar("imap.mail.me.com", [user, "ada"], "new")).toBe("Calendar not connected: Use an app-specific password.");
    expect(add.mock.lastCall?.[0]).toMatchObject({ user });
  });

  it("behauptet nichts über fehlende Kalender, solange der Stand unklar ist oder der Anbieter keinen hat", () => {
    const known = { server: {}, loaded: true, problems: [], accounts: [] };
    state = { ...known, loaded: false };
    expect(missingCalendar("imap.mail.me.com", [user])).toBeUndefined();
    state = { ...known, failed: true };
    expect(missingCalendar("imap.mail.me.com", [user])).toBeUndefined();
    state = { ...known, accounts };
    expect(missingCalendar("imap.mail.me.com", [user])).toBeUndefined();
    state = known;
    expect(missingCalendar("mail.infomaniak.com", [user])).toBeUndefined();
  });
});
