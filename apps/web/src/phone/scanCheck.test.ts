// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { beforeEach, expect, it, vi } from "vitest";

const pdfText = vi.hoisted(() => vi.fn());
vi.mock("../drive/aiTools.js", () => ({ pdfText }));
const { checkLine, checkScan, hasText, isPdf } = await import("./scanCheck.js");

const pdf = (size = 4) => Object.defineProperty(new File(["%PDF"], "Scan.pdf", { type: "application/pdf" }), "size", { value: size });
beforeEach(() => { pdfText.mockReset(); });

it("liest jede Seite der fertigen Datei zurück und nennt die ohne Text", async () => {
  pdfText.mockResolvedValue({ pages: ["Rechnung 7319", " \n", "Lieferung 4817"], pageCount: 3 });
  const check = await checkScan(pdf());
  expect(check).toEqual({ state: "read", pages: ["Rechnung 7319", " \n", "Lieferung 4817"], empty: [2] });
  expect(hasText(check)).toBe(true);
  expect(checkLine(check)).toEqual({ label: "No text found on page 2 of 3.", tone: "danger" });
  expect(pdfText).toHaveBeenCalledWith(expect.anything(), 1, 80);
});

it("zählt mehrere leere Seiten auf und sagt es ohne jeden Text deutlich", () => {
  expect(checkLine({ state: "read", pages: ["a", "", "", ""], empty: [2, 3, 4] }).label).toBe("No text found on pages 2, 3 and 4 of 4.");
  const none = { state: "read" as const, pages: ["", ""], empty: [1, 2] };
  expect(hasText(none)).toBe(false);
  expect(checkLine(none)).toEqual({ label: "No text found. You can still save the PDF.", tone: "danger" });
  expect(checkLine({ state: "read", pages: ["a", "b"], empty: [] })).toEqual({ label: "Text found on all 2 pages", tone: "quiet" });
  expect(checkLine({ state: "read", pages: ["a"], empty: [] }).label).toBe("Text found on 1 page");
});

it("meldet ein unlesbares, zu großes oder zu langes PDF als nicht geprüft, nie als lesbar", async () => {
  pdfText.mockRejectedValueOnce(new Error("PasswordException"));
  const locked = await checkScan(pdf());
  expect(locked).toEqual({ state: "unread", reason: "Text not checked. Based can’t read this PDF." });
  expect(hasText(locked)).toBe(false);
  pdfText.mockResolvedValueOnce({ pages: Array(80).fill("a"), pageCount: 81 });
  expect(await checkScan(pdf())).toMatchObject({ state: "unread", reason: expect.stringContaining("80 pages") });
  pdfText.mockClear();
  expect(await checkScan(pdf(13 * 1024 * 1024))).toMatchObject({ state: "unread", reason: expect.stringContaining("12 MB") });
  expect(pdfText).not.toHaveBeenCalled();
});

it("erkennt ein PDF an Art oder Endung", () => {
  expect([isPdf({ name: "a", type: "application/pdf" }), isPdf({ name: "B.PDF" }), isPdf({ name: "a.txt", type: "text/plain" })]).toEqual([true, true, false]);
});
