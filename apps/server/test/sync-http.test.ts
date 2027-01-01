// Sync v2 über HTTP gegen den TS-Server: Endpunkte, Router (Auth, 404/405/413), Long-Poll, Tombstone-GC.
import { createConnection } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { WireRecord } from "@based/core";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { auth, get, post, startApp, TOKEN } from "./helpers.js";
import { WorkspaceStore as PinnedStore } from "@based/core";

// Diese Datei prüft das alte Format (Properties im Datenbank-Record, Protokoll 2) – auch wenn die Suite sonst mit
// BASED_PROPERTY_RECORDS=1 läuft (BSD-30).
PinnedStore.propertyRecordsByDefault = false;
PinnedStore.propertyRecordsForNewFiles = false; // BSD-569

const page = (id: string, text: string, millis = 1000, node = "dev"): WireRecord => ({
  kind: "block",
  data: { id, type: "page", parent: "w", sk: "a0", text, createdAt: 0, updatedAt: 0, stamp: { millis, counter: 0, node } },
});

let apps: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(apps.map((a) => a.close()));
  apps = [];
});
const start = async (...a: Parameters<typeof startApp>) => {
  const app = await startApp(...a);
  apps.push(app);
  return app;
};

describe("Router", () => {
  it("ohne Token kein Server", () => {
    expect(() => createApp({ token: "", log: silentLogger })).toThrow(/token/);
  });

  it("Health öffentlich, alles andere nur mit Bearer-Token (nie über ?token=)", async () => {
    const app = await start();
    expect((await get(`${app.url}/health`, {})).body).toMatchObject({ ok: true, protocol: 2 });
    expect((await get(`${app.url}/sync/v2/info`, {})).status).toBe(401);
    expect((await get(`${app.url}/sync/v2/info`, { Authorization: "Bearer falsch" })).status).toBe(401);
    expect((await get(`${app.url}/sync/v2/info?token=${TOKEN}`, {})).status).toBe(401);
    expect((await post(`${app.url}/mcp`, {}, {})).status).toBe(401);
    expect((await get(`${app.url}/sync/v2/info`)).status).toBe(200);
  });

  it("404, 405 mit Allow, 413 bei zu großem Body, 400 bei kaputtem JSON", async () => {
    const app = await start();
    expect((await get(`${app.url}/nope`)).status).toBe(404);
    const r = await get(`${app.url}/sync/v2/push`);
    expect(r.status).toBe(405);
    expect(r.headers.get("allow")).toBe("POST");
    expect(await post(`${app.url}/sync/v2/push`, "x".repeat(33 << 20))).toMatchObject({ status: 413, body: { error: "request body too large" } });
    expect((await post(`${app.url}/sync/v2/push`, "{kaputt")).status).toBe(400);
    expect((await post(`${app.url}/sync/v2/push`, { records: [{ kind: "block", data: { id: 1 } }], deletions: [] })).status).toBe(400);
    expect((await get(`${app.url}/sync/v2/pull?after=-1`)).status).toBe(400);
  });

  it.each(["Content-Length: 33554433", "Transfer-Encoding: chunked"])("413 und Verbindungsende trotz stockendem Upload (%s)", async (header) => {
    const app = await start();
    const socket = createConnection(app.port, "127.0.0.1");
    socket.setTimeout(3000, () => socket.destroy(new Error("Verbindung blieb offen")));
    try {
      socket.write(`POST /devices HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer ${TOKEN}\r\n${header}\r\n\r\n`);
      // Die Route akzeptiert 1 MiB. Absichtlich ohne abschließenden Null-Chunk bzw. ganz ohne Body.
      if (header.startsWith("Transfer-Encoding")) socket.write(`100001\r\n${"x".repeat((1 << 20) + 1)}\r\n`);
      let response = "";
      for await (const chunk of socket) response += chunk;
      expect(response).toMatch(/^HTTP\/1\.1 413 /);
      expect(response).toContain('{"error":"request body too large"}');
    } finally {
      socket.destroy();
    }
  });

  it("CORS nur für BASED_PUBLIC_URL", async () => {
    const app = await start({ allowedOrigin: "https://based.example" });
    const ok = await fetch(`${app.url}/health`, { headers: { Origin: "https://based.example" } });
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://based.example");
    const other = await fetch(`${app.url}/health`, { headers: { Origin: "https://evil.example" } });
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("CORS für die Based-Apps: Vorabfrage und Anfrage aus der Mac-App kommen durch", async () => {
    const app = await start({ allowedOrigin: ["https://based.example", "tauri://localhost"] });
    const pre = await fetch(`${app.url}/sync/v2/info`, { method: "OPTIONS", headers: { Origin: "tauri://localhost", "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization" } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe("tauri://localhost");
    expect(pre.headers.get("access-control-allow-headers")).toContain("Authorization");
    // Ohne diese Angabe fragt der Browser vor fast jeder Anfrage erneut: eine Netzlaufzeit mehr und doppelt so viele Anfragen.
    expect(pre.headers.get("access-control-max-age")).toBe("7200");
    const foreign = await fetch(`${app.url}/sync/v2/info`, { method: "OPTIONS", headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "GET" } });
    expect(foreign.headers.get("access-control-max-age")).toBeNull();
    const own = await fetch(`${app.url}/health`, { headers: { Origin: "https://based.example" } });
    expect(own.headers.get("access-control-allow-origin")).toBe("https://based.example");
    const other = await fetch(`${app.url}/health`, { headers: { Origin: "https://evil.example" } });
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("Sync v2", () => {
  it("info, push, pull in Seiten", async () => {
    const app = await start();
    expect((await get(`${app.url}/sync/v2/info`)).body).toMatchObject({ protocol: 2, seq: 0, oldestSeq: 0 });
    const records = Array.from({ length: 7 }, (_, i) => page(`p${i}`, `Seite ${i}`));
    const push = await post(`${app.url}/sync/v2/push`, { records, deletions: [] });
    expect(push.body).toEqual({ newer: [], seq: 7, deleted: [] });

    const seen: string[] = [];
    let after = 0;
    for (;;) {
      const r = (await get(`${app.url}/sync/v2/pull?after=${after}&limit=3`)).body as { records: WireRecord[]; next: number; more: boolean };
      seen.push(...r.records.map((x) => x.data.id));
      after = r.next;
      if (!r.more) break;
    }
    expect(seen).toEqual(records.map((r) => r.data.id));
    expect(after).toBe(7);
    expect((await get(`${app.url}/sync/v2/pull?after=7`)).body).toEqual({ records: [], deletions: [], next: 7, more: false });
  });

  it("newer: der Server hat eine neuere Version; Löschung verliert gegen neuere Bearbeitung", async () => {
    const app = await start();
    await post(`${app.url}/sync/v2/push`, { records: [page("p1", "neu", 5000)], deletions: [] });
    const r = await post(`${app.url}/sync/v2/push`, {
      records: [page("p1", "alt", 1000)],
      deletions: [],
    });
    expect((r.body!.newer as WireRecord[]).map((x) => x.data.text)).toEqual(["neu"]);
    const del = await post(`${app.url}/sync/v2/push`, { records: [], deletions: [{ kind: "block", id: "p1", stamp: { millis: 2000, counter: 0, node: "dev" } }] });
    expect((del.body!.newer as WireRecord[]).map((x) => x.data.id)).toEqual(["p1"]);
    expect(app.sync.store.blocks.get("p1")?.text).toBe("neu");
  });

  it("deleted: neuerer Tombstone schlägt einen älteren Push; Löschungen tragen ihren Stempel", async () => {
    const app = await start();
    await post(`${app.url}/sync/v2/push`, { records: [page("p1", "x", 1000)], deletions: [] });
    const stamp = { millis: 9000, counter: 0, node: "dev" };
    await post(`${app.url}/sync/v2/push`, { records: [], deletions: [{ kind: "block", id: "p1", stamp }] });
    const late = await post(`${app.url}/sync/v2/push`, { records: [page("p1", "offline bearbeitet", 5000)], deletions: [] });
    expect(late.body!.deleted).toEqual([{ kind: "block", id: "p1", stamp }]);
    const pulled = (await get(`${app.url}/sync/v2/pull?after=0`)).body!;
    expect(pulled.deletions).toEqual([{ kind: "block", id: "p1", stamp }]);
    expect(app.sync.store.blocks.has("p1")).toBe(false);
  });

  it("ungestempelte Löschung (ältere Clients) stempelt der Server beim Empfang", async () => {
    const app = await start();
    await post(`${app.url}/sync/v2/push`, { records: [page("p1", "x", 1000)], deletions: [] });
    await post(`${app.url}/sync/v2/push`, { records: [], deletions: [{ kind: "block", id: "p1" }] });
    const d = ((await get(`${app.url}/sync/v2/pull?after=0`)).body!.deletions as { stamp?: { node: string } }[])[0];
    expect(d?.stamp?.node).toBe("server");
  });

  it("wait: Long-Poll antwortet beim Push sofort, sonst nach dem Timeout; Verbindungsabbruch räumt auf", async () => {
    const app = await start();
    const t0 = Date.now();
    const waiting = get(`${app.url}/sync/v2/wait?after=0&timeout=10`);
    // BSD-545: auf das Ereignis warten (der Long-Poll ist angekommen), nicht auf eine feste Zeit – unter Last kam die
    // Anfrage nach 100 ms noch nicht an („expected +0 to be 1“).
    await expect.poll(() => app.sync.waiting, { timeout: 5000 }).toBe(1);
    await post(`${app.url}/sync/v2/push`, { records: [page("p1", "x")], deletions: [] });
    expect((await waiting).body).toEqual({ seq: 1 });
    expect(Date.now() - t0).toBeLessThan(2000);

    const t1 = Date.now();
    expect((await get(`${app.url}/sync/v2/wait?after=1&timeout=1`)).body).toEqual({ seq: 1 });
    expect(Date.now() - t1).toBeGreaterThanOrEqual(900);

    const ac = new AbortController();
    const aborted = fetch(`${app.url}/sync/v2/wait?after=1&timeout=30`, { headers: auth, signal: ac.signal }).catch(() => "abgebrochen");
    await expect.poll(() => app.sync.waiting, { timeout: 5000 }).toBe(1); // erst abbrechen, wenn der Server wartet
    ac.abort();
    expect(await aborted).toBe("abgebrochen");
    await expect.poll(() => app.sync.waiting).toBe(0);
  });

  it("wait mit after hinter dem Stand antwortet sofort; Schließen des Servers beendet Long-Polls", async () => {
    const app = await startApp();
    await post(`${app.url}/sync/v2/push`, { records: [page("p1", "x")], deletions: [] });
    expect((await get(`${app.url}/sync/v2/wait?after=0&timeout=30`)).body).toEqual({ seq: 1 });
    const pending = get(`${app.url}/sync/v2/wait?after=1&timeout=30`).catch(() => ({ status: 0 }));
    await new Promise((r) => setTimeout(r, 100));
    const t = Date.now();
    await app.close();
    await pending;
    expect(Date.now() - t).toBeLessThan(2000);
  });

  it("Tombstone-GC: alte Löschzeilen weg, oldestSeq steigt, seq bleibt monoton", async () => {
    const app = await start();
    await post(`${app.url}/sync/v2/push`, { records: [page("p1", "x"), page("p2", "y")], deletions: [] });
    const old = { millis: Date.now() - 100 * 86_400_000, counter: 0, node: "dev" };
    await post(`${app.url}/sync/v2/push`, { records: [], deletions: [{ kind: "block", id: "p2", stamp: { ...old, millis: Date.now() } }] });
    // Neu gestempelte Löschung bleibt; eine 100 Tage alte (anderer Record) wird kompaktiert.
    await post(`${app.url}/sync/v2/push`, { records: [page("p3", "z", old.millis - 1)], deletions: [] });
    await post(`${app.url}/sync/v2/push`, { records: [], deletions: [{ kind: "block", id: "p3", stamp: old }] });
    expect(app.sync.compactTombstones()).toBe(1);
    const info = (await get(`${app.url}/sync/v2/info`)).body!;
    expect(info).toMatchObject({ protocol: 2, seq: 5, oldestSeq: 5 });
    const pulled = (await get(`${app.url}/sync/v2/pull?after=0`)).body!;
    expect((pulled.deletions as { id: string }[]).map((d) => d.id)).toEqual(["p2"]);
    expect(app.sync.compactTombstones()).toBe(0);
  });

  it("Tombstone-GC: auch sehr viele alte Löschzeilen auf einmal", async () => {
    const app = await start();
    const db = app.sync.persistence.db;
    await post(`${app.url}/sync/v2/push`, { records: [page("p1", "x")], deletions: [] });
    await post(`${app.url}/sync/v2/push`, { records: [], deletions: [{ kind: "block", id: "p1", stamp: { millis: Date.now(), counter: 0, node: "dev" } }] });
    db.run("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 150000) INSERT INTO changes(kind, id, deleted, deleted_stamp, local) SELECT kind, 'x' || i, 1, deleted_stamp, 0 FROM n, (SELECT * FROM changes WHERE id = 'p1')");
    expect(app.sync.compactTombstones(90, Date.now() + 91 * 86_400_000)).toBe(150_001);
  }, 30_000);

  it("Tombstone-GC im Betrieb: erst anheben, eine Runde später entfernen; wer gerade holt, verpasst keine Löschung", async () => {
    const app = await start();
    const old = Date.now() - 100 * 86_400_000;
    await post(`${app.url}/sync/v2/push`, { records: [page("p1", "x", old - 1), page("p2", "y")], deletions: [] });
    await post(`${app.url}/sync/v2/push`, { records: [], deletions: [{ kind: "block", id: "p1", stamp: { millis: old, counter: 0, node: "dev" } }] });
    // Ein Gerät hat `info` gelesen (oldestSeq 0) und holt noch, während aufgeräumt wird.
    expect((await get(`${app.url}/sync/v2/info`)).body).toMatchObject({ oldestSeq: 0 });
    expect(app.sync.compactGradually()).toBe(0);
    expect(((await get(`${app.url}/sync/v2/pull?after=1`)).body!.deletions as { id: string }[]).map((d) => d.id)).toEqual(["p1"]);
    expect((await get(`${app.url}/sync/v2/info`)).body).toMatchObject({ seq: 3, oldestSeq: 3 });
    expect(app.sync.compactGradually()).toBe(1);
    expect((await get(`${app.url}/sync/v2/pull?after=1`)).body!.deletions).toEqual([]);
    expect(app.sync.compactGradually()).toBe(0);
  });

  it("Tombstone-GC behält, was ein eingerichteter Abgleich noch nicht hat", async () => {
    const app = await start();
    const old = Date.now() - 100 * 86_400_000;
    await post(`${app.url}/sync/v2/push`, { records: [page("p1", "x", old - 1)], deletions: [] });
    await post(`${app.url}/sync/v2/push`, { records: [], deletions: [{ kind: "block", id: "p1", stamp: { millis: old, counter: 0, node: "dev" } }] });
    let at = 0;
    const hold = () => at;
    app.sync.holds.add(hold);
    for (let i = 0; i < 2; i++) expect(app.sync.compactGradually()).toBe(0);
    expect(app.sync.oldestSeq).toBe(0);
    at = app.sync.seq;
    expect(app.sync.compactGradually()).toBe(0);
    expect(app.sync.compactGradually()).toBe(1);
  });

  it("Protokoll v1 ist abgeschaltet: alte Apps erfahren, was zu tun ist, und ändern nichts", async () => {
    const app = await start();
    const before = app.sync.seq;
    const push = await post(`${app.url}/sync/push`, { records: [page("p1", "v1", 3000)], deletions: [{ kind: "block", id: "p2" }], cursor: { millis: 0, counter: 0, node: "" } });
    const pull = await get(`${app.url}/sync/pull`);
    for (const r of [push, pull]) {
      expect(r.status).toBe(426);
      expect((r.body as { error: string }).error).toMatch(/Update Based/);
    }
    expect(app.sync.seq).toBe(before);
    expect((await get(`${app.url}/sync/pull`, {})).status).toBe(401);
  });
});

it("checks the expected workspace and account before reading or writing", async () => {
  const app = await startApp();
  try {
    const info = (await get(app.url + "/sync/v2/info")).body!;
    const scope = info.scope as { workspaceID: string; memberID: string };
    const headers = { ...auth, "X-Based-Workspace": scope.workspaceID, "X-Based-Member": scope.memberID };
    expect((await get(app.url + "/sync/v2/pull", headers)).status).toBe(200);
    for (const key of ["X-Based-Workspace", "X-Based-Member"]) {
      const changed = { ...headers, [key]: "other" };
      expect((await get(app.url + "/sync/v2/pull", changed)).status).toBe(403);
      expect((await post(app.url + "/sync/v2/push", { records: [], deletions: [] }, changed)).status).toBe(403);
    }
  } finally { await app.close(); }
});
