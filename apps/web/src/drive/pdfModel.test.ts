// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Drive, PDF-Anzeige: Zoomstufen, „Fit width“, aktuelle Seite, Fenster der gerechneten Seiten.
import { describe, expect, it } from "vitest";
import { clampZoom, currentPage, fitWidthScale, keepPosition, outputScale, renderOrder, renderWindow, stackPages, zoomIn, zoomLabel, zoomOut } from "./pdfModel.js";

describe("Zoom", () => {
  it("Stufen hinauf und hinunter, auch von einem Wert dazwischen", () => {
    expect(zoomIn(1)).toBe(1.25);
    expect(zoomOut(1)).toBe(0.75);
    expect(zoomIn(1.13)).toBe(1.25);
    expect(zoomOut(1.13)).toBe(1);
    expect(zoomIn(4)).toBe(4);
    expect(zoomOut(0.25)).toBe(0.25);
    expect(zoomIn(1.2499999)).toBe(1.5);
  });
  it("begrenzen und beschriften", () => {
    expect(clampZoom(9)).toBe(4);
    expect(clampZoom(0)).toBe(0.25);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(zoomLabel(1.2)).toBe("120%");
    expect(zoomLabel(0.666)).toBe("67%");
  });
  it("Fit width: breiteste Seite passt, höchstens 150 %", () => {
    expect(fitWidthScale(600, 600)).toBe(1);
    expect(fitWidthScale(300, 600)).toBe(0.5);
    expect(fitWidthScale(2000, 600)).toBe(1.5);
    expect(fitWidthScale(10, 600)).toBe(0.25);
    expect(fitWidthScale(0, 600)).toBe(1);
    expect(fitWidthScale(600, 0)).toBe(1);
  });
});

describe("Seiten", () => {
  const pages = stackPages([100, 100, 100], 10); // 10–110, 120–220, 230–330
  it("stapeln mit Abstand", () => {
    expect(pages.map((p) => p.top)).toEqual([10, 120, 230]);
  });
  it("aktuelle Seite = die in der Mitte der Ansicht", () => {
    expect(currentPage(pages, 0, 100)).toBe(1);
    expect(currentPage(pages, 70, 100)).toBe(2);
    expect(currentPage(pages, 65, 100)).toBe(2); // Mitte im Zwischenraum → die nächste
    expect(currentPage(pages, 240, 100)).toBe(3);
    expect(currentPage(pages, 5000, 100)).toBe(3);
    expect(currentPage([], 0, 100)).toBe(0);
  });
  it("Fenster der Seiten mit Bild", () => {
    expect(renderWindow(pages, 0, 100, 0)).toEqual([1, 1]);
    expect(renderWindow(pages, 0, 100, 50)).toEqual([1, 2]);
    expect(renderWindow(pages, 115, 100, 0)).toEqual([2, 2]);
    expect(renderWindow(pages, 100, 100, 500)).toEqual([1, 3]);
    expect(renderWindow(pages, 9000, 100, 0)).toEqual([3, 3]);
    expect(renderWindow([], 0, 100, 0)).toBeUndefined();
  });
  it("Reihenfolge: aktuelle zuerst, dann die Nachbarn", () => {
    expect(renderOrder([2, 6], 4)).toEqual([4, 5, 3, 6, 2]);
    expect(renderOrder([1, 3], 1)).toEqual([1, 2, 3]);
    expect(renderOrder([3, 4], 9)).toEqual([4, 3]);
  });
  it("Auflösung: Gerät, aber keine Kante über der Grenze", () => {
    expect(outputScale(600, 800, 2)).toBe(2);
    expect(outputScale(4096, 2000, 2)).toBe(1);
    expect(outputScale(8192, 100, 2)).toBe(0.5);
    expect(outputScale(0, 0, 0)).toBe(1);
  });
  it("Zoomwechsel hält die Stelle", () => {
    const big = stackPages([200, 200, 200], 10); // 10–210, 220–420, 430–630
    expect(keepPosition(pages, big, 170)).toBe(320); // Mitte von Seite 2 bleibt Mitte von Seite 2
    expect(keepPosition(pages, big, 0)).toBe(0);
    expect(keepPosition(pages, [], 50)).toBe(0);
  });
});
