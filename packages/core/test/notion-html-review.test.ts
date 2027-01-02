// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Durchsicht des HTML-Imports: verknüpfte Ansichten nehmen ihrer Datenbank keine Zeilen weg, zusammen gewählte Exporte
// stören sich nicht, und was der Export nennt, kommt an. Alle Daten sind erfunden.
import { describe, expect, it } from "vitest";
import { createPage, derivedID, exportPageHTML, exportWorkspaceHTML, ImportBuilder, ImportFiles, importNotionItems, MemoryAssetSink, MemoryPersistence, NotionHTMLImporter, parseHTML, plainText, titleOf, WorkspaceStore,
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
const box = (id: string, title: string, inner: string) => `<div id="${uuid(id)}" class="collection-content"><h4 class="collection-title">${title}</h4>${inner}</div>`;
const properties = (rows: [name: string, type: string, value: string][]) =>
  `<table class="properties"><tbody>${rows.map(([n, t, v]) => `<tr class="property-row property-row-${t}"><th>${n}</th><td>${v}</td></tr>`).join("")}</tbody></table>`;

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
const rowsOf = (s: WorkspaceStore, d: Database) => kids(s, "d:" + d.id).map(text);
const value = (s: WorkspaceStore, d: Database, row: string, name: string) => {
  const v = s.blocks.get(uuid(row))?.values?.[d.properties.find((p) => p.name === name)?.id ?? ""] as Record<string, { _0: unknown }> | undefined;
  return v === undefined ? undefined : Object.values(v)[0]!._0;
};
/** Blöcke einer Seite als eingerückter Umriss. */
const outline = (s: WorkspaceStore, parent: string): unknown[] => kids(s, parent).map((b) => { const c = outline(s, "b:" + b.id); return c.length > 0 ? [b.type, text(b), c] : [b.type, text(b)]; });

const HOME = h(1), DB = h(2), VIEW = h(3), SUB = h(4), R1 = h(0x11), R2 = h(0x12), R3 = h(0x13), DIV = h(5);
const COLS: Col[] = [NAME, ["Cost", "typesNumber"]];
const rowPage = (id: string, title: string, cost: string, note = "") => page(id, title, `<p>Body of ${title}</p>`, properties([["Cost", "number", cost], ["Note", "text", note]]));

describe("Verknüpfte Ansichten nehmen der Datenbank ihre Zeilen nicht weg", () => {
  const folder = `Home ${HOME}/Tasks ${DB}`;
  const rows = {
    [`${folder}/One ${R1}.html`]: rowPage(R1, "One", "1", "n1"), [`${folder}/Two ${R2}.html`]: rowPage(R2, "Two", "2", "n2"),
  };
  const link = (id: string, title: string, cost: string): [string, string, string, string] => [id, `${folder}/${title} ${id}.html`, title, cost];
  const full = table(COLS, [link(R1, "One", "1"), link(R2, "Two", "2")]), filtered = table(COLS, [link(R2, "Two", "2")]);
  const check = (s: WorkspaceStore, source: string, view: string) => {
    expect(s.databases.size).toBe(1);
    const d = dbNamed(s, "Tasks");
    expect(d.blockID).toBe(uuid(source));
    expect(rowsOf(s, d)).toEqual(["One", "Two"]);
    expect([value(s, d, R1, "Cost"), value(s, d, R1, "Note"), value(s, d, R2, "Note")]).toEqual([1, "n1", "n2"]);
    expect(kids(s, "b:" + uuid(R1)).map(text)).toEqual(["Body of One"]);
    expect(s.blocks.get(uuid(view))?.props?.databaseID).toBe(d.id);
  };

  it.each([["danach", true], ["davor", false]])("Ansicht auf derselben Seite %s", (_, after) => {
    const parts = [box(DB, "Tasks", full), box(VIEW, "Open", filtered)];
    check(load({ [`Home ${HOME}.html`]: page(HOME, "Home", (after ? parts : parts.reverse()).join("")), ...rows }).s, DB, VIEW);
  });

  it("ohne die ID der Datenbank am Block zählt die Tabelle mit mehr Zeilen", () => {
    check(load({ [`Home ${HOME}.html`]: page(HOME, "Home", box(VIEW, "Open", filtered) + box(DIV, "Tasks", full)), ...rows }).s, DIV, VIEW);
  });

  it("die Datenbank steht auf einer Unterseite, die Ansicht darüber", () => {
    const at = `Home ${HOME}/Sub ${SUB}/Tasks ${DB}`;
    const t = (from: string) => table(COLS, [[R1, `${from}/One ${R1}.html`, "One", "1"], [R2, `${from}/Two ${R2}.html`, "Two", "2"]]);
    check(load({
      [`Home ${HOME}.html`]: page(HOME, "Home", box(VIEW, "Open", t(at)) + `<figure id="${uuid(SUB)}" class="link-to-page"><a href="${pct(`Home ${HOME}/Sub ${SUB}.html`)}">Sub</a></figure>`),
      [`Home ${HOME}/Sub ${SUB}.html`]: page(SUB, "Sub", "<p>x</p>" + box(DB, "Tasks", t(`Sub ${SUB}/Tasks ${DB}`))),
      [`${at}/One ${R1}.html`]: rowPage(R1, "One", "1", "n1"), [`${at}/Two ${R2}.html`]: rowPage(R2, "Two", "2", "n2"),
    }).s, DB, VIEW);
  });

  it.each(["A overview", "Z overview"])("eine Seite, die nur aus der Ansicht besteht (%s)", (title) => {
    const { s } = load({
      [`Tasks ${DB}.html`]: page(DB, "Tasks", table(COLS, [[R1, `Tasks ${DB}/One ${R1}.html`, "One", "1"], [R2, `Tasks ${DB}/Two ${R2}.html`, "Two", "2"]])),
      [`Tasks ${DB}/One ${R1}.html`]: rowPage(R1, "One", "1", "n1"), [`Tasks ${DB}/Two ${R2}.html`]: rowPage(R2, "Two", "2", "n2"),
      [`${title} ${HOME}.html`]: page(HOME, title, box(VIEW, "Open", table(COLS, [[R2, `Tasks ${DB}/Two ${R2}.html`, "Two", "2"]]))),
    });
    check(s, DB, VIEW);
    expect(s.blocks.get(uuid(HOME))?.type).toBe("page");
  });

  it("eine Seite, die nur aus ihrer eigenen Datenbank besteht, bleibt die Datenbank wie bisher", () => {
    const { s } = load({ [`Home ${HOME}.html`]: page(HOME, "Home", box(DIV, "Tasks", full)), ...rows });
    expect(s.blocks.get(uuid(HOME))?.type).toBe("databasePage");
    expect(rowsOf(s, dbNamed(s, "Home"))).toEqual(["One", "Two"]);
  });

  it("eine Zeile zeigt eine Ansicht ihrer eigenen Datenbank", () => {
    const { s } = load({
      [`Home ${HOME}.html`]: page(HOME, "Home", "<p>x</p>" + box(DB, "Tasks", full)), ...rows,
      [`${folder}/One ${R1}.html`]: page(R1, "One", `<p>Body of One</p>${box(VIEW, "Sub-tasks", table(COLS, [[R2, `Two ${R2}.html`, "Two", "2"]]))}`, properties([["Cost", "number", "1"]])),
    });
    expect(s.databases.size).toBe(1);
    expect(outline(s, "b:" + uuid(R1))).toEqual([["text", "Body of One"], ["databaseInline", ""]]);
    expect(s.blocks.get(uuid(VIEW))?.props?.databaseID).toBe(dbNamed(s, "Tasks").id);
  });

  it("zwei Datenbanken gleichen Namens in einem Ordner ohne ID bleiben zwei", () => {
    const { s } = load({
      [`Home ${HOME}.html`]: page(HOME, "Home", box(DB, "Tasks", table(COLS, [[R1, `Home/Tasks/One ${R1}.html`, "One", "1"]])) + box(DIV, "Tasks", table(COLS, [[R2, `Home/Tasks/Two ${R2}.html`, "Two", "2"]]))),
      [`Home/Tasks/One ${R1}.html`]: rowPage(R1, "One", "1", "n1"), [`Home/Tasks/Two ${R2}.html`]: rowPage(R2, "Two", "2", "n2"),
    });
    expect([...s.databases.values()].map((d) => [d.blockID, rowsOf(s, d)])).toEqual([[uuid(DB), ["One"]], [uuid(DIV), ["Two"]]]);
  });
});

describe("Zeilen, die die exportierte Ansicht nicht zeigt", () => {
  const folder = `Home ${HOME}/Tasks ${DB}`;
  const files = { [`${folder}/One ${R1}.html`]: rowPage(R1, "One", "1", "n1"), [`${folder}/Two ${R2}.html`]: rowPage(R2, "Two", "2", "n2") };

  it("kommen mit ihren Werten", () => {
    const { s } = load({ [`Home ${HOME}.html`]: page(HOME, "Home", "<p>x</p>" + box(DB, "Tasks", table(COLS, [[R1, `${folder}/One ${R1}.html`, "One", "1"]]))), ...files });
    const d = dbNamed(s, "Tasks");
    expect(rowsOf(s, d)).toEqual(["One", "Two"]);
    expect([value(s, d, R2, "Cost"), value(s, d, R2, "Note")]).toEqual([2, "n2"]);
    expect(kids(s, "b:" + uuid(R2)).map(text)).toEqual(["Body of Two"]);
  });

  it("auch wenn sie gar keine zeigt", () => {
    const { s } = load({
      [`Home ${HOME}.html`]: page(HOME, "Home", "<p>x</p>" + box(DIV, "Tasks", table(COLS, []))), ...files,
      [`Home ${HOME}/Tasks ${DIV}_all.csv`]: "Name,Cost\nOne,1\nTwo,2\n",
    });
    expect(s.databases.size).toBe(1);
    expect(rowsOf(s, dbNamed(s, "Tasks"))).toEqual(["One", "Two"]);
  });

  it("eine Ansicht, deren Datenbank ganz fehlt, wird aus den Zeilenseiten aufgebaut", () => {
    const at = `Elsewhere/Tasks ${DB}`;
    const { s } = load({
      [`Home ${HOME}.html`]: page(HOME, "Home", "<p>x</p>" + box(VIEW, "Open", table(COLS, [[R1, `${at}/One ${R1}.html`, "One", "1"]]))),
      [`${at}/One ${R1}.html`]: rowPage(R1, "One", "1", "n1"), [`${at}/Two ${R2}.html`]: rowPage(R2, "Two", "2", "n2"),
    });
    const d = dbNamed(s, "Open");
    expect(rowsOf(s, d)).toEqual(["One", "Two"]);
    expect([value(s, d, R1, "Note"), value(s, d, R2, "Note")]).toEqual(["n1", "n2"]);
  });

  it("fehlen Zeilen und Datenbank, entsteht sie aus der CSV, und der Bericht sagt es", () => {
    const { s, r } = load({ [`Home ${HOME}.html`]: page(HOME, "Home", "<p>x</p>" + box(VIEW, "Open", table(COLS, []))), [`Home ${HOME}/Open ${VIEW}_all.csv`]: "Name,Cost\nOne,1\nTwo,2\n" });
    expect(r.warnings.join("\n")).toMatch(/“Open” shows no rows.*added as its own database with 2 rows from that file/);
    expect(rowsOf(s, dbNamed(s, "Open"))).toEqual(["One", "Two"]);
  });

  it("fehlt beim zweiten Import die Datei einer Zeile, bleibt ihr Inhalt stehen", () => {
    const home = { [`Home ${HOME}.html`]: page(HOME, "Home", "<p>x</p>" + box(DB, "Tasks", table(COLS, [[R1, `${folder}/One ${R1}.html`, "One", "1"], [R2, `${folder}/Two ${R2}.html`, "Two", "2"]]))) };
    const { s } = load({ ...home, ...files });
    const { [`${folder}/Two ${R2}.html`]: _gone, ...rest } = files;
    load({ ...home, ...rest }, s);
    expect(kids(s, "b:" + uuid(R2)).map(text)).toEqual(["Body of Two"]);
  });
});

describe("Relationen", () => {
  const P = h(0x20), T = h(0x21), P1 = h(0x22), T1 = h(0x23), T2 = h(0x24);
  const a = (href: string, label: string) => `<a href="${pct(href)}">${label}</a>`;
  const world = {
    [`Projects ${P}.html`]: page(P, "Projects", table([NAME, ["Tasks", "typesRelation"]], [[P1, `Projects ${P}/Alpha ${P1}.html`, "Alpha", a(`Tasks ${T}/Buy ${T1}.html`, "Buy")]])),
    [`Tasks ${T}.html`]: page(T, "Tasks", table([NAME, ["Project", "typesRelation"]], [[T1, `Tasks ${T}/Buy ${T1}.html`, "Buy", a(`Projects ${P}/Alpha ${P1}.html`, "Alpha")], [T2, `Tasks ${T}/Sell ${T2}.html`, "Sell", "Gamma"]])),
  };
  const relation = (s: WorkspaceStore, db: string, name: string) => dbNamed(s, db).properties.find((p) => p.name === name)!;

  it("bleiben Relationen, wenn ein zweiter Export im selben Schritt mitkommt", () => {
    const { s } = load([world, { [`Other ${HOME}.html`]: page(HOME, "Other", "<p>x</p>") }]);
    expect(relation(s, "Projects", "Tasks")).toMatchObject({ type: "relation", relation: { databaseID: dbNamed(s, "Tasks").id } });
    expect(value(s, dbNamed(s, "Projects"), P1, "Tasks")).toEqual([uuid(T1)]);
  });

  it("finden ihr Ziel auch, wenn es erst mit einem späteren Teilbaum kommt", () => {
    const b = new ImportBuilder({ createdBy: null }), imp = new NotionHTMLImporter(b, tree(world));
    imp.importSubtree(`Projects ${P}.html`, undefined);
    imp.importSubtree(`Tasks ${T}.html`, undefined);
    const projects = b.databases.find((d) => plainText(d.title) === "Projects")!, tasks = projects.properties.find((p) => p.name === "Tasks")!;
    expect(tasks.type).toBe("relation");
    expect(tasks.description).toBeUndefined();
    expect(b.block(uuid(P1))?.values?.[tasks.id]).toEqual({ relation: { _0: [uuid(T1)] } });
  });

  it("Einträge ohne Link: Text, wenn die Datenbank fehlt, sonst im Bericht", () => {
    const { s, r } = load(world);
    expect(relation(s, "Tasks", "Project").type).toBe("relation");
    expect(r.warnings).toContain("Relation “Project”: 1 entry names a page without a link (left out)");
    const alone = load({ [`Tasks ${T}.html`]: page(T, "Tasks", table([NAME, ["Project", "typesRelation"]], [[T2, `Tasks ${T}/Sell ${T2}.html`, "Sell", "Gamma"]])) }).s;
    expect(relation(alone, "Tasks", "Project").type).toBe("text");
    expect(value(alone, dbNamed(alone, "Tasks"), T2, "Project")).toBe("Gamma");
  });
});

describe("Zwei Exporte in einem Schritt", () => {
  it("dieselbe Seite kommt einmal an, ohne doppelte Blöcke", () => {
    const one = { [`Home ${HOME}.html`]: page(HOME, "Home", `<p id="${uuid(h(0x31))}">First</p><p id="${uuid(h(0x32))}">Second</p>`) };
    expect(outline(load([one, one]).s, "b:" + uuid(HOME))).toEqual([["text", "First"], ["text", "Second"]]);
  });

  it("gleiche Pfade und eingebettete Bilder gehören zu ihrem Export", () => {
    const make = (id: string, title: string, byte: number) => ({
      [`${title} ${id}.html`]: page(id, title, `<figure class="image"><img src="Files/pic.png"/></figure><figure class="image"><img src="data:image/png;base64,${btoa(String.fromCharCode(byte + 100))}"/></figure>`),
      "Files/pic.png": new Uint8Array([byte]),
    });
    const { s, sink } = load([make(HOME, "Home", 1), make(SUB, "Other", 2)]);
    const bytes = (id: string) => kids(s, "b:" + uuid(id)).map((b) => [...sink.files.get(b.props!.asset!.id)!.data]);
    expect([bytes(HOME), bytes(SUB)]).toEqual([[[1], [101]], [[2], [102]]]);
  });
});

describe("Dateien ohne Notion-ID im Namen", () => {
  it("gleicher Name in gleichnamigen Ordnern: beide Seiten kommen, die erste behält ihre Kennung", () => {
    const { s } = load({ "X/A/B.html": "<html><body><p>from X</p></body></html>", "Y/A/B.html": "<html><body><p>from Y</p></body></html>" });
    const pages = [...s.blocks.values()].filter((b) => b.type === "page");
    expect(pages.map((p) => kids(s, "b:" + p.id).map(text)).flat().sort()).toEqual(["from X", "from Y"]);
    expect(kids(s, "b:" + derivedID("html-file", "B.html", "A")).map(text)).toEqual(["from X"]);
  });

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

  it("eine Seite namens „index“ ist kein Inhaltsverzeichnis", () => {
    const store = newStore();
    createPage(store, { title: "index" }); createPage(store, { title: "Other" });
    const zip = exportWorkspaceHTML(store), s = newStore();
    importNotionItems(s, [{ files: new ImportFiles([[zip.name, zip.data]]), path: zip.name }]);
    expect([...s.blocks.values()].filter((b) => b.type === "page").map((b) => titleOf(s, b.id)).sort()).toEqual(["Other", "index"]);
  });

  it.each([
    [["Room 3", "Room 12"], "text", "Room 3"], [["3", "Room 12"], "text", "3"], [["1-2", "3"], "text", "1-2"],
    [["$1,200.50", "$3"], "number", 1200.5], [["25%", "3%"], "number", 0.25], [["CHF 7", "CHF 8"], "number", 7], [["12 €", "3 €"], "number", 12],
  ])("Kopf ohne Typsymbol, Zellen %j: Spalte ist %s, nichts geht verloren", ([a, b], type, first) => {
    const grid = table([NAME, ["Place", ""]], [[h(2), "", "Oak", a!], [h(3), "", "Elm", b!]]);
    const { s } = load({ [`Trees ${h(1)}.html`]: page(h(1), "Trees", box(h(1), "Trees", grid)) });
    const d = dbNamed(s, "Trees"), v = value(s, d, h(2), "Place");
    expect([d.properties.find((p) => p.name === "Place")!.type, type === "text" ? plainText(v as never) : v]).toEqual([type, first]);
  });
});
