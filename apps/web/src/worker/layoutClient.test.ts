// BSD-262 Teil 1: gemerktes Graph-Layout – deckt es alle Knoten ab, startet das Layout ruhend.
import { describe, expect, it, vi } from "vitest";
import { coversAll, forgetPositions, recalledPositions, rememberPositions, startLayout } from "./layoutClient.js";

describe("Graph-Layout merken (BSD-262)", () => {
  it("merken, wiederfinden, vergessen; nur vollständige Abdeckung zählt", () => {
    forgetPositions();
    expect(recalledPositions()).toBeUndefined();
    rememberPositions({ ids: ["a", "b"], x: Float32Array.from([1, 2]), y: Float32Array.from([3, 4]) });
    expect(recalledPositions()?.ids).toEqual(["a", "b"]);
    expect(coversAll(["a", "b"], recalledPositions())).toBe(true);
    expect(coversAll(["a", "c"], recalledPositions())).toBe(false);
    expect(coversAll([], recalledPositions())).toBe(false);
  });
  it("vollständig bekanntes Layout startet ruhend an denselben Plätzen (ohne Worker)", () => {
    rememberPositions({ ids: ["a", "b"], x: Float32Array.from([10, 20]), y: Float32Array.from([30, 40]) });
    const l = startLayout(["a", "b"], [[0, 1]], undefined, false);
    l.tick(50);
    expect(l.settled).toBe(true);
    expect([l.x[0], l.y[1]]).toEqual([10, 40]);
    forgetPositions();
    const fresh = startLayout(["a", "b"], [[0, 1]], undefined, false);
    expect(fresh.settled).toBe(false);
  });
  it("kommt ein Knoten dazu, bleiben die bekannten genau stehen; nur der neue sucht sich einen Platz", () => {
    forgetPositions();
    rememberPositions({ ids: ["a", "b"], x: Float32Array.from([10, 80]), y: Float32Array.from([30, 40]) });
    const l = startLayout(["a", "b", "c"], [[0, 1], [1, 2]], undefined, false);
    expect(l.settled).toBe(false);
    const start = { x: l.x[2]!, y: l.y[2]! };
    for (let i = 0; i < 400 && !l.settled; i++) l.tick(5);
    expect(l.settled).toBe(true);
    expect([l.x[0], l.y[0], l.x[1], l.y[1]]).toEqual([10, 30, 80, 40]);
    expect(Number.isFinite(l.x[2]!) && Number.isFinite(l.y[2]!)).toBe(true);
    expect(start.x !== 0 || start.y !== 0).toBe(true);
  });
  it("gemerkt wird je Knoten: ein Teilbild (Filter) verdrängt die übrigen Plätze nicht", () => {
    forgetPositions();
    rememberPositions({ ids: ["a", "b", "c"], x: Float32Array.from([1, 2, 3]), y: Float32Array.from([4, 5, 6]) });
    rememberPositions({ ids: ["b"], x: Float32Array.from([20]), y: Float32Array.from([50]) });
    const l = startLayout(["a", "b", "c"], [], undefined, false);
    expect(l.settled).toBe(true);
    expect([l.x[0], l.x[1], l.x[2]]).toEqual([1, 20, 3]);
  });
  it("ein Layout, das noch rechnet, wird durch neue Daten nicht eingefroren", () => {
    forgetPositions();
    const running = startLayout(["a", "b"], [[0, 1]], undefined, false);
    expect(running.settled).toBe(false);
    const next = startLayout(["a", "b"], [[0, 1]], running, false);
    expect(next.settled).toBe(false);
  });
});

describe("Worker fällt aus, zweiter Graph (Astra E18-026, E18-027)", () => {
  class FakeWorker {
    static made: FakeWorker[] = [];
    sent: { type: string; generation: number }[] = [];
    private on = new Map<string, (e: unknown) => void>();
    constructor() { FakeWorker.made.push(this); }
    addEventListener(t: string, f: (e: unknown) => void) { this.on.set(t, f); }
    postMessage(m: { type: string; generation: number }) { this.sent.push(m); }
    terminate() {}
    fire(t: string, e: unknown = {}) { this.on.get(t)?.(e); }
  }
  const settleOf = (l: { settled: boolean; tick(ms: number): void }) => { for (let i = 0; i < 400 && !l.settled; i++) l.tick(5); return l.settled; };

  it("ein zweiter Graph nimmt dem ersten den Worker nicht weg; ohne Worker rechnet der erste hier weiter", () => {
    vi.stubGlobal("Worker", FakeWorker);
    forgetPositions();
    const first = startLayout(["a", "b"], [[0, 1]], undefined);
    const w = FakeWorker.made.at(-1)!;
    expect(w.sent).toHaveLength(1);
    const beside = startLayout(["a", "c"], [[0, 1]], undefined);
    expect(w.sent).toHaveLength(1);
    expect(settleOf(beside)).toBe(true);
    const generation = w.sent[0]!.generation;
    w.fire("message", { data: { type: "positions", generation, x: Float32Array.from([1, 2]), y: Float32Array.from([3, 4]), settled: false, steps: 1 } });
    expect([...first.x]).toEqual([1, 2]);
    w.fire("error");
    expect(settleOf(first)).toBe(true);
    expect(first.positions().x.every(Number.isFinite)).toBe(true);
    first.dispose();
    vi.unstubAllGlobals();
  });
});
