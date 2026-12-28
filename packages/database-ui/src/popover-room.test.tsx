// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { Popover } from "./ui.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

it("geht die Tastatur auf, kommt die Auswahl über sie (N024)", () => {
  vi.stubGlobal("innerHeight", 800);
  vi.stubGlobal("innerWidth", 1000);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(200);
  const anchor = document.body.appendChild(document.createElement("button"));
  let top = 480;
  anchor.getBoundingClientRect = () => new DOMRect(100, top, 80, 20);
  // Die Zelle lag selbst hinter der Tastatur: Sie rollt erst ins Fenster.
  anchor.scrollIntoView = () => { top = window.innerHeight - 20; };
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() => root.render(<Popover anchor={anchor} onClose={() => {}} label="Pick">x</Popover>));
  const box = () => document.querySelector<HTMLElement>(".dbui-popover")!;
  expect(box().style.top).toBe("504px");
  act(() => { vi.stubGlobal("innerHeight", 400); window.dispatchEvent(new Event("resize")); });
  expect(box().style.top).toBe("176px");
  act(() => root.unmount());
});
