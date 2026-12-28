// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { askAbout } from "./askAbout.js";

it("der Reiter sagt, worum es geht, ohne den Titel zu nennen", () => {
  expect(askAbout("project:1").ask).toBe("Ask about this project");
  expect(askAbout("mail:<a@b>").ask).toBe("Ask about this mail");
  expect(askAbout("mail").ask).toBe("Ask about your mail");
  expect(askAbout("drive:file:1").ask).toBe("Ask about this file");
  expect(askAbout("drive:folder:1").ask).toBe("Ask about your files");
  for (const key of [undefined, "home", "graph", "neu:1"]) expect(askAbout(key).ask).toBe("Ask your main agent");
  for (const key of [undefined, "page:1", "tasks"]) expect(askAbout(key).questions.length).toBeGreaterThan(0);
});
