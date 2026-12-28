// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { ChartPoint } from "@based/core";
import { describeChart, MARKS, type ChartData } from "./logic/chart.js";
import { centerOf, clustersIn, openPins, projectRows, regionOf, viewportOf } from "./map/pins.js";
import { fitBounds } from "./map/geo.js";
import type { LocatedRow } from "./map/rows.js";

const point = (key: string, value: number, color?: string): ChartPoint => ({ key, label: key.toUpperCase(), value, ...(color ? { color } : {}) }) as ChartPoint;
const data = (kind: string, points: ChartPoint[], more: Partial<ChartData> = {}): ChartData => ({
  config: { kind, aggregate: "count", dateBucket: "month", showLegend: true, showValues: true, sortByValue: false } as ChartData["config"],
  yProp: undefined, height: 300, calm: true, points, number: undefined, fmt: (n) => String(n), ...more,
});

describe("describeChart", () => {
  it("Balken ohne Farbschema sind ruhig, Kreisstücke bekommen ihre Reihe wie im Browser", () => {
    expect(describeChart(data("bar", [point("a", 2, "red")])).marks[0]).toEqual({ id: "a", label: "A", value: 2, text: "2", tone: "calm" });
    const pie = describeChart(data("pie", [point("a", 2), point("b", 1, "red"), point("c", 1)]));
    expect(pie.marks.map((m) => m.tone)).toEqual(["ink", "red", "green"]);
    expect(pie).toMatchObject({ soft: true, legend: true });
    expect(pie.total).toBeUndefined();
  });
  it("gewähltes Farbschema gilt, der Donut nennt die Summe", () => {
    const d = describeChart(data("donut", [point("a", 2, "blue"), point("b", 3, "blue")], { calm: false }));
    expect(d.marks.every((m) => m.tone === "blue")).toBe(true);
    expect(d.total).toBe("5");
    expect(d.soft).toBeUndefined();
  });
  it("ein Ring ohne Wert über null sagt es und nennt die echte Summe, und riesige Werte bleiben endlich", () => {
    const none = describeChart(data("donut", [point("a", 0), point("b", -3)]));
    expect(none.total).toBe("0");
    expect(none.note).toContain("above zero");
    const huge = describeChart(data("bar", [point("a", Number.MAX_VALUE), point("b", Number.MAX_VALUE)]));
    expect(Number.isFinite(huge.marks.reduce((sum, m) => sum + m.value, 0) * 1.12)).toBe(true);
  });
  it("eine Zahl hat Wert und Namen", () => {
    expect(describeChart(data("number", [], { number: 42 }))).toMatchObject({ marks: [], number: { text: "42", label: "Count" } });
  });
  it("mehr Werte, als jemand lesen kann, bleiben im Web und werden genannt", () => {
    const d = describeChart(data("line", Array.from({ length: MARKS + 5 }, (_, i) => point("p" + i, i))));
    expect(d.marks).toHaveLength(MARKS);
    expect(d.note).toBe("Showing 200 of 205 values");
  });
  it("ein Ring mit sehr vielen Werten zeigt die über null", () => {
    const d = describeChart(data("donut", [...Array.from({ length: MARKS }, (_, i) => point("z" + i, 0)), point("last", 5)]));
    expect(d.marks.map((m) => m.id)).toEqual(["last"]);
    expect(d).toMatchObject({ total: "5", note: "Showing 1 of 201 values" });
  });
  it("Unendlich wird eine Zahl, die JSON kennt", () => {
    expect(describeChart(data("bar", [point("a", Infinity)])).marks[0]).toMatchObject({ value: 0, text: "Infinity" });
  });
  it("auch die größten Werte ergeben zusammen eine Zahl", () => {
    const { marks } = describeChart(data("pie", [point("a", Number.MAX_VALUE), point("b", Number.MAX_VALUE)]));
    expect(Number.isFinite(marks.reduce((sum, m) => sum + m.value, 0) * 1.3)).toBe(true);
  });
  it("sehr große Werte behalten ihr Verhältnis", () => {
    const [a, b] = describeChart(data("bar", [point("a", 1e300), point("b", 1e301)])).marks;
    expect(b!.value / a!.value).toBeCloseTo(10, 6);
    expect(describeChart(data("bar", [point("a", 3)])).marks[0]!.value).toBe(3);
  });
  it("ein Wert, der keine Zahl ist, nimmt den anderen nicht die Summe", () => {
    const d = describeChart(data("donut", [point("a", NaN), point("b", 5)]));
    expect(d).toMatchObject({ total: "5", marks: [{ value: 0 }, { value: 5 }] });
    expect(d.note).toBeUndefined();
  });
  it("ein Kreis ohne Wert über null nennt seine wahre Summe und sagt, warum er leer ist", () => {
    const d = describeChart(data("donut", [point("a", 0), point("b", -3)]));
    expect(d.total).toBe("0");
    expect(d.note).toContain("nothing to draw");
    expect(describeChart(data("bar", [point("a", 0)])).note).toBeUndefined();
  });
});

describe("Pins", () => {
  const at = (id: string, lat: number, lon: number) => ({ row: { id }, place: { lat, lon } }) as unknown as LocatedRow;
  const size = { width: 360, height: 480 };
  const rows = [at("wien", 48.2082, 16.3738), at("wien2", 48.2083, 16.3739), at("rom", 41.9, 12.5)];
  const vp = fitBounds(rows.map((r) => r.place), size);

  it("Ausschnitt und Region sagen dasselbe", () => {
    const back = viewportOf(regionOf(vp, size), size)!;
    expect(back.zoom).toBeCloseTo(vp.zoom, 5);
    expect(back.cx).toBeCloseTo(vp.cx, 5);
    expect(back.cy).toBeCloseTo(vp.cy, 5);
    expect(viewportOf({ lat: NaN, lon: 0, latSpan: 1, lonSpan: 1 }, size)).toBeUndefined();
    expect(viewportOf({ lat: 0, lon: 0, latSpan: 1, lonSpan: 0 }, size)).toBeUndefined();
  });
  it("was nah beisammen liegt, wird eins; ein Tipp führt hinein, ein einzelner zeigt die Zeile", () => {
    const groups = clustersIn(projectRows(rows), vp, size);
    expect(groups.map((g) => g.items.length).sort()).toEqual([1, 2]);
    const pair = groups.find((g) => g.items.length === 2)!, one = groups.find((g) => g.items.length === 1)!;
    expect(openPins(one.items, vp, size)).toEqual({ rows: ["rom"] });
    const to = openPins(pair.items, vp, size);
    expect("vp" in to && to.vp.zoom).toBeGreaterThan(vp.zoom);
    expect(openPins([rows[0]!, at("same", 48.2082, 16.3738)], vp, size)).toEqual({ rows: ["wien", "same"] });
  });
  it("ein Cluster an der Datumsgrenze steht dort, nicht auf der anderen Seite der Welt", () => {
    expect(centerOf(rows.slice(0, 2)).lon).toBeCloseTo(16.37385, 5);
    expect(Math.abs(centerOf([at("a", 10, 179.9), at("b", 20, -179.9)]).lon)).toBeCloseTo(180, 5);
    expect(centerOf([at("a", 0, -179.8), at("b", 0, 179.9), at("c", 0, -179.8)]).lon).toBeCloseTo(-179.9, 5);
  });
});
