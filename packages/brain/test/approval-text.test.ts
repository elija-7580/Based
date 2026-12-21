// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { approvalText } from "../src/home/index.js";

it("one wording for every place that asks for approval", () => {
  expect(approvalText("trash_page")).toBe("Wants to trash page");
  expect(approvalText("crm_merge")).toBe("Wants to use crm merge");
});
