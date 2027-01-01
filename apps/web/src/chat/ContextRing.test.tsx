// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { mount } from "../shell/testDom.js";
import * as directory from "../editorSlot.js";
import { ContextDetails, ContextRing } from "./ContextRing.js";

it("opens measured detail without revealing the content of tools", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  const ui = mount(<ContextRing events={[
    { type: "toolResult", id: "one", output: "private example", isError: false },
    { type: "usage", inputTokens: 10, outputTokens: 5, context: { source: "acp", used: 15, size: 100 } },
  ]} />);
  try {
    ui.press("Context · 15% used");
    await vi.waitFor(() => expect(document.body.textContent).toContain("85 tokens left"));
    expect(document.body.textContent).toContain("Tool results");
    expect(document.body.textContent).toContain("15 characters");
    expect(document.body.textContent).toContain("Token counts by source are unavailable.");
    expect(document.querySelector<HTMLElement>(".context-source-sizes [aria-hidden]")?.style.width).toBe("100%");
    expect(document.body.textContent).not.toContain("private example");
  } finally { ui.unmount(); vi.unstubAllGlobals(); }
});

it("shows only the recorded measurement time in a compact single reading", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  const ui = mount(<ContextRing events={[
    { type: "usage", at: 1700000000000, inputTokens: 10, outputTokens: 5, context: { source: "acp", used: 15, size: 100 } },
  ]} />);
  try {
    ui.press("Context · 15% used");
    await vi.waitFor(() => expect(document.querySelector(".chat-usage time")?.getAttribute("datetime")).toBe("2023-11-14T22:13:20.000Z"));
    expect(ui.text()).not.toContain("Transcript activity");
    expect(ui.text()).not.toContain("Token change");
  } finally { ui.unmount(); vi.unstubAllGlobals(); }
});

it("links current pages only and never echoes a historical title", () => {
  const page = { id: "one", title: "Current example" };
  const lookup = vi.spyOn(directory, "pageDirectory").mockReturnValue({
    get: (id: string) => id === "one" ? page : undefined,
    subscribe: () => () => undefined,
  } as unknown as ReturnType<typeof directory.pageDirectory>);
  const ui = mount(<ContextDetails label="Context" detail="Reported" events={[
    { type: "userMessage", text: "Example", about: { key: "page:one", label: "Private old label" } },
    { type: "userMessage", text: "Example", about: { key: "page:removed", label: "Private missing label" } },
    { type: "usage", inputTokens: 10, outputTokens: 5, context: { source: "acp", used: 15, size: 100 } },
  ]} />);
  try {
    expect(ui.host.querySelectorAll("a")).toHaveLength(1);
    expect(ui.host.querySelector("a")?.textContent).toBe("Current example");
    expect(ui.text()).not.toContain("Private");
  } finally { ui.unmount(); lookup.mockRestore(); }
});
