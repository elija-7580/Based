// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { fileIcon } from "./fileIcon.js";

it("Bild, Tabelle und PDF tragen verschiedene Zeichen, Unbekanntes die Büroklammer", () => {
  expect(["Plan.PNG", "rooms.csv", "Q4 report.pdf", "invite.ics", "memo.m4a", "all.zip", "blob"].map((n) => fileIcon(n))).toEqual(
    ["image", "database", "page", "calendar", "speaker", "archive", "attach"]);
});
it("ohne Endung zählt die Art, eine Endung geht vor", () => {
  expect(fileIcon("scan", "image/jpeg")).toBe("image");
  expect(fileIcon("table", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).toBe("database");
  expect(fileIcon("offer.pdf", "application/octet-stream")).toBe("page");
});
