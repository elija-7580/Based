// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { beforeEach, describe, expect, it, vi } from "vitest";

const add = vi.fn(async (_: { server: string }) => undefined);
let state: { accounts: unknown[]; problems: unknown[]; failed?: boolean };
vi.mock("../calendar/caldav.js", () => ({ caldavStore: () => ({ getState: () => state, add }) }));
const { renewCalendar } = await import("./linkedAccounts.js");

const user = "ada@example.com", icloud = "https://caldav.icloud.com/", other = "https://dav.example.org/";
const accounts = [{ id: "own", name: "iCloud", user, server: icloud }, { id: "other", name: "Work", user, server: other }];
const problem = (account: string) => ({ account, error: "offline" });

describe("Neues Mail-Passwort im Kalender", () => {
  beforeEach(() => { add.mockReset(); add.mockResolvedValue(undefined); });

  it("gilt nur für den Kalender desselben Anbieters, auch wenn ein anderer denselben Anmeldenamen hat", async () => {
    state = { accounts, problems: [problem("own"), problem("other")] };
    expect(await renewCalendar("imap.mail.me.com", [user, ""], "new")).toBe(true);
    expect(add.mock.calls.map(([a]) => a.server)).toEqual([icloud]);
  });

  it("lässt einen Kalender in Ruhe, von dem keine eigene Störung bekannt ist", async () => {
    state = { accounts, problems: [], failed: true };
    expect(await renewCalendar("imap.mail.me.com", [user], "new")).toBe(true);
    state = { accounts, problems: [problem("other")] };
    await renewCalendar("imap.mail.me.com", [user], "new");
    expect(add).not.toHaveBeenCalled();
  });

  it("meldet, wenn der Kalender das Passwort nicht nimmt", async () => {
    state = { accounts, problems: [problem("own")] };
    add.mockRejectedValue(new Error("no"));
    expect(await renewCalendar("imap.mail.me.com", [user], "new")).toBe(false);
  });
});
