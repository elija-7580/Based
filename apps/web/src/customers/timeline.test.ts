// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { conversationChannels, conversationsWith, registerConversationAdapter } from "./conversations.js";
import { timelineRows } from "./Timeline.js";

describe("Gesprächsschicht (Etappe 5)", () => {
  it("one adapter per channel; mail and calendar are there from the start", () => {
    expect(conversationChannels().map((a) => a.channel).sort()).toEqual(["calendar", "mail"]);
  });

  it("collects all channels newest first and names the ones that could not be reached", async () => {
    const offs = [
      registerConversationAdapter({ channel: "mail", label: "Mail", load: async () => [{ atMs: 2, channel: "mail", title: "Offer", link: "based://mail/t1" }] }),
      registerConversationAdapter({ channel: "calendar", label: "Calendar", load: async () => { throw new Error("offline"); } }),
      registerConversationAdapter({ channel: "whatsapp", label: "WhatsApp export", load: async (who) => who.emails.includes("lena@example.com") ? [{ atMs: 5, channel: "whatsapp", title: "Chat" }] : [] }),
    ];
    const r = await conversationsWith({ emails: ["lena@example.com"], names: ["Lena"] });
    expect(r.items.map((c) => c.title)).toEqual(["Chat", "Offer"]);
    expect(r.failed).toEqual(["Calendar"]);
    expect(await conversationsWith({ emails: [], names: [] })).toEqual({ items: [], failed: [], partial: [] });
    offs.forEach((o) => o());
  });

  it("timeline merges workspace events with past conversations; upcoming events stay out", () => {
    const rows = timelineRows(
      [{ atMs: 10, kind: "call", title: "Kickoff", target: { kind: "call", id: "k1" } }, { atMs: 1, kind: "added", title: "Added to Customers" }],
      [{ atMs: 20, channel: "mail", title: "Re: offer", detail: "Thanks!", link: "based://mail/%3Ct1%3E" }, { atMs: 99, channel: "calendar", title: "Next meeting", upcoming: true }],
      50,
    );
    expect(rows.map((r) => r.title)).toEqual(["Re: offer", "Kickoff", "Added to Customers"]);
    expect(rows[0]).toMatchObject({ icon: "mail", detail: "Mail · Thanks!", to: { name: "mail", thread: "<t1>" } });
    expect(rows[1]!.to).toEqual({ name: "call", id: "k1" });
  });

  it("“In contact” is not repeated for the mail that set the date; logged contact stays", () => {
    const mail = { atMs: 1_000_000, channel: "mail", title: "Offer" };
    expect(timelineRows([{ atMs: 1_000_400, kind: "contact", title: "In contact" }], [mail], 2_000_000).map((r) => r.title)).toEqual(["Offer"]);
    expect(timelineRows([{ atMs: 1_500_000, kind: "contact", title: "In contact" }], [mail], 2_000_000).map((r) => r.title)).toEqual(["In contact", "Offer"]);
  });

  it("ein geschriebener Eintrag steht als eigene Zeile da, bei einer Firma mit Namen und Weg zur Person", () => {
    const [row] = timelineRows([{ atMs: 1_000, kind: "history", title: "Asked for a quote.", who: "Mei Chen", target: { kind: "customer", id: "mei" } }], [], 2_000);
    expect(row).toMatchObject({ icon: "edit", title: "Asked for a quote.", detail: "Mei Chen", to: { name: "customer", id: "mei" } });
  });
});
