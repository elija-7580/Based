// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kennungen und Fingerabdrücke importierter Inhalte stehen in Workspaces und müssen auf jedes Bit gleich bleiben
// (BSD-569). Verglichen wird mit derselben Rechnung in BigInt und mit festen Werten des Stands vor der Beschleunigung.
import { describe, expect, it } from "vitest";
import { contentFingerprint, derivedID, versionHash, type Block } from "../src/index.js";
import { cpuTime, expectWithinBudget } from "./perf-budget.js";

const M = (1n << 64n) - 1n, PRIME = 0x100000001b3n, GOLDEN = 0x9e3779b97f4a7c15n;
const enc = new TextEncoder();

function fnv(bytes: Uint8Array, a: bigint, b: bigint): [bigint, bigint] {
  for (const x of bytes) {
    a = ((a ^ BigInt(x)) * PRIME) & M;
    b = (((b ^ BigInt(x)) * PRIME) + GOLDEN) & M;
  }
  return [a, b];
}

function plainID(...parts: string[]): string {
  const [a, b] = fnv(enc.encode(parts.join("\u001f")), 0xcbf29ce484222325n, 0x84222325cbf29ce4n);
  const out = [a, b].flatMap((x) => Array.from({ length: 8 }, (_, k) => Number((x >> BigInt(8 * k)) & 0xffn)));
  out[6] = (out[6]! & 0x0f) | 0x50;
  out[8] = (out[8]! & 0x3f) | 0x80;
  const h = out.map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function plainHash(bytes: Uint8Array): string {
  const [a, b] = fnv(bytes, 0xcbf29ce484222325n, 0x84222325cbf29ce4n ^ BigInt(bytes.length));
  const mix = (z: bigint) => {
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & M;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & M;
    return (z ^ (z >> 31n)).toString(16).padStart(16, "0");
  };
  return mix(a) + mix(b ^ a);
}

/** Texte mit Umlauten, Emoji, einzelnen Surrogaten, Trennzeichen und Längen um die Puffergrenze (4096 / 3). */
function texts(count: number): string[] {
  let seed = 11;
  const rnd = (n: number) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % n;
  const letters = ["a", "Z", "0", " ", "/", "\u0000", "\u007f", "\u0080", "ä", "€", "漢", "😀", "\ud83d", "\udc00", "\u001f"];
  const fixed = ["", "ä", "\ud83d", ...[1364, 1365, 1366, 5000].flatMap((n) => ["x".repeat(n), "€".repeat(n), "x".repeat(n - 1) + "😀"])];
  return [...fixed, ...Array.from({ length: count }, () => Array.from({ length: rnd(60) }, () => letters[rnd(3) ? rnd(5) : rnd(letters.length)]!).join(""))];
}

describe("Kennungen und Fingerabdrücke des Imports", () => {
  it("rechnen wie mit 64-Bit-Zahlen", () => {
    const all = texts(2_000);
    for (const [i, t] of all.entries()) {
      const next = all[(i * 7 + 1) % all.length]!;
      expect(derivedID(t)).toBe(plainID(t));
      expect(derivedID("notion", t, next)).toBe(plainID("notion", t, next));
      expect(versionHash(enc.encode(t))).toBe(plainHash(enc.encode(t)));
    }
    const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 31) & 0xff);
    expect(versionHash(bytes)).toBe(plainHash(bytes));
    expect(derivedID()).toBe(plainID());
  });

  it("behalten ihre Werte", () => {
    const block = { id: "0f8a1c2e-1111-5222-8333-444455556666", type: "text", parent: "w", sk: "a", text: "Grüße / 😀", props: { language: "de" }, createdAt: 0, updatedAt: 0 } as unknown as Block;
    expect([derivedID("notion", "b5d665", "3"), derivedID("run-row", "Grüße 😀"), versionHash(enc.encode("Based")), contentFingerprint(block)]).toEqual([
      "9dee4c50-4eb7-5725-bda5-38baede253a5",
      "80874e99-d6d5-5ac8-9d91-4187ce81cbf8",
      "81a0ed39221a9aba39610f18c1ef5453",
      "ea55a304a8da1d269e182fa679fca0db",
    ]);
  });

  it("sind schnell genug für große Importe", () => {
    // vorher rund 600 ms, jetzt 100 ms
    expectWithinBudget("Import", { "100 000 Kennungen": 350 }, () => ({ "100 000 Kennungen": cpuTime(() => {
      for (let i = 0; i < 100_000; i++) derivedID("notion", "b5d665000001b5d665000001", String(i));
    }) }));
  });
});
