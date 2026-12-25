// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { mentionMarkdown } from "./NativeFields.js";

it("eigene Kommentare bleiben Klartext, nur Erwähnungen sind Links", () => {
  expect(mentionMarkdown("2 * 3 _is_ [6] see [Lease *2*](based://page/a1)!")).toBe("2 \\* 3 \\_is\\_ \\[6\\] see [Lease *2*](based://page/a1)!");
});
