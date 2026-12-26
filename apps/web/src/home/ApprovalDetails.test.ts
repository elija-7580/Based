// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { MailApi, MailEnvelope, MailMessage } from "@based/brain/mail";

vi.mock("../mail/store.js", () => ({ mailApi: async () => undefined }));
vi.mock("../editorSlot.js", () => ({ editorClient: () => ({ getState: () => ({ titles: new Map([["P1", "Garden"]]), outline: undefined }) }) }));
const { ApprovalDetails, pageTitles, replyTarget } = await import("./ApprovalDetails.js");

const message = (more: Partial<MailMessage>) => ({ id: "m1", accountId: "a1", subject: "Offer for\n the workshop", from: { name: "Lena Hoffmann", address: "lena@northwind.test" }, to: [{ address: "me@based.test" }], cc: [], replyTo: [], text: "", date: 0, ...more }) as MailMessage;
const api = (thread: MailMessage[], single?: MailMessage) => async () => ({
  accounts: async () => [{ id: "a1", name: "Me", email: "me@based.test" }],
  thread: async () => ({ messages: thread }),
  message: async () => { if (!single) throw new Error("gone"); return single; },
}) as unknown as MailApi;

it("names the person a reply goes to instead of the mail's id (Abnahme Runde 2, A3)", async () => {
  expect((await replyTarget({ reply_to: "m1", text: "Ok" }, api([], message({}))))?.line).toBe("Lena Hoffmann <lena@northwind.test> · “Offer for the workshop”");
  // A thread id means its newest message; Reply-To wins over From, as on the server.
  expect((await replyTarget({ reply_to: "t1", reply_all: true, text: "Ok" }, api([message({ subject: "old" }), message({ subject: "", replyTo: [{ address: "office@northwind.test" }], cc: [{ address: "team@northwind.test" }] })])))?.line)
    .toBe("office@northwind.test, cc team@northwind.test · “(no subject)”");
  // Unknown mail or no mail on this server: the id stays visible, nothing is invented.
  expect(await replyTarget({ reply_to: "gone" }, api([]))).toBeUndefined();
  expect(await replyTarget({ reply_to: "m1" }, async () => undefined)).toBeUndefined();
});

it("keeps the Cc of a reply to all visible when the agent also names a recipient (PR 378)", async () => {
  expect((await replyTarget({ reply_to: "m1", reply_all: true, to: "lena@northwind.test", text: "Ok" }, api([], message({ cc: [{ address: "boss@northwind.test" }] }))))?.line)
    .toBe("lena@northwind.test, cc boss@northwind.test · “Offer for the workshop”");
});

it("shows the whole mail as it leaves, the quoted one below it (PR 378)", async () => {
  const found = await replyTarget({ reply_to: "m1", text: "Fine." }, api([], message({ text: "The price is 900." })));
  expect(found?.text).toMatch(/^Fine\.\n\n.*Lena Hoffmann.* wrote:\n> The price is 900\./);
});

it("names who did not get the quoted mail", async () => {
  expect((await replyTarget({ reply_to: "m1", to: "lena@northwind.test, kim@outside.test", text: "Ok" }, api([], message({}))))?.newcomers).toBe("kim@outside.test");
  expect((await replyTarget({ reply_to: "m1", text: "Ok" }, api([], message({}))))?.newcomers).toBeUndefined();
});

it("names every page of a call instead of its ids (Durchlauf 25.12.2026)", () => {
  const titles = new Map([["P1", "Garden"], ["P2", ""]]);
  expect(pageTitles(["P1", "P2", "GONE"], titles)).toEqual(["Garden", "Untitled", "GONE"]);
  expect(pageTitles("P1", titles)).toEqual(["Garden"]);
  // Anything that is no page stays as it was sent.
  expect(pageTitles("hello", titles)).toBeUndefined();
  expect(pageTitles([1, "P1"], titles)).toBeUndefined();
  expect(pageTitles("P1", undefined)).toBeUndefined();
});

const shown = (input: unknown, envelope?: MailEnvelope) => {
  const html = renderToStaticMarkup(createElement(ApprovalDetails, { input, envelope }));
  return Object.fromEntries([...html.matchAll(/data-field="([^"]+)"><dt[^>]*>.*?<\/dt>(.*?)<\/div>/gs)].map((m) => [m[1], m[2]!.replace(/<[^>]*>/g, "")]));
};

it("shows account, recipients and subject of the checked mail, whatever the agent named", () => {
  const envelope = { from: "work@based.test", to: "lena@northwind.test", cc: "boss@northwind.test", subject: "Re: Offer", text: "Ok" };
  // Direct mail: no account named, so the one that really sends has to be there.
  expect(shown({ to: "lena@northwind.test", subject: "Offer", text: "Ok" }, envelope)).toEqual({ from: "work@based.test", to: "lena@northwind.test", cc: "boss@northwind.test", subject: "Re: Offer", text: "Ok" });
  // Reply to all: recipients come from the old mail alone.
  expect(shown({ reply_to: "m1", reply_all: true, text: "Ok" }, { ...envelope, answers: "Offer" })).toMatchObject({ from: "work@based.test", to: "lena@northwind.test", cc: "boss@northwind.test", reply_all: "true" });
});

it("resolves page ids only in fields that name pages; content stays word for word", () => {
  expect(shown({ parent: "P1", title: "P1", text: "P1" })).toMatchObject({ parent: "Garden", title: "P1", text: "P1" });
  expect(shown({ text: "P1" }, { from: "a@b.test", to: "c@d.test", cc: "", subject: "P1", text: "P1" })).toMatchObject({ subject: "P1", text: "P1" });
});

it("a tool that sends more than facts shows all of it", () => {
  expect(shown({ to: "ann@example.org", text: "Hello", facts: ["Likes tea"] })).toMatchObject({ to: "ann@example.org", text: "Hello", facts: expect.stringContaining("Likes tea") });
});
