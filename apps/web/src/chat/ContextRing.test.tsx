// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { mount } from "../shell/testDom.js";
import { ContextRing } from "./ContextRing.js";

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
    expect(document.body.textContent).not.toContain("private example");
  } finally { ui.unmount(); vi.unstubAllGlobals(); }
});
