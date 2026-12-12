// BSD-286: Geräte-Uhr gegen den Date-Header des Servers – Warnung und korrigierte Stempel.
import { describe, expect, it } from "vitest";
import { createPage } from "@based/core";
import { openWorkspace, SyncClient, clockSkewFrom, CLOCK_SKEW_LIMIT_MS } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

const HOUR = 3_600_000;

function setup(deviceOffset: number) {
  const server = new FakeServer();
  const dated: typeof fetch = async (input, init) => {
    const res = await server.fetch(input, init);
    const headers = new Headers(res.headers);
    headers.set("date", new Date(Date.now()).toUTCString());
    return new Response(await res.text(), { status: res.status, headers });
  };
  const { store, persistence } = openWorkspace(openNodeDatabase());
  store.clock.wallClock = () => Date.now() + deviceOffset;
  const skews: (number | undefined)[] = [];
  const logs: string[] = [];
  const client = new SyncClient(store, persistence, { baseURL: "https://based.test", token: server.token, fetch: dated, onClockSkew: (s) => skews.push(s), log: (_l, m) => logs.push(m) });
  return { store, client, skews, logs };
}

describe("Uhr-Abweichung (BSD-286)", () => {
  it("clockSkewFrom: Sekunden-Auflösung und Laufzeit sind Rauschen; kein oder kaputter Header → undefined", () => {
    const t = Date.parse("2026-11-11T05:00:00.400Z");
    expect(clockSkewFrom("Wed, 11 Nov 2026 05:00:00 GMT", t, t + 100)).toBe(0);
    expect(clockSkewFrom("Wed, 11 Nov 2026 06:00:00 GMT", t, t)).toBe(HOUR - 400);
    expect(clockSkewFrom(null, t, t)).toBeUndefined();
    expect(clockSkewFrom("kaputt", t, t)).toBeUndefined();
  });

  it("Gerät geht eine Stunde nach: Warnung, neue Stempel mit Server-Zeit; stop() stellt die Geräte-Uhr wieder her", async () => {
    const { store, client, skews, logs } = setup(-HOUR);
    await client.syncNow();
    expect(client.clockSkew).toBeGreaterThan(HOUR - 5_000);
    expect(client.clockSkew).toBeLessThan(HOUR + 5_000);
    expect(skews).toHaveLength(1);
    expect(logs.join("\n")).toMatch(/clock is off by/);
    expect(Math.abs(store.clock.now().millis - Date.now())).toBeLessThan(5_000);
    // Weitere Runden melden dieselbe Abweichung nicht erneut.
    await client.syncNow();
    expect(skews).toHaveLength(1);
    client.stop();
    expect(client.clockSkew).toBeUndefined();
    expect(skews.at(-1)).toBeUndefined();
    expect(Math.abs(store.clock.wallClock() - (Date.now() - HOUR))).toBeLessThan(5_000);
  });

  it("Gerät geht zwei Tage vor: negative Abweichung, Stempel werden nicht mehr in die Zukunft gesetzt", async () => {
    const { store, client } = setup(48 * HOUR);
    await client.syncNow();
    expect(client.clockSkew).toBeLessThan(-47 * HOUR);
    // Der HLC nimmt nie einen kleineren Stempel als den letzten; neue Stempel folgen ab hier der korrigierten Zeit.
    expect(store.clock.wallClock()).toBeLessThan(Date.now() + 5_000);
  });

  it("korrigierte Stempel sind ganze Millisekunden: der Record bleibt lesbar, übersteht einen Neustart und erreicht den Server", async () => {
    // Die Abweichung wird gegen die Mitte der Anfrage gemessen – bei ungerader Laufzeit ein halber Wert. Mit einem
    // halben Millisekunden-Stempel wäre der Record ungültig: der Server lehnte den Push ab, und nach dem nächsten
    // Start könnte das Gerät seine eigene Zeile nicht mehr lesen.
    const server = new FakeServer();
    const dated: typeof fetch = async (input, init) => {
      const res = await server.fetch(input, init);
      const headers = new Headers(res.headers);
      headers.set("date", new Date(Date.now()).toUTCString());
      return new Response(await res.text(), { status: res.status, headers });
    };
    const db = openNodeDatabase();
    const { store, persistence } = openWorkspace(db);
    let tick = 0;
    store.clock.wallClock = () => Date.now() - HOUR + (tick++ % 2) + 0.25; // ungerade Laufzeiten, Uhr mit Bruchteilen
    const client = new SyncClient(store, persistence, { baseURL: "https://based.test", token: server.token, fetch: dated });
    await client.syncNow();
    expect(client.clockSkew).toBeDefined();
    expect(Number.isInteger(client.clockSkew)).toBe(true);
    for (let i = 0; i < 4; i++) expect(Number.isInteger(store.clock.now().millis)).toBe(true);
    const page = createPage(store, { title: "written with a corrected clock" });
    await client.syncNow();
    expect(client.lastError).toBeUndefined();
    expect(server.store.blocks.get(page)).toBeDefined();
    const reopened = openWorkspace(db);
    expect(reopened.persistence.undecodable).toEqual([]);
    expect(reopened.store.blocks.get(page)).toBeDefined();
    client.stop();
  });

  it("Zeilen mit halbem Millisekunden-Stempel (vor der Korrektur geschrieben) werden gelesen und nachgereicht", async () => {
    const server = new FakeServer();
    const db = openNodeDatabase();
    const first = openWorkspace(db);
    const id = createPage(first.store, { title: "kept" });
    await new SyncClient(first.store, first.persistence, { baseURL: "https://based.test", token: server.token, fetch: server.fetch }).syncOnce();
    // So sah eine Zeile aus, die während einer Sitzung mit halber Abweichung geändert wurde: Stempel x,5, lokal, ungepusht.
    const row = JSON.parse(new TextDecoder().decode(db.all("SELECT data FROM records WHERE kind = 'block' AND id = ?", [id])[0]!.data as Uint8Array)) as { stamp: { millis: number }; text?: unknown };
    row.stamp.millis += 1000.5;
    row.text = "edited while the clock was corrected";
    db.run("UPDATE records SET data = ? WHERE kind = 'block' AND id = ?", [new TextEncoder().encode(JSON.stringify(row)), id]);
    db.run("DELETE FROM changes WHERE kind = 'block' AND id = ?", [id]);
    db.run("INSERT INTO changes(kind, id, deleted, local) VALUES('block', ?, 0, 1)", [id]);
    const again = openWorkspace(db);
    expect(again.store.blocks.get(id)?.text).toBe("edited while the clock was corrected");
    expect(Number.isInteger(again.store.blocks.get(id)?.stamp?.millis)).toBe(true);
    expect(again.persistence.undecodable).toEqual([]);
    const r = await new SyncClient(again.store, again.persistence, { baseURL: "https://based.test", token: server.token, fetch: server.fetch }).syncOnce();
    expect(r.pushed).toBe(1);
    expect(server.store.blocks.get(id)?.text).toBe("edited while the clock was corrected");
    // Gegenbeispiel: ein Stempel, der aus anderem Grund ungültig ist, bleibt unlesbar und unangetastet.
    db.run("INSERT INTO records VALUES('block', 'bad', ?)", [new TextEncoder().encode(JSON.stringify({ ...row, id: "bad", stamp: { millis: "soon", counter: 0, node: "x" } }))]);
    const third = openWorkspace(db);
    expect(third.store.blocks.get("bad")).toBeUndefined();
    if (!third.store.isPartial) expect(third.persistence.undecodable.map((u) => u.key)).toEqual(["block:bad"]);
  });

  it("kleine Abweichung (30 s) bleibt ohne Warnung und ohne Korrektur", async () => {
    const { client, skews } = setup(30_000);
    await client.syncNow();
    expect(30_000).toBeLessThan(CLOCK_SKEW_LIMIT_MS);
    expect(client.clockSkew).toBeUndefined();
    expect(skews).toEqual([]);
  });
});
