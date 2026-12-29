// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { Axis } from "./WorkStage.js";

describe("Zeitachse", () => {
  const old = process.env.TZ;
  afterEach(() => { process.env.TZ = old; });

  it.each(["Europe/Vienna", "UTC"])("der Bereich endet mit dem letzten Tag der Achse, auch am Tag der Zeitumstellung (%s)", (tz) => {
    process.env.TZ = tz;
    const html = renderToStaticMarkup(<Axis map={[]} now={new Date(2027, 2, 23, 10).getTime()} onStep={() => {}} onOpen={() => {}} />);
    const range = /data-testid="axis-range">([^<]*)</.exec(html)?.[1]?.split(" – ").map((d) => /\d+/.exec(d)?.[0]);
    const days = [...html.matchAll(/<b>(\d+)<\/b>/g)].map((m) => m[1]);
    expect(range).toEqual(["21", "28"]);
    expect(range).toEqual([days[0], days.at(-1)]);
  });
});
