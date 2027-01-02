// Mehrere Tabs: Wahl des Store-Tabs (Web Lock), Weiterleiten über einen BroadcastChannel, Übernahme ohne
// Datenverlust. Lock, Kanal und Worker sind simuliert; der Store ist echt (StoreHost auf node:sqlite in einer Datei,
// die nach der Übernahme der neue Store-Tab öffnet – wie die OPFS-Datei im Browser).
import { plainText, sectionKey } from "@based/core";
import { TEXTS, TextSession } from "@based/editor";
import * as Y from "yjs";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StoreClient } from "./client.js";
import { StoreHost } from "./host.js";
import "./features.js"; // schon übersetzt, bevor die Uhr eines Tests läuft (der Host lädt ihn sonst erst im Test)
import { Relay, StoreLink, type ChannelLike, type LockManagerLike, type StartedStore } from "./leader.js";
import type { PageReplica } from "./pageReplica.js";
import type { Endpoint, Event, RequestMessage } from "./protocol.js";

type Fn<T> = (e: { data: T }) => void;
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 20) => {
  for (let i = 0; i < n; i++) await tick();
};

/** Web Locks: exklusiv, Warteschlange in Anfragereihenfolge, frei, wenn der Callback endet. */
class FakeLocks implements LockManagerLike {
  private held = new Set<string>();
  private waiting = new Map<string, (() => void)[]>();
  query = async () => ({ pending: [...this.waiting].flatMap(([name, list]) => list.map(() => ({ name }))) });
  request(name: string, cb: (lock: unknown) => Promise<unknown>): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const run = () => {
        this.held.add(name);
        Promise.resolve()
          .then(() => cb({ name }))
          .then(resolve, reject)
          .finally(() => {
            this.held.delete(name);
            const next = this.waiting.get(name)?.shift();
            if (next) setTimeout(next);
          });
      };
      if (!this.held.has(name)) run();
      else this.waiting.set(name, [...(this.waiting.get(name) ?? []), run]);
    });
  }
}

/** BroadcastChannel: an alle anderen offenen Kanäle, geklont, als eigener Task. */
class FakeBus {
  private channels = new Set<{ fns: Set<Fn<unknown>>; open: boolean }>();
  /** Nachrichten mitzählen (für Prüfungen). */
  sent: unknown[] = [];
  /** Diese Nachrichten kommen nirgends an. */
  lose: ((m: { k: string; to?: string; ev?: Event }) => boolean) | undefined;
  channel = (): ChannelLike => {
    const me = { fns: new Set<Fn<unknown>>(), open: true };
    this.channels.add(me);
    return {
      postMessage: (m) => {
        this.sent.push(m);
        if (this.lose?.(m as never)) return;
        const copy = structuredClone(m);
        for (const c of this.channels) if (c !== me && c.open) setTimeout(() => c.open && c.fns.forEach((f) => f({ data: copy })));
      },
      addEventListener: (_t, f) => me.fns.add(f),
      removeEventListener: (_t, f) => me.fns.delete(f),
      close: () => {
        me.open = false;
        this.channels.delete(me);
      },
    };
  };
}

let dir: string;
let links: StoreLink[] = [];
let started = 0;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "based-tabs-"));
  started = 0;
});
afterEach(() => {
  links.forEach((l) => l.close());
  links = [];
  rmSync(dir, { recursive: true, force: true });
});

/** „Worker“: StoreHost auf der gemeinsamen Datei, Nachrichten geklont und asynchron. */
function startStore(): StartedStore {
  started += 1;
  const toHost = new Set<Fn<RequestMessage>>();
  const toClient = new Set<Fn<Event>>();
  let alive = true;
  const db = openNodeDatabase(join(dir, "based.sqlite"));
  const host = new StoreHost({
    post: (e) => {
      const copy = structuredClone(e);
      setTimeout(() => alive && toClient.forEach((f) => f({ data: copy })));
    },
    open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent: true, newFile: true }),
    defer: (fn) => setTimeout(fn, 0),
  });
  let queue = Promise.resolve();
  toHost.add((e) => {
    queue = queue.then(() => (alive ? host.handle(e.data) : undefined));
  });
  const endpoint: Endpoint<Event, RequestMessage> = {
    postMessage: (m) => setTimeout(() => alive && toHost.forEach((f) => f({ data: structuredClone(m) }))),
    addEventListener: (_t, f) => toClient.add(f),
    removeEventListener: (_t, f) => toClient.delete(f),
  };
  return {
    endpoint,
    terminate: () => {
      alive = false;
      host.stop();
      db.close();
    },
  };
}

function tab(env: { locks?: LockManagerLike; bus?: FakeBus }, name: string) {
  const link = new StoreLink({
    id: name,
    locks: env.locks,
    channel: env.bus?.channel,
    startStore,
    initParams: async () => ({ opfs: "based.sqlite" }),
  });
  links.push(link);
  const client = new StoreClient(link);
  link.onReconnect = () => void client.resync();
  return { link, client };
}

const pagesIn = (c: StoreClient) => c.getState().outline?.children[sectionKey("private")] ?? [];

describe("Mehrere Tabs: ein Store-Tab, die anderen verbunden", () => {
  it("der erste Tab hält den Store, der zweite redet mit ihm; Änderungen sehen beide sofort", async () => {
    const env = { locks: new FakeLocks(), bus: new FakeBus() };
    const a = tab(env, "A");
    const ra = await a.client.init({});
    expect(ra.created).toBe(true);
    const b = tab(env, "B");
    const rb = await b.client.init({});
    expect(rb.created).toBe(false);
    // Dasselbe für „die Datei ist neu“: der zweite Tab hielte sonst einen eben angelegten Workspace für einen Verlust.
    expect([ra.newFile, rb.newFile]).toEqual([true, undefined]);
    expect(a.link.role).toBe("leader");
    expect(b.link.role).toBe("follower");
    expect(started).toBe(1);
    // B bekommt beim Verbinden den Stand
    expect(b.client.title(ra.homePageID!)).toBe("Welcome to Based");
    expect(b.client.getState().status.state).toBe("local");

    const id = await b.client.command<string>({ op: "createPage", title: "From B" });
    await settle();
    expect(pagesIn(a.client)).toContain(id);
    expect(a.client.title(id)).toBe("From B");

    // dieselbe Seite in beiden Tabs offen: Bearbeiten in A kommt in B an und umgekehrt
    const pa = await a.client.openPage(ra.homePageID!);
    const pb = await b.client.openPage(ra.homePageID!);
    const first = pa.store.children("b:" + ra.homePageID)[0]!;
    pa.store.setText(first, "Typed in A");
    await settle();
    expect(pb.store.blocks.get(first)?.text).toBe("Typed in A");
    pb.store.setText(first, "Typed in B");
    await settle();
    expect(pa.store.blocks.get(first)?.text).toBe("Typed in B");

    // A schließt die Seite, B hat sie noch offen: B bekommt weiter Änderungen
    pa.close();
    await settle();
    await a.client.command({ op: "rename", id: ra.homePageID!, title: "Renamed in A" });
    await settle();
    expect(pb.store.blocks.get(ra.homePageID!)?.text).toBe("Renamed in A");
  });

  it("Echtzeit-Text in zwei Fenstern behält nach verspäteter Zustellung alle Zeichen genau einmal", async () => {
    const env = { locks: new FakeLocks(), bus: new FakeBus() };
    const a = tab(env, "A"), { homePageID: page } = await a.client.init({});
    const b = tab(env, "B");
    await b.client.init({});
    const left = await a.client.openPage(page!), right = await b.client.openPage(page!);
    const id = left.store.children("b:" + page)[0]!;
    left.store.setText(id, "一二三四五");
    await vi.waitFor(() => expect(right.store.blocks.get(id)?.text).toBe("一二三四五"));
    expect(started).toBe(1);

    // Gleiche Abstammung, aber noch keine Nachrichten zwischen den beiden Y.Docs.
    const x = new Y.Doc(), y = new Y.Doc();
    x.getMap<Y.Text>(TEXTS).set(id, new Y.Text()).insert(0, "一二三四五");
    Y.applyUpdate(y, Y.encodeStateAsUpdate(x));
    const sx = new TextSession(left.store, page!, { doc: x, role: "device" });
    const sy = new TextSession(right.store, page!, { doc: y, role: "device" });
    try {
      left.store.setText(id, "一二六三四七五");
      right.store.setText(id, "九一二三八四五");
      const fromA = Y.encodeStateAsUpdate(x), fromB = Y.encodeStateAsUpdate(y);
      Y.applyUpdate(x, fromB);
      Y.applyUpdate(y, fromA);
      Y.applyUpdate(x, fromB); // dasselbe Update kommt auch über den Server
      const expected = "九一二六三八四七五";
      for (const replica of [left, right]) expect(replica.store.blocks.get(id)?.text).toBe(expected);
      await Promise.all([a.client.settled(), b.client.settled()]);
      const c = tab(env, "C");
      await c.client.init({});
      expect((await c.client.openPage(page!)).store.blocks.get(id)?.text).toBe(expected);
      expect(started).toBe(1);
    } finally {
      sx.close(); sy.close();
      x.destroy(); y.destroy();
    }
  });

  it("beim Öffnen geht der Stand nicht über den Kanal; ein späterer Tab bekommt alle Titel samt Änderungen", async () => {
    const env = { locks: new FakeLocks(), bus: new FakeBus() };
    const a = tab(env, "A");
    const { homePageID } = await a.client.init({});
    const kinds = env.bus.sent.map((m) => (m as { k: string; ev?: { type: string } }).ev?.type ?? (m as { k: string }).k);
    expect(kinds).not.toContain("outline");
    expect(kinds).not.toContain("titles");
    const id = (await a.client.command<string>({ op: "createPage", title: "First" }))!;
    await a.client.command({ op: "rename", id, title: "Second" });
    await settle();
    const b = tab(env, "B");
    await b.client.init({});
    expect(b.client.title(id)).toBe("Second");
    expect([...b.client.getState().titles].sort()).toEqual([...a.client.getState().titles].sort());
    expect(b.client.title(homePageID!)).toBe("Welcome to Based");
  });

  it("schließt der Store-Tab, übernimmt ein anderer ohne Datenverlust", async () => {
    const env = { locks: new FakeLocks(), bus: new FakeBus() };
    const a = tab(env, "A");
    const { homePageID } = await a.client.init({});
    const b = tab(env, "B");
    await b.client.init({});
    const c = tab(env, "C");
    await c.client.init({});
    const pb = await b.client.openPage(homePageID!);
    const first = pb.store.children("b:" + homePageID)[0]!;

    // A geht; B tippt genau in der Lücke, bevor ein neuer Store-Tab da ist
    a.link.close();
    pb.store.setText(first, "Typed during takeover");
    const created = b.client.command<string>({ op: "createPage", title: "Created during takeover" });
    await settle(40);
    expect(b.link.role).toBe("leader");
    expect(c.link.role).toBe("follower");
    expect(started).toBe(2);
    const id = await created;
    await settle();
    expect(pagesIn(c.client)).toContain(id);
    expect(c.client.title(id)).toBe("Created during takeover");

    // die Replik in B hängt am neuen Host: Änderungen von C kommen an
    const pc = await c.client.openPage(homePageID!);
    expect(pc.store.blocks.get(first)?.text).toBe("Typed during takeover");
    pc.store.setText(first, "From C after takeover");
    await settle();
    expect(pb.store.blocks.get(first)?.text).toBe("From C after takeover");

    // alles liegt in der Datei: auch B schließt, C übernimmt und öffnet sie neu
    b.link.close();
    await settle(40);
    expect(c.link.role).toBe("leader");
    expect(started).toBe(3);
    await c.client.command({ op: "rename", id, title: "Still saved" });
    c.link.close();
    await settle();
    const d = tab(env, "D");
    await d.client.init({});
    await settle();
    expect(d.client.title(id)).toBe("Still saved");
    const pd = await d.client.openPage(homePageID!);
    expect(pd.store.blocks.get(first)?.text).toBe("From C after takeover");
  });

  /** A führt den Store, B schreibt, und A schließt, bevor B eine Antwort hört. Gibt zurück, was danach gespeichert ist und was B zeigt. */
  async function lostAnswer(before: string, type: (b: PageReplica, block: string) => void, meanwhile?: (c: PageReplica, block: string) => void) {
    const env = { locks: new FakeLocks(), bus: new FakeBus() }, a = tab(env, "A"), { homePageID: page } = await a.client.init({});
    const b = tab(env, "B");
    await b.client.init({});
    const c = tab(env, "C");
    await c.client.init({});
    const pa = await a.client.openPage(page!), pb = await b.client.openPage(page!), pc = await c.client.openPage(page!);
    const block = pb.store.children("b:" + page)[0]!;
    pb.store.setText(block, before);
    await settle();
    env.bus.lose = (m) => m.k === "evt" && m.to !== "C" && m.ev?.type !== "titles";
    type(pb, block);
    await settle();
    meanwhile?.(pc, block);
    await settle();
    const saved = plainText(pa.store.blocks.get(block)?.text);
    env.bus.lose = undefined;
    a.link.close();
    await settle(60);
    expect([b.link.role, started]).toEqual(["leader", 2]);
    const after = [pb, pc].map((p) => plainText(p.store.blocks.get(block)?.text));
    // Noch einmal aus der Datei: Es zählt, was gespeichert ist.
    b.link.close();
    await settle(60);
    expect([c.link.role, started]).toEqual(["leader", 3]);
    const fresh = tab(env, "D");
    await fresh.client.init({});
    const inFile = plainText((await fresh.client.openPage(page!)).store.blocks.get(block)?.text);
    return { saved, after: [...after, inFile] };
  }
  const writes = (...texts: string[]) => (p: PageReplica, block: string) => texts.forEach((t) => p.store.setText(block, t));

  it.each([
    ["am Ende", "Start", ["Start eins"]],
    ["in der Mitte", "Start Ende", ["Start neu Ende"]],
    ["im leeren Absatz", "", ["Hallo Welt"]],
    ["gelöscht", "Start eins Ende", ["Start Ende"]],
    ["ersetzt", "Start eins Ende", ["Start zwei Ende"]],
    ["zwei Eingaben", "Start", ["Start eins", "Start eins zwei"]],
    ["zwei Eingaben an verschiedenen Stellen", "Start Ende", ["Start neu Ende", "Ganz Start neu Ende"]],
    ["getippt und wieder gelöscht", "Start", ["Start eins", "Start"]],
  ])("schließt der Store-Tab vor seiner Antwort, steht die Eingabe danach genau einmal da: %s", async (_name, before, texts) => {
    const r = await lostAnswer(before, writes(...texts));
    expect(r).toEqual({ saved: texts.at(-1), after: Array(3).fill(texts.at(-1)) });
  });

  it("schrieb ein anderer Tab nach der verlorenen Antwort weiter, bleibt beides genau einmal stehen", async () => {
    const r = await lostAnswer("Start", writes("Start eins", "Start eins zwei"), (c, block) => c.store.setText(block, `${plainText(c.store.blocks.get(block)?.text)} drei`));
    expect(r).toEqual({ saved: "Start eins zwei drei", after: Array(3).fill("Start eins zwei drei") });
  });

  it("zwei Tabs tippen dasselbe Wort, und die Antworten gehen verloren: Es steht zweimal da", async () => {
    const env = { locks: new FakeLocks(), bus: new FakeBus() }, a = tab(env, "A"), { homePageID: page } = await a.client.init({});
    const tabs = ["B", "C"].map((name) => tab(env, name));
    for (const t of tabs) await t.client.init({});
    const pages = await Promise.all(tabs.map((t) => t.client.openPage(page!))), block = pages[0]!.store.children("b:" + page)[0]!;
    pages[0]!.store.setText(block, "Start");
    await settle();
    env.bus.lose = (m) => m.k === "evt";
    pages[0]!.store.setText(block, "Start eins");
    await new Promise((done) => setTimeout(done, 3)); // dieselbe Gerätekennung: Erst der Zeitpunkt unterscheidet die Fassungen
    pages[1]!.store.setText(block, "Start eins");
    await settle();
    a.link.close();
    env.bus.lose = undefined;
    await settle(80);
    expect(pages.map((p) => plainText(p.store.blocks.get(block)?.text))).toEqual(Array(2).fill("Start eins eins"));
  });

  it("ohne andere Tabs geht nichts auf den Kanal; Seitenänderungen nur, wenn ein anderer Tab die Seite offen hat", async () => {
    const env = { locks: new FakeLocks(), bus: new FakeBus() };
    const kinds = () => env.bus.sent.splice(0).map((m) => { const w = m as { k: string; to?: string; ev?: Event }; return w.ev && !w.to ? w.ev.type : w.k; });
    const a = tab(env, "A");
    const { homePageID } = await a.client.init({});
    await settle();
    kinds();
    const pa = await a.client.openPage(homePageID!);
    const first = pa.store.children("b:" + homePageID)[0]!;
    pa.store.setText(first, "Alone");
    await a.client.command({ op: "createPage", title: "Alone too" });
    await settle();
    expect(kinds()).toEqual([]);

    const b = tab(env, "B");
    await b.client.init({});
    await settle();
    kinds();
    pa.store.setText(first, "B has another page");
    const id = await a.client.command<string>({ op: "createPage", title: "For both" });
    await settle();
    expect(b.client.title(id)).toBe("For both");
    expect(kinds()).not.toContain("pageChanges");
    const pb = await b.client.openPage(homePageID!);
    pa.store.setText(first, "Now both");
    await settle();
    expect(pb.store.blocks.get(first)?.text).toBe("Now both");

    b.link.close();
    await settle();
    kinds();
    await a.client.command({ op: "rename", id, title: "Alone again" });
    await settle();
    expect(kinds()).toEqual([]);
  });

  it("wartet ein Tab auf das Lock, der sich hier nie gemeldet hat, geht weiter alles auf den Kanal", async () => {
    const env = { locks: new FakeLocks(), bus: new FakeBus() };
    const a = tab(env, "A");
    void env.locks.request("based-store", async () => undefined);
    await a.client.init({});
    await settle();
    env.bus.sent.length = 0;
    await a.client.command({ op: "createPage", title: "Maybe seen" });
    await settle();
    expect(env.bus.sent.some((m) => (m as { ev?: Event }).ev?.type === "outline")).toBe(true);
  });

  it("kennt der Browser keine Auskunft über das Lock, geht weiter alles auf den Kanal", async () => {
    const locks = new FakeLocks();
    const env = { locks: { request: locks.request.bind(locks) }, bus: new FakeBus() };
    const a = tab(env, "A");
    await a.client.init({});
    env.bus.sent.length = 0;
    await a.client.command({ op: "createPage", title: "Maybe seen" });
    await settle();
    expect(env.bus.sent.some((m) => (m as { ev?: Event }).ev?.type === "outline")).toBe(true);
  });

  it("ohne Web Locks/BroadcastChannel: jeder Tab ist sein eigener Store-Tab", async () => {
    const a = tab({}, "A");
    const r = await a.client.init({});
    expect(r.created).toBe(true);
    expect(a.link.role).toBe("leader");
  });

  it("Relay: Stand für einen späteren Tab enthält Änderungen und lässt Entferntes weg", async () => {
    let emit: Fn<Event> = () => undefined;
    const out: Event[] = [];
    const relay = new Relay({ postMessage: (m) => queueMicrotask(() => emit({ data: { type: "reply", id: m.id, ok: true, result: {} } as Event })), addEventListener: (_t, f) => void (emit = f), removeEventListener: () => undefined },
      (c, ev) => { if (c === "other") out.push(ev); });
    await relay.start({});
    const full = { a: "A", b: "B", c: "C" };
    emit({ data: { type: "titles", titles: full, full: true } });
    emit({ data: { type: "titles", titles: { b: "", c: "C2", d: "D" }, full: false } });
    await relay.handle("other", { id: 1, type: "init" });
    expect(out.find((e) => e.type === "titles")).toEqual({ type: "titles", titles: { a: "A", c: "C2", d: "D" }, full: true });
    expect(full).toEqual({ a: "A", b: "B", c: "C" }); // das Objekt gehört auch dem Client
  });

  it("Relay: Anfrage-IDs verschiedener Tabs kommen sich nicht in die Quere", async () => {
    const s = startStore();
    const out: [string | undefined, Event][] = [];
    const relay = new Relay(s.endpoint, (c, ev) => out.push([c, ev]));
    await relay.start({});
    await relay.handle("local", { id: 1, type: "command", command: { op: "createPage", title: "L" } });
    await relay.handle("other", { id: 1, type: "command", command: { op: "createPage", title: "O" } });
    await settle();
    const replies = out.filter(([, e]) => e.type === "reply");
    expect(replies.map(([c, e]) => [c, (e as { id: number }).id]).sort()).toEqual([["local", 1], ["other", 1]]);
    // Struktur geht an alle
    expect(out.some(([c, e]) => c === undefined && e.type === "outline")).toBe(true);
    relay.dispose();
    s.terminate();
  });
});

describe("Mehrere Tabs: Wechsel und Suche (Astra E18)", () => {
  it("E18-012: wer schon verbunden war, holt nach dem Wechsel den ganzen Stand", async () => {
    const env = { locks: new FakeLocks(), bus: new FakeBus() };
    const a = tab(env, "A");
    const { homePageID } = await a.client.init({});
    const b = tab(env, "B");
    await b.client.init({});
    const c = tab(env, "C");
    await c.client.init({});
    // Was A zuletzt schickte, erreicht C nicht mehr.
    await a.client.command({ op: "rename", id: homePageID!, title: "Renamed late" });
    (c.client as unknown as { set(p: object): void }).set({ titles: new Map(), outline: undefined });
    a.link.close();
    await settle(60);
    expect(b.link.role).toBe("leader");
    expect(c.link.role).toBe("follower");
    expect(c.client.title(homePageID!)).toBe("Renamed late");
    expect(pagesIn(c.client)).toContain(homePageID);
  });

  it("E18-020: eine Suche in einem Fenster bricht die im anderen nicht ab, nur die eigene ältere", async () => {
    const env = { locks: new FakeLocks(), bus: new FakeBus() };
    const a = tab(env, "A");
    await a.client.init({});
    const b = tab(env, "B");
    await b.client.init({});
    await a.client.command({ op: "createPage", title: "Garden plan" });
    const old = a.client.search("gar");
    const [inA, inB] = await Promise.all([a.client.search("garden"), b.client.search("garden")]);
    expect(await old).toBeUndefined();
    expect(inA?.hits.map((h) => h.title)).toEqual(["Garden plan"]);
    expect(inB?.hits.map((h) => h.title)).toEqual(["Garden plan"]);
  });

  it("E18-021: nach dem Wechsel folgen Drive und Chatliste weiter", async () => {
    const env = { locks: new FakeLocks(), bus: new FakeBus() };
    const a = tab(env, "A");
    await a.client.init({});
    const b = tab(env, "B");
    await b.client.init({});
    await b.client.driveSnapshot();
    await b.client.chatList();
    const asked = vi.spyOn(b.client, "driveSnapshot"), chats = vi.spyOn(b.client, "chatList");
    a.link.close();
    await settle(60);
    expect(b.link.role).toBe("leader");
    expect([asked.mock.calls.length, chats.mock.calls.length]).toEqual([1, 1]);
  });
});
