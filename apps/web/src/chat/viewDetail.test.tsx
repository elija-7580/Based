// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { dismissViewContext, resetViewContext, setRouteContext, useViewDetail, viewContextPrompt, viewContextState } from "./viewContext.js";

function Screen({ id, title }: { id: string | undefined; title: string }) {
  useViewDetail("customer", id, title, "Open: " + title);
  return null;
}

it("stays dismissed while the title of the open thing loads or changes", () => {
  resetViewContext();
  setRouteContext({ key: "customers", label: "Customers", prompt: "List" });
  const root = createRoot(document.createElement("main"));
  const show = (id: string | undefined, title: string) => flushSync(() => root.render(<Screen id={id} title={title} />));
  show("customer:1", "Untitled");
  dismissViewContext();
  show("customer:1", "Acme");
  expect(viewContextState()).toMatchObject({ dismissed: true, context: { label: "Acme" } });
  expect(viewContextPrompt()).toBeUndefined();
  show("customer:2", "Globex");
  expect(viewContextState()).toMatchObject({ dismissed: false, context: { label: "Globex" } });
  show(undefined, "");
  expect(viewContextState().context?.label).toBe("Customers");
  show("customer:2", "Globex");
  flushSync(() => root.unmount());
  expect(viewContextState().context?.label).toBe("Customers");
  resetViewContext();
});
