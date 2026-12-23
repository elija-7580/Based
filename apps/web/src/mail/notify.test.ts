// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { MailEvent, MailReminderEvent } from "@based/brain/mail";
import { describe, expect, it } from "vitest";
import { mailNotices } from "./notify.js";
import { remindTimes, replyTimes, whenText } from "./remind.js";

const mail = (id: string, patch: Partial<MailEvent> = {}): MailEvent => ({
  type: "mail.received", accountId: "a", account: "me@x.example", messageId: id, threadId: `t-${id}`, folder: "INBOX", from: { name: `Person ${id}`, address: `${id}@x.example` },
  to: ["me@x.example"], subject: `Subject ${id}`, snippet: "First line", receivedAt: 1, unread: true, hasAttachments: false, ...patch,
});
const reminder: MailReminderEvent = { type: "mail.reminder", accountId: "a", threadId: "t-r", kind: "later", subject: "Contract", from: { name: "Jonas", address: "j@x.example" }, at: 5 };

describe("Hinweise auf neue Mail", () => {
  it("zeigt Absender, Betreff und Anfang; gelesene und stumme melden sich nicht", () => {
    expect(mailNotices([mail("1"), mail("2", { unread: false }), mail("3", { muted: true })], "all")).toEqual([{ title: "Person 1", body: "Subject 1\nFirst line", tag: "mail:1", threadId: "t-1" }]);
  });
  it("„Only VIPs“ lässt nur VIP und eigene Erinnerungen durch, „Off“ nichts", () => {
    const events = [mail("1"), mail("2", { vip: true }), reminder];
    expect(mailNotices(events, "vip").map((n) => n.title)).toEqual(["Person 2", "Reminder: Jonas"]);
    expect(mailNotices(events, "off")).toEqual([]);
  });
  it("fasst mehr als drei auf einmal zusammen", () => {
    expect(mailNotices(["1", "2", "3", "4", "5"].map((id) => mail(id)), "all")).toEqual([{ title: "5 new messages", body: "Person 1, Person 2, Person 3 and 2 more", tag: "mail:several" }]);
  });
});

describe("Zeiten für „Remind me“", () => {
  const tuesday = new Date(2026, 11, 22, 10, 20);
  it("bietet nur, was noch vor einem liegt", () => {
    expect(remindTimes(tuesday).map((t) => t.label)).toEqual(["Later today", "This evening", "Tomorrow", "This weekend", "Next week"]);
    expect(remindTimes(new Date(2026, 11, 22, 22, 0)).map((t) => t.label)).toEqual(["Tomorrow", "This weekend", "Next week"]);
    expect(remindTimes(new Date(2026, 11, 27, 22, 0)).map((t) => t.label)).toEqual(["Tomorrow"]);
    for (let h = 0; h < 24 * 7; h++) {
      const now = new Date(2026, 11, 21, h, 30);
      for (const t of [...remindTimes(now), ...replyTimes(now)]) expect(t.at).toBeGreaterThan(now.getTime());
    }
  });
  it("nennt Tag und Uhrzeit", () => {
    expect(whenText(remindTimes(tuesday)[0]!.at, tuesday)).toBe("today, 13:00");
    expect(whenText(remindTimes(tuesday)[2]!.at, tuesday)).toBe("tomorrow, 08:00");
    expect(whenText(remindTimes(tuesday)[4]!.at, tuesday)).toBe("Mon, Dec 28, 08:00");
    expect(whenText(new Date(2027, 1, 1, 9).getTime(), tuesday)).toBe("Mon, Feb 1, 2027, 09:00");
  });
});
