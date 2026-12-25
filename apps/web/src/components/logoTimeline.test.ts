import { describe, expect, it } from "vitest";
import { LOGO_INTRO_DONE, WALK, logoIntroFrame } from "./logoTimeline.js";

const frames = Array.from({ length: LOGO_INTRO_DONE / 5 }, (_, i) => logoIntroFrame(i * 5));

describe("Logo-Intro", () => {
  it("beginnt unsichtbar, ganze Schritte links vom Ziel", () => {
    expect(logoIntroFrame(0)).toMatchObject({ x: -WALK.steps * WALK.stride, opacity: 0, done: false });
    expect(Number.isInteger(WALK.steps)).toBe(true);
  });

  it("geht nur vorwärts und nie über das Ziel hinaus", () => {
    expect(frames.every((f, i) => f.x <= 0 && (i === 0 || f.x >= frames[i - 1]!.x))).toBe(true);
  });

  it("macht genau so viele Schritte wie geplant, die Beine schwingen nur zwischen gestreckt und gekreuzt", () => {
    const crossed = frames.map((f) => f.back / WALK.swingBack);
    expect(Math.min(...crossed)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...crossed)).toBeLessThanOrEqual(1);
    expect(crossed.filter((c, i) => i > 0 && c >= 0.5 && crossed[i - 1]! < 0.5)).toHaveLength(WALK.steps);
    frames.forEach((f, i) => expect(f.front).toBeCloseTo(crossed[i]! * WALK.swingFront, 6));
  });

  it("endet genau im ruhenden Zeichen, ohne Sprung", () => {
    for (const t of [LOGO_INTRO_DONE, LOGO_INTRO_DONE + 5000, Infinity]) expect(logoIntroFrame(t)).toEqual({ x: 0, y: 0, back: 0, front: 0, opacity: 1, done: true });
    const last = logoIntroFrame(LOGO_INTRO_DONE - 1);
    for (const v of [last.x, last.y, last.back, last.front]) expect(Math.abs(v)).toBeLessThan(0.1);
  });
});
