// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Sync-Datenintegrität, Punkt 4: Fehler beim Hochladen von Dateien bleiben erkennbar und werden erneut versucht.
// Die vorhandene Wiederholung (Warteschlange in `meta`, wachsender Abstand) wird hier als Gegenbeispiel festgehalten;
// die übrigen Tests sind Fälle, in denen sie nicht genügte. Protokoll gegen den echten Server: apps/server/test/assets.test.ts.
import { describe, expect, it } from "vitest";
import { ASSET_QUEUE_KEY, AssetSync, MemoryAssetBlobStore, sha256Hex, type AssetMetaStore } from "../src/index.js";

const memoryMeta = (): AssetMetaStore & { values: Map<string, string> } => {
  const values = new Map<string, string>();
  return { values, meta: (k) => values.get(k), setMeta: (k, v) => void (v === undefined ? values.delete(k) : values.set(k, v)) };
};
const bytes = (n: number, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) % 251);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Asset-Routen im Speicher; `hook` kann eine Antwort ersetzen (Fehler, hängende Uploads). */
function assetServer(hook?: (method: string, url: URL) => Response | Promise<Response | undefined> | undefined) {
  const blobs = new Map<string, Uint8Array>();
  const partial = new Map<string, Uint8Array>();
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    calls.push(`${method} ${url.pathname.replace(/[0-9a-f]{64}/, ":hash")}`);
    const hooked = await hook?.(method, url);
    if (hooked) return hooked;
    if (url.pathname === "/sync/v2/info") return json({ protocol: 2, seq: 0, assets: { maxBytes: 1 << 20, chunkBytes: 1 << 20 } });
    const m = /^\/sync\/v2\/asset\/([0-9a-f]{64})(\/status)?$/.exec(url.pathname);
    if (!m) return json({ error: "not found" }, 404);
    const hash = m[1]!;
    if (m[2]) {
      const done = blobs.get(hash);
      return json(done ? { complete: true, received: done.length, size: done.length } : { complete: false, received: partial.get(hash)?.length ?? 0 });
    }
    const offset = Number(url.searchParams.get("offset")), total = Number(url.searchParams.get("total"));
    const chunk = new Uint8Array(init!.body as Uint8Array);
    const have = offset === 0 ? new Uint8Array() : partial.get(hash) ?? new Uint8Array();
    if (have.length !== offset) return json({ received: have.length }, 409);
    const next = new Uint8Array(have.length + chunk.length);
    next.set(have);
    next.set(chunk, have.length);
    if (next.length < total) {
      partial.set(hash, next);
      return json({ complete: false, received: next.length }, 202);
    }
    partial.delete(hash);
    blobs.set(hash, next);
    return json({ complete: true, received: total, size: total });
  };
  return { fetcher, blobs, calls, puts: () => calls.filter((c) => c.startsWith("PUT")).length };
}

const fast = { chunkSize: 100, backoff: { minMs: 10, maxMs: 20 } };
const server = (name: string) => ({ baseURL: `https://${name}.test`, token: "t" });

describe("Sync-Integrität · 4 · Datei-Uploads", () => {
  it("Gegenbeispiel: Serverfehler bleibt sichtbar, die Datei bleibt vorgemerkt und geht von selbst raus – auch nach einem Neustart", async () => {
    let failing = true;
    const s = assetServer((method) => (failing && method === "PUT" ? json({ error: "boom" }, 500) : undefined));
    const meta = memoryMeta(), blobs = new MemoryAssetBlobStore();
    const a = new AssetSync(blobs, meta, { ...fast, fetch: s.fetcher, server: server("a") });
    const ref = await a.add(bytes(250), "a.bin");
    await a.flush();
    expect(a.status()).toMatchObject({ pending: 1, failed: 0, lastError: "http" });
    expect(meta.values.get(ASSET_QUEUE_KEY)).toContain(ref.id);
    a.stop();
    // Neustart: neue Instanz auf derselben Warteschlange, der Server ist wieder gesund.
    failing = false;
    const b = new AssetSync(blobs, meta, { ...fast, fetch: s.fetcher });
    b.configure(server("a"));
    await expect.poll(() => s.blobs.has(ref.id), { timeout: 2000 }).toBe(true);
    await b.flush();
    expect(b.status()).toMatchObject({ pending: 0, failed: 0 });
    expect(meta.values.has(ASSET_QUEUE_KEY)).toBe(false);
    b.stop();
  });

  it("Server bestätigt Stücke, kommt aber nicht voran: der Upload endet mit einem Fehler statt endlos zu senden", async () => {
    const s = assetServer((method) => (method === "PUT" ? json({ complete: false, received: 0 }, 202) : undefined));
    const a = new AssetSync(new MemoryAssetBlobStore(), memoryMeta(), { ...fast, backoff: { minMs: 60_000, maxMs: 60_000 }, fetch: s.fetcher, server: server("a") });
    await a.add(bytes(250), "a.bin");
    const done = await Promise.race([a.flush().then(() => "ended"), new Promise((r) => setTimeout(() => r("still sending"), 1000))]);
    a.stop();
    expect(done).toBe("ended");
    expect(s.puts()).toBeLessThanOrEqual(2);
    expect(a.status()).toMatchObject({ pending: 1, lastError: "http" });
  });

  it("vorgemerkte Datei liegt nicht mehr auf dem Gerät: bleibt als gescheitert sichtbar statt still zu verschwinden", async () => {
    const s = assetServer();
    const blobs = new MemoryAssetBlobStore(), meta = memoryMeta();
    const a = new AssetSync(blobs, meta, { ...fast, fetch: s.fetcher });
    const lost = await a.add(bytes(120, 1), "lost.bin");
    const kept = await a.add(bytes(120, 2), "kept.bin");
    await blobs.delete(lost.id);
    a.configure(server("a"));
    await a.flush();
    a.stop();
    expect(s.blobs.has(kept.id)).toBe(true); // die andere Datei läuft weiter
    expect(a.status()).toMatchObject({ pending: 0, failed: 1 });
    expect(a.queued).toEqual([{ hash: lost.id, size: 120, failed: "missing" }]);
    // C19-2: solange ein Record sie nennt, bleibt die Meldung; danach fällt sie weg.
    expect(a.status()).toMatchObject({ missing: 1, tooLarge: 0 });
    a.dropFailed(new Set([lost.id]));
    expect(a.status().failed).toBe(1);
    a.dropFailed(new Set());
    expect(a.status().failed).toBe(0);
    // Taucht die Datei wieder auf (z. B. erneut hinzugefügt), geht sie beim nächsten Versuch raus.
    await a.add(bytes(120, 1), "lost.bin");
    a.configure(server("a"));
    await a.flush();
    a.stop();
    expect(s.blobs.has(lost.id)).toBe(true);
    expect(a.status()).toMatchObject({ pending: 0, failed: 0 });
  });

  it("Serverwechsel mitten im Upload: was der alte Server bestätigt, gilt nicht für den neuen – die Datei kommt dort an", async () => {
    let release!: () => void, arrived!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const reached = new Promise<void>((r) => (arrived = r));
    const fresh = assetServer();
    // Der alte Server hat die Datei schon; seine Status-Antwort kommt erst nach dem Wechsel an.
    const old = assetServer(async (method, url) => {
      if (url.host !== "old.test") return fresh.fetcher(url.href, { method }); // nach dem Wechsel: der neue Server
      if (!url.pathname.endsWith("/status")) return undefined;
      arrived();
      await held;
      return json({ complete: true, received: 250, size: 250 });
    });
    const data = bytes(250);
    const hash = await sha256Hex(data);
    const fetcher: typeof fetch = (input, init) => (new URL(String(input)).host === "old.test" ? old.fetcher(input, init) : fresh.fetcher(input, init));
    const a = new AssetSync(new MemoryAssetBlobStore(), memoryMeta(), { ...fast, fetch: fetcher, server: server("old") });
    await a.add(data, "a.bin");
    const flushing = a.flush();
    await reached;
    a.configure(server("new"));
    release();
    await flushing;
    await a.flush();
    a.stop();
    expect(fresh.blobs.has(hash)).toBe(true);
    expect(a.status()).toMatchObject({ pending: 0, failed: 0 });
  });

  it("Serverwechsel zwischen zwei Stücken: kein weiteres Stück geht mit altem Stand an den neuen Server", async () => {
    const fresh = assetServer();
    const offsets: string[] = [];
    const switchServer = { run: () => undefined as void };
    const old = assetServer((method) => {
      if (method === "PUT") switchServer.run();
      return undefined;
    });
    const fetcher: typeof fetch = (input, init) => {
      const url = new URL(String(input));
      if (url.host === "old.test") return old.fetcher(input, init);
      if (init?.method === "PUT") offsets.push(url.searchParams.get("offset")!);
      return fresh.fetcher(input, init);
    };
    const data = bytes(250);
    const a = new AssetSync(new MemoryAssetBlobStore(), memoryMeta(), { ...fast, fetch: fetcher, server: server("old") });
    switchServer.run = () => a.configure(server("new"));
    await a.add(data, "a.bin");
    await a.flush();
    await a.flush();
    a.stop();
    expect(offsets).toEqual(["0", "100", "200"]);
    expect(fresh.blobs.has(await sha256Hex(data))).toBe(true);
  });

  it("Serverwechsel: „kennt keine Dateien“ des alten Servers bleibt nicht am neuen hängen", async () => {
    let release!: () => void, arrived!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const reached = new Promise<void>((r) => (arrived = r));
    const fresh = assetServer();
    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.host !== "old.test") return fresh.fetcher(input, init);
      arrived();
      await held;
      return json({ protocol: 2, seq: 0 }); // info ohne `assets`: dieser Server speichert keine Dateien
    };
    const data = bytes(250, 7);
    const a = new AssetSync(new MemoryAssetBlobStore(), memoryMeta(), { ...fast, fetch: fetcher, server: server("old") });
    const ref = await a.add(data, "a.bin");
    const flushing = a.flush();
    await reached;
    a.configure(server("new"));
    release();
    await flushing;
    await expect.poll(() => fresh.blobs.has(ref.id), { timeout: 2000 }).toBe(true);
    await a.flush();
    a.stop();
    expect(a.status()).toMatchObject({ pending: 0 });
    expect(a.status().lastError).toBeUndefined();
  });

  it("ein angehaltener Upload schreibt die Warteschlange seines Nachfolgers nicht mehr", async () => {
    let open!: () => void, arrived!: () => void;
    const held = new Promise<void>((r) => (open = r)), reached = new Promise<void>((r) => (arrived = r));
    const s = assetServer(async (method) => { if (method === "PUT") { arrived(); await held; } return undefined; });
    const meta = memoryMeta(), blobs = new MemoryAssetBlobStore();
    const old = new AssetSync(blobs, meta, { ...fast, server: server("one"), fetch: s.fetcher });
    await old.add(bytes(10), "a");
    const running = old.flush();
    await reached;
    old.stop();
    const next = new AssetSync(blobs, meta, fast);
    const b = await next.add(bytes(20, 2), "b");
    open();
    await running;
    expect((JSON.parse(meta.values.get(ASSET_QUEUE_KEY)!) as { hash: string }[]).map((q) => q.hash)).toContain(b.id);
  });

  it("lässt sich die Warteschlange beim Start nicht lesen, wird sie nicht durch eine leere ersetzt", async () => {
    const meta = memoryMeta(), blobs = new MemoryAssetBlobStore();
    const a = await new AssetSync(blobs, meta, fast).add(bytes(10), "a");
    const read = meta.meta;
    let failing = true;
    meta.meta = (k) => { if (failing) throw new Error("disk I/O error"); return read(k); };
    const again = new AssetSync(blobs, meta, fast);
    expect(() => again.configure(undefined)).toThrow();
    failing = false;
    const b = await again.add(bytes(20, 2), "b");
    expect(again.queued.map((q) => q.hash)).toEqual([a.id, b.id]);
    expect((JSON.parse(meta.values.get(ASSET_QUEUE_KEY)!) as { hash: string }[]).map((q) => q.hash)).toEqual([a.id, b.id]);
  });

  it("alles noch einmal anbieten: was sich nicht speichern ließ, gilt nicht als vorgemerkt – auch bei sehr vielen Dateien", async () => {
    const meta = memoryMeta(), blobs = new MemoryAssetBlobStore();
    const hashes = Array.from({ length: 200_000 }, (_, i) => i.toString(16).padStart(64, "0"));
    blobs.list = async () => hashes;
    const sync = new AssetSync(blobs, meta, fast);
    const write = meta.setMeta;
    meta.setMeta = () => { throw new Error("disk full"); };
    await expect(sync.enqueueAll()).rejects.toThrow("disk full");
    meta.setMeta = write;
    await sync.enqueueAll();
    expect((JSON.parse(meta.values.get(ASSET_QUEUE_KEY)!) as unknown[]).length).toBe(hashes.length);
  });

  it.each([{ complete: "false" }, { complete: true, size: 3 }])("%j ist keine Bestätigung: die Datei bleibt vorgemerkt", async (reply) => {
    const s = assetServer((method, url) => (method === "PUT" || url.pathname.endsWith("/status") ? json(reply) : undefined));
    const sync = new AssetSync(new MemoryAssetBlobStore(), memoryMeta(), { ...fast, server: server("one"), fetch: s.fetcher });
    await sync.add(bytes(10), "a");
    await sync.flush();
    sync.stop();
    expect(sync.status()).toMatchObject({ pending: 1, lastError: "http" });
  });
});
