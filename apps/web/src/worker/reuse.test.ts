// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { reuse } from "./reuse.js";

describe("reuse", () => {
  const stand = () => ({ runs: [{ id: "a", data: { status: "running", tags: ["x"] } }, { id: "b", data: { status: "queued", tags: [] } }], main: { model: null }, none: undefined });

  it("gleicher Inhalt gibt das alte Objekt zurück", () => {
    const old = stand();
    expect(reuse(old, stand())).toBe(old);
    expect(reuse(undefined, old)).toBe(old);
  });

  it("nur das Geänderte ist neu, und keins der beiden wird verändert", () => {
    const old = Object.freeze(stand()), next = stand();
    next.runs[1]!.data.status = "running";
    const before = structuredClone(next);
    const out = reuse(old, Object.freeze(next));
    expect(out).toEqual(before);
    expect(out).not.toBe(old);
    expect(out.runs[0]).toBe(old.runs[0]);
    expect(out.runs[1]).not.toBe(old.runs[1]);
    expect(out.runs[1]!.data.tags).toBe(old.runs[1]!.data.tags);
    expect(out.main).toBe(old.main);
    expect(old).toEqual(stand());
  });

  it("Listen: ein neuer Eintrag vorn, Umsortieren und Entfernen behalten die übrigen", () => {
    const old = stand().runs;
    const [a, b] = stand().runs;
    const more = reuse(old, [{ id: "c", data: { status: "queued", tags: [] } }, a!, b!]);
    expect(more.map((r) => r.id)).toEqual(["c", "a", "b"]);
    expect(more[1]).toBe(old[0]);
    expect(more[2]).toBe(old[1]);
    const turned = reuse(old, [b!, a!]);
    expect(turned).not.toBe(old);
    expect(turned[0]).toBe(old[1]);
    const less = reuse(old, [a!]);
    expect(less).toEqual([a]);
    expect(less[0]).toBe(old[0]);
  });

  it("ein eigenes Feld `__proto__` bleibt ein Feld und wird nie zum Prototyp", () => {
    const next = JSON.parse('{"path":"a","__proto__":{"force":true}}') as Record<string, unknown>;
    const out = reuse<Record<string, unknown>>({ path: "a" }, next);
    expect(Object.keys(out)).toEqual(["path", "__proto__"]);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(out.force).toBeUndefined();
  });

  it("fehlend ist nicht dasselbe wie undefined, und Bytes gelten immer als neu", () => {
    const old: { x?: number | undefined } = { x: undefined };
    expect(reuse<{ x?: number | undefined; y?: number }>(old, { y: 1 })).toEqual({ y: 1 });
    const next = {};
    expect("x" in reuse(old, next)).toBe(false);
    const bytes = new Uint8Array([1, 2]);
    const fresh = new Uint8Array([1, 2]);
    expect(reuse({ bytes }, { bytes: fresh }).bytes).toBe(fresh);
    expect(reuse<unknown>([1], { 0: 1 })).toEqual({ 0: 1 });
  });
});
