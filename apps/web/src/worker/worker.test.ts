// BSD-153: Nachrichten-Schnittstelle zwischen UI und Store-Worker – Host und Client über einen Testkanal
// (strukturiert geklont und asynchron wie bei postMessage), Speicher über node:sqlite statt OPFS.
import { buildOutline, createPage, sectionKey, type WireRecord, type WorkspaceStore } from "@based/core";
import { TEXTS, TextSession } from "@based/editor";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { StoreClient } from "./client.js";
import { StoreHost } from "./host.js";
import "./features.js"; // schon übersetzt, bevor die Uhr eines Tests läuft (der Host lädt ihn sonst erst im Test)
import { WorkerYDocStore } from "./ydocStore.js";
import type { Endpoint, Event, RequestMessage } from "./protocol.js";

type Fn<T> = (e: { data: T }) => void;

/** Zwei Enden eines Kanals; Nachrichten werden geklont und als eigener Task zugestellt. */
function channel() {
  const toHost = new Set<Fn<RequestMessage>>();
  const toClient = new Set<Fn<Event>>();
  const sent: Event[] = [];
  const clientEnd: Endpoint<Event, RequestMessage> = {
    postMessage: (m) => setTimeout(() => toHost.forEach((f) => f({ data: structuredClone(m) }))),
    addEventListener: (_t, f) => toClient.add(f),
    removeEventListener: (_t, f) => toClient.delete(f),
  };
  const postToClient = (e: Event) => {
    sent.push(e);
    const copy = structuredClone(e);
    setTimeout(() => toClient.forEach((f) => f({ data: copy })));
  };
  return { clientEnd, toHost, postToClient, sent };
}

let hosts: StoreHost[] = [];
afterEach(() => {
  hosts.forEach((h) => h.stop());
  hosts = [];
});

function setup(dbFile = ":memory:") {
  const ch = channel();
  const db = openNodeDatabase(dbFile);
  const host = new StoreHost({
    post: ch.postToClient,
    open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent: true }),
    defer: (fn) => setTimeout(fn, 0),
  });
  hosts.push(host);
  let queue = Promise.resolve();
  ch.toHost.add((e) => { queue = queue.then(() => host.handle(e.data)); });
  const client = new StoreClient(ch.clientEnd);
  const devices: string[] = [];
  client.onDevice = (n) => devices.push(n);
  return { host, client, sent: ch.sent, devices, db };
}

const settle = () => new Promise((r) => setTimeout(r, 5));

describe("Store-Worker-Schnittstelle", () => {
  it("volle Platte: Getipptes bleibt als ungespeichert stehen und wird danach in Reihenfolge gespeichert", async () => {
    const { client, db, host, sent } = setup();
    const { homePageID } = await client.init({});
    const page = await client.openPage(homePageID!);
    const block = page.store.children("b:" + homePageID!)[0]!;
    const real = db.run.bind(db);
    let full = true;
    db.run = (sql, params) => { if (full) throw new Error("database or disk is full"); real(sql, params); };
    page.store.setText(block, "eins");
    await settle();
    page.store.setText(block, "zwei");
    await settle();
    expect(client.getState().status.state).toBe("readonly");
    expect(client.unsavedWrites).toBe(2);
    expect(client.getState().notice?.message).toContain("disk is full");
    full = false;
    await vi.waitFor(() => expect(client.unsavedWrites).toBe(0), 4000);
    expect(client.getState().notice?.message).toBe("Saving works again. Your text is saved.");
    expect((host as unknown as { store: { blocks: Map<string, { text?: unknown }> } }).store.blocks.get(block)?.text).toBe("zwei");
    expect(client.getState().status.state).toBe("local");
    expect(page.lastError).toBeUndefined();
    expect(sent.some((e) => e.type === "notice" && e.message.includes("another window"))).toBe(false);
  });

  it("volle Platte, die SQLite nur als Lesefehler meldet: Hinweis und Fehler sagen es verständlich und bleiben wahr", async () => {
    const { client, db, sent } = setup();
    await client.init({});
    const real = db.run.bind(db);
    let full = true;
    db.run = (sql, params) => { if (full) throw new Error("write: SQLITE_IOERR: sqlite3 result code 10: disk I/O error"); real(sql, params); };
    await expect(client.command({ op: "newTask", title: "x" })).rejects.toThrow(/^Based couldn't write to this device\. The disk may be full\./);
    await settle();
    expect(client.getState().notice).toMatchObject({ lasting: true, message: expect.stringContaining("The disk may be full") });
    expect(client.getState().notice?.message).toContain("Don't reload");
    full = false;
    await vi.waitFor(() => expect(client.getState().notice?.message).toBe("Saving works again."), 4000);
    expect(client.getState().notice?.lasting).toBeUndefined();
    expect(sent.some((e) => e.type === "notice" && e.message.includes("Your text is saved."))).toBe(false);
  });

  it("Text aus dem Y.Doc ändert nur den Text: Häkchen und Löschen eines Agenten im selben Augenblick bleiben", async () => {
    const { client, host } = setup();
    const { homePageID } = await client.init({});
    const page = await client.openPage(homePageID!);
    const [first, second] = page.store.children("b:" + homePageID!) as [string, string];
    const stored = (host as unknown as { store: WorkspaceStore }).store;
    const derive = (id: string, text: string) => page.store.transact("Edit", (tx) => tx.update(id, (b) => { b.text = text; }), { undoable: false, derived: true });
    stored.transact("Agent", (tx) => { tx.update(first, (b) => { b.checked = true; }); tx.remove(`block:${second}`); });
    derive(first, "vom Handy");
    derive(second, "auch vom Handy");
    await vi.waitFor(() => {
      expect(page.store.blocks.get(first)).toMatchObject({ checked: true, text: "vom Handy" });
      expect(page.store.blocks.has(second)).toBe(false);
    });
    expect(stored.blocks.get(first)).toMatchObject({ checked: true, text: "vom Handy" });
    expect(stored.blocks.has(second)).toBe(false);
  });

  it("ein Fenster übernimmt eine Änderung des Workers, und daneben wird weitergeschrieben: nichts steht doppelt (#781)", async () => {
    const { client, host } = setup();
    const { homePageID } = await client.init({});
    const page = await client.openPage(homePageID!);
    const id = page.store.children("b:" + homePageID!)[0]!;
    const inner = host as unknown as { store: WorkspaceStore; liveTextUsed: boolean }, stored = inner.store;
    page.store.setText(id, "eins");
    await vi.waitFor(() => expect(stored.blocks.get(id)?.text).toBe("eins"));
    await settle();
    inner.liveTextUsed = true;
    // Jeder gespeicherte Stand zählt: Reißt die Verbindung gerade dann ab, geht er so als Record hinaus
    const saved: string[] = [];
    stored.observe(() => saved.push(String(stored.blocks.get(id)?.text)));
    const agent = (text: string) => stored.transact("Agent", (tx) => tx.update(id, (b) => { b.text = text; }));
    // Zwischen Abholen und Zurückschreiben kommt im Worker direkt neben der Änderung noch ein Zeichen dazu
    const request = client.request.bind(client);
    let between = 0;
    client.request = (async (m: Parameters<typeof request>[0]) => {
      const answer = await request(m);
      if (m.type === "apartTake" && between++ === 0) agent(String(stored.blocks.get(id)!.text).replace("X", "WX"));
      return answer;
    }) as typeof client.request;
    agent("einsX");
    // Das Fenster kennt sie noch nicht: Sein Echtzeit-Text kommt eben an, und vorn hat jemand anders geschrieben
    const doc = new Y.Doc();
    doc.getMap<Y.Text>(TEXTS).set(id, new Y.Text("Yeins"));
    const session = new TextSession(page.store, homePageID!, { doc, role: "device" });
    await vi.waitFor(() => {
      expect(between).toBeGreaterThan(0);
      expect(page.store.blocks.get(id)?.text).toBe(stored.blocks.get(id)?.text);
      expect([...String(stored.blocks.get(id)?.text)].sort().join("")).toBe([..."YeinsWX"].sort().join(""));
      expect(doc.getMap<Y.Text>(TEXTS).get(id)?.toString()).toBe(stored.blocks.get(id)?.text);
    });
    session.close();
    expect(saved.filter((text) => new Set(text).size < text.length)).toEqual([]);
  });

  it("Text aus dem Y.Doc trifft einen Block, der eben auf eine andere Seite kam: Dort bleibt, was geschrieben wurde", async () => {
    const { client, host } = setup();
    const { homePageID } = await client.init({});
    const page = await client.openPage(homePageID!);
    const [id] = page.store.children("b:" + homePageID!) as [string];
    const stored = (host as unknown as { store: WorkspaceStore }).store;
    const other = createPage(stored, { title: "Q" });
    stored.transact("Move", (tx) => tx.update(id, (b) => { b.parent = "b:" + other; b.text = "neu auf Q"; }));
    // Das Fenster tippt danach, seine Fassung trägt also den jüngeren Stempel
    for (const t = Date.now(); Date.now() < t + 3;);
    page.store.transact("Edit", (tx) => tx.update(id, (b) => { b.text = "alt von P"; }), { undoable: false, derived: true });
    await vi.waitFor(() => expect(page.store.blocks.get(id)).toMatchObject({ parent: "b:" + other, text: "neu auf Q" }));
    expect(stored.blocks.get(id)).toMatchObject({ parent: "b:" + other, text: "neu auf Q" });
  });

  it("anderes Fenster war im selben Block schneller: beide Texte bleiben, das Fenster schreibt weiter", async () => {
    const { client, host, sent } = setup();
    const { homePageID } = await client.init({});
    const page = await client.openPage(homePageID!);
    const id = page.store.children("b:" + homePageID!)[0]!;
    const stored = () => (host as unknown as { store: WorkspaceStore }).store;
    page.store.setText(id, "mitte");
    await settle();
    // Das andere Fenster schreibt vorn, dieses im selben Augenblick hinten.
    const other = (text: string) => stored().transact("Edit", (tx) => tx.update(id, (b) => { b.text = text; }));
    other("vorn mitte");
    page.store.setText(id, "mitte h");
    page.store.setText(id, "mitte hi");
    // Bis der zusammengeführte Stand auch im Fenster ist, gehen mehrere Nachrichten hin und her: auf das Ergebnis warten.
    await vi.waitFor(() => {
      expect(stored().blocks.get(id)?.text).toBe("vorn mitte hi");
      expect(page.store.blocks.get(id)?.text).toBe("vorn mitte hi");
    });
    // Dieselbe Stelle zugleich ersetzt: nichts überschrieben, und das Eigene liegt auf der Seite, die der Hinweis nennt.
    other("links");
    page.store.setText(id, "rechts");
    await vi.waitFor(() => expect(client.getState().notice?.message).toBe("Changed in another window. Your version is on the page “Recovered: rechts”."));
    expect(sent.filter((e) => e.type === "notice" && e.message.includes("another window"))).toHaveLength(0);
    expect([stored(), page.store].map((s) => s.blocks.get(id)?.text)).toEqual(["links", "links"]);
    const copy = [...stored().blocks.values()].find((b) => b.text === "Recovered: rechts")!;
    expect(stored().children("b:" + copy.id).map((child) => stored().blocks.get(child)?.text)).toEqual(["rechts"]);
    page.store.setText(id, "links weiter");
    await vi.waitFor(() => expect(stored().blocks.get(id)?.text).toBe("links weiter"));
    expect(page.lastError).toBeUndefined();
  });

  it("C18-3: nach einer Ablehnung wird auch der neue Block gespeichert, sobald man in ihm weiterschreibt", async () => {
    const { client, host } = setup();
    const { homePageID } = await client.init({});
    const page = await client.openPage(homePageID!);
    const id = page.store.children("b:" + homePageID!)[0]!;
    const stored = () => (host as unknown as { store: WorkspaceStore }).store;
    page.store.setText(id, "mitte");
    await settle();
    stored().transact("Edit", (tx) => tx.update(id, (b) => { b.text = "links"; }));
    const first = page.store.blocks.get(id)!;
    page.store.transact("Enter", (tx) => {
      tx.update(id, (b) => { b.text = "rechts"; });
      tx.put({ kind: "block", data: { ...structuredClone(first), id: "NEW", text: "", order: first.order + "V" } });
    });
    await vi.waitFor(() => expect(page.lastError).toContain("another window"));
    expect(stored().blocks.has("NEW")).toBe(false);
    page.store.setText("NEW", "kept");
    await vi.waitFor(() => expect(stored().blocks.get("NEW")?.text).toBe("kept"));
    expect(page.lastError).toBeUndefined();
    // Zwei abgelehnte Änderungen hintereinander: ausgegangen wird danach vom letzten Stand, den der Worker wirklich hatte.
    expect(stored().blocks.get(id)?.text).toBe("links");
    page.store.setText(id, "rechts 1");
    page.store.setText(id, "rechts 2");
    await vi.waitFor(() => expect(page.lastError).toContain("another window"));
    await settle();
    await settle();
    page.store.setText(id, "mitte");
    await vi.waitFor(() => expect(page.store.blocks.get(id)?.text).toBe("links"));
  });

  it("C18-2: A, B, wieder A – die offene Seite bekommt weiter Änderungen", async () => {
    const { client, host } = setup();
    const { homePageID } = await client.init({});
    const first = client.openPage(homePageID!), second = client.openPage(homePageID!);
    void first.then((r) => r.close());
    const page = await second;
    await settle();
    await settle();
    const stored = (host as unknown as { store: WorkspaceStore }).store;
    const id = page.store.children("b:" + homePageID!)[0]!;
    stored.transact("Agent", (tx) => tx.update(id, (b) => { b.text = "von einem Agenten"; }));
    await vi.waitFor(() => expect(page.store.blocks.get(id)?.text).toBe("von einem Agenten"));
    page.close();
    await settle();
    const again = await client.openPage(homePageID!);
    expect(again).not.toBe(page);
    expect(again.refs).toBe(1);
  });

  it("Erststart: Willkommensseite, Struktur, Titel, Status, Gerätekennung", async () => {
    const { client, devices } = setup();
    const r = await client.init({});
    await settle();
    expect(r.created).toBe(true);
    expect(devices).toEqual([r.node]);
    const s = client.getState();
    expect(s.ready).toBe(true);
    expect(s.outline?.children[sectionKey("private")]).toEqual([r.homePageID]);
    expect(client.title(r.homePageID!)).toBe("Welcome to Based");
    expect(s.status.state).toBe("local");
  });

  it("BSD-275: Willkommensseiten unter der Willkommensseite, in Reihenfolge, mit Inhalt, nur einmal", async () => {
    const { client } = setup();
    const r = await client.init({});
    const home = r.homePageID!;
    const ids = await client.command<string[]>({ op: "addWelcomeGuides", parent: home });
    await settle();
    expect(ids).toHaveLength(5);
    expect(client.getState().outline?.children[home]).toEqual(ids);
    expect(ids.map((id) => client.title(id))).toEqual(["Basics", "Databases", "Keyboard", "Your data", "Everything in Based"]);
    const page = await client.openPage(ids[3]!);
    expect(page.store.children("b:" + ids[3]).map((id) => page.store.blocks.get(id)?.text).join(" ")).toContain("without an account");
    page.close();
    // zweiter Klick, zweites Fenster: keine Doppelten
    expect(await client.command<string[]>({ op: "addWelcomeGuides", parent: home })).toEqual([]);
    // ohne gültige Elternseite: nichts
    expect(await client.command<string[]>({ op: "addWelcomeGuides", parent: "NOPE" })).toEqual([]);
    await settle();
    expect(client.getState().outline?.children[home]).toHaveLength(5);
  });

  it("BSD-436: Startvorlage legt eine Datenbank bzw. Seite oben unter Private an", async () => {
    const { client } = setup();
    const r = await client.init({});
    const tasks = await client.command<string>({ op: "addStarterTemplate", template: "tasks" });
    const wiki = await client.command<string>({ op: "addStarterTemplate", template: "wiki" });
    await settle();
    expect(client.getState().outline?.children[sectionKey("private")]).toEqual([r.homePageID, tasks, wiki]);
    expect(client.title(tasks)).toBe("Tasks");
    expect(client.getState().outline?.nodes[tasks]?.kind).toBe("database");
    expect(client.getState().outline?.children[wiki]).toHaveLength(3);
  });

  it("Befehle: anlegen, umbenennen, Papierkorb, wiederherstellen, endgültig löschen", async () => {
    const { client, sent } = setup();
    await client.init({ device: "DEV00001" });
    const id = await client.command<string>({ op: "createPage", title: "Plan" });
    const child = await client.command<string>({ op: "createPage", parent: id });
    await settle();
    expect(client.getState().outline?.children[id]).toEqual([child]);

    // Umbenennen schickt nur Titel, keine neue Struktur
    const outlinesBefore = sent.filter((e) => e.type === "outline").length;
    await client.command({ op: "rename", id, title: "Plan B" });
    await settle();
    expect(sent.filter((e) => e.type === "outline").length).toBe(outlinesBefore);
    expect(sent.filter((e) => e.type === "titles").at(-1)).toEqual({ type: "titles", titles: { [id]: "Plan B" }, full: false });
    expect(client.title(id)).toBe("Plan B");

    await client.command({ op: "trash", ids: [id] });
    await settle();
    expect(client.getState().outline?.nodes[id]).toBeUndefined();
    expect(client.getState().outline?.trash.map((t) => t.id)).toEqual([id]);
    await client.command({ op: "restore", ids: [id] });
    await settle();
    expect(client.getState().outline?.children[id]).toEqual([child]);
    await client.command({ op: "trash", ids: [id] });
    await client.command({ op: "deleteForever", ids: [id] });
    await settle();
    expect(client.getState().outline?.trash).toEqual([]);
    expect(client.getState().titles.has(child)).toBe(false);
  });

  it("Apple Watch: Sprachnotiz wird Seite mit Meeting-Block und der Zeit der Uhr, Diktat wird Seite mit Text", async () => {
    const { client } = setup();
    await client.init({ device: "DEV00001" });
    const at = new Date(2026, 10, 23, 17, 54).getTime();
    const voice = await client.command<string>({ op: "createCapture", at });
    const short = await client.command<string>({ op: "createCapture", at, text: "  Call the roofer  " });
    const long = await client.command<string>({ op: "createCapture", at, text: "Idea for the launch post: start with the import, then show the database views\nSecond thought" });
    await settle();
    expect(client.title(voice)).toBe("Voice note — Nov 23, 2026, 17:54");
    expect(client.title(short)).toBe("Call the roofer");
    expect(client.title(long)).toBe("Idea for the launch post: start with the import, then show…");
    const page = async (id: string) => {
      const r = await client.openPage(id);
      const blocks = r.store.descendants(id).map((b) => r.store.blocks.get(b)!);
      r.close();
      return blocks;
    };
    expect((await page(voice)).filter((b) => b.type === "meeting").map((b) => b.text)).toEqual(["Voice note — Nov 23, 2026, 17:54"]);
    expect(await page(short)).toEqual([]);
    expect((await page(long)).map((b) => [b.type, b.text])).toEqual([
      ["text", "Idea for the launch post: start with the import, then show the database views"],
      ["text", "Second thought"],
    ]);
  });

  it("private Notiz ändern meldet `objects`, damit eine offene Personenseite neu lädt", async () => {
    const { client, sent } = setup();
    await client.init({});
    const { id } = await client.customers<{ id: string }>({ op: "createContact", name: "Jane" });
    await settle();
    const before = sent.filter((m) => m.type === "objects").length;
    await client.customers({ op: "saveNote", id, body: "Likes tea" });
    await settle();
    expect(sent.filter((m) => m.type === "objects").length).toBeGreaterThan(before);
  });

  it("Schritt an Seiten zurücknehmen: genau dieser, auch nach späteren Änderungen; fremde Kennungen treffen nichts", async () => {
    const { client } = setup();
    const { homePageID } = await client.init({});
    const [a, b] = [await client.command<string>({ op: "createPage", title: "A" }), await client.command<string>({ op: "createPage", title: "B" })];
    type Done = { ok: boolean; step?: string };
    const moved = await client.command<Done>({ op: "undoable", command: { op: "moveInto", ids: [b], parent: a } });
    expect(moved).toMatchObject({ ok: true, step: expect.any(String) });
    expect(await client.command<Done>({ op: "undoable", command: { op: "moveInto", ids: [a], parent: a } })).toEqual({ ok: false });
    await client.command({ op: "rename", id: a, title: "A2" });
    expect(await client.command({ op: "undoStep", step: "other:" + moved.step!.split(":")[1] })).toBe(false);
    expect(await client.command({ op: "undoStep", step: moved.step! })).toBe(true);
    expect(await client.command({ op: "undoStep", step: moved.step! })).toBe(false);
    await settle();
    expect(client.getState().outline?.children[sectionKey("private")]).toEqual([homePageID, a, b]);
    expect(client.title(a)).toBe("A2");
  });

  it("Ziehen und Favoriten ändern die Struktur", async () => {
    const { client } = setup();
    const { homePageID } = await client.init({});
    const a = await client.command<string>({ op: "createPage", title: "A" });
    await client.command({ op: "drop", ids: [a], target: homePageID!, zone: "before" });
    await client.command({ op: "favorite", ids: [a], on: true });
    await settle();
    const o = client.getState().outline!;
    expect(o.children[sectionKey("private")]).toEqual([a, homePageID]);
    expect(o.favorites).toEqual([a]);
  });

  it("Datenbankzeile als Favorit: kommt an, ihr Symbol auch, und geht mit ihr in den Papierkorb", async () => {
    const { client } = setup();
    await client.init({});
    const db = await client.command<string>({ op: "createDatabase", rows: 1, title: "Runs" });
    const page = await client.openPage(db);
    const row = page.store.children("d:" + page.store.blocks.get(db)!.props!.databaseID!)[0]!;
    await client.command({ op: "favorite", ids: [row], on: true });
    await settle();
    expect(client.getState().outline!.favorites).toEqual([row]);
    page.store.transact("Icon", (tx) => tx.update(row, (b) => { b.props = { ...b.props, icon: "🙂" }; }));
    await expect.poll(() => client.getState().outline!.starred?.[row]?.icon).toBe("🙂");
    page.close();
    await client.command({ op: "trash", ids: [row] });
    await settle();
    expect(client.getState().outline!.favorites).toEqual([]);
  });

  it("Quick Find: Treffer mit Pfad; neuere Suche bricht ältere ab", async () => {
    const { client } = setup();
    await client.init({});
    await client.command({ op: "seed", count: 300 });
    const parent = await client.command<string>({ op: "createPage", title: "Statistics" });
    await client.command({ op: "createPage", parent, title: "Lecture 4" });
    await client.warmSearch();
    const first = client.search("Page 01");
    const second = client.search("lecture");
    expect(await first).toBeUndefined();
    const r = await second;
    expect(r?.hits[0]).toMatchObject({ title: "Lecture 4", path: "Statistics", kind: "page" });
    const content = await client.search("topic 123");
    expect(content?.hits[0]).toMatchObject({ title: "Page 123" });
    expect(content?.hits[0]?.snippet).toContain("topic 123");
    // Der Treffer kennt seine Stelle auf der Seite; passt schon der Titel, geht die Seite oben auf.
    expect(content?.hits[0]?.blockID).toEqual(expect.any(String));
    expect(content?.hits[0]?.blockID).not.toBe(content?.hits[0]?.pageID);
    expect(r?.hits[0]?.blockID).toBeUndefined();
    // Zeit im Worker; unter Parallel-Last der beste von drei Durchgängen (eine echte Verschlechterung ist immer langsam)
    let took = content!.took;
    for (let i = 0; i < 2 && took >= 50; i++) took = Math.min(took, (await client.search("topic 123"))!.took);
    expect(took).toBeLessThan(50);
  });

  it("Seiten-Replik: Bearbeiten speichert im Worker, Worker-Änderungen kommen an", async () => {
    const { client, host } = setup();
    const { homePageID } = await client.init({});
    const page = await client.openPage(homePageID!);
    const first = page.store.children("b:" + homePageID)[0]!;
    page.store.setText(first, "Edited in the replica");
    await settle();
    expect(host.ws!.store.blocks.get(first)?.text).toBe("Edited in the replica");
    // Echo überschreibt nichts, Replik bleibt gleich
    expect(page.store.blocks.get(first)?.text).toBe("Edited in the replica");

    await client.command({ op: "rename", id: homePageID!, title: "Hello" });
    await settle();
    expect(page.store.blocks.get(homePageID!)?.text).toBe("Hello");
    const sub = await client.command<string>({ op: "createPage", parent: homePageID! });
    await settle();
    expect(page.store.blocks.has(sub)).toBe(true);
    await client.command({ op: "deleteForever", ids: [sub] });
    await settle();
    expect(page.store.blocks.has(sub)).toBe(false);

    // Undo in der Replik geht auch an den Worker
    page.store.undo();
    await settle();
    expect(host.ws!.store.blocks.get(first)?.text).not.toBe("Edited in the replica");
    page.close();
  });

  it("Neu öffnen behält die Daten (gleiche Datei)", async () => {
    const file = `/tmp/based-shell-${crypto.randomUUID()}.sqlite`;
    const one = setup(file);
    await one.client.init({ device: "DEV00001" });
    const id = await one.client.command<string>({ op: "createPage", title: "Kept" });
    one.db.close();
    const two = setup(file);
    const r = await two.client.init({ device: "DEV00001" });
    await settle();
    expect(r.created).toBe(false);
    expect(two.client.title(id)).toBe("Kept");
    expect(r.node).toBe("DEV00001");
  });

  it("Sync: Status Synced bzw. Offline", async () => {
    const records: WireRecord[] = [];
    const ok: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/push")) {
        const body = JSON.parse(String(init?.body)) as { records: WireRecord[] };
        records.push(...body.records);
        return new Response(JSON.stringify({ newer: [], seq: records.length }));
      }
      if (url.includes("/pull")) return new Response(JSON.stringify({ records: [], deletions: [], next: records.length, more: false }));
      if (url.includes("/info")) return new Response(JSON.stringify({ protocol: 2, seq: records.length }));
      return new Promise<Response>(() => undefined); // wait: hängt
    };
    const ch = channel();
    const db = openNodeDatabase();
    let online = true;
    let fail = false;
    const host = new StoreHost({
      post: ch.postToClient,
      open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent: true }),
      fetch: (i, init) => (fail ? Promise.reject(new TypeError("Failed to fetch")) : ok(i, init)),
      online: () => online,
      syncTiming: { intervalMs: 60_000, pushDelayMs: 1 },
    });
    hosts.push(host);
    ch.toHost.add((e) => void host.handle(e.data));
    const client = new StoreClient(ch.clientEnd);
    await client.init({ sync: { url: "https://sync.example", token: "t" } });
    await client.command({ op: "createPage", title: "Pushed" });
    await new Promise((r) => setTimeout(r, 40));
    expect(client.getState().status.state).toBe("synced");
    expect(records.some((r) => r.kind === "block" && r.data.text === "Pushed")).toBe(true);
    fail = true;
    online = false;
    await client.syncNow();
    await settle();
    expect(client.getState().status.state).toBe("offline");
    await client.setSync(undefined);
    await settle();
    expect(client.getState().status.state).toBe("local");
  });

  it("Struktur des Hosts entspricht buildOutline", async () => {
    const { client, host } = setup();
    await client.init({});
    await client.command({ op: "seed", count: 20 });
    await settle();
    expect(client.getState().outline).toEqual(buildOutline(host.ws!.store));
  });
});

// BSD-73: Versionsverlauf über die Worker-Schnittstelle.
describe("Versionsverlauf", () => {
  it("Seite ändern → Version; Wiederherstellen holt den alten Inhalt, der neue bleibt als Version; Undo", async () => {
    const { client, host } = setup();
    const { homePageID } = await client.init({});
    const page = await client.openPage(homePageID!); // „opened“: erste Version
    const first = page.store.children("b:" + homePageID)[0]!;
    const original = page.store.blocks.get(first)?.text;
    page.store.setText(first, "Neuer Stand");
    page.store.transact("neu", (tx) => tx.put({ kind: "block", data: { id: "NEW", type: "text", parent: "b:" + homePageID, sk: "zz", text: "dazugekommen", createdAt: 0, updatedAt: 0 } }));
    await settle();

    const list = await client.historyList(homePageID!);
    expect(list.versions.map((v) => v.reason)).toEqual(["edit", "opened"]);
    expect(list.stats?.versions).toBe(2);
    const old = list.versions[1]!;
    const content = await client.historyContent(homePageID!, old.id);
    expect(content.missing).toEqual([]);
    expect(content.blocks.find((b) => b.id === first)?.text).toEqual(original);

    const r = await client.historyRestore(homePageID!, old.id);
    expect(r).toMatchObject({ removed: 1, copied: 0 });
    await settle();
    expect(host.ws!.store.blocks.get(first)?.text).toEqual(original);
    expect(host.ws!.store.blocks.has("NEW")).toBe(false);
    expect(page.store.blocks.get(first)?.text).toEqual(original); // Replik bekommt es mit
    // der neue Stand ist als Version erhalten
    const after = await client.historyList(homePageID!);
    expect(after.versions.map((v) => v.reason)).toEqual(["restored", "edit", "opened"]);
    const kept = await client.historyContent(homePageID!, after.versions[1]!.id);
    expect(kept.blocks.find((b) => b.id === "NEW")?.text).toBe("dazugekommen");

    // ein Undo-Schritt im Worker
    expect(await client.command({ op: "undo" })).toBe("Restore version");
    await settle();
    expect(host.ws!.store.blocks.get(first)?.text).toBe("Neuer Stand");
    expect(host.ws!.store.blocks.has("NEW")).toBe(true);
    page.close();
  });

  it("endgültig gelöschte Seiten verlieren ihren Verlauf", async () => {
    const { client, host } = setup();
    await client.init({});
    const id = await client.command<string>({ op: "createPage", title: "Weg" });
    (await client.openPage(id)).close();
    expect((await client.historyList(id)).versions.length).toBe(1);
    await client.command({ op: "trash", ids: [id] });
    await client.command({ op: "emptyTrash" });
    expect(host.history!.history.versions(id)).toEqual([]);
  });

  it("„Empty Trash“ löscht nur die bestätigten Seiten, die noch im Papierkorb liegen", async () => {
    const { client, host } = setup();
    await client.init({});
    const [asked, back, later] = [await client.command({ op: "createPage", title: "A" }), await client.command({ op: "createPage", title: "B" }), await client.command({ op: "createPage", title: "C" })] as string[];
    await client.command({ op: "trash", ids: [asked!, back!] });
    // während die Frage offen ist: eine Seite kommt zurück, eine andere kommt dazu
    await client.command({ op: "restore", ids: [back!] });
    await client.command({ op: "trash", ids: [later!] });
    await client.command({ op: "emptyTrash", ids: [asked!, back!] });
    const { blocks } = (host as unknown as { store: { blocks: Map<string, unknown> } }).store;
    expect([asked, back, later].map((id) => blocks.has(id!))).toEqual([false, true, true]);
  });

  it("„Delete forever“ an einer Seite trifft sie nur, solange sie im Papierkorb liegt", async () => {
    const { client, host } = setup();
    await client.init({});
    const [gone, back] = [await client.command({ op: "createPage", title: "A" }), await client.command({ op: "createPage", title: "B" })] as string[];
    await client.command({ op: "trash", ids: [gone!, back!] });
    await client.command({ op: "restore", ids: [back!] });
    await client.command({ op: "deleteForever", ids: [gone!, back!], trashedOnly: true });
    const { blocks } = (host as unknown as { store: { blocks: Map<string, unknown> } }).store;
    expect([gone, back].map((id) => blocks.has(id!))).toEqual([false, true]);
  });

  it("BSD-220: Y-Zustände speichern und laden (über den Worker, Reihenfolge Speichern → Laden)", async () => {
    const { client } = setup();
    await client.init({});
    const docs = new WorkerYDocStore(client);
    await docs.prepare("P");
    expect(docs.load("P")).toBeUndefined();
    docs.save("P", new Uint8Array([1, 2, 3]));
    await docs.prepare("P");
    expect([...docs.load("P")!]).toEqual([1, 2, 3]);
    // load gibt den Zustand einmal heraus (die Sitzung hält ihn danach selbst)
    expect(docs.load("P")).toBeUndefined();
    expect(await client.ydocLoad("Q")).toBeUndefined();
  });
});
