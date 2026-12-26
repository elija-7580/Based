// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Pull-Seiten: Das Change-Log wird in Stücken gelesen und die Antwort aus schon geschriebenem JSON zusammengesetzt.
// Beides darf an Inhalt, Grenzen und `more` nichts ändern.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WireRecord } from "@based/core";
import { openNodeDatabase } from "@based/sync/node";
import { pageJSON, SyncService, type PullPage } from "../src/sync.js";
import { auth, get, post, startApp } from "./helpers.js";

const record = (i: number, text = "note"): WireRecord =>
  ({ kind: "block", data: { id: `b${i}`, type: "page", parent: "w", sk: `a${String(i).padStart(6, "0")}`, text, createdAt: 0, updatedAt: 0, stamp: { millis: 1000 + i, counter: 0, node: "dev" } } }) as WireRecord;

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const c of cleanup.splice(0)) await c(); });
const service = () => {
  const s = new SyncService(openNodeDatabase());
  cleanup.push(() => s.close());
  return s;
};
/** Alle Seiten; jede muss weiterkommen und jeden Eintrag genau einmal nennen. */
const readAll = (s: SyncService, limit: number, bytes?: number) => {
  const pages: PullPage[] = [];
  for (let after = 0; ; ) {
    const p = s.pull(after, limit, bytes);
    pages.push(p);
    if (!p.more) return pages;
    expect(p.next).toBeGreaterThan(after);
    after = p.next;
  }
};

describe("Pull-Seiten", () => {
  it("Grenzen rund um ein Stück des Logs: nichts fehlt, nichts doppelt, `more` stimmt", () => {
    for (const total of [1, 1022, 1023, 1024, 1025, 2047, 2048, 2049]) {
      const s = service();
      s.push({ records: Array.from({ length: total }, (_, i) => record(i)), deletions: [] });
      const ids = Array.from({ length: total }, (_, i) => `b${i}`);
      for (const limit of [1022, 1023, 1024, 1025, 5000]) {
        for (const bytes of [undefined, 40_000, 8 * 1024 * 1024]) {
          const pages = readAll(s, limit, bytes);
          expect(pages.flatMap((p) => p.records.map((r) => r.data.id))).toEqual(ids);
          for (const p of pages) expect(p.records.length).toBeLessThanOrEqual(limit);
        }
        expect(readAll(s, limit, 8 * 1024 * 1024)).toEqual(readAll(s, limit));
      }
    }
  });

  it("ohne Angabe des Geräts gilt die größte Seite, gezählt in Bytes", () => {
    const s = service();
    s.push({ records: Array.from({ length: 60 }, (_, i) => record(i, "漢".repeat(100_000))), deletions: [] });
    const pages = readAll(s, 5000);
    expect(pages.flatMap((p) => p.records)).toHaveLength(60);
    // Jede Seite endet mit dem Record, der die Grenze überschreitet.
    for (const p of pages) expect(Buffer.byteLength(pageJSON(p))).toBeLessThan(8 * 1024 * 1024 + 301_000);
  });

  it("große Records: die Seite liest nicht das ganze Log", () => {
    const s = service();
    s.push({ records: Array.from({ length: 4000 }, (_, i) => record(i, "x".repeat(2000))), deletions: [] });
    const changes = vi.spyOn(s.persistence, "changes");
    const p = s.pull(0, 5000, 100_000);
    expect(p.more).toBe(true);
    expect(p.records.length).toBeLessThan(60);
    expect(changes.mock.calls.every(([, limit]) => limit <= 1024)).toBe(true);
    expect(changes).toHaveBeenCalledTimes(1);
  });

  it("zusammengesetzter Text ist zeichengleich mit JSON.stringify", () => {
    const s = service();
    s.push({ records: [record(1, "ü \u2028 \" \\ \u0000"), record(2)], deletions: [{ kind: "block", id: "gone", stamp: { millis: 5, counter: 0, node: "dev" } }] });
    const plain = s.pull(0, 10), sized = s.pull(0, 10, 1_000_000), empty = s.pull(s.seq, 10);
    for (const p of [plain, sized, empty, { ...plain, unreadable: [{ kind: "block", id: "u" }] } as PullPage, { ...plain, incomplete: true }]) {
      expect(pageJSON(p)).toBe(JSON.stringify(p));
      expect(pageJSON(p, { boot: "b" })).toBe(JSON.stringify({ ...p, boot: "b" }));
    }
  });

  it("große Antwort und großer Push laufen gepackt durch einen eigenen Thread, währenddessen antwortet der Server", async () => {
    const app = await startApp();
    cleanup.push(() => app.close());
    const records = Array.from({ length: 5000 }, (_, i) => record(i, `${i} ${Math.random()} ${Math.random()}`));
    expect((await post(`${app.url}/sync/v2/push`, { records, deletions: [] })).status).toBe(200);
    const [packed, ...infos] = await Promise.all([
      get(`${app.url}/sync/v2/pull?after=0&limit=5000`, { ...auth, "Accept-Encoding": "gzip" }),
      ...Array.from({ length: 5 }, () => get(`${app.url}/sync/v2/info`)),
    ]);
    expect(packed.headers.get("content-encoding")).toBe("gzip");
    expect((packed.body as unknown as PullPage).records).toHaveLength(5000);
    expect(infos.every((r) => r.status === 200)).toBe(true);
    // Auflegen mitten im Packen: der Server läuft weiter.
    await Promise.all(Array.from({ length: 5 }, async () => {
      const stop = new AbortController();
      const r = fetch(`${app.url}/sync/v2/pull?after=0&limit=5000`, { headers: { ...auth, "Accept-Encoding": "gzip" }, signal: stop.signal }).catch(() => undefined);
      setTimeout(() => stop.abort(), 5);
      await r;
    }));
    expect((await get(`${app.url}/sync/v2/info`)).status).toBe(200);
  });

  it("viele Wartende: eine Änderung weckt alle mit derselben Nummer und liest das Log nicht je Wartendem", async () => {
    const s = service();
    const waits = Array.from({ length: 50 }, (_, i) => s.wait(s.seq, 5, undefined, `c${i}`));
    const maxSeq = vi.spyOn(s.persistence, "maxSeq");
    s.push({ records: [record(1)], deletions: [] });
    expect(maxSeq.mock.calls.length).toBeLessThan(10);
    expect(new Set(await Promise.all(waits))).toEqual(new Set([s.seq]));
    expect(s.waiting).toBe(0);
  });
});
