// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { BasedWorkRow } from "../src/astryx/steps.js";

const row = (selected?: boolean) => renderToStaticMarkup(createElement(BasedWorkRow, {
  title: "Website", mark: null, status: "Working", people: [], time: "6m", onClick: () => undefined, ...(selected === undefined ? {} : { selected }),
}));

it("is a toggle only where a selection is given; a row that opens something is a plain button", () => {
  expect(row()).not.toContain("aria-pressed");
  expect(row(false)).toContain('aria-pressed="false"');
  expect(row(true)).toContain('aria-pressed="true"');
});
