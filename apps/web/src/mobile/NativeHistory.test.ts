// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Eine frühere Version in der iPhone-App (Funde F101 und F102 von Astra Pro, 27.12.2026).
import { expect, it } from "vitest";
import { versionBlocks } from "./NativeHistory.js";

const said = (markdown: string) => versionBlocks(markdown).map((b) => ("text" in b ? b.text : b.kind)).join("\n");

it("Aufklappzeile und Kasten zeigen ihren Text, nicht ihr HTML", () => {
  const text = said("<details>\n<summary>Steps</summary>\n\nPack the bag\n\n</details>\n\n<aside>\n\n💡 Mind the gap\n\n</aside>");
  expect(text).toContain("Steps");
  expect(text).toContain("Pack the bag");
  expect(text).toContain("Mind the gap");
  expect(text).not.toMatch(/details|summary|aside|[<>]/);
});

it("in Code bleibt HTML stehen", () => {
  expect(said("```\n<details>\n<summary>Steps</summary>\n</details>\n```")).toContain("<details>\n<summary>Steps</summary>\n</details>");
});

it("ein Bild steht mit seinem Namen da", () => {
  expect(versionBlocks("![Plan](based://asset/1)").some((b) => b.kind === "image")).toBe(false);
});
