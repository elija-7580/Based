// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { flushSync } from "react-dom";
import { mount } from "../shell/testDom.js";
import { notesPrompt, PreviewNotes, textTargets } from "./PreviewNotes.js";

afterEach(() => vi.unstubAllGlobals());
it("disambiguates repeated labels and keeps executable source out of text choices", () => {
  const targets = textTargets("<style>.hidden{}</style><button>Pay</button><script>void 0</script><a>Pay</a>");
  expect(targets).toEqual([{ type: "text", text: "Pay", occurrence: 1 }, { type: "text", text: "Pay", occurrence: 2 }]);
  const prompt = notesPrompt("project-a", 3, targets.map((target, i) => ({ target, instruction: "Change " + i })));
  const body = JSON.parse(prompt.split("\n")[1]!);
  expect(body).toMatchObject({ project: "project-a", version: 3, changes: [
    { number: 1, target: { occurrence: 1 } }, { number: 2, target: { occurrence: 2 } },
  ] });
});
it("keeps marks above a scriptless frame, retains a rejected draft and drops stale regions after resize", () => {
  let resize = () => {};
  vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { resize = cb; } observe() {} disconnect() {} });
  const prepare = vi.fn(() => false), cancel = vi.fn();
  const view = mount(<PreviewNotes source="<button>Play</button>" version={1} project="a" prepare={prepare} cancel={cancel} />);
  try {
    const frame = view.host.querySelector("iframe")!;
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.hasAttribute("inert")).toBe(true);
    flushSync(() => frame.dispatchEvent(new Event("load")));
    const el = view.host.querySelector<HTMLElement>(".preview-canvas")!;
    Object.defineProperties(el, { clientWidth: { value: 300, configurable: true }, clientHeight: { value: 200 } });
    el.setPointerCapture = vi.fn();
    const pointer = (kind: string, x: number) => {
      const e = new MouseEvent(kind, { bubbles: true, clientX: x, clientY: x });
      Object.defineProperties(e, { pointerId: { value: 1 }, isPrimary: { value: true } });
      flushSync(() => el.dispatchEvent(e));
    };
    pointer("pointerdown", 10); pointer("pointerup", 50);
    expect(view.host.querySelectorAll(".preview-mark")).toHaveLength(1);
    const field = view.host.querySelector("textarea")!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Bigger");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(prepare).not.toHaveBeenCalled();
    view.press("Add to draft");
    expect(prepare).toHaveBeenCalledOnce();
    expect(field.value).toBe("Bigger");
    Object.defineProperty(el, "clientWidth", { value: 260 });
    flushSync(resize);
    expect(view.host.querySelector(".preview-mark")).toBeNull();
    expect(view.text()).toContain("Mark the affected areas again");
    view.press("Cancel");
    expect(cancel).toHaveBeenCalledOnce();
    expect(prepare).toHaveBeenCalledOnce();
  } finally { view.unmount(); }
});
