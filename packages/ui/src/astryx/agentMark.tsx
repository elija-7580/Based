// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useLayoutEffect, useRef } from "react";

// The three rounded strokes from the approved second preview, in a 24-unit square.
// Only their transforms change. There is no clock running between interactions.
const shapes = {
  home: [[12, 4.5, 12, 19.5], [5.5, 8.25, 18.5, 15.75], [5.5, 15.75, 18.5, 8.25]],
  page: [[5, 7, 19, 7], [5, 12, 16, 12], [5, 17, 11, 17]],
  mail: [[4.5, 7.5, 12, 13.5], [12, 13.5, 19.5, 7.5], [4.5, 18, 19.5, 18]],
  calendar: [[6, 6, 6, 13], [12, 10, 12, 18], [18, 6, 18, 11]],
  tasks: [[4.5, 8.5, 7.5, 11.5], [7.5, 11.5, 13, 5.5], [5, 18, 19, 18]],
  write: [[5, 7, 19, 7], [5, 12, 19, 12], [5, 17, 9, 17]],
  think: [[6, 9, 6, 15], [12, 7, 12, 17], [18, 9, 18, 15]],
  ask: [[12, 5, 12, 13], [12, 5, 12, 13], [12, 18.5, 12, 18.5]],
  done: [[5.5, 12.5, 10, 17], [10, 17, 18.5, 7], [10, 17, 10, 17]],
} as const;
export type AgentShape = keyof typeof shapes;

/** A built stylesheet can express the same token as 350ms or .35s. Web Animations needs milliseconds. */
export function agentDuration(style: Pick<CSSStyleDeclaration, "getPropertyValue">): number {
  const value = style.getPropertyValue("--duration-page").trim();
  return (parseFloat(value) || 0) * (value.endsWith("ms") ? 1 : 1000);
}

export function BasedAgentMark({ shape, working, beat }: { shape: AgentShape; working?: boolean; beat?: string | undefined }) {
  const ref = useRef<HTMLSpanElement>(null);
  const last = useRef(-Infinity);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el?.animate || document.hidden || !working || !beat || performance.now() - last.current < 8000) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    if (reduce.matches) return;
    last.current = performance.now();
    const duration = agentDuration(getComputedStyle(el));
    const wave = Array.from(el.children, (line, i) => line.animate(
      [{ translate: "0 0" }, { translate: "0 -12%" }, { translate: "0 8%" }, { translate: "0 0" }],
      { duration, delay: i * duration / 6 }));
    const stop = () => wave.forEach(a => a.cancel());
    reduce.addEventListener("change", stop);
    document.addEventListener("visibilitychange", stop);
    return () => { stop(); reduce.removeEventListener("change", stop); document.removeEventListener("visibilitychange", stop); };
  }, [working, beat]);
  return <span aria-hidden="true" className="based-agent-mark" data-shape={shape} data-working={working || undefined}>
    <span ref={ref}>{shapes[shape].map(([x, y, endX, endY], i) => {
      const length = Math.hypot(endX - x, endY - y);
      const transform = `translate(${(x + endX - 24) / 2 / 16 * 100}%, ${(y + endY - 24) / 2 / 2.6 * 100}%) rotate(${Math.atan2(endY - y, endX - x)}rad) scaleX(${(length + 2.6) / 16})`;
      return <i key={i} style={{ transform }} />;
    })}</span>
  </span>;
}
