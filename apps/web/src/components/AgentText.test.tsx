// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentQuestion, AgentText } from "./AgentText.js";

const text = (html: string) => html.replace(/<!--.*?-->|<[^>]+>/g, "");

describe("AgentText", () => {
  it("zeigt nie Markdown-Zeichen, auch nicht, bevor die Anzeige geladen ist", () => {
    expect(text(renderToString(<AgentText text={"**Two dates** are free:\n- the `9th`\n- the 16th"} />))).toBe("Two dates are free:\n• the 9th\n• the 16th");
  });
  it("trennt das Ergebnis von der Frage am Ende", () => {
    const html = renderToString(<AgentQuestion text={"**Three** venues are free.\nDoes this meet the goal “Book a venue”?"} />);
    expect(html).toContain("<strong>Does this meet the goal “Book a venue”?</strong>");
    expect(text(html)).not.toContain("**");
    expect(renderToString(<AgentQuestion text="Which date?" />)).toBe("<strong>Which date?</strong>");
  });
});
