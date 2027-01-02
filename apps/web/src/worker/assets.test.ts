// BSD-78: Dateien über die Worker-Schnittstelle – zwei Store-Hosts (Geräte) an einem nachgebauten Sync-Server
// (nur die Asset-Routen und leere Sync-Antworten), dazu die Editor-Brücke (assetBridge.ts).
import { MemoryAssetBlobStore, openWorkspace, sha256Hex } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it } from "vitest";
import { assetNotice, assetsLabel, createAssetBridge } from "../assetBridge.js";
import { syncChatPages } from "../chat/pageRead.js";
import { anyDirtyDraft } from "../shell/draftGuard.js";
import { StoreClient } from "./client.js";
import { readFileSync } from "node:fs";
import { assetIDsInStore, blockCommands, makeBlock, MemoryAssetSink, type SavedTemplate } from "@based/core";
import { MemoryAssetStore } from "./assets.js";
import { drainDeferred, packImportPayload, prepareFiles, StreamingAssetSink, type ImportFile } from "./importer.js";
import { StoreHost } from "./host.js";
import "./features.js"; // schon übersetzt, bevor die Uhr eines Tests läuft (der Host lädt ihn sonst erst im Test)
import type { Endpoint, Event, RequestMessage, StatusInfo } from "./protocol.js";

/** Asset-Routen wie apps/server (dort gegen den echten Server getestet), hier nur so viel wie der Client braucht. */
function fakeServer() {
  const blobs = new Map<string, Uint8Array>();
  const partial = new Map<string, Uint8Array>();
  const state = { offline: false, puts: 0 };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetcher: typeof fetch = async (input, init) => {
    if (state.offline) throw new TypeError("Failed to fetch");
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const m = /^\/sync\/v2\/asset\/([0-9a-f]{64})(\/status)?$/.exec(url.pathname);
    if (url.pathname === "/sync/v2/info") return json({ protocol: 2, seq: 0, oldestSeq: 0, assets: { maxBytes: 1 << 20, chunkBytes: 1 << 20 } });
    if (url.pathname === "/sync/v2/pull") return json({ records: [], deletions: [], next: 0, more: false });
    if (url.pathname === "/sync/v2/push") return json({ newer: [], seq: 0, deleted: [] });
    if (url.pathname === "/sync/v2/wait") return new Promise((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))));
    if (!m) return json({ error: "not found" }, 404);
    const hash = m[1]!;
    if (m[2]) {
      const done = blobs.get(hash);
      return json(done ? { complete: true, received: done.length, size: done.length } : { complete: false, received: partial.get(hash)?.length ?? 0 });
    }
    if (method === "PUT") {
      state.puts += 1;
      const offset = Number(url.searchParams.get("offset")), total = Number(url.searchParams.get("total"));
      const chunk = new Uint8Array(init!.body as Uint8Array);
      const have = offset === 0 ? new Uint8Array() : partial.get(hash) ?? new Uint8Array();
      if (have.length !== offset) return json({ error: "offset does not match", received: have.length }, 409);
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
    }
    const blob = blobs.get(hash);
    if (!blob) return json({ error: "not found" }, 404);
    const r = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get("range") ?? "");
    return r ? new Response(blob.slice(Number(r[1]), Number(r[2]) + 1), { status: 206 }) : new Response(blob.slice(), { status: 200 });
  };
  return { fetcher, blobs, state };
}

type Fn<T> = (e: { data: T }) => void;
let hosts: StoreHost[] = [];
afterEach(() => {
  hosts.forEach((h) => h.stop());
  hosts = [];
});

function device(fetcher: typeof fetch, extra: Partial<ConstructorParameters<typeof StoreHost>[0]> = {}) {
  const toHost = new Set<Fn<RequestMessage>>();
  const toClient = new Set<Fn<Event>>();
  const statuses: StatusInfo[] = [];
  const endpoint: Endpoint<Event, RequestMessage> = {
    postMessage: (m) => setTimeout(() => toHost.forEach((f) => f({ data: structuredClone(m) }))),
    addEventListener: (_t, f) => toClient.add(f),
    removeEventListener: (_t, f) => toClient.delete(f),
  };
  const host = new StoreHost({
    post: (e) => {
      if (e.type === "status") statuses.push(e.status);
      const copy = structuredClone(e);
      setTimeout(() => toClient.forEach((f) => f({ data: copy })));
    },
    open: async ({ device: d }) => ({ ...openWorkspace(openNodeDatabase(), { device: d }), persistent: true }),
    fetch: fetcher,
    syncTiming: { intervalMs: 60_000, waitTimeoutSeconds: 1, pushDelayMs: 5 },
    assetTiming: { chunkSize: 400, backoff: { minMs: 20, maxMs: 40 } },
    ...extra,
  });
  hosts.push(host);
  let queue = Promise.resolve();
  toHost.add((e) => {
    queue = queue.then(() => host.handle(e.data));
  });
  return { host, client: new StoreClient(endpoint), statuses };
}

const sync = { url: "https://sync.example", token: "t" };
const png = (n: number) => {
  const b = new Uint8Array(n);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (let i = 8; i < n; i++) b[i] = (i * 31) % 251;
  return b;
};

describe("Dateien über den Store-Worker", () => {
  it("Gerät A speichert und lädt hoch, Gerät B holt bei Bedarf; Status zeigt die Übertragung", async () => {
    const server = fakeServer();
    const a = device(server.fetcher), b = device(server.fetcher);
    await a.client.init({ sync });
    await b.client.init({ sync });
    const data = png(1000);
    const info = await a.client.assetPut("foto.png", data.slice().buffer, "image/png");
    expect(info).toEqual({ id: await sha256Hex(data), name: "foto.png", size: 1000, mime: "image/png" });
    // sofort lokal lesbar, auch ohne Server
    const local = await a.client.assetGet(info.id);
    expect(local.ok && new Uint8Array(local.bytes)).toEqual(data);
    await expect.poll(() => server.blobs.has(info.id)).toBe(true);
    expect(server.state.puts).toBe(3); // 400 + 400 + 200
    expect(a.statuses.some((s) => s.assets?.uploads === 1)).toBe(true);
    await expect.poll(() => a.host.status().assets).toBeUndefined();

    const got = await b.client.assetGet(info.id);
    expect(got.ok && new Uint8Array(got.bytes)).toEqual(data);
    expect(await b.host.assets!.hasLocal(info.id)).toBe(true);
    // unbekannte Datei bzw. Datei aus der Swift-App: Grund statt Ausnahme
    expect(await b.client.assetGet("f".repeat(64))).toMatchObject({ ok: false, code: "missing" });
    expect(await b.client.assetGet("0F2B6C1E-1111-4222-8333-444455556666")).toMatchObject({ ok: false, code: "not-addressable" });
  });

  it("offline hochgeladen: wartet in der Warteschlange (Status „paused“) und geht später von selbst raus", async () => {
    const server = fakeServer();
    server.state.offline = true;
    const a = device(server.fetcher);
    await a.client.init({ sync });
    const info = await a.client.assetPut("notiz.png", png(500).buffer);
    await expect.poll(() => a.host.status().assets).toMatchObject({ uploads: 1, paused: "offline" });
    expect(assetsLabel(a.host.status().assets)).toBe("1 file waiting to upload (offline)");
    server.state.offline = false;
    await expect.poll(() => server.blobs.has(info.id), { timeout: 3000 }).toBe(true);
    await expect.poll(() => a.host.status().assets).toBeUndefined();
  });

  it("ohne Server: Datei bleibt lokal und vorgemerkt; nach dem Verbinden wird sie hochgeladen", async () => {
    const server = fakeServer();
    const a = device(server.fetcher);
    await a.client.init({});
    const info = await a.client.assetPut("lokal.png", png(300).buffer);
    expect((await a.client.assetGet(info.id)).ok).toBe(true);
    // BSD-368: ohne Server keine Anzeige „uploading“ – vorgemerkt bleibt die Datei trotzdem.
    expect(a.host.status().assets).toBeUndefined();
    expect(a.host.assets!.queued.map((q) => q.hash)).toEqual([info.id]);
    expect(server.state.puts).toBe(0);
    await a.client.setSync(sync);
    await expect.poll(() => server.blobs.has(info.id)).toBe(true);
  });

  it("Editor-Brücke: Schon während die Datei gelesen wird, zählt der Upload als ungespeichert; scheitert das Lesen, nicht mehr", async () => {
    const a = device(fakeServer().fetcher);
    await a.client.init({});
    const bridge = createAssetBridge(a.client, { createObjectURL: () => "blob:test" });
    let read = (_bytes: ArrayBuffer) => {}, breaks = (_error: unknown) => {};
    const slow = (bytes: Promise<ArrayBuffer>) => Object.assign(new File(["x"], "bild.png", { type: "image/png" }), { arrayBuffer: () => bytes });
    const done = bridge.uploadFile(slow(new Promise((resolve) => { read = resolve; })));
    const failed = bridge.uploadFile(slow(new Promise((_, reject) => { breaks = reject; })));
    expect(a.client.unsavedWrites).toBe(0);
    expect(anyDirtyDraft()).toBe(true);
    read(new Uint8Array(png(70)).buffer);
    await done;
    expect(anyDirtyDraft()).toBe(true);
    breaks(new DOMException("gone", "NotReadableError"));
    await expect(failed).rejects.toThrow("gone");
    expect(anyDirtyDraft()).toBe(false);
  });

  it("Editor-Brücke: Upload ergibt based-asset:<hash>; fehlende Datei bleibt Platzhalter und erscheint, sobald sie da ist", async () => {
    const server = fakeServer();
    const a = device(server.fetcher), b = device(server.fetcher);
    await a.client.init({});
    await b.client.init({ sync });
    const made: Blob[] = [];
    const createObjectURL = (blob: Blob) => `blob:test/${made.push(blob)}`;
    const data = png(700);
    const bridgeA = createAssetBridge(a.client, { createObjectURL });
    const url = await bridgeA.uploadFile(new File([data], "bild.png", { type: "image/png" }));
    expect(url).toBe(`based-asset:${await sha256Hex(data)}`);
    expect(await bridgeA.resolveFileUrl(url)).toBe("blob:test/1");
    expect(await bridgeA.resolveFileUrl("https://example.com/x.png")).toBe("https://example.com/x.png");

    // B kennt den Block schon, die Datei ist noch nicht auf dem Server (A hat keinen Server eingestellt).
    const notes: string[] = [];
    const removed: string[] = [];
    const el = {
      tagName: "IMG",
      setAttribute: (k: string, v: string) => void (k === "data-asset-state" && notes.push(v)),
      removeAttribute: (k: string) => void removed.push(k),
      getAttribute: () => url,
    } as unknown as Element;
    const bridgeB = createAssetBridge(b.client, { createObjectURL, retry: { minMs: 20, maxMs: 40 }, elements: () => [el] });
    let resolved: string | undefined;
    const p = bridgeB.resolveFileUrl(url).then((u) => (resolved = u));
    await expect.poll(() => notes.includes("missing")).toBe(true);
    expect(resolved).toBeUndefined();
    await a.client.setSync(sync);
    await p;
    expect(resolved).toBe("blob:test/2");
    expect(made[1]!.type).toBe("image/png");
    expect(new Uint8Array(await made[1]!.arrayBuffer())).toEqual(data);
    expect(notes[0]).toBe("loading");
    expect(removed).toContain("data-asset-state"); // Platzhalter weg, sobald das Bild da ist
    // Nicht übertragbare Datei: kein endloses Warten.
    await expect(bridgeB.resolveFileUrl("based-asset:0F2B6C1E-1111-4222-8333-444455556666")).rejects.toThrow(/only stored on the device/);
  });

  it("Texte der Anzeige", () => {
    expect(assetsLabel(undefined)).toBe("");
    expect(assetsLabel({ uploads: 2, downloads: 1, failed: 1, tooLarge: 1 })).toBe("2 files uploading · 1 file downloading · 1 file too large for the server");
    expect(assetsLabel({ uploads: 0, downloads: 0, failed: 3, tooLarge: 1, missing: 1 })).toBe("1 file too large for the server · 1 file missing on this device · 1 file not accepted by the server");
    expect(assetNotice("missing")).toMatch(/hasn't been uploaded yet/);
    expect(assetNotice("something-else")).toMatch(/can't be loaded/);
  });
});

// BSD-230: importierte Dateien gehen über den Sync (ein Speicher, ein Weg).
function notionExport(): ImportFile[] {
  const fx = JSON.parse(readFileSync(new URL("../../../../fixtures/import/notion-html.utc.json", import.meta.url), "utf8")) as { cases: { input: { files?: { path: string; text?: string; base64?: string }[] } }[] };
  return fx.cases[0]!.input.files!.map((f) => ({ path: "Export/" + f.path, data: f.base64 !== undefined ? Uint8Array.from(Buffer.from(f.base64, "base64")) : new TextEncoder().encode(f.text ?? "") }));
}
const isHash = (id: string) => /^[0-9a-f]{64}$/.test(id);

describe("Dateien aus Importen (BSD-230)", () => {
  it("Import legt Dateien inhaltsadressiert ab und lädt sie hoch; Gerät B sieht das Bild", async () => {
    const server = fakeServer();
    const a = device(server.fetcher, { migrateDelayMs: 60_000 }), b = device(server.fetcher, { migrateDelayMs: 60_000 });
    await a.client.init({ sync });
    await b.client.init({ sync });
    const payload = prepareFiles(notionExport(), { assets: new MemoryAssetSink() });
    expect(payload.files?.length).toBeGreaterThan(0);
    // BSD-665: verpackt wie aus dem Import-Worker (Dateien bleiben eigene Puffer)
    const summary = await a.client.commitImport(packImportPayload(structuredClone(payload)).payload);
    expect(summary.warnings.filter((w) => w.includes("couldn't be saved"))).toEqual([]);
    const ids = [...assetIDsInStore(a.host.ws!.store)];
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every(isHash)).toBe(true);
    await expect.poll(() => ids.every((id) => server.blobs.has(id))).toBe(true);
    const got = await b.client.assetGet(ids[0]!);
    expect(got.ok).toBe(true);
  });

  it("BSD-254: Dateien einzeln vor dem Schreiben abgelegt (importAsset), commitImport schreibt die Verweise um", async () => {
    const server = fakeServer();
    const a = device(server.fetcher, { migrateDelayMs: 60_000 });
    await a.client.init({ sync });
    const sent: Promise<void>[] = [], run = a.client.importRun();
    const payload = prepareFiles(notionExport(), { assets: new StreamingAssetSink((f) => sent.push(run.asset({ ...f, data: f.data.slice() }))) });
    expect(payload.files).toBeUndefined();
    expect(payload.assets).toBeGreaterThan(0);
    await Promise.all(sent);
    await run.commit(structuredClone(payload));
    const ids = [...assetIDsInStore(a.host.ws!.store)];
    expect(ids.length).toBe(payload.assets);
    expect(ids.every(isHash)).toBe(true);
    await expect.poll(() => ids.every((id) => server.blobs.has(id))).toBe(true);
  });

  it("Migration: alte Import-Dateien aus IndexedDB wandern in den Sync, Verweise werden umgeschrieben", async () => {
    const server = fakeServer();
    const imported = new MemoryAssetStore();
    const data = png(300);
    await imported.put("old-uuid-1", { data, name: "foto.png", mime: "image/png" });
    const a = device(server.fetcher, { importedAssets: imported, migrateDelayMs: 60_000, open: async ({ device: d }) => ({ ...openWorkspace(openNodeDatabase(), { device: d }), persistent: true, assets: new MemoryAssetBlobStore() }) });
    const { homePageID } = await a.client.init({ sync });
    const store = a.host.ws!.store;
    store.transact("add", (tx) => {
      tx.put({ kind: "block", data: makeBlock({ id: "img-1", type: "image", parent: "b:" + homePageID, sk: "zz", props: { asset: { id: "old-uuid-1", name: "foto.png", size: 300, mime: "image/png" } } }, store.now()) });
      tx.put({ kind: "block", data: makeBlock({ id: "gone-1", type: "image", parent: "b:" + homePageID, sk: "zzz", props: { asset: { id: "missing-uuid", name: "x.png" } } }, store.now()) });
    });
    const incomplete = await a.client.exportWorkspace("archive");
    expect(incomplete.missingAttachments).toBe(1);
    expect(incomplete.summary).toContain("Incomplete archive. 1 attached file missing");
    expect(incomplete.name).toContain("(incomplete).based.zip");
    expect(await a.host.migrateImportedAssets()).toBe(1);
    const hash = await sha256Hex(data);
    expect(store.blocks.get("img-1")!.props!.asset!.id).toBe(hash);
    expect(store.blocks.get("gone-1")!.props!.asset!.id).toBe("missing-uuid");
    expect(await imported.has("old-uuid-1")).toBe(false);
    const got = await a.client.assetGet(hash);
    expect(got.ok && new Uint8Array(got.bytes)).toEqual(data);
    await expect.poll(() => server.blobs.has(hash)).toBe(true);
    expect(await a.host.migrateImportedAssets()).toBe(0);
  });

  it("Migration: ohne Dateispeicher auf dem Gerät, oder wenn die Verweise nicht gespeichert werden, bleiben die Originale", async () => {
    for (const assets of [undefined, new MemoryAssetBlobStore()]) {
      const imported = new MemoryAssetStore();
      await imported.put("old-uuid-1", { data: png(300), name: "foto.png", mime: "image/png" });
      const a = device(fakeServer().fetcher, { importedAssets: imported, migrateDelayMs: 60_000, open: async ({ device: d }) => ({ ...openWorkspace(openNodeDatabase(), { device: d }), persistent: true, ...(assets ? { assets } : {}) }) });
      const { homePageID } = await a.client.init({});
      const store = a.host.ws!.store;
      store.transact("add", (tx) => tx.put({ kind: "block", data: makeBlock({ id: "img-1", type: "image", parent: "b:" + homePageID, sk: "zz", props: { asset: { id: "old-uuid-1", name: "foto.png", size: 300, mime: "image/png" } } }, store.now()) }));
      if (assets) a.host.ws!.persistence.write = () => { throw new Error("disk full"); };
      expect(await a.host.migrateImportedAssets()).toBe(0);
      expect(await imported.has("old-uuid-1")).toBe(true);
      expect(store.blocks.get("img-1")!.props!.asset!.id).toBe("old-uuid-1");
    }
  });
});

// BSD-283: Gegendruck zwischen Import-Worker und Store-Worker, Aufräumen nach Abbruch.
describe("Großer Import: Gegendruck und Abbruch (BSD-283)", () => {
  type Blobs = { has(hash: string): Promise<boolean> };
  const blobsOf = (h: StoreHost) => (h as unknown as { assets: { blobs: Blobs; queued: readonly { hash: string }[] } }).assets;

  it("Lazy-Sammler liest Dateien erst beim Abarbeiten; Fenster begrenzt Bytes und Dateien unterwegs", async () => {
    const sink = new StreamingAssetSink(() => { throw new Error("nichts sofort senden"); }, { lazy: true });
    let loads = 0;
    for (let i = 0; i < 20; i++) sink.importLazy!({ size: 10, load: () => { loads += 1; return new Uint8Array(10).fill(i); } }, `f${i}.png`, undefined);
    expect(loads).toBe(0);
    expect(sink.count).toBe(20);
    const pending: (() => void)[] = [];
    let inFlight = 0, maxInFlight = 0, acked = 0, maxAhead = 0;
    const draining = drainDeferred(sink, () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise<void>((resolve) => pending.push(() => { inFlight -= 1; acked += 1; resolve(); }));
    }, { windowBytes: 30, windowFiles: 8 });
    for (let round = 0; round < 40 && (pending.length > 0 || loads < 20); round++) {
      await new Promise((r) => setTimeout(r, 0));
      maxAhead = Math.max(maxAhead, loads - acked);
      pending.shift()?.();
    }
    expect(await draining).toBe(0);
    expect(loads).toBe(20);
    expect(maxInFlight).toBeLessThanOrEqual(3); // 30 Bytes / 10 Bytes je Datei
    expect(maxAhead).toBeLessThanOrEqual(3); // gelesen wird erst, wenn Platz im Fenster ist
    expect(sink.deferred).toEqual([]);
  });

  it("Unlesbare Dateien werden gezählt, nicht gesendet", async () => {
    const sink = new StreamingAssetSink(() => undefined, { lazy: true });
    sink.importLazy!({ size: 5, load: () => undefined }, "a.png", undefined);
    sink.importLazy!({ size: 5, load: () => { throw new Error("kaputt"); } }, "b.png", undefined);
    sink.importLazy!({ size: 5, load: () => new Uint8Array(5) }, "c.png", undefined);
    const sent: string[] = [];
    expect(await drainDeferred(sink, async (a) => { sent.push(a.name); })).toBe(2);
    expect(sent).toEqual(["c.png"]);
  });

  it("Notion-Export: Dateien gehen zurückgestellt durch, Records zeigen auf sie; Größenlimit greift vor dem Lesen", async () => {
    const emitted: string[] = [];
    const sink = new StreamingAssetSink((a) => emitted.push(a.id), { lazy: true });
    const payload = prepareFiles(notionExport(), { assets: sink });
    expect(emitted).toEqual([]);
    expect(sink.deferred.length).toBe(payload.assets);
    expect(payload.assets).toBeGreaterThan(0);
    const tiny = new StreamingAssetSink(() => undefined, { lazy: true });
    const limited = prepareFiles(notionExport(), { assets: tiny, maxAssetBytes: 1 });
    expect(tiny.deferred.length).toBe(0);
    expect(JSON.stringify(limited.notion)).toContain("larger than the");
  });

  it("C18-4, E18-008: Bricht ein Import ab, behält ein anderer (Notion oder ein zweites Fenster) Zuordnung und Dateien", async () => {
    const server = fakeServer();
    server.state.offline = true;
    const a = device(server.fetcher, { migrateDelayMs: 60_000 });
    await a.client.init({ sync });
    const bytes = png(77), hash = await sha256Hex(bytes), other = png(78);
    const mine = a.client.importRun(), theirs = a.client.importRun();
    await theirs.asset({ id: "p1", name: "a.png", data: bytes.slice() });
    await mine.asset({ id: "p1", name: "a.png", data: bytes });
    await theirs.asset({ id: "p2", name: "b.png", data: other });
    expect(await theirs.discard()).toBe(1);
    const blobs = blobsOf(a.host).blobs;
    expect([await blobs.has(hash), await blobs.has(await sha256Hex(other))]).toEqual([true, false]);
    // Der Letzte, der sie braucht, räumt sie weg.
    expect(await mine.discard()).toBe(1);
    expect(await blobs.has(hash)).toBe(false);
  });

  it("Abbruch: schon abgelegte neue Dateien werden entfernt, vorher vorhandene und benutzte bleiben", async () => {
    const server = fakeServer();
    server.state.offline = true;
    const a = device(server.fetcher, { migrateDelayMs: 60_000 });
    await a.client.init({ sync });
    // Erster Import vollständig: seine Dateien sind benutzt.
    const first = new StreamingAssetSink(() => undefined, { lazy: true });
    const p1 = prepareFiles(notionExport(), { assets: first }), run = a.client.importRun(), again = a.client.importRun();
    await drainDeferred(first, (f) => run.asset({ ...f, data: f.data.slice() }));
    await run.commit(structuredClone(p1));
    const used = [...assetIDsInStore(a.host.ws!.store)];
    expect(used.length).toBeGreaterThan(0);
    // Zweiter Import (dieselben Dateien + eine neue), dann Abbruch.
    const second = new StreamingAssetSink(() => undefined, { lazy: true });
    prepareFiles(notionExport(), { assets: second });
    const extra = png(123);
    second.importLazy!({ size: extra.length, load: () => extra }, "neu.png", undefined);
    await drainDeferred(second, (f) => again.asset({ ...f, data: f.data.slice() }));
    const extraHash = await sha256Hex(extra);
    const assets = blobsOf(a.host);
    expect(await assets.blobs.has(extraHash)).toBe(true);
    expect(await again.discard()).toBe(1);
    expect(await assets.blobs.has(extraHash)).toBe(false);
    expect(assets.queued.map((q) => q.hash)).not.toContain(extraHash);
    for (const id of used) expect(await assets.blobs.has(id)).toBe(true);
    // Nichts mehr zu tun.
    expect(await again.discard()).toBe(0);
  });
});

// BSD-252: Echtzeit-Text erst, wenn die lokalen Änderungen einer Seite gepusht sind.
describe("pendingLocal (BSD-252)", () => {
  it("pushes the selected new page before a subscription turn even with delayed automatic sync", async () => {
    const server = fakeServer();
    const { client } = device(server.fetcher, { syncTiming: { intervalMs: 60_000, pushDelayMs: 60_000 } });
    const { homePageID } = await client.init({ sync });
    await expect.poll(() => client.getState().status.state).toBe("synced");
    const id = await client.command({ op: "createPage", parent: homePageID!, title: "Test page" });
    expect(typeof id).toBe("string");
    expect(await client.pendingLocal(String(id))).toBe(true);
    await syncChatPages(client, "page:" + String(id), "", new AbortController().signal);
    expect(await client.pendingLocal(String(id))).toBe(false);
  });

  it("lokale, nicht gepushte Änderung an einer Seite → true; nach dem Push false; ohne Server false", async () => {
    const server = fakeServer();
    server.state.offline = true;
    const a = device(server.fetcher, { migrateDelayMs: 60_000 });
    const { homePageID } = await a.client.init({});
    expect(await a.client.pendingLocal(homePageID!)).toBe(false); // ohne Server kein /collab
    await a.client.setSync(sync);
    await expect.poll(() => a.client.pendingLocal(homePageID!)).toBe(true);
    server.state.offline = false;
    // Eine weitere Änderung stößt die nächste Runde an (die Wiederholung nach dem Netzfehler käme erst später).
    await a.client.command({ op: "createPage", parent: homePageID!, title: "Child" });
    await expect.poll(() => a.client.pendingLocal(homePageID!), { timeout: 8_000 }).toBe(false);
  }, 15_000);

  it("der Server ist nach einem Neustart zurück: schon die erste Frage merkt es", async () => {
    const server = fakeServer();
    const a = device(server.fetcher, { migrateDelayMs: 60_000 });
    const { homePageID } = await a.client.init({ sync });
    await expect.poll(() => a.host.status().sync ?? a.host.status().state).toBe("synced");
    server.state.offline = true;
    await a.client.syncNow();
    await expect.poll(() => a.host.status().sync ?? a.host.status().state).toBe("offline");
    server.state.offline = false;
    expect(await a.client.pendingLocal(homePageID!)).toBe(false);
  }, 15_000);
});

// BSD-287: Nur im Speicher bleibt sichtbar, auch wenn der Sync läuft.
describe("Speicher-Modus bei laufendem Sync (BSD-287)", () => {
  it("Status bleibt „memory“, Sync-Zustand steht im Detail", async () => {
    const server = fakeServer();
    const a = device(server.fetcher, {
      migrateDelayMs: 60_000,
      open: async ({ device: d }) => ({ ...openWorkspace(openNodeDatabase(), { device: d }), persistent: false, note: "Not saved on this device: OPFS busy" }),
    });
    await a.client.init({ sync });
    await expect.poll(() => a.host.status().detail ?? "").toContain("sync: synced");
    const st = a.host.status();
    expect(st.state).toBe("memory");
    expect(st.persistent).toBe(false);
    expect(st.detail).toContain("OPFS busy");
  });
});

describe("Große Datei, langsames Netz (Prüfung 26.12.2026)", () => {
  it("ein hängender Upload hält Texte nicht länger als kurz auf", async () => {
    const server = fakeServer(), pushed: string[] = [];
    const d = device((async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (init?.method === "PUT") return new Promise<Response>((_ok, no) => init.signal?.addEventListener("abort", () => no(new DOMException("aborted", "AbortError"))));
      if (path === "/sync/v2/push") pushed.push(typeof init?.body === "string" ? init.body : new TextDecoder().decode(init?.body as Uint8Array));
      return server.fetcher(input, init);
    }) as typeof fetch);
    await d.client.init({ sync });
    await d.client.assetPut("film.png", png(5000).slice().buffer, "image/png");
    await d.client.command({ op: "createPage", title: "Written meanwhile" } as never);
    await expect.poll(() => pushed.length, { timeout: 6000 }).toBeGreaterThan(0);
  }, 10_000);
});


describe("Vorlagen (28.12.2026)", () => {
  it("als Datei weitergeben: das Bild kommt mit, die benutzte Vorlage zeigt es; Fremdes wird mit Grund abgelehnt", async () => {
    const server = fakeServer();
    const a = device(server.fetcher), b = device(server.fetcher);
    await a.client.init({});
    await b.client.init({});
    const data = png(700);
    const pageID = (await a.client.command<string>({ op: "createPage", title: "Poster" }))!;
    const asset = await a.client.assetPut("poster.png", data.slice().buffer, "image/png");
    blockCommands.insertBlock(a.host["store"]!, { inside: pageID }, "image", { props: { asset: { ...asset } } });
    const saved = await a.client.command<string>({ op: "saveTemplate", pageID, name: "Poster: A3", description: "", entries: false });
    const file = await a.client.exportTemplate(saved);
    expect(file).toMatchObject({ name: "Poster- A3 template.based.zip", missingAttachments: 0 });

    const bytes = file.data as Uint8Array;
    const [id] = await b.client.importTemplates(bytes.slice().buffer as ArrayBuffer);
    expect((await b.client.command<SavedTemplate[]>({ op: "templates" })).map((t) => [t.id, t.name])).toEqual([[id, "Poster: A3"]]);
    const used = await b.client.command<string>({ op: "useTemplate", from: { saved: id! } });
    const image = b.host["store"]!.blocks.get(b.host["store"]!.children("b:" + used)[0]!)!;
    const got = await b.client.assetGet(image.props!.asset!.id);
    expect(got.ok && new Uint8Array(got.bytes)).toEqual(data);

    const pages = b.host["store"]!.children("w").length;
    await expect(b.client.importTemplates(png(300).buffer)).rejects.toThrow("This file isn’t a Based template.");
    expect(b.host["store"]!.children("w").length).toBe(pages);
  });
});
