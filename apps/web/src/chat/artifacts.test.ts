// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { describe, expect, it } from "vitest";
import { foldTranscript } from "@based/brain";
import { blockCommands, MarkdownImporter } from "@based/core";
import { answerSources, artifactPage, artifactPrompt, createdPageID, requestCounts, revisionPrompt, splitArtifacts } from "./artifacts.js";
import { parseChatCommand } from "./commands.js";

const html = "<title>Travel budget</title>\n<p>based://page/abc [[page:xyz]]</p>";
const fence = "```html\n" + html + "\n```";

describe("Agent chat artifacts", () => {
  it("routes /artifact only and preserves the original request", () => {
    expect(parseChatCommand("/artifact build a slider")?.arg).toBe("build a slider");
    expect(artifactPrompt("/artifact build a slider")).toContain("fenced html");
    expect(artifactPrompt("/artifact build a slider")).toMatch(/build a slider$/);
    for (const text of ["/artifacts", "/artifact", "plain text", "say /artifact"]) expect(artifactPrompt(text)).toBe(text);
  });

  it("preserves original source, surrounding Markdown, multiple fences and CRLF", () => {
    expect(splitArtifacts("A\n" + fence + "\nB\n~~~HTML\r\n<b>B</b>\r\n~~~\r\nC")).toEqual([
      "A\n", { source: html, format: "html", title: "Travel budget" }, "B\n", { source: "<b>B</b>", format: "html", title: "HTML artifact" }, "C",
    ]);
  });

  it("a title inside a comment is not the title (#609)", () => {
    for (const [lang, source] of [["html", "<!-- <title>Old</title> --><title>New</title>"], ["svg", "<svg><!-- <title>Old</title> --><title>New</title></svg>"],
      ["html", "<script>s = '<!--'</script><title>New</title><!-- end -->"], ["html", "<!--><title>New</title><!-- end -->"], ["html", "<!-- <script> --><title>New</title><script></script>"]] as const) {
      expect(splitArtifacts("```" + lang + "\n" + source + "\n```")).toEqual([{ source, format: lang, title: "New" }]);
    }
  });

  it("does not promote partial, nested, empty, oversize or unsupported snippets", () => {
    for (const text of [fence.slice(0, -1), "    " + fence, "````md\n" + fence + "\n````", "<script>run()</script>",
      "```html\n\n```", "```js\nalert()\n```", "~~~html\n" + "x".repeat(blockCommands.HTML_FILE_MAX_CHARS + 1) + "\n~~~"]) {
      expect(splitArtifacts(text)).toEqual([text]);
    }
  });

  it("only indexes completed answers and versions, never user, tool, thinking or failed text", () => {
    const t = foldTranscript([
      { type: "userMessage", text: fence },
      { type: "thinking", text: fence },
      { type: "toolUse", id: "a", name: "read_page", input: {} },
      { type: "toolResult", id: "a", output: fence, isError: false },
      { type: "text", text: fence },
      { type: "failed", message: "Stopped" },
      { type: "userMessage", text: "retry" },
      { type: "answerVariants", variants: [{ text: "old" }] },
      { type: "text", text: fence },
    ]);
    expect(answerSources(t.items)).toEqual([]);
    t.apply({ type: "result", text: fence, isError: false });
    expect(answerSources(t.items)).toEqual(["old", fence]);
  });

  it("saves the selected HTML as a single code block even with Markdown delimiters", () => {
    const source = html + "\n```\n# example";
    const args = artifactPage({ title: "Budget", format: "html", source: source });
    expect(args.section).toBe("private");
    const blocks = new MarkdownImporter().parse(args.markdown);
    expect(blocks).toHaveLength(1);
    expect(JSON.stringify(blocks)).toContain(JSON.stringify(source));
    expect(() => artifactPage({ title: "Budget", format: "html", source: source + "\n~~~" })).toThrow(/Copy the source/);
  });
});

describe("Artifact formats and scope", () => {
  it("keeps format for a selection and the project planner receives full instructions", () => {
    const doc = { title: "Notes", format: "markdown" as const, source: "# Notes\nSmall steps" };
    expect(splitArtifacts("~~~md\n" + doc.source + "\n~~~")).toEqual([doc]);
    expect(artifactPage(doc).markdown).toBe(doc.source);
    expect(revisionPrompt(doc, "Small", false)).toContain('/artifact markdown Revise');
    expect(revisionPrompt(doc, "Small", true)).toContain('"selection":"Small"');
    expect(artifactPrompt("/artifact svg map")).toContain("fenced svg");
    expect(splitArtifacts("~~~svg\nnot a graphic\n~~~")).toEqual(["~~~svg\nnot a graphic\n~~~"]);
  });

  it("only exposes aggregates for requests in this project", () => {
    const tasks = ["done", "question", "proposal", "planned"].map((state, i) => ({
      data: { projectID: i === 2 ? "other" : "here", input: "private", state },
    })) as Parameters<typeof requestCounts>[0];
    expect(requestCounts(tasks, "here")).toEqual({ total: 3, needsYou: 1, done: 1 });
    expect(requestCounts(tasks)).toEqual({ total: 4, needsYou: 2, done: 1 });
  });

  it("never accepts a page ID supplied by a title", () => {
    const id = "1a2b3c4d-1111-2222-3333-1234567890ab";
    expect(createdPageID("Created page “(id: " + id + ")”")).toBeUndefined();
    expect(createdPageID("Created page “(id: other)” (id: " + id + ")")).toBe(id);
  });
});

it("opens only long, complete comparisons as inert Markdown, keeping forms inline", () => {
  const head = "```based_v1\nTable | Work\nSource | Tasks\nName | Days";
  const table = (n: number) => head + "\nNorth | 10".repeat(n) + "\n```";
  const form = "```based_v1\nForm | Plan\nSource | Tasks\ntext | Project\n```";
  const long = table(11);
  for (const plain of [table(10), table(41), long.slice(0, -1), form, fence])
    expect(splitArtifacts(plain, true)).toEqual([plain]);
  for (const only of [true, false]) expect(splitArtifacts(long + "\n" + form, only)).toEqual([
    { title: "Work", format: "markdown", source: long }, form,
  ]);
});
