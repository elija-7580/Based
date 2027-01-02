// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { approvalSentence, approvalText, deletesForever } from "../src/home/index.js";

it("one wording for every place that asks for approval", () => {
  expect(approvalText("trash_page")).toBe("Wants to move a page to the Trash");
  expect(approvalText("crm_merge")).toBe("Wants to merge contacts");
  expect(approvalText("calendar_delete_event")).toBe("Wants to delete an event");
  // Werkzeuge anderer Server: der Name selbst, mit Verb am Anfang als Satz.
  expect(approvalText("send_invoice")).toBe("Wants to send invoice");
  expect(approvalText("github_labels")).toBe("Wants to use github labels");
  expect(approvalSentence("Writer", "create_page")).toBe("Writer wants to create a page.");
  // Welche Seite, wenn sie bekannt ist; Zeichen wie „$&“ im Titel bleiben, wie sie sind.
  expect(approvalSentence("Writer", "trash_page", { id: "p" }, "“Budget $&”")).toBe("Writer wants to move “Budget $&” to the Trash.");
  expect(approvalText("trash_page", undefined, "3 pages")).toBe("Wants to move 3 pages to the Trash");
});

it("only what can't come back asks as „Delete forever“", () => {
  expect(["delete_forever", "drive_delete_forever", "empty_trash"].every(deletesForever)).toBe(true);
  expect(["trash_page", "drive_trash", "calendar_delete_event", "delete_forever_notes", undefined].some(deletesForever)).toBe(false);
});

it("names the deadline decision or follow-up action without exposing identifiers", () => {
  expect(approvalText("manage_commitment", { op: "resolve", choice: "accept", key: "secret" })).toBe("Wants to move the task to the proposed deadline");
  expect(approvalText("manage_commitment", { op: "follow", due: "2027-01-05T11:00:00+01:00" })).toMatch(/^Wants to schedule a follow-up for .+/);
  expect(approvalText("manage_commitment", { op: "undo" })).toBe("Wants to undo the last deadline decision");
  expect(approvalText("manage_commitment", { op: "resolve", choice: "accept", day: "2027-01-05" })).toBe("Wants to move the task to the proposed deadline 2027-01-05");
  expect(approvalText("manage_commitment", { op: "resolve", choice: "accept", day: "secret" })).toBe("Wants to move the task to the proposed deadline");
  expect(approvalText("manage_commitment", { op: "edit", key: "secret", text: "private" })).toBe("Wants to save your draft without sending it");
  expect(approvalText("manage_commitment", { op: "details", purpose: "private" })).toBe("Wants to change the details of the follow-up");
  expect(approvalText("manage_commitment", { op: "not_reply", key: "secret" })).toBe("Wants to note that these messages are not the reply");
});

it("distinguishes local inspection, a single press and temporary browser actions", () => {
  expect(approvalText("local_app_control", { action: "inspect" })).toContain("read the approved button names");
  expect(approvalText("local_app_control", { action: "press" })).toContain("press a button once");
  expect(approvalText("browser_open")).toContain("temporary browser");
  expect(approvalText("browser_fill", { value: "private" })).toBe("Wants to enter text in the temporary browser");
});
