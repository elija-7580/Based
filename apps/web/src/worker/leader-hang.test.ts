// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Der Start des Store-Tabs, wenn eine Antwort des Browsers ausbleibt: Worker lädt nicht, Speicher schweigt, Lock-Anfrage
// geht verloren, Startwerte kommen spät oder gar nicht. Worker, Lock und Kanal sind gestellt.
import { afterEach, describe, expect, it } from "vitest";
import type { BootWait } from "./bootSteps.js";
import { StoreClient } from "./client.js";
import { StoreLink, type InitParams, type LockManagerLike, type StartedStore, type StoreLinkOptions } from "./leader.js";
import type { Event, RequestMessage } from "./protocol.js";

type Behaviour = "ok" | "silent" | "script" | "stuck" | "slow" | "refused";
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
    const failed = new Set<(reason: string, unloaded?: boolean) => void>();
    if (how === "script") setTimeout(() => failed.forEach((f) => f("its script did not load", true)));
    else if (how !== "silent") post({ type: "boot" });
    return {
      endpoint: {
        postMessage: (m) => {
          if (how === "silent" || how === "script") return;
          if (m.type !== "init") return;
          this.inits.push(m);
          if (how === "stuck") { post({ type: "boot", wait: { step: "workspace files", state: "failed", ms: 1, detail: "no answer" }, restart: true }); return; }
          if (how === "refused") { post({ type: "reply", id: m.id, ok: false, error: "The workspace file is damaged." }); return; }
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

  it("Netz weg beim ersten Laden: der Fehler nennt die Verbindung, und die App versucht es weiter", async () => {
    let told = 0;
    const { client } = open(new Workers(["script", "script", "script"]), { onUnloaded: () => { told += 1; } });
    await expect(client.init({})).rejects.toThrow("Check your connection");
    expect(told).toBe(1);
    // Ein Worker, der lädt und dann schweigt, liegt nicht an der Verbindung.
    const { client: hung } = open(new Workers(["silent", "silent", "silent"]), { onUnloaded: () => { told += 1; } });
    await expect(hung.init({})).rejects.toThrow("Reload this window");
    expect(told).toBe(1);
  }, 10_000);

  it("sehr langsame Leitung: jeder Versuch darf länger laden als der vorige", async () => {
    const alive: number[] = [];
    let at = 0;
    const start = (n: number): StartedStore => {
      at = Date.now();
      return { endpoint: { postMessage: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined }, terminate: () => { alive[n] = Date.now() - at; } };
    };
    const { client } = open(new Workers([]), { startStore: start, timing: { noteMs: 15, aliveMs: 150, retryMs: 2, askMs: 20 } });
    await expect(client.init({})).rejects.toThrow();
    expect(alive[2]! - alive[1]!).toBeGreaterThan(100);
    expect(alive[3]! - alive[2]!).toBeGreaterThan(100);
  }, 10_000);

  it("lässt sich gar nicht erst anlegen: neuer Versuch wie bei jedem anderen Fehler", async () => {
    const workers = new Workers([]);
    const { client, waits } = open(workers, { startStore: (attempt) => { if (attempt === 1) throw new Error("no worker"); return workers.start(); } });
    expect((await client.init({})).persistent).toBe(true);
    expect(waits).toContainEqual(expect.objectContaining({ step: "store worker", state: "failed", detail: "no worker, starting it again" }));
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

  it("Astra E18-013: antworten sie nie, endet der Start mit einem Satz statt nie", async () => {
    const workers = new Workers([]);
    const { client } = open(workers, { initParams: () => new Promise(() => undefined), timing: { noteMs: 15, aliveMs: 40, retryMs: 2, askMs: 20, paramsMs: 40 } });
    await expect(client.init({})).rejects.toThrow("The settings on this device aren’t answering");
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

  /** Ein Lock, das der Reihe nach an die Wartenden geht, und ein Kanal, über den sich die Tabs hören. */
  function browser() {
    const waiting: (() => Promise<void>)[] = [];
    let held = false;
    const next = () => { const run = held ? undefined : waiting.shift(); if (run) { held = true; void run().finally(() => { held = false; next(); }); } };
    const l: LockManagerLike = {
      request: (_n, cb) => new Promise((resolve, reject) => { waiting.push(async () => { await cb({}).then(resolve, reject); }); queueMicrotask(next); }),
      query: async () => ({ held: held ? [{ name: "based-store" }] : [], pending: waiting.map(() => ({ name: "based-store" })) }),
    };
    const open = new Set<Fn<unknown>>();
    const post = (m: unknown, from?: Fn<unknown>) => { const copy = structuredClone(m); for (const f of open) if (f !== from) setTimeout(() => open.has(f) && f({ data: copy })); };
    const channel = () => {
      let mine: Fn<unknown> | undefined;
      return { postMessage: (m: unknown) => post(m, mine), addEventListener: (_t: "message", f: Fn<unknown>) => { mine = f; open.add(f); }, removeEventListener: (_t: "message", f: Fn<unknown>) => { open.delete(f); }, close: () => undefined };
    };
    return { locks: l, channel, post };
  }
  const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); expect(ok()).toBe(true); };

  it("kommt der Store im ersten Fenster nicht hoch, öffnet ihn das nächste, und das erste schickt ihm seine Anfragen", async () => {
    const env = browser();
    const broken = new Workers(["script", "script", "script"]);
    const fine = new Workers([]);
    const a = open(broken, env);
    const failed = expect(a.client.init({})).rejects.toThrow("Your data is safe");
    const b = open(fine, { ...env, id: "B" });
    expect((await b.client.init({})).persistent).toBe(true);
    await failed;
    expect([broken.started, broken.alive, fine.started]).toEqual([3, 0, 1]);
    await until(() => a.link.role === "follower");
    expect(b.link.role).toBe("leader");
  });

  it("Astra E18-011: läuft der Worker, die Datei geht aber nicht auf, gibt das Fenster den Platz frei und ein anderes öffnet sie", async () => {
    const env = browser();
    const refused = new Workers(["refused"]), fine = new Workers([]);
    const a = open(refused, env);
    const failed = expect(a.client.init({})).rejects.toThrow("The workspace file is damaged.");
    const b = open(fine, { ...env, id: "B" });
    expect((await b.client.init({})).persistent).toBe(true);
    await failed;
    expect([refused.alive, fine.started]).toEqual([0, 1]);
    await until(() => a.link.role === "follower");
  });

  it("scheitert der Start ganz, bekommt auch ein späteres `init` den Fehler, und es bleibt bei drei Versuchen", async () => {
    const env = browser();
    const workers = new Workers(["script", "script", "script"]);
    const { link, client } = open(workers, env);
    await until(() => workers.started === 3 && link.role === "connecting");
    await expect(client.init({})).rejects.toThrow("Your data is safe");
    await new Promise((r) => setTimeout(r, 60));
    expect(workers.started).toBe(3);
  });

  it("antwortet der vorige Store-Tab noch, während der neue startet, läuft der Befehl nicht ein zweites Mal", async () => {
    const env = browser();
    // Das andere Fenster hält das Lock und antwortet erst, als es schon frei ist.
    let free!: () => void;
    void env.locks.request("based-store", () => new Promise<void>((r) => (free = r)));
    const workers = new Workers(["slow"]);
    const seen: string[] = [];
    const start = () => {
      const s = workers.start();
      const post = s.endpoint.postMessage.bind(s.endpoint);
      s.endpoint.postMessage = (m) => { seen.push(m.type); post(m); };
      return s;
    };
    const { link } = open(workers, { ...env, startStore: start });
    env.post({ k: "leader", leader: "old" });
    await until(() => link.role === "follower");
    const got: Event[] = [];
    link.addEventListener("message", (e) => got.push(e.data));
    link.postMessage({ id: 7, type: "syncNow" });
    link.postMessage({ id: 8, type: "syncNow" });
    free();
    await until(() => link.role === "leader");
    env.post({ k: "evt", leader: "old", to: "A", ev: { type: "reply", id: 7, ok: true, result: true } });
    await until(() => seen.length > 1);
    expect(got).toContainEqual(expect.objectContaining({ type: "reply", id: 7 }));
    expect(seen).toEqual(["init", "syncNow"]); // nur die unbeantwortete Anfrage 8
  });
});
