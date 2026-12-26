// BSD-279 (Review Sync): Ein Gerät mit vorgehender Uhr darf eine Seite nicht für alle anderen einfrieren.
import { afterEach, describe, expect, it } from "vitest";
import type { WireRecord } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { post, startApp, TOKEN } from "./helpers.js";

const HOUR = 3_600_000;
const page = (id: string, text: string, millis: number, node = "dev"): WireRecord => ({
  kind: "block",
  data: { id, type: "page", parent: "w", sk: "a0", text, createdAt: 0, updatedAt: 0, stamp: { millis, counter: 0, node } },
} as WireRecord);

const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const a of apps.splice(0)) await a.close(); });

describe("Stempel aus der Zukunft (BSD-279)", () => {
  it("Record mit Stempel > 1 h voraus bekommt den Empfangsstempel; spätere Änderung eines anderen Geräts gewinnt", async () => {
    const app = await startApp();
    apps.push(app);
    const now = Date.now();
    await post(`${app.url}/sync/v2/push`, { records: [page("p1", "falsche Uhr", now + 30 * 24 * HOUR, "skewed")], deletions: [] });
    const stored = app.sync.pull(0).records.find((r) => r.data.id === "p1")!;
    expect(stored.data.text).toBe("falsche Uhr");
    expect((stored.data.stamp as { millis: number }).millis).toBeLessThan(now + HOUR);
    const r = await post(`${app.url}/sync/v2/push`, { records: [page("p1", "richtig", Date.now() + 1000, "ok")], deletions: [] });
    expect(r.body?.newer).toEqual([]);
    expect(app.sync.pull(0).records.find((x) => x.data.id === "p1")!.data.text).toBe("richtig");
  });

  it("Stempel bis 1 h voraus bleiben unverändert", async () => {
    const app = await startApp();
    apps.push(app);
    const millis = Date.now() + 30 * 60_000;
    await post(`${app.url}/sync/v2/push`, { records: [page("p2", "x", millis)], deletions: [] });
    expect((app.sync.pull(0).records.find((r) => r.data.id === "p2")!.data.stamp as { millis: number }).millis).toBe(millis);
  });

  it("Löschung mit Zukunftsstempel friert den Tombstone nicht ein", async () => {
    const app = await startApp();
    apps.push(app);
    await post(`${app.url}/sync/v2/push`, { records: [page("p3", "a", Date.now())], deletions: [] });
    const far = Date.now() + 365 * 24 * HOUR;
    await post(`${app.url}/sync/v2/push`, { records: [], deletions: [{ kind: "block", id: "p3", stamp: { millis: far, counter: 0, node: "skewed" } }] });
    const del = app.sync.pull(0).deletions.find((d) => d.id === "p3")!;
    expect(del.stamp!.millis).toBeLessThan(Date.now() + HOUR);
    // Wiederherstellen von einem Gerät mit richtiger Uhr ist möglich.
    await post(`${app.url}/sync/v2/push`, { records: [page("p3", "wieder da", Date.now() + 1000, "ok")], deletions: [] });
    expect(app.sync.pull(0).records.find((r) => r.data.id === "p3")?.data.text).toBe("wieder da");
  });
});

describe("dieselbe Änderung kommt noch einmal, weil die Antwort verloren ging", () => {
  it("überstimmt nicht, was ein anderes Gerät inzwischen geschrieben hat", async () => {
    const app = await startApp();
    apps.push(app);
    const first = { records: [page("r1", "Uhr geht vor", Date.now() + 3 * HOUR, "skewed")], deletions: [] };
    await post(`${app.url}/sync/v2/push`, first);
    await post(`${app.url}/sync/v2/push`, { records: [page("r1", "danach", Date.now() + 50, "ok")], deletions: [] });
    await new Promise((r) => setTimeout(r, 80));
    const again = await post(`${app.url}/sync/v2/push`, first);
    expect(app.sync.store.blocks.get("r1")?.text).toBe("danach");
    // Das Gerät bekommt den Stand des Servers und übernimmt ihn (restamped).
    expect((again.body as { newer: WireRecord[] }).newer.map((r) => (r.data as { text?: string }).text)).toEqual(["danach"]);
    expect((again.body as { restamped?: unknown[] }).restamped).toEqual([{ kind: "block", id: "r1" }]);
    // Eine neue Änderung desselben Geräts bekommt wieder einen frischen Stempel.
    await post(`${app.url}/sync/v2/push`, { records: [page("r1", "neu", Date.now() + 4 * HOUR, "skewed")], deletions: [] });
    expect(app.sync.store.blocks.get("r1")?.text).toBe("neu");
  });

  it("eine wiederholte Löschung entfernt nicht, was danach wiederhergestellt wurde", async () => {
    const app = await startApp();
    apps.push(app);
    await post(`${app.url}/sync/v2/push`, { records: [page("r2", "a", Date.now())], deletions: [] });
    const del = { records: [], deletions: [{ kind: "block", id: "r2", stamp: { millis: Date.now() + 3 * HOUR, counter: 0, node: "skewed" } }] };
    await post(`${app.url}/sync/v2/push`, del);
    await post(`${app.url}/sync/v2/push`, { records: [page("r2", "wieder da", Date.now() + 50, "ok")], deletions: [] });
    await new Promise((r) => setTimeout(r, 80));
    await post(`${app.url}/sync/v2/push`, del);
    expect(app.sync.store.blocks.get("r2")?.text).toBe("wieder da");
  });
});

describe("BSD-427: Gerät übernimmt den neuen Stempel des Servers", () => {
  it("Antwort nennt den neu gestempelten Record (restamped + newer mit Server-Stempel)", async () => {
    const app = await startApp();
    apps.push(app);
    const r = await post(`${app.url}/sync/v2/push`, { records: [page("p4", "voraus", Date.now() + 3 * HOUR, "skewed")], deletions: [] });
    const body = r.body as { newer: WireRecord[]; restamped?: { kind: string; id: string }[] };
    expect(body.restamped).toEqual([{ kind: "block", id: "p4" }]);
    expect(body.newer.map((x) => x.data.id)).toEqual(["p4"]);
    expect((body.newer[0]!.data.stamp as { millis: number }).millis).toBeLessThan(Date.now() + HOUR);
    // normaler Push: kein Feld
    const ok = await post(`${app.url}/sync/v2/push`, { records: [page("p5", "jetzt", Date.now())], deletions: [] });
    expect((ok.body as { restamped?: unknown }).restamped).toBeUndefined();
  });

  it("Gerät A mit Uhr +3 h synct offline Geändertes; danach sieht A die Änderung von B am selben Record", async () => {
    const app = await startApp();
    apps.push(app);
    const a = openWorkspace(openNodeDatabase(), { node: "a" });
    const b = openWorkspace(openNodeDatabase(), { node: "b" });
    const client = (d: typeof a) => new SyncClient(d.store, d.persistence, { baseURL: app.url, token: TOKEN });
    a.store.clock.wallClock = () => Date.now() + 3 * HOUR; // vor dem ersten Uhrvergleich (offline)
    a.store.transact("New page", (tx) => tx.put(page("shared", "von A", 0)));
    expect((a.store.blocks.get("shared")!.stamp as { millis: number }).millis).toBeGreaterThan(Date.now() + 2 * HOUR);
    await client(a).syncOnce();
    expect((a.store.blocks.get("shared")!.stamp as { millis: number }).millis).toBeLessThan(Date.now() + HOUR);
    a.store.clock.wallClock = () => Date.now();
    await client(b).syncOnce();
    b.store.transact("Edit", (tx) => tx.update("shared", (x) => { x.text = "von B"; }));
    await client(b).syncOnce();
    await client(a).syncOnce();
    expect(a.store.blocks.get("shared")!.text).toBe("von B");
  });
});

describe("Date-Header für den Uhrvergleich (BSD-286)", () => {
  it("jede Antwort hat Date; für den erlaubten Origin ist er im Browser lesbar", async () => {
    const app = await startApp({ allowedOrigin: "https://web.example" });
    apps.push(app);
    const r = await fetch(`${app.url}/sync/v2/info`, { headers: { Authorization: "Bearer test-token-0123456789", Origin: "https://web.example" } });
    expect(Math.abs(Date.parse(r.headers.get("date")!) - Date.now())).toBeLessThan(5_000);
    expect(r.headers.get("access-control-expose-headers")).toBe("Date");
  });
});
