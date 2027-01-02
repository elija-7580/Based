// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MOTION } from "./motion.js";
import { useRowMove } from "./rowMove.js";
import { mount } from "./testDom.js";

const ROW = 20;
/** Versatz, den eine laufende Bewegung gerade hat (jsdom kennt kein Layout). */
const inFlight = new Map<string, number>();
const cancel = vi.fn(() => inFlight.clear());
const animate = vi.fn((_frames: unknown, _timing: unknown) => ({ cancel }));

function List({ names }: { names: string[] }) {
  const { rows, beforeMove } = useRowMove<HTMLUListElement>();
  return <><button onClick={beforeMove}>Sort</button><ul ref={rows}>{names.map((name) => <li key={name}>{name}</li>)}</ul></>;
}

beforeEach(() => {
  vi.spyOn(HTMLLIElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLLIElement) {
    return { top: [...this.parentElement!.children].indexOf(this) * ROW + (inFlight.get(this.textContent!) ?? 0) } as DOMRect;
  });
  Object.assign(HTMLLIElement.prototype, { animate });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLLIElement.prototype, "animate");
  animate.mockClear(); cancel.mockClear(); inFlight.clear();
});

const starts = () => animate.mock.calls.map(([frames]) => (frames as { translate: string }[])[0]!.translate);

it("moves only the rows that change their place, with the shared duration and curve", () => {
  const ui = mount(<List names={["A", "B", "C"]} />);
  try {
    ui.press("Sort");
    ui.render(<List names={["B", "A", "C"]} />);
    expect(starts()).toEqual([`0 ${ROW}px`, `0 ${-ROW}px`]);
    expect(animate.mock.calls[0]).toEqual([[{ translate: `0 ${ROW}px` }, { translate: "0 0" }], { duration: MOTION.base, easing: MOTION.ease }]);
    ui.render(<List names={["C", "B", "A"]} />);
    expect(animate).toHaveBeenCalledTimes(2);
  } finally { ui.unmount(); }
});

it("continues from where a row stands when the order changes again", () => {
  const ui = mount(<List names={["A", "B"]} />);
  try {
    ui.press("Sort");
    ui.render(<List names={["B", "A"]} />);
    animate.mockClear();
    inFlight.set("B", 5).set("A", -5);
    ui.press("Sort");
    ui.render(<List names={["A", "B"]} />);
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(starts()).toEqual(["0 15px", "0 -15px"]);
  } finally { ui.unmount(); }
});

it("stays still with reduced motion", () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce") }));
  const ui = mount(<List names={["A", "B"]} />);
  try {
    ui.press("Sort");
    ui.render(<List names={["B", "A"]} />);
    expect(ui.host.querySelector("li")?.textContent).toBe("B");
    expect(animate).not.toHaveBeenCalled();
  } finally { ui.unmount(); }
});
