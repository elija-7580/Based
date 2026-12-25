import { expect, it } from "vitest";
import { newSwipe, SWIPE_DISTANCE, swipeStep, type SwipeState, type WheelLike } from "./historyGestures.js";

function run(events: Partial<WheelLike>[], start: SwipeState = newSwipe()) {
  let state = start;
  const gos: number[] = [];
  let t = 0, progress = 0;
  for (const e of events) {
    const r = swipeStep(state, { deltaX: 0, deltaY: 0, time: (t += 16), ...e });
    state = r.state;
    progress = r.progress;
    if (r.go) gos.push(r.go);
  }
  return { gos, state, progress };
}

it("Wisch nach rechts (deltaX negativ) geht genau einmal zurück, auch wenn die Geste ausläuft", () => {
  const steps = Array.from({ length: 30 }, () => ({ deltaX: -20 }));
  expect(run(steps).gos).toEqual([-1]);
});

it("Wisch nach links geht vor; ein kurzer Wisch tut nichts und zeigt Fortschritt", () => {
  expect(run(Array.from({ length: 13 }, () => ({ deltaX: 20 }))).gos).toEqual([1]);
  const short = run(Array.from({ length: 5 }, () => ({ deltaX: -20 })));
  expect(short.gos).toEqual([]);
  expect(short.progress).toBeCloseTo(100 / SWIPE_DISTANCE);
});

it("senkrechtes Scrollen und scrollbare Elemente verbrauchen die Geste", () => {
  expect(run([{ deltaY: 30 }, ...Array.from({ length: 30 }, () => ({ deltaX: -20 }))]).gos).toEqual([]);
  expect(run([{ deltaX: -20, blocked: true }, ...Array.from({ length: 30 }, () => ({ deltaX: -20 }))]).gos).toEqual([]);
  expect(run(Array.from({ length: 30 }, () => ({ deltaX: -20, ctrlKey: true }))).gos).toEqual([]);
});

it("nach einer Pause beginnt eine neue Geste", () => {
  const first = run(Array.from({ length: 30 }, () => ({ deltaX: -20 })));
  expect(run([{ deltaX: -4, time: first.state.last + 1000 }, { deltaX: -SWIPE_DISTANCE, time: first.state.last + 1016 }], first.state).gos).toEqual([-1]);
});

it("Richtungswechsel setzt neu an", () => {
  expect(run([...Array.from({ length: 10 }, () => ({ deltaX: -20 })), ...Array.from({ length: 10 }, () => ({ deltaX: 20 }))]).gos).toEqual([]);
});

it("Schwung, der nach dem Aufbau der neuen Ansicht ankommt, geht keinen zweiten Schritt zurück", () => {
  const first = run(Array.from({ length: 12 }, () => ({ deltaX: -20 })));
  expect(first.gos).toEqual([-1]);
  let state = first.state;
  const at = first.state.last + 400; // 400 ms hat die neue Ansicht den Faden belegt
  for (let i = 0; i < 40; i += 1) {
    const r = swipeStep(state, { deltaX: -20, deltaY: 0, time: at + i * 16 });
    state = r.state;
    expect(r.go).toBeUndefined();
  }
  const next = state.last + 300;
  expect(run([{ deltaX: -4, time: next }, { deltaX: -SWIPE_DISTANCE, time: next + 16 }], state).gos).toEqual([-1]);
});

it("auch aufgestauter Schwung nach einer langsamen Ansicht geht keinen zweiten Schritt; danach zählt ein neuer Wisch", () => {
  const first = run(Array.from({ length: 12 }, () => ({ deltaX: -20 })));
  const at = first.state.last + 900; // länger als SWIPE_SETTLE
  const coast = [300, 60, 48, 48, 36, 37, 28, 20, 12, 6, 3, 1];
  const rest = run(coast.map((d, i) => ({ deltaX: -d, time: at + i * 16 })), first.state);
  expect(rest.gos).toEqual([]);
  const again = rest.state.last + 300;
  expect(run([2, 9, 30, 70, 90, 80].map((d, i) => ({ deltaX: -d, time: again + i * 16 })), rest.state).gos).toEqual([-1]);
});
