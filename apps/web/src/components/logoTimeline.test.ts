import { describe, expect, it } from "vitest";
import { LOGO_INTRO_DONE, TIMING, logoIntroFrame } from "./logoTimeline.js";

const steps = (from: number, to: number, by = 8) => Array.from({ length: Math.ceil((to - from) / by) + 1 }, (_, i) => Math.min(to, from + i * by));

describe("Logo-Intro", () => {
  it("beginnt leer", () => {
    expect(logoIntroFrame(0)).toEqual({ draw: 0, dot: 0, done: false });
  });

  it("Reihenfolge: der Strich in einem Zug, dann der Punkt", () => {
    const drawn = steps(0, LOGO_INTRO_DONE).map((t) => logoIntroFrame(t).draw);
    expect(drawn.every((d, i) => i === 0 || d >= drawn[i - 1]!)).toBe(true);
    expect(logoIntroFrame(TIMING.dotStart).dot).toBe(0);
    expect(logoIntroFrame(TIMING.dotStart).draw).toBeGreaterThan(0.99);
  });

  it("der Punkt geht nur wenig über seine Größe hinaus und berührt den Strich nie", () => {
    const sizes = steps(TIMING.dotStart, LOGO_INTRO_DONE, 4).map((t) => logoIntroFrame(t).dot);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...sizes)).toBeGreaterThan(1);
    expect(Math.max(...sizes)).toBeLessThan(1.2); // 8 × 1,2 = 9,6, innen sind 14 frei
  });

  it("endet genau im ruhenden Zeichen, ohne Sprung", () => {
    for (const t of [LOGO_INTRO_DONE, LOGO_INTRO_DONE + 5000, Infinity]) expect(logoIntroFrame(t)).toEqual({ draw: 1, dot: 1, done: true });
    const last = logoIntroFrame(LOGO_INTRO_DONE - 1);
    expect(last.draw).toBe(1);
    expect(last.dot).toBeCloseTo(1, 2);
  });
});
