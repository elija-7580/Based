// ADR 0016 (E7): Echtzeit-Text des neuen Editors – Y.Text je Block. Server + zwei Geräte im Speicher: Yjs-Updates
// und Records (Sync v2) werden direkt weitergereicht, Verbindungen lassen sich anhalten (gleichzeitiges Tippen).
import { describe, expect, it, vi } from "vitest";
import { blockCommands as cmd, MemoryPersistence, plainText, WorkspaceStore, type Block, type RecordKeyString, type WireRecord } from "@based/core";
import * as Y from "yjs";
import { richTextOf, TEXTS, TextSession, writeRuns } from "../src/yjs/text-session.js";

const STAMP = { millis: 1, counter: 0, node: "seed" };
const blk = (id: string, type: string, parent: string, sk: string, extra: Partial<Block> = {}): WireRecord => ({
  kind: "block",
  data: { id, type, parent, sk, createdAt: 0, updatedAt: 0, stamp: STAMP, ...extra } as Block,
});

describe("RichText ⇄ Y.Text", () => {
  it("Marks, Erwähnungen und Formeln mit gleichen Offsets; zwei gleiche Erwähnungen bleiben zwei", () => {
    const doc = new Y.Doc();
    const yt = doc.getMap<Y.Text>(TEXTS).set("a", new Y.Text());
    const mention = { page: { _0: "P" } };
    const text = [{ t: "Hi " }, { t: "bold", m: { b: true } }, { t: "@P", mention }, { t: "@P", mention }, { t: "x²", eq: "x^2" }, { t: " end", m: { link: "https://x.y" } }];
    writeRuns(yt, text as never);
    expect(yt.length).toBe(plainText(text as never).length);
    expect(richTextOf(yt)).toEqual(text);
    // Nur Formatierung ändern → umformatieren statt neu schreiben
    const bolder = [{ t: "Hi bold", m: { b: true } }, ...text.slice(2)];
    writeRuns(yt, bolder as never);
    expect(richTextOf(yt)).toEqual(bolder);
    writeRuns(yt, undefined);
    expect(yt.length).toBe(0);
    expect(richTextOf(yt)).toBeUndefined();
  });

  it("ein Emoji gegen ein ähnliches getauscht: Beide teilen sich die erste Hälfte, und Yjs darf es nicht zerteilen", () => {
    const doc = new Y.Doc(), yt = doc.getMap<Y.Text>(TEXTS).set("a", new Y.Text());
    for (const text of ["hi 😀", "hi 😁", "hi 😃 yo", "hi 🙃 yo", "👨‍👩‍👧 x", "👨‍👩‍👦 x"]) {
      writeRuns(yt, text);
      const other = new Y.Doc();
      Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
      expect(richTextOf(other.getMap<Y.Text>(TEXTS).get("a")!)).toBe(text);
    }
  });

  it("Einfügen und gleichzeitiges Formatieren desselben Worts vervielfacht es nicht", () => {
    const a = new Y.Doc(), b = new Y.Doc();
    const ta = a.getText("x"), tb = b.getText("x");
    writeRuns(ta, "pa😀bc");
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    const bold = { t: "a😀", m: { b: true } };
    a.transact(() => writeRuns(ta, [{ t: "Xp" }, bold, { t: "bc" }] as never));
    b.transact(() => writeRuns(tb, [{ t: "Yp" }, bold, { t: "bc" }] as never));
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(ta.toString()).toMatch(/^(XY|YX)pa😀bc$/u);
    expect(richTextOf(ta)).toEqual([{ t: ta.toString().slice(0, 3) }, bold, { t: "bc" }]);
    expect(richTextOf(ta)).toEqual(richTextOf(tb));
  });

  it("Umformatieren behält gleichzeitiges Tippen eines anderen im Bereich", () => {
    const a = new Y.Doc(), b = new Y.Doc();
    const ta = a.getMap<Y.Text>(TEXTS).set("x", new Y.Text());
    writeRuns(ta, "hello world");
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    const tb = b.getMap<Y.Text>(TEXTS).get("x")!;
    writeRuns(ta, [{ t: "hello", m: { b: true } }, { t: " world" }] as never);
    tb.insert(2, "XX");
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(richTextOf(ta)).toEqual(richTextOf(tb));
    expect(plainText(richTextOf(ta))).toBe("heXXllo world");
  });
});

// MARK: Server + Geräte

interface Node { store: WorkspaceStore; doc: Y.Doc; session?: TextSession; name: string }

function cluster(seed: WireRecord[]) {
  let t = 1000;
  const mk = (name: string): Node => ({
    name,
    store: new WorkspaceStore({ persistence: new MemoryPersistence(structuredClone(seed)), node: name, now: () => (t += 0.001) }),
    doc: new Y.Doc(),
  });
  const server = mk("server"), a = mk("devA"), b = mk("devB");
  const devices = [a, b];
  let paused = false;
  const queue: (() => void)[] = [];
  const later = (fn: () => void) => (paused ? queue.push(fn) : fn());
  // Yjs: jeder an jeden
  for (const n of [server, a, b]) {
    n.doc.on("update", (u: Uint8Array, origin: unknown) => {
      if (origin === "relay") return;
      for (const m of [server, a, b]) if (m !== n) later(() => Y.applyUpdate(m.doc, u, "relay"));
    });
  }
  const participants = new Set<string>();
  server.session = new TextSession(server.store, "P", { doc: server.doc, role: "server", debounceMs: 0, participants: () => participants });
  // Erst die Sitzungen (sie schreiben ins Y.Doc, bevor ein Record weitergeht – wie der Sync-Client, der später pusht),
  // dann die Record-Weitergabe.
  for (const d of devices) {
    d.session = new TextSession(d.store, "P", { doc: d.doc, role: "device" });
    participants.add(d.name);
  }
  // Records: Geräte pushen lokale Änderungen (nicht „derived“), der Server verteilt seine an alle.
  const records = (s: WorkspaceStore, keys: RecordKeyString[]) => keys.map((k) => s.record(k)).filter((r): r is WireRecord => r !== undefined);
  const gone = (s: WorkspaceStore, keys: RecordKeyString[]) => keys.filter((k) => s.record(k) === undefined);
  for (const d of devices) {
    d.store.observe((ch) => {
      if (ch.origin !== "local" && ch.origin !== "undo" && ch.origin !== "redo") return;
      const recs = records(d.store, ch.keys), del = gone(d.store, ch.keys);
      later(() => server.store.applyRemote(recs, del));
    });
  }
  // Was ein Gerät pushte, geht an die anderen (wie der Sync-Server), Änderungen des Servers an alle.
  server.store.observe((ch) => {
    const recs = records(server.store, ch.keys), del = gone(server.store, ch.keys);
    for (const d of devices) later(() => d.store.applyRemote(recs, del));
  });
  return {
    server, a, b,
    pause: () => { paused = true; },
    resume: () => {
      paused = false;
      while (queue.length) queue.shift()!();
    },
    text: (n: Node, id: string) => plainText(n.store.blocks.get(id)?.text),
    rich: (n: Node, id: string) => n.store.blocks.get(id)?.text,
  };
}

const page = () => [
  blk("P", "page", "w", "a0", { text: "Page" }),
  blk("h", "heading1", "b:P", "a0", { text: "Title" }),
  blk("a", "text", "b:P", "a1", { text: [{ t: "Hello " }, { t: "world", m: { b: true } }] as never }),
  blk("L", "columnList", "b:P", "a2"), blk("c1", "column", "b:L", "a0"), blk("x", "todo", "b:c1", "a0", { text: "in column" }),
  blk("S", "page", "b:P", "a3", { text: "Sub" }), blk("s1", "text", "b:S", "a0", { text: "other page" }),
];

describe("Echtzeit-Text: Server und zwei Geräte", () => {
  const lone = (persistence = new MemoryPersistence([blk("P", "page", "w:root", "a0"), blk("Q", "page", "w:root", "a1"), blk("t", "text", "b:P", "a0", { text: "milk" })])) => {
    const store = new WorkspaceStore({ persistence, node: "server", now: () => 1000 });
    const doc = new Y.Doc(), session = new TextSession(store, "P", { doc, role: "server", debounceMs: 60_000 });
    return { store, doc, session, y: () => doc.getMap<Y.Text>(TEXTS).get("t"), text: () => plainText(store.blocks.get("t")?.text) };
  };

  it("Gerät: Nach dem Ende nennt es auch die Texte vor dem zuletzt bestätigten, der Server hat vielleicht nur sie gespeichert", () => {
    vi.useFakeTimers();
    try {
      const { store, doc, session } = lone(), sent: [string, boolean][] = [];
      session.close();
      const device = new TextSession(store, "P", { doc, role: "device", onSent: (texts, confirmed) => { for (const [, text] of texts) sent.push([plainText(text), confirmed]); } });
      const type = (text: string) => { store.transact("t", (tx) => tx.update("t", (b) => { b.text = text; })); device.confirmed(); };
      type("milk 1");
      vi.advanceTimersByTime(60_000);
      type("milk 1 2");
      type("milk 1 2 3");
      expect(sent.splice(0)).toEqual([["milk 1", true], ["milk 1 2", true], ["milk 1 2 3", true]]);
      device.close();
      expect(sent).toEqual([["milk 1", false], ["milk 1 2", false], ["milk 1 2 3", false]]);
      // Lange nichts getippt: Was bestätigt ist, ist auch gespeichert
      sent.length = 0;
      const later = new TextSession(store, "P", { doc, role: "device", onSent: (texts, confirmed) => { for (const [, text] of texts) sent.push([plainText(text), confirmed]); } });
      vi.advanceTimersByTime(60_000);
      later.close();
      expect(sent).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Block wird auf eine andere Seite gezogen, während Getipptes wartet: Es steht danach im Record", () => {
    const { store, doc, session, y, text } = lone();
    doc.transact(() => y()!.insert(4, " tea"), "device");
    store.transact("Move", (tx) => tx.update("t", (b) => { b.parent = "b:Q"; }));
    expect(text()).toBe("milk tea");
    expect(y()).toBeUndefined();
    // Das Dokument der alten Seite schreibt nicht mehr in diesen Block
    doc.transact(() => { const old = new Y.Text(); doc.getMap<Y.Text>(TEXTS).set("t", old); old.insert(0, "alt"); }, "device");
    session.flush();
    expect(text()).toBe("milk tea");
    session.close();
  });

  it("ein Toggle zieht um, während in einem Block darin Getipptes wartet: Es steht im Record, die alte Seite schreibt nicht mehr hinein", () => {
    const store = new WorkspaceStore({ persistence: new MemoryPersistence([blk("P", "page", "w:root", "a0"), blk("Q", "page", "w:root", "a1"), blk("g", "toggle", "b:P", "a0", { text: "mehr" }), blk("t", "text", "b:g", "a0", { text: "milk" })]), node: "server", now: () => 1000 });
    const doc = new Y.Doc(), session = new TextSession(store, "P", { doc, role: "server", debounceMs: 60_000 });
    const y = doc.getMap<Y.Text>(TEXTS).get("t")!;
    doc.transact(() => y.insert(4, " tea"), "device");
    store.transact("Move", (tx) => tx.update("g", (b) => { b.parent = "b:Q"; }));
    expect(plainText(store.blocks.get("t")?.text)).toBe("milk tea");
    expect([...doc.getMap(TEXTS).keys()]).toEqual([]);
    store.transact("Edit", (tx) => tx.update("t", (b) => { b.text = "auf Q"; }));
    doc.transact(() => { const old = new Y.Text(); doc.getMap<Y.Text>(TEXTS).set("t", old); old.insert(0, "alt"); }, "device");
    store.transact("Edit", (tx) => tx.update("t", (b) => { b.checked = true; }));
    session.flush();
    expect(plainText(store.blocks.get("t")?.text)).toBe("auf Q");
    session.close();
  });

  it("Speichern scheitert: Das Getippte wird später noch einmal geschrieben", () => {
    const persistence = new MemoryPersistence([blk("P", "page", "w:root", "a0"), blk("t", "text", "b:P", "a0", { text: "milk" })]);
    const { store, doc, session, y, text } = lone(persistence), write = persistence.write.bind(persistence);
    doc.transact(() => y()!.insert(4, " tea"), "device");
    persistence.write = () => { throw new Error("disk full"); };
    session.flush();
    expect(text()).toBe("milk");
    persistence.write = write;
    store.retryWrites();
    session.flush();
    expect(text()).toBe("milk tea");
    session.close();
  });

  it("Durchgehendes Tippen: Der erste Buchstabe steht gleich im Record, danach höchstens einmal je Abstand; wer vorher fragt, bekommt alles", () => {
    vi.useFakeTimers();
    try {
      const store = new WorkspaceStore({ persistence: new MemoryPersistence([blk("P", "page", "w:root", "a0"), blk("t", "text", "b:P", "a0", { text: "" })]), node: "server" });
      const doc = new Y.Doc(), session = new TextSession(store, "P", { doc, role: "server", debounceMs: 120, minGapMs: 1000 });
      const y = doc.getMap<Y.Text>(TEXTS).get("t")!, text = () => plainText(store.blocks.get("t")?.text);
      let writes = 0;
      const off = store.observe(() => { writes++; });
      const key = () => doc.transact(() => y.insert(y.length, "x"), "device");
      key();
      vi.advanceTimersByTime(120);
      expect(text()).toBe("x");
      for (let i = 0; i < 50; i++) { key(); vi.advanceTimersByTime(100); }
      expect(writes).toBeLessThanOrEqual(6); // 5 s Tippen; ohne Abstand 26 und mehr
      vi.advanceTimersByTime(1000);
      expect(text()).toBe("x".repeat(51));
      // Vor einer Antwort an ein Gerät wartet nichts
      key();
      session.flushSafely();
      expect(text()).toBe("x".repeat(52));
      // Nach einer Pause wieder ohne Wartezeit
      vi.advanceTimersByTime(5000);
      key();
      vi.advanceTimersByTime(120);
      expect(text()).toBe("x".repeat(53));
      off();
      session.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("Nach einem gescheiterten Schreiben kürzt weiteres Tippen die Wartezeit bis zum nächsten Versuch nicht ab", () => {
    vi.useFakeTimers();
    try {
      const persistence = new MemoryPersistence([blk("P", "page", "w:root", "a0"), blk("t", "text", "b:P", "a0", { text: "" })]);
      const store = new WorkspaceStore({ persistence, node: "server" });
      const doc = new Y.Doc(), session = new TextSession(store, "P", { doc, role: "server", debounceMs: 120, minGapMs: 1000, onError: () => undefined });
      const y = doc.getMap<Y.Text>(TEXTS).get("t")!, flush = vi.spyOn(session, "flush");
      persistence.write = () => { throw new Error("disk full"); };
      doc.transact(() => y.insert(0, "x"), "device");
      vi.advanceTimersByTime(120);
      expect(flush).toHaveBeenCalledTimes(1);
      for (let i = 0; i < 40; i++) { doc.transact(() => y.insert(y.length, "x"), "device"); vi.advanceTimersByTime(100); }
      expect(flush).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1000);
      expect(flush).toHaveBeenCalledTimes(2);
      session.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("Agent ändert am Server einen Text, während Getipptes noch nicht als Record steht: beides bleibt", () => {
    const store = new WorkspaceStore({ persistence: new MemoryPersistence([blk("P", "page", "w:root", "a0"), blk("t", "text", "b:P", "a0", { text: "milk and tea" })]), node: "server", now: () => 1000 });
    const doc = new Y.Doc(), session = new TextSession(store, "P", { doc, role: "server", debounceMs: 60_000 });
    const y = doc.getMap<Y.Text>(TEXTS).get("t")!;
    doc.transact(() => y.insert(y.length, " now"), "device");
    store.transact("Agent", (tx) => tx.update("t", (b) => { b.text = "oat milk and tea"; }));
    expect(plainText(richTextOf(y))).toBe("oat milk and tea now");
    session.flush();
    expect(plainText(store.blocks.get("t")?.text)).toBe("oat milk and tea now");
    // Ändert der Agent nur etwas anderes am Block, bleibt das Getippte ebenso
    doc.transact(() => y.insert(y.length, "!"), "device");
    store.transact("Agent", (tx) => tx.update("t", (b) => { b.props = { ...b.props, color: "red" } as never; }));
    session.flush();
    expect(plainText(store.blocks.get("t")?.text)).toBe("oat milk and tea now!");
    session.close();
  });

  it("Server füllt alle Textblöcke der Seite (auch in Spalten), keine aus Unterseiten; Geräte übernehmen", () => {
    const c = cluster(page());
    expect([...c.server.doc.getMap(TEXTS).keys()].sort()).toEqual(["a", "h", "x"]);
    expect([...c.a.doc.getMap(TEXTS).keys()].sort()).toEqual(["a", "h", "x"]);
    expect(c.rich(c.a, "a")).toEqual([{ t: "Hello " }, { t: "world", m: { b: true } }]);
  });

  it("Tippen auf A erscheint auf B und auf dem Server; nichts doppelt", () => {
    const c = cluster(page());
    cmd.replaceText(c.a.store, { blockId: "a", from: 11, to: 11 }, "!");
    expect(c.text(c.server, "a")).toBe("Hello world!");
    expect(c.text(c.b, "a")).toBe("Hello world!");
    expect(c.rich(c.b, "a")).toEqual([{ t: "Hello " }, { t: "world!", m: { b: true } }]);
  });

  it("gleichzeitiges Tippen im selben Block: beide Änderungen bleiben, alle gleich", () => {
    const c = cluster(page());
    c.pause();
    cmd.replaceText(c.a.store, { blockId: "a", from: 0, to: 0 }, "A: ");
    cmd.replaceText(c.b.store, { blockId: "a", from: 11, to: 11 }, " (B)");
    cmd.formatText(c.b.store, [{ blockId: "a", from: 0, to: 5 }], "i");
    c.resume();
    const want = c.text(c.server, "a");
    expect(want).toBe("A: Hello world (B)");
    for (const n of [c.a, c.b]) expect(c.rich(n, "a")).toEqual(c.rich(c.server, "a"));
  });

  it("#781: Das gemeinsame c behält seine Identität, vier absichtlich wiederholte ! bleiben erhalten", () => {
    const c = cluster([blk("P", "page", "w", "a0"), blk("h", "text", "b:P", "a0", { text: "abcdefg" })]);
    const live = (n: Node) => n.doc.getMap<Y.Text>(TEXTS).get("h")!;
    const original = Y.createRelativePositionFromTypeIndex(live(c.server), 2).item;
    c.pause();
    for (const [device, text] of [[c.a, "a!bcde!fg"], [c.b, "ab!cd!efg"]] as const) {
      device.store.transact("Edit", (tx) => tx.update("h", (b) => { b.text = text; }));
      // Schon vor der Übertragung kann das c trotz korrektem Text durch eine neue Einfügung ersetzt worden sein.
      expect(live(device).toString()).toBe(text);
      expect.soft(Y.createRelativePositionFromTypeIndex(live(device), text.indexOf("c")).item, device.name).toEqual(original);
    }
    c.resume();
    for (const n of [c.server, c.a, c.b]) {
      expect(c.text(n, "h")).toBe("a!b!cd!e!fg");
      expect(live(n).toString()).toBe("a!b!cd!e!fg");
    }
  });

  // #781: Während einer Unterbrechung bekommen die beiden Repliken je zwei Änderungen auf einmal
  // (z. B. aus dem Worker). Die gemeinsamen Zeichen dazwischen gehören weiterhin zum ursprünglichen Y.Text.
  it.each([
    ["Title", "TiXtlYe", "ZTitWle", "ZTiXtWlYe"],
    ["一二三四五", "一二六三四七五", "九一二三八四五", "九一二六三八四七五"],
    ["a😀bbcd", "a😀XbbcYd", "Za😀bbWcd", "Za😀XbbWcYd"],
    ["abcdefg", "abXdeYg", "AbcdEfg", "AbXdEYg"],
  ])("überlappende Sammeländerungen erhalten gemeinsame Zeichen beim Wiederverbinden (%s)", (before, left, right, expected) => {
    const c = cluster([blk("P", "page", "w", "a0"), blk("h", "text", "b:P", "a0", { text: before })]);
    c.pause();
    c.a.store.transact("Edit", (tx) => tx.update("h", (b) => { b.text = left; }));
    c.b.store.transact("Edit", (tx) => tx.update("h", (b) => { b.text = right; }));
    c.resume();
    for (const n of [c.server, c.a, c.b]) {
      expect(c.text(n, "h")).toBe(expected);
      expect(n.doc.getMap<Y.Text>(TEXTS).get("h")!.toString()).toBe(expected);
    }
  });

  it("Änderung von außen (Swift, kein Teilnehmer) geht ins Y.Doc und zu den Geräten", () => {
    const c = cluster(page());
    const cur = c.server.store.blocks.get("h")!;
    c.server.store.applyRemote([{ kind: "block", data: { ...cur, text: "From Swift", stamp: { millis: 9e12, counter: 0, node: "swift" } } }]);
    expect(c.server.doc.getMap<Y.Text>(TEXTS).get("h")!.toString()).toBe("From Swift");
    expect(c.text(c.a, "h")).toBe("From Swift");
    expect(c.text(c.b, "h")).toBe("From Swift");
  });

  it("Agent/MCP auf dem Server schreibt Records → alle Geräte", () => {
    const c = cluster(page());
    cmd.replaceText(c.server.store, { blockId: "x", from: 0, to: 2 }, "IN", { coalesce: null });
    expect(c.text(c.a, "x")).toBe("IN column");
    expect(c.text(c.b, "x")).toBe("IN column");
  });

  it("neuer Block (Enter): Server legt sein Y.Text an; was davor getippt wurde, geht hinein", () => {
    const c = cluster(page());
    const f = cmd.splitBlock(c.a.store, "a", 5) as { blockId: string };
    expect(c.text(c.a, "a")).toBe("Hello");
    expect(c.server.doc.getMap(TEXTS).has(f.blockId)).toBe(true);
    expect(c.text(c.b, f.blockId)).toBe(" world");
    // Neuer Block, dessen Y.Text erst später ankommt
    c.pause();
    const g = cmd.splitBlock(c.a.store, f.blockId, 6) as { blockId: string };
    cmd.replaceText(c.a.store, { blockId: g.blockId, from: 0, to: 0 }, "typed early");
    c.resume();
    return Promise.resolve().then(() => {
      expect(c.text(c.server, g.blockId)).toBe("typed early");
      expect(c.text(c.b, g.blockId)).toBe("typed early");
      expect(c.text(c.a, g.blockId)).toBe("typed early");
    });
  });

  // 28.12.2026: Zwei tippen in dieselbe neue Zeile. Der Text der anderen kam als Record schneller an als über Yjs, und wer
  // seine Zeile daran band, schrieb ihn noch einmal hinein.
  describe("neue Zeile, ihr Y.Text kommt spät", () => {
    const setup = () => {
      const server = new Y.Doc(), doc = new Y.Doc(), carets: number[] = [];
      const store = new WorkspaceStore({ persistence: new MemoryPersistence([blk("P", "page", "w:root", "a0"), blk("n", "text", "b:P", "a0")]), node: "device" });
      let caret = 0, stamp = 9e12;
      const session = new TextSession(store, "P", { doc, role: "device", onRemoteEdit: (_, delta) => { let at = 0; for (const op of delta) { if (op.retain) at += op.retain; else if (typeof op.insert === "string") { if (at < caret) caret += op.insert.length; at += op.insert.length; } } carets.push(caret); } });
      return {
        store, session, carets,
        /** Der Server legt es an, so wie der Record bei ihm gerade steht. */
        create: (text = "") => { const yt = new Y.Text(); server.transact(() => { server.getMap<Y.Text>(TEXTS).set("n", yt); if (text) yt.insert(0, text); }); return yt; },
        type: (text: string) => { store.transact("Typing", (tx) => tx.update("n", (b) => { b.text = text; })); caret = text.length; },
        record: (text: string) => store.applyRemote([{ kind: "block", data: { ...store.blocks.get("n")!, text, stamp: { millis: ++stamp, counter: 0, node: "other" } } }]),
        /** Ein anderes Gerät tippt über Yjs. */
        other: (at: number, text: string) => { const o = new Y.Doc(); Y.applyUpdate(o, Y.encodeStateAsUpdate(server)); o.getMap<Y.Text>(TEXTS).get("n")!.insert(at, text); Y.applyUpdate(server, Y.encodeStateAsUpdate(o)); },
        arrive: async () => { Y.applyUpdate(doc, Y.encodeStateAsUpdate(server, Y.encodeStateVector(doc))); await Promise.resolve(); },
        both: () => { Y.applyUpdate(server, Y.encodeStateAsUpdate(doc)); return [richTextOf(server.getMap<Y.Text>(TEXTS).get("n")!), plainText(store.blocks.get("n")?.text)]; },
      };
    };

    it("Der Text der anderen steht schon im Record: Er kommt über Yjs kein zweites Mal", async () => {
      const { create, type, record, other, arrive, both, session } = setup();
      create();
      type("Owner ope");
      record("AnaOwner ope");
      type("AnaOwner opens");
      await arrive();
      other(0, "Ana");
      await arrive();
      expect(both()).toEqual(["AnaOwner opens", "AnaOwner opens"]);
      session.close();
    });

    it("Über Yjs ist sie schon weiter: Ihre neuen Buchstaben bleiben, die Schreibmarke bleibt hinter dem Eigenen", async () => {
      const { create, type, record, other, arrive, both, session, carets } = setup();
      create();
      record("Ana");
      type("AnaOwner");
      other(0, "Ana brings");
      await arrive();
      expect(both()).toEqual(["Ana bringsOwner", "Ana bringsOwner"]);
      expect(carets.at(-1)).toBe("Ana bringsOwner".length);
      session.close();
    });

    it("Der Server legte es mit einem Stand von hier an: Es kommt nur dazu, was seither getippt wurde", async () => {
      const { create, type, record, other, arrive, both, session } = setup();
      type("Owner");
      record("AnaOwner");
      type("AnaOwner opens");
      create("AnaOwner");
      other(3, " b");
      await arrive();
      expect(both()).toEqual(["Ana bOwner opens", "Ana bOwner opens"]);
      session.close();
    });

    it("Kommt der Text der anderen gar nicht mehr, geht das Eigene nach einer Weile trotzdem hinein", async () => {
      vi.useFakeTimers();
      try {
        const { create, type, record, arrive, both, session } = setup();
        create();
        record("Ana");
        type("AnaOwner");
        await arrive();
        type("AnaOwner opens");
        expect(both()[0]).toBeUndefined();
        await vi.advanceTimersByTimeAsync(5000);
        expect(both()).toEqual(["Owner opens", "Owner opens"]);
        session.close();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("gelöschter Block verliert sein Y.Text; Undo auf A bringt Text und Y zurück", () => {
    const c = cluster(page());
    cmd.replaceText(c.a.store, { blockId: "h", from: 5, to: 5 }, " 2");
    c.a.store.undo();
    expect(c.text(c.b, "h")).toBe("Title");
    cmd.deleteBlocks(c.a.store, ["x"]);
    expect(c.server.doc.getMap(TEXTS).has("x")).toBe(false);
  });

  // #602: Ohne Netz teilt die eine Person ein Wort mit Enter, die andere tippt in dieselbe Zeile.
  it.each([
    ["vor der Stelle", 2, ["heXllo wor", "ld"]],
    ["genau an der Stelle", 9, ["hello worX", "ld"]],
    ["hinter der Stelle", 10, ["hello worX", "ld"]],
    ["am Ende", 11, ["hello worX", "ld"]],
  ])("Enter mitten im Wort, während jemand %s tippt: Nichts fehlt, nichts steht doppelt", async (_, at, want) => {
    for (const first of ["Enter", "Tippen"]) {
      const c = cluster([blk("P", "page", "w", "a0"), blk("line", "text", "b:P", "a0", { text: "hello world" })]);
      c.pause();
      let made = "";
      const enter = () => { made = (cmd.splitBlock(c.a.store, "line", 9) as { blockId: string }).blockId; };
      if (first === "Enter") enter();
      cmd.replaceText(c.b.store, { blockId: "line", from: at, to: at }, "X");
      if (first === "Tippen") enter();
      c.resume();
      await Promise.resolve();
      for (const n of [c.a, c.b, c.server]) expect([first, n.name, c.text(n, "line"), c.text(n, made)]).toEqual([first, n.name, ...want]);
    }
  });

  it("Zufall: abwechselnd getrennt tippen, löschen, formatieren – am Ende überall derselbe Text", async () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
    const c = cluster(page());
    for (let round = 0; round < 40; round++) {
      c.pause();
      for (const n of [c.a, c.b]) {
        for (let k = 0; k < 3; k++) {
          const id = ["a", "h", "x"][rnd(3)]!;
          const len = c.text(n, id).length;
          const at = rnd(len + 1);
          const op = rnd(3);
          if (op === 0) cmd.replaceText(n.store, { blockId: id, from: at, to: at }, "xyz".slice(0, 1 + rnd(3)));
          else if (op === 1 && len > 0) cmd.replaceText(n.store, { blockId: id, from: at, to: Math.min(len, at + 1 + rnd(3)) }, "");
          else if (len > 1) cmd.formatText(n.store, [{ blockId: id, from: Math.min(at, len - 1), to: len }], "b");
        }
      }
      c.resume();
      await Promise.resolve();
    }
    for (const id of ["a", "h", "x"]) {
      expect(c.rich(c.a, id)).toEqual(c.rich(c.server, id));
      expect(c.rich(c.b, id)).toEqual(c.rich(c.server, id));
      expect(richTextOf(c.server.doc.getMap<Y.Text>(TEXTS).get(id)!)).toEqual(c.rich(c.server, id));
    }
  });
});
