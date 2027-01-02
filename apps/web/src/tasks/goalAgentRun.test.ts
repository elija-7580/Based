// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Was unter der ersten Aufgabe über ihren Lauf steht (#1048): kein Erfolg ohne Antwort, Lücken werden genannt.
import type { Rec, RunData } from "@based/brain";
import { describe, expect, it } from "vitest";
import { lastTaskRun, missingLines, runSentence } from "./goalAgentRun.js";

const PAGE = "page-1";
const run = (data: Partial<RunData>, id = "r"): Rec<RunData> =>
  ({ id, name: "", createdAt: 0, updatedAt: 0, data: { kind: "subagent", agentID: "main", status: "done", startedAt: 1, taskRowID: "row", ...data } as RunData });
const say = (data: Partial<RunData>, here = true): string =>
  runSentence({ run: run({ instructions: `Work only with the page "Plan" (page id ${PAGE}).`, ...data }).data, who: "Main agent", pageID: PAGE, pageTitle: "Plan", here });

const COMPLETE = "Call first.\n\nSource: Plan\nNo access: calendar, mail\nNext step: confirm the time";

describe("verlangte Zeilen", () => {
  it.each([
    ["schlicht", COMPLETE],
    ["fett", "**Source:** Plan\n**No access**: mail\n**Next step:** call"],
    ["als Liste", "- source: Plan\n* NO ACCESS: mail\n3. Next step: call"],
  ])("erkennt sie %s", (_, text) => expect(missingLines(text)).toEqual([]));

  it("eine Zeile ohne Inhalt und ein Wort mitten im Satz zählen nicht", () => {
    expect(missingLines("Source:\nNo access: mail\nMy next step: call")).toEqual(["its source", "a next step"]);
    expect(missingLines("**Source:**\n\nNo access: mail\nNext step: call")).toEqual(["its source"]);
  });
});

describe("Satz zum Stand", () => {
  it("nennt nur eine vollständige Antwort ohne Vorbehalt", () => {
    expect(say({ result: COMPLETE })).toBe("Main agent answered. Compare the answer with “Plan”, then mark the task done yourself.");
    expect(say({ result: "All done!" })).toBe("Main agent answered, but left out its source, what it could not see and a next step. Check the answer before you use it.");
    expect(say({ result: "  " })).toContain("ended without an answer");
    expect(say({})).toContain("ended without an answer");
  });

  it("vermisst nichts, wonach nicht gefragt wurde (anders zugewiesen)", () => {
    expect(say({ result: "All done!", instructions: "Do it" })).toContain("Main agent answered. Compare");
  });

  it("sagt, ob der Lauf auf ein anderes Gerät wartet", () => {
    expect(say({ status: "queued" })).toBe("Assigned. Waiting to start.");
    expect(say({ status: "queued" }, false)).toBe("Assigned. Waiting for a device or server with a model.");
  });

  it.each(["queued", "running", "needsYou", "failed", "cancelled", "done"] as const)("%s: ein Satz ohne Gedankenstrich", (status) => {
    expect(say({ status, result: COMPLETE })).toMatch(/^[A-Z][^–—]+\.$/);
  });
});

it("zeigt den jüngsten Lauf der Aufgabe, nie die Antwort auf einen Kommentar oder den einer anderen", () => {
  const runs = [run({ startedAt: 2 }, "new"), run({ startedAt: 1 }, "old"), run({ startedAt: 3, assignee: "comment:agent:main" }, "reply"), run({ startedAt: 4, taskRowID: "other" }, "other")];
  expect(lastTaskRun(runs, "row")?.id).toBe("new");
  expect(lastTaskRun(runs, "none")).toBeUndefined();
});
