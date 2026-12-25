// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it, vi } from "vitest";
import type { MailApi, MailMessage } from "@based/brain/mail";

vi.mock("../mail/store.js", () => ({ mailApi: async () => undefined }));
const { pageTitles, replyTarget } = await import("./ApprovalDetails.js");

const message = (more: Partial<MailMessage>) => ({ id: "m1", subject: "Offer for\n the workshop", from: { name: "Lena Hoffmann", address: "lena@northwind.test" }, replyTo: [], ...more }) as MailMessage;
const api = (thread: MailMessage[], single?: MailMessage) => async () => ({
  thread: async () => ({ messages: thread }),
  message: async () => { if (!single) throw new Error("gone"); return single; },
}) as unknown as MailApi;

it("names the person a reply goes to instead of the mail's id (Abnahme Runde 2, A3)", async () => {
  expect(await replyTarget("m1", false, api([], message({})))).toBe("Lena Hoffmann <lena@northwind.test> · “Offer for the workshop”");
  // A thread id means its newest message; Reply-To wins over From, as on the server.
  expect(await replyTarget("t1", true, api([message({ subject: "old" }), message({ subject: "", replyTo: [{ address: "office@northwind.test" }] })])))
    .toBe("office@northwind.test and everyone else on it · “(no subject)”");
  // Unknown mail or no mail on this server: the id stays visible, nothing is invented.
  expect(await replyTarget("gone", false, api([]))).toBeUndefined();
  expect(await replyTarget("m1", false, async () => undefined)).toBeUndefined();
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
