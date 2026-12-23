// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { savedActionText } from "./SavedSearch.js";

describe("Mail: gespeicherte Suche", () => {
  it("sagt in einem Satz, was mit neuer Mail geschieht", () => {
    const name = (path: string) => path.split("/").at(-1)!;
    expect(savedActionText(undefined, name)).toBe("");
    expect(savedActionText({ read: true }, name)).toBe("New mail is marked as read.");
    expect(savedActionText({ to: "archive", read: true, flag: true }, name)).toBe("New mail is archived, marked as read and flagged.");
    expect(savedActionText({ to: "Work/Invoices" }, name)).toBe("New mail is moved to Invoices.");
  });
});
