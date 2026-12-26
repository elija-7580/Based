// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Durchsicht des HTML-Imports: was der Export nennt, kommt an. Alle Daten sind erfunden.
import { describe, expect, it } from "vitest";
import { createPage, derivedID, exportPageHTML, ImportFiles, importNotionItems, MemoryAssetSink, MemoryPersistence, parseHTML, plainText, WorkspaceStore,
  type Block, type Database } from "../src/index.js";

const enc = new TextEncoder();
const h = (n: number) => n.toString(16).padStart(32, "a");
const uuid = (x: string) => `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
const pct = (p: string) => p.split("/").map(encodeURIComponent).join("/");

const page = (id: string, title: string, body: string, props = "") =>
  `<html><head><title>${title}</title></head><body><article id="${uuid(id)}" class="page sans"><header><h1 class="page-title">${title}</h1><p class="page-description"></p>${props}</header><div class="page-body">${body}</div></article></body></html>`;
type Col = [name: string, svg: string];
const NAME: Col = ["Name", "typesTitle"];
/** Tabelle einer Datenbank: je Zeile ID, Adresse der Zeilenseite, Titel und die Zellen danach. */
const table = (cols: Col[], rows: [id: string, href: string, title: string, ...cells: string[]][]) =>
  `<table class="collection-content"><thead><tr>${cols.map(([n, svg]) => `<th><span class="icon property-icon"><svg class="${svg}"></svg></span>${n}</th>`).join("")}</tr></thead><tbody>${
    rows.map(([id, href, title, ...cells]) => `<tr id="${uuid(id)}"><td class="cell-title"><a href="${pct(href)}">${title}</a></td>${cells.map((c, i) => `<td class="cell-${i}">${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

const tree = (files: Record<string, string | Uint8Array>) => new ImportFiles(Object.entries(files).map(([k, v]): [string, Uint8Array] => [k, typeof v === "string" ? enc.encode(v) : v]));
const newStore = () => new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
function load(files: Record<string, string | Uint8Array> | Record<string, string | Uint8Array>[], s = newStore()) {
  const sink = new MemoryAssetSink();
  const r = importNotionItems(s, (Array.isArray(files) ? files : [files]).map((f) => ({ files: tree(f), path: "" })), { assets: sink, warnMissingFiles: true });
  return { s, r, sink };
}
const kids = (s: WorkspaceStore, parent: string) => s.children(parent).map((id) => s.blocks.get(id)!).filter((b) => b.trashedAt === undefined);
const text = (b: Block | undefined) => plainText(b?.text);
const dbNamed = (s: WorkspaceStore, title: string) => [...s.databases.values()].find((d) => plainText(d.title) === title)!;
const value = (s: WorkspaceStore, d: Database, row: string, name: string) => {
  const v = s.blocks.get(uuid(row))?.values?.[d.properties.find((p) => p.name === name)?.id ?? ""] as Record<string, { _0: unknown }> | undefined;
  return v === undefined ? undefined : Object.values(v)[0]!._0;
};
/** Blöcke einer Seite als eingerückter Umriss. */
const outline = (s: WorkspaceStore, parent: string): unknown[] => kids(s, parent).map((b) => { const c = outline(s, "b:" + b.id); return c.length > 0 ? [b.type, text(b), c] : [b.type, text(b)]; });

const HOME = h(1), DB = h(2), R1 = h(0x11), R2 = h(0x12), R3 = h(0x13), DIV = h(5);

describe("Dateien ohne Notion-ID im Namen", () => {
  it("eine zu große interaktive HTML-Datei bleibt als Datei erhalten", () => {
    const big = `<html><body><script>1</script>${"x".repeat(2_000_001)}</body></html>`;
    const at = `Home ${HOME}/board.html`;
    for (const figure of [`<div class="source"><a href="${pct(at)}">board.html</a></div>`, `<iframe src="${pct(at)}"></iframe>`]) {
      const { s } = load({ [`Home ${HOME}.html`]: page(HOME, "Home", `<figure id="${uuid(DIV)}">${figure}</figure>`), [at]: big });
      expect(kids(s, "b:" + uuid(HOME)).map((b) => [b.type, b.props?.asset?.name])).toEqual([["file", "board.html"]]);
    }
    expect(load({ "board.html": big }).r.warnings.join("\n")).toContain("board.html is too large");
  });
});

describe("Inhalt einer Seite", () => {
  const body = (html: string) => { const { s } = load({ [`Home ${HOME}.html`]: page(HOME, "Home", html) }); return outline(s, "b:" + uuid(HOME)); };

  it("ein Listenpunkt mit einer Aufgabe darunter bleibt ein Listenpunkt", () => {
    const todo = `<ul class="to-do-list"><li><div class="checkbox checkbox-on"></div> <span class="to-do-children-checked">Task</span></li></ul>`;
    expect(body(`<ul class="bulleted-list"><li>Point${todo}</li></ul><ol class="numbered-list"><li>Step${todo}</li></ol>`))
      .toEqual([["bulletedList", "Point", [["todo", "Task"]]], ["numberedList", "Step", [["todo", "Task"]]]]);
  });

  it("Blöcke im Text einer Aufgabe bleiben Blöcke", () => {
    expect(body(`<ul class="to-do-list"><li><div class="checkbox checkbox-off"></div><span class="to-do-children-unchecked">Pack <strong>bags</strong><div class="indented"><p>Passport</p><ul class="bulleted-list"><li>Charger</li></ul></div></span></li></ul>`))
      .toEqual([["todo", "Pack bags", [["text", "Passport"], ["bulletedList", "Charger"]]]]);
  });

  it("Links ohne Adresse behalten ihren Text, die anderen auch ihr Ziel", () => {
    const { s } = load({ [`Home ${HOME}.html`]: page(HOME, "Home", `<p><a href="javascript:void(0)">menu</a> <a href="tel:+49221000">call</a></p>`) });
    expect(kids(s, "b:" + uuid(HOME))[0]!.text).toEqual([{ t: "menu " }, { t: "call", m: { link: "tel:+49221000" } }]);
  });

  it("nur echte Videoseiten werden Videos", () => {
    const fig = (url: string) => `<figure><div class="source"><a href="${url}">${url}</a></div></figure>`;
    expect(body(fig("https://www.loom.com/share/1") + fig("https://heirloom.com/seeds") + fig("https://youtu.be/x")).map((x) => (x as string[])[0])).toEqual(["video", "embed", "video"]);
  });
});

describe("Werte einer Zeile", () => {
  const one = (cols: Col[], cells: string[][]) => {
    const ids = [R1, R2, R3];
    const { s } = load({
      [`Tasks ${DB}.html`]: page(DB, "Tasks", table([NAME, ...cols], cells.map((c, i) => [ids[i]!, `Tasks ${DB}/Row ${ids[i]!}.html`, "Row", ...c]))),
      [`Tasks ${DB}/a.png`]: new Uint8Array([1]), [`Tasks ${DB}/b.pdf`]: new Uint8Array([2]),
    });
    return { s, d: dbNamed(s, "Tasks") };
  };

  it("Optionen, die sich nur in Groß und Klein unterscheiden, bleiben getrennt", () => {
    const chip = (x: string) => `<span class="selected-value">${x}</span>`;
    const { s, d } = one([["Kind", "typesSelect"]], [[chip("Lab")], [chip("lab")]]);
    const options = d.properties.find((p) => p.name === "Kind")!.options!;
    expect([R1, R2].map((r) => options.find((o) => o.id === value(s, d, r, "Kind"))?.name)).toEqual(["Lab", "lab"]);
  });

  it("Dateien: Bilder ohne Link und bloße Namen neben Links gehen nicht verloren", () => {
    const img = `<img src="${pct(`Tasks ${DB}/a.png`)}"/>`, link = `<a href="${pct(`Tasks ${DB}/b.pdf`)}">b.pdf</a>`;
    const { s, d } = one([["Files", "typesFile"]], [[`<span>${img}</span>`], [`<span>${link}</span>, old.doc`], ["x.doc, y.doc"]]);
    const files = (r: string) => (value(s, d, r, "Files") as { name: string; asset?: unknown }[]).map((f) => [f.name, f.asset !== undefined]);
    expect([files(R1), files(R2), files(R3)]).toEqual([[["a.png", true]], [["b.pdf", true], ["old.doc", false]], [["x.doc", false], ["y.doc", false]]]);
  });

  it("Links auf fremde .html-Seiten sind keine Relation", () => {
    const { s, d } = one([["Source", "typesUnknown"]], [[`<a href="https://example.com/a.html">Article</a>`]]);
    expect(d.properties.find((p) => p.name === "Source")!.description).toBeUndefined();
    expect(value(s, d, R1, "Source")).toEqual([{ t: "Article", m: { link: "https://example.com/a.html" } }]);
  });
});

describe("HTML lesen", () => {
  it("großgeschriebene Endmarken von title und style verschlucken nicht den Rest", () => {
    const { s } = load({ "Old.html": "<HTML><HEAD><TITLE>Old site</TITLE><STYLE>p{}</STYLE ></HEAD><BODY><P>Kept</P></BODY></HTML>" });
    const p = [...s.blocks.values()].find((b) => b.type === "page")!;
    expect([text(p), outline(s, "b:" + p.id)]).toEqual(["Old site", [["text", "Kept"]]]);
    expect(parseHTML("<title>a</titles>b</title><p>c</p>").textContent).toBe("a</titles>bc");
  });

  it("sehr tief geschachteltes HTML bricht den Import nicht ab", () => {
    const n = 20_000;
    const { s } = load({ "Deep.html": `<html><body>${"<div>".repeat(n)}<p>deep</p>${"</div>".repeat(n)}<p>after</p></body></html>` });
    const p = [...s.blocks.values()].find((b) => b.type === "page")!;
    expect(outline(s, "b:" + p.id)).toEqual([["text", "deep"], ["text", "after"]]);
  });
});

describe("Eigener HTML-Export und zurück", () => {
  const blk = (id: string, type: string, parent: string, sk: string, extra: Partial<Block> = {}) => ({ id, type, parent: "b:" + parent, sk, createdAt: 0, updatedAt: 0, ...extra }) as Block;

  it("Einrückung, Spalten, Aufklapp-Überschriften und Mermaid kommen zurück; Blöcke danach behalten ihre Kennung", () => {
    const store = newStore(), root = createPage(store, { title: "Trip" });
    store.transact("t", (tx) => [
      blk("a", "text", root, "a0", { text: "Outer" }), blk("a1", "text", "a", "a0", { text: "Inner" }),
      ...[1, 2, 3, 4].flatMap((n) => [blk("h" + n, "heading" + n, root, "a1" + n, { text: "H" + n, props: { toggleable: true } }), blk("k" + n, "text", "h" + n, "a0", { text: "in H" + n })]),
      blk("c", "columnList", root, "a2"), blk("c1", "column", "c", "a0"), blk("c2", "column", "c", "a1"), blk("l", "text", "c1", "a0", { text: "Left" }), blk("r", "text", "c2", "a0", { text: "Right" }),
      blk("m", "code", root, "a3", { text: "graph TD", props: { language: "mermaid" } }), blk("z", "text", root, "a4", { text: "End" }),
    ].forEach((data) => tx.put({ kind: "block", data })));
    const html = exportPageHTML(store, root);
    const { s, r } = load({ [html.name]: html.data });
    expect(outline(s, "b:" + r.rootIDs[0]!)).toEqual([
      ["text", "Outer", [["text", "Inner"]]], ...[1, 2, 3, 4].map((n) => ["heading" + n, "H" + n, [["text", "in H" + n]]]),
      ["columnList", "", [["column", "", [["text", "Left"]]], ["column", "", [["text", "Right"]]]]], ["code", "graph TD"], ["text", "End"],
    ]);
    const last = kids(s, "b:" + r.rootIDs[0]!);
    expect(last.at(-2)?.props?.language).toBe("mermaid");
    // 2 Absätze, 4 Überschriften mit je einem Absatz, 2 Spaltentexte, Code, Ende
    expect(last.at(-1)?.id).toBe(derivedID(r.rootIDs[0]!, "block", "14"));
  });
});
