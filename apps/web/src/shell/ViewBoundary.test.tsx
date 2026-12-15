// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, test, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { ViewBoundary } from "./ViewBoundary.js";
import { diagnosticsLog } from "./diagnostics.js";

test("a broken panel can retry without losing the sibling draft", () => {
  const log = vi.spyOn(diagnosticsLog, "add");
  const host = document.createElement("main");
  const root = createRoot(host);
  let broken = true;
  function Panel() {
    if (broken) throw new Error("private input");
    return <p>Recovered</p>;
  }
  try {
    flushSync(() => root.render(<><input defaultValue="draft" /><ViewBoundary area="Example"><Panel /></ViewBoundary></>));
    expect(log).toHaveBeenCalledWith("error", "View failed: Example");
    const input = host.querySelector("input")!;
    input.value = "unsaved";
    broken = false;
    flushSync(() => host.querySelector("button")!.click());
    expect(host.textContent).toContain("Recovered");
    expect(host.querySelector("input")?.value).toBe("unsaved");
  } finally { root.unmount(); log.mockRestore(); }
});
