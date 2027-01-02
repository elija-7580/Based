// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622: zufällige Abfolgen von Änderungen in Notion und Based (`fixtures/notion-doubt-world.ts`). Jede Zeile des
// letzten Exports ist da, keine Änderung geht verloren, keine Zeile steht in einer fremden Datenbank.
import { expect, it } from "vitest";
import { markdownTree, runWorld } from "./fixtures/notion-doubt-world.js";
import { loadMarkdown } from "./fixtures/notion-zip.js";

const RUNS = Number(process.env.NOTION_RANDOM_RUNS ?? 150), SEEDS = Array.from({ length: RUNS }, (_, i) => i + 1);
const failures = (run: (seed: number) => string | undefined) => SEEDS.flatMap((n) => run(n) ?? []);

it("Markdown, in einen leeren Workspace", () => expect(failures((n) => runWorld(n, loadMarkdown, markdownTree, false))).toEqual([]), 60_000);
it("Markdown, über einen Bestand mit zufälligen Kennungen", () => expect(failures((n) => runWorld(n, loadMarkdown, markdownTree, true))).toEqual([]), 60_000);
