// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { setFilingQueue, useFilingQueue } from "./filingQueue.js";

it("öffnet, was zuletzt gemeint war, auch wenn die Zeile gleich aussieht (P1-030)", () => {
  const first = vi.fn(), last = vi.fn(), root = createRoot(document.createElement("div"));
  let press = () => undefined as void;
  const Row = () => { const queue = useFilingQueue(); press = () => queue?.open(); return null; };
  setFilingQueue({ title: "Waiting for filing", count: 1, open: first });
  flushSync(() => root.render(<Row />));
  setFilingQueue({ title: "Waiting for filing", count: 1, open: last });
  press();
  expect(first).not.toHaveBeenCalled();
  expect(last).toHaveBeenCalledTimes(1);
  flushSync(() => root.unmount());
  setFilingQueue(undefined);
});
