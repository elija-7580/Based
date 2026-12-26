// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { htmlPreviewDoc } from "../src/blocks/htmlPreview.js";

describe("htmlPreviewDoc", () => {
  it("ist so breit wie das Gerät, und der Code darf es überschreiben", () => {
    const own = '<meta name="viewport" content="width=1200">';
    const doc = htmlPreviewDoc(`${own}<h1>Fragile</h1>`);
    const ours = doc.indexOf('<meta name="viewport" content="width=device-width">');
    expect(ours).toBeGreaterThan(0);
    expect(ours).toBeLessThan(doc.indexOf(own));
  });
});
