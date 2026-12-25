// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { approvalSentence, approvalText } from "../src/home/index.js";

it("one wording for every place that asks for approval", () => {
  expect(approvalText("trash_page")).toBe("Wants to move a page to the Trash");
  expect(approvalText("crm_merge")).toBe("Wants to merge contacts");
  expect(approvalText("calendar_delete_event")).toBe("Wants to delete an event");
  // Werkzeuge anderer Server: der Name selbst, mit Verb am Anfang als Satz.
  expect(approvalText("send_invoice")).toBe("Wants to send invoice");
  expect(approvalText("github_labels")).toBe("Wants to use github labels");
  expect(approvalSentence("Writer", "create_page")).toBe("Writer wants to create a page.");
});
