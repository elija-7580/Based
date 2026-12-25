// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Der Start des Store-Tabs, wenn eine Antwort des Browsers ausbleibt: Worker lädt nicht, Speicher schweigt, Lock-Anfrage
// geht verloren, Startwerte kommen spät oder gar nicht. Worker, Lock und Kanal sind gestellt.
import { afterEach, describe, expect, it } from "vitest";
import type { BootWait } from "./bootSteps.js";
import { StoreClient } from "./client.js";
import { StoreLink, type InitParams, type LockManagerLike, type StartedStore, type StoreLinkOptions } from "./leader.js";
import type { Event, RequestMessage } from "./protocol.js";

type Behaviour = "ok" | "silent" | "script" | "stuck" | "slow";
type Fn<T> = (e: { data: T }) => void;

/** Gestellte Worker; `alive` zählt, wie viele zugleich leben (nie mehr als einer). */
class Workers {
  started = 0;
  alive = 0;
  mostAlive = 0;
  inits: RequestMessage[] = [];
  constructor(private readonly plan: Behaviour[]) {}

  start = (): StartedStore => {
    const how = this.plan[this.started++] ?? "ok";
    this.alive += 1;
    this.mostAlive = Math.max(this.mostAlive, this.alive);
    const listeners = new Set<Fn<Event>>();
    let running = true;
    const post = (e: Event, after = 0) => setTimeout(() => running && listeners.forEach((f) => f({ data: e })), after);
    const failed = new Set<(reason: string) => void>();
    if (how === "script") setTimeout(() => failed.forEach((f) => f("its script did not load")));
    else if (how !== "silent") post({ type: "boot" });
    return {
      endpoint: {
        postMessage: (m) => {
          if (how === "silent" || how === "script") return;
          if (m.type !== "init") return;
          this.inits.push(m);
          if (how === "stuck") { post({ type: "boot", wait: { step: "workspace files", state: "failed", ms: 1, detail: "no answer" }, restart: true }); return; }
          post({ type: "reply", id: m.id, ok: true, result: { node: "n", persistent: true, created: false } }, how === "slow" ? 120 : 0);
        },
        addEventListener: (_t, f) => listeners.add(f),
        removeEventListener: (_t, f) => listeners.delete(f),
      },
      terminate: () => { if (running) { running = false; this.alive -= 1; } },
      onFailed: (fn) => failed.add(fn),
    };
  };
}

const links: StoreLink[] = [];
afterEach(() => { links.splice(0).forEach((l) => l.close()); });

function open(workers: Workers, opts: Partial<StoreLinkOptions> = {}) {
  const waits: BootWait[] = [];
  const link = new StoreLink({
    id: "A",
    startStore: workers.start,
    initParams: async () => ({ opfs: "based.sqlite", sync: { url: "https://s.example", token: "t" } }),
    onWait: (w) => waits.push(w),
    timing: { noteMs: 15, aliveMs: 40, retryMs: 2, askMs: 20 },
    ...opts,
  });
  links.push(link);
  return { link, client: new StoreClient(link), waits };
}
const nextTick = () => new Promise((r) => setTimeout(r));

describe("Store-Worker kommt nicht hoch", () => {
  it.each(["silent", "script", "stuck"] as const)("%s: beendet und neu gestartet, die Startwerte bleiben vollständig", async (how) => {
    const workers = new Workers([how]);
    const { client, waits } = open(workers);
    expect((await client.init({})).persistent).toBe(true);
    expect(workers.started).toBe(2);
    expect(workers.mostAlive).toBe(1);
    expect(workers.inits.at(-1)).toMatchObject({ opfs: "based.sqlite", sync: { url: "https://s.example", token: "t" } });
    expect(waits).toContainEqual(expect.objectContaining({ step: "store worker", state: "failed", detail: expect.stringContaining("starting it again") as string }));
  });

  it("lädt sein Skript nie: nach drei Versuchen ein Fehler in Klartext statt ewigem Warten", async () => {
    const workers = new Workers(["script", "script", "script"]);
    const { client } = open(workers);
    await expect(client.init({})).rejects.toThrow("Your data is safe");
    expect(client.getState().error).toContain("Reload this window");
    expect(workers.started).toBe(3);
    expect(workers.alive).toBe(0);
  });

  it("nur langsam (großer Workspace): kein Neustart, das Log nennt den Schritt", async () => {
    const workers = new Workers(["slow"]);
    const { client, waits } = open(workers);
    await client.init({});
    expect(workers.started).toBe(1);
    await nextTick();
    expect(waits.map((w) => `${w.step} ${w.state}`)).toEqual(["store worker waiting", "store worker done"]);
  });
});

describe("Startwerte", () => {
  it("scheitern sie, beginnt nie ein leerer Workspace im Speicher", async () => {
    const workers = new Workers([]);
    const { client } = open(workers, { initParams: async (): Promise<InitParams> => { throw new Error("settings unreadable"); } });
    await expect(client.init({})).rejects.toThrow("settings unreadable");
    expect(workers.inits).toEqual([]);
  });

  it("kommen sie spät, wartet der Start darauf und sagt es im Log", async () => {
    const workers = new Workers([]);
    const { client, waits } = open(workers, { initParams: async () => { await new Promise((r) => setTimeout(r, 60)); return { opfs: "based.sqlite" }; } });
    await client.init({});
    expect(workers.started).toBe(1);
    expect(waits).toContainEqual(expect.objectContaining({ step: "server settings", state: "waiting" }));
  });
});

describe("Web Lock", () => {
  const silentChannel = () => ({ postMessage: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, close: () => undefined });
  /** Locks, die die ersten `lose` Anfragen verschlucken bzw. mit `held` in fremder Hand sind. */
  function locks(lose: number, held = false) {
    let asked = 0;
    const l: LockManagerLike & { asked: () => number } = {
      request: (_n, cb) => { asked += 1; return asked <= lose || held ? new Promise(() => undefined) : Promise.resolve().then(() => cb({})); },
      query: async () => ({ held: held ? [{ name: "based-store" }] : [], pending: [] }),
      asked: () => asked,
    };
    return l;
  }

  it("Anfrage verloren (Speicherprozess neu gestartet): der Tab bewirbt sich noch einmal", async () => {
    const workers = new Workers([]);
    const l = locks(1);
    const { client, waits } = open(workers, { locks: l, channel: silentChannel });
    await client.init({});
    expect(l.asked()).toBe(2);
    expect(waits).toContainEqual(expect.objectContaining({ step: "window lock", state: "failed" }));
  });

  it("ein anderes Fenster hält es: warten, nie einen zweiten Worker starten", async () => {
    const workers = new Workers([]);
    const l = locks(0, true);
    const { link, client, waits } = open(workers, { locks: l, channel: silentChannel });
    void client.init({}).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 90));
    expect(workers.started).toBe(0);
    expect(l.asked()).toBe(1);
    expect(link.role).toBe("connecting");
    expect(waits).toEqual([expect.objectContaining({ step: "window lock", state: "waiting" })]);
  });

  it("abgelehnt: nach drei Versuchen öffnet der Tab den Store selbst", async () => {
    const workers = new Workers([]);
    let asked = 0;
    const { client } = open(workers, { locks: { request: async () => { asked += 1; throw new Error("InvalidStateError"); } }, channel: silentChannel });
    await client.init({});
    expect(asked).toBe(3);
    expect(workers.started).toBe(1);
  });
});
