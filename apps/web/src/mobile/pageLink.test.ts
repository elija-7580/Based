// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { pageLink, webLink } from "./pageLink.js";

it("macht aus dem Getippten eine Adresse, die sich öffnen lässt, oder keine", () => {
  const same = ["https://example.org/a(b", "http://localhost:3000", "mailto:ann@example.org", "tel:+4930123", "based://page/abc"];
  expect(same.map(pageLink)).toEqual(same);
  expect(pageLink(" example.org:8080/a ")).toBe("https://example.org:8080/a");
  expect(pageLink("localhost:3000")).toBe("https://localhost:3000");
  expect(pageLink("example.org/x?u=a@b")).toBe("https://example.org/x?u=a@b");
  expect(pageLink("ann@example.org")).toBe("mailto:ann@example.org");
  expect(["", "two words", "javascript:alert(1)", "file:///etc", "mailto:", "https://", "http:x", "based://page/%"].map(pageLink)).toEqual(Array(8).fill(undefined));
  expect(["mailto:a@example.org", "based://page/a", "example.org"].map(webLink)).toEqual([undefined, undefined, "https://example.org"]);
});
