// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { pdfName, scanName } from "./scanName.js";

const captured = new Date(2026, 11, 20, 9, 30);
const name = (...pages: string[]) => scanName(pages, captured);

it("schlägt Tag, Absender und Nummer vor, wenn sie eindeutig im Text stehen", () => {
  expect(name("Papierwerk\nRechnung 7319\nDatum: 15.12.2026\nSumme 24,80 €", "Lieferung 4817")).toBe("2026-12-15 Papierwerk Rechnung 7319.pdf");
  expect(name("Papierwerk GmbH\nRechnungsdatum 2026-12-15\nRechnung Nr. 7319")).toBe("2026-12-15 Papierwerk GmbH Rechnung 7319.pdf");
  expect(name("Paper Works\nInvoice No: A-7319\nDate 2026-12-15")).toBe("2026-12-15 Paper Works Invoice A-7319.pdf");
});

it("verwechselt Lieferung und Fälligkeit nicht mit dem Tag des Belegs", () => {
  expect(name("Papierwerk\nRechnung 7319\nDatum 01.12.2026\nLieferdatum 03.12.2026\nFällig am 10.12.2026")).toBe("2026-12-01 Papierwerk Rechnung 7319.pdf");
  expect(name("Papierwerk\nRechnung 7319\nFällig am 10.12.2026")).toBe("2026-12-20 Papierwerk Rechnung 7319.pdf");
});

it("nimmt ohne eindeutiges Datum den Tag der Aufnahme", () => {
  expect(name("Papierwerk\nRechnung 7319")).toBe("2026-12-20 Papierwerk Rechnung 7319.pdf");
  expect(name("Papierwerk\nRechnung 7319\n01.12.2026\n15.12.2026"), "zwei Tage ohne Hinweis").toBe("2026-12-20 Papierwerk Rechnung 7319.pdf");
  expect(name("Papierwerk\nRechnung 7319\nDate 03/04/2026"), "Tag und Monat sind nicht zu unterscheiden").toBe("2026-12-20 Papierwerk Rechnung 7319.pdf");
  expect(name("Papierwerk\nRechnung 7319\nDatum 31.02.2026"), "diesen Tag gibt es nicht").toBe("2026-12-20 Papierwerk Rechnung 7319.pdf");
  expect(name("Papierwerk\nRechnung 7319\nDatum 15.12.2027"), "liegt nach der Aufnahme").toBe("2026-12-20 Papierwerk Rechnung 7319.pdf");
  expect(name("Papierwerk\nRechnung 7319\nDatum 01.12.2026\nDatum 03.12.2026"), "zwei benannte Tage").toBe("2026-12-20 Papierwerk Rechnung 7319.pdf");
});

it("bleibt neutral, statt etwas zu erfinden", () => {
  expect(name("")).toBe("2026-12-20 Scan.pdf");
  expect(name("Für Projekt Atlas prüfen\n15.12.2026")).toBe("2026-12-20 Scan.pdf");
  expect(name("Papierwerk\nRechnung 7319\nRechnung 7320"), "zwei Rechnungen").toBe("2026-12-20 Scan.pdf");
  expect(name("Papierwerk\nRechnung 24,80"), "ein Betrag ist keine Nummer").toBe("2026-12-20 Scan.pdf");
  expect(name("Papierwerk\nRechnung 15.12.2026"), "ein Tag auch nicht").toBe("2026-12-20 Scan.pdf");
  expect(name("Papierwerk\nRechnung folgt")).toBe("2026-12-20 Scan.pdf");
  expect(name("Guten Tag, hier ist Ihr Beleg.\nRechnung 7319"), "kein Briefkopf").toBe("2026-12-20 Rechnung 7319.pdf");
});

it("macht aus jeder Eingabe einen sicheren Namen mit genau einer Endung", () => {
  expect(pdfName("Beleg 17")).toBe("Beleg 17.pdf");
  expect(pdfName(" ../a/b: c?.pdf.PDF ")).toBe("-a-b- c-.pdf");
  expect(pdfName("a\u202Efdp\n.exe")).toBe("afdp .exe.pdf");
  expect(pdfName(" .. ")).toBeUndefined();
  expect(pdfName("")).toBeUndefined();
  expect([...pdfName("😀".repeat(300))!].length).toBe(104);
});
