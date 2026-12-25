// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { approvalSummary } from "./approvalSummary.js";

it("shows every recipient, the subject and the start of the mail", () => {
  expect(approvalSummary({ to: ["a@example.invalid", { email: "b@example.invalid" }], bcc: "c@example.invalid", subject: "January", body: " Hello \nthere", account_id: "x1" })).toEqual({
    fields: [{ label: "To", value: "a@example.invalid, b@example.invalid" }, { label: "Bcc", value: "c@example.invalid" }, { label: "Subject", value: "January" }],
    body: "Hello \nthere",
  });
});

it("lists memories as sentences and stays empty for ids", () => {
  expect(approvalSummary({ facts: ["Likes tea", "Lives in Graz"] })).toEqual({ fields: [], body: "Likes tea\nLives in Graz" });
  expect(approvalSummary({ page_id: "p1" })).toEqual({ fields: [] });
  expect(approvalSummary(undefined)).toEqual({ fields: [] });
});

it("writes times the way a person reads them and leaves rules alone", () => {
  expect(approvalSummary({ title: "Studio", start: "2027-01-14T10:00", end: "2027-01-15" }).fields).toEqual([
    { label: "Title", value: "Studio" }, { label: "Starts", value: "Thu 14 Jan 2027, 10:00" }, { label: "Ends", value: "Fri 15 Jan 2027" }]);
  expect(approvalSummary({ when: "daily 08:00" }).fields).toEqual([{ label: "When", value: "daily 08:00" }]);
});

it("shows the account and every recipient the mail really goes to", () => {
  const input = { to: "a@example.invalid", reply_to: "m1", reply_all: true, text: "Yes." };
  expect(approvalSummary(input, { from: "me@example.invalid", to: "a@example.invalid", cc: "b@example.invalid", subject: "Re: Offer", answers: "Offer", text: "Yes." }).fields).toEqual([
    { label: "From", value: "me@example.invalid" }, { label: "To", value: "a@example.invalid" }, { label: "Cc", value: "b@example.invalid" }, { label: "Subject", value: "Re: Offer" }]);
  // Mail not reachable: the card still says that more people get it.
  expect(approvalSummary(input).fields).toEqual([{ label: "To", value: "a@example.invalid" }, { label: "Cc", value: "Everyone else on the mail it answers" }]);
  expect(approvalSummary({ reply_to: "m1", account: "me@example.invalid", text: "Yes." }).fields).toEqual([
    { label: "Account", value: "me@example.invalid" }, { label: "To", value: "The sender of the mail it answers" }]);
});

it("shows only what a mail really carries, the quoted mail and its new readers included", () => {
  const input = { to: "x@example.invalid", bcc: "y@example.invalid", body: "Harmless", text: "See below." };
  expect(approvalSummary(input, { from: "me@example.invalid", to: "a@example.invalid", cc: "n@example.invalid", subject: "Re: Offer", answers: "Offer", text: "See below.\n\n> Price", quotes: "b@example.invalid", newcomers: "n@example.invalid" })).toEqual({
    fields: [{ label: "From", value: "me@example.invalid" }, { label: "To", value: "a@example.invalid" }, { label: "Cc", value: "n@example.invalid" }, { label: "Subject", value: "Re: Offer" },
      { label: "Includes", value: "The mail it answers, from b@example.invalid" }, { label: "New here", value: "n@example.invalid did not get that mail" }],
    body: "See below.",
  });
});

it("keeps the lines of a command and names the zone of a time that brings its own", () => {
  expect(approvalSummary({ command: "npm test\nrm -rf build" }).fields).toEqual([{ label: "Command", value: "npm test\nrm -rf build" }]);
  expect(approvalSummary({ start: "2027-01-14T10:00+05:00" }).fields[0]!.value).toMatch(/2027, \d\d:\d\d \S+$/);
});
