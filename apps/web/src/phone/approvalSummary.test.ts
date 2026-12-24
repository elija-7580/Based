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
