// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { resultLine } from "../src/index.js";

it.each([
  ["schlichter Text bleibt", "Launch confirmed for Monday.", "Launch confirmed for Monday."],
  ["Überschrift tritt hinter den ersten Absatz zurück", "## Offers\n\nThree **offers** need a [reply](https://example.test/a).\n\n- One", "Three offers need a reply."],
  ["nur eine Überschrift", "# Nothing to do", "Nothing to do"],
  ["Einleitung mit Liste", "I found:\n- Paper samples.\n- **Two** quotes\n\nMore text", "I found: Paper samples, Two quotes"],
  ["Liste ohne Einleitung", "- [x] Sent the draft\n- [ ] Call back", "Sent the draft"],
  ["nackte Adresse", "Saved to `based://page/0C0A5E00-0000-4000-8000-000000000001`.", "Saved to linked page."],
  ["Link auf eine Seite behält seinen Text", "Saved to [Packing list](based://page/0C0A5E00-0000-4000-8000-000000000001).", "Saved to Packing list."],
  ["Tabelle", "| Shop | Price |\n| --- | --- |\n| A | 4 |", "Shop · Price"],
  ["nur Code", "```sh\npnpm build\n```", "pnpm build"],
  ["im Link abgeschnitten", "**Done.** See [the full rep](https://exa", "Done. See the full rep"],
  ["Namen mit Unterstrich", "Failed: tool mail_send is missing", "Failed: tool mail_send is missing"],
  ["leer", " \n ", ""],
])("%s", (_, text, line) => expect(resultLine(text)).toBe(line));

it("kürzt an einer Wortgrenze", () => {
  const line = resultLine("word ".repeat(100));
  expect(line.length).toBeLessThanOrEqual(200);
  expect(line).toMatch(/word…$/);
});
