import { expect, test, type Page } from "@playwright/test";
import { expectEditable } from "./editor-helpers.js";
import { readFileSync } from "node:fs";

// Quick Find mit Volltext (Text aus dem Seiteninhalt), Import eines Notion-HTML-Exports (fixtures/import, als ZIP)
// und Export (Seite als Markdown, Workspace als Based-Archiv) als Download.

// Seit 15.12.2026 ersetzen die Einstellungsseiten die Leiste (statt neben dem Seitenbaum zu stehen); „Done“ nach
// einem Import führt in die Library, wo der Seitenbaum steht.
async function leaveSettings(page: Page) {
  await expect(page.getByTestId("settings-page")).toHaveCount(0);
  await expect(page.getByRole("tree", { name: "Pages" })).toBeVisible();
}

async function fresh(page: Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

/** Kleiner ZIP-Schreiber (gespeichert, ohne Kompression) für die Fixture-Dateien. */
function zip(files: { path: string; data: Uint8Array }[]): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (d: Uint8Array) => { let c = 0xffffffff; for (const b of d) c = table[(c ^ b) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.path, "utf8"), c = crc(f.data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt32LE(c, 14);
    h.writeUInt32LE(f.data.length, 18); h.writeUInt32LE(f.data.length, 22); h.writeUInt16LE(name.length, 26);
    local.push(h, name, Buffer.from(f.data));
    const e = Buffer.alloc(46);
    e.writeUInt32LE(0x02014b50, 0); e.writeUInt16LE(20, 4); e.writeUInt16LE(20, 6); e.writeUInt16LE(0x0800, 8); e.writeUInt32LE(c, 16);
    e.writeUInt32LE(f.data.length, 20); e.writeUInt32LE(f.data.length, 24); e.writeUInt16LE(name.length, 28); e.writeUInt32LE(offset, 42);
    central.push(e, name);
    offset += 30 + name.length + f.data.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

function notionExportZip(): Buffer {
  const fx = JSON.parse(readFileSync(new URL("../../../fixtures/import/notion-html.utc.json", import.meta.url), "utf8")) as { cases: { input: { files: { path: string; text?: string; base64?: string }[] } }[] };
  return zip(fx.cases[0]!.input.files.map((f) => ({ path: f.path, data: f.base64 !== undefined ? Buffer.from(f.base64, "base64") : Buffer.from(f.text ?? "", "utf8") })));
}

async function quickFind(page: Page, q: string) {
  await page.keyboard.press("ControlOrMeta+k");
  const box = page.getByRole("combobox", { name: "Search pages" });
  await expect(box).toBeFocused();
  await box.fill(q);
  return page.getByRole("listbox", { name: "Results" }).getByRole("option");
}

test.beforeEach(async ({ page }) => fresh(page));

test("Volltextsuche findet Text aus dem Seiteninhalt, auch frisch geschriebenen", { tag: "@smoke" }, async ({ page }) => {
  // Text aus dem Inhalt der Willkommensseite (nicht im Titel)
  let hits = await quickFind(page, "sync server in Settings");
  await expect(hits.first()).toContainText("Welcome to Based");
  await expect(hits.first().getByTestId("qf-snippet")).toContainText("sync server in Settings");
  await expect(hits.first().locator("mark").first()).toHaveText(/sync/i);
  await page.keyboard.press("Escape");

  // Im Editor schreiben, dann danach suchen (Index arbeitet die Änderung ein)
  await page.getByRole("treeitem", { name: "Welcome to Based" }).click();
  await expectEditable(page);
  const last = page.getByText("Pages you delete wait in the Trash");
  const box = (await last.boundingBox())!;
  await last.click({ position: { x: box.width - 1, y: box.height / 2 } });
  await page.keyboard.press("Enter");
  await page.keyboard.type("Quarterly zeppelin maintenance");
  await expect(page.getByText("Quarterly zeppelin maintenance")).toBeVisible();
  await page.locator(".page-head").click({ position: { x: (await page.locator(".page-head").boundingBox())!.width - 2, y: 1 } }); // Fokus aus dem Editor, damit ⌘K greift
  await expect.poll(async () => {
    hits = await quickFind(page, "zeppelin");
    // Nur ein Treffer der Suche zählt (er trägt einen Textauszug): bis die Treffer da sind, zeigt die Liste noch
    // „Recent“ – dort steht dieselbe Seite ohne Auszug.
    const text = (await hits.filter({ has: page.getByTestId("qf-snippet") }).first().textContent({ timeout: 2000 }).catch(() => "")) ?? "";
    await page.keyboard.press("Escape");
    return text;
  }, { timeout: 10_000 }).toContain("Quarterly zeppelin maintenance");
});

test("Import eines Notion-HTML-Exports (ZIP) legt die Seiten an", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Choose files to import").setInputFiles({ name: "Export-abc.zip", mimeType: "application/zip", buffer: notionExportZip() });
  await expect(dialog.getByTestId("import-summary")).toHaveText(/Imported 2 pages, 2 databases, \d+ rows, \d+ attached files?\./);
  // Bilder und Anhänge kommen in den Asset-Speicher (IndexedDB) statt zu entfallen
  await expect(dialog.getByTestId("import-summary")).toContainText("attached file");
  await expect(dialog.getByText(/not imported — file storage/)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done" }).click();
  await leaveSettings(page);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("treeitem", { name: "Home" })).toBeVisible();
  await expect(page.getByRole("treeitem", { name: "People" })).toBeVisible();

  // Importierter Inhalt ist durchsuchbar
  const hits = await quickFind(page, "Purple line");
  await expect(hits.first()).toContainText("Home");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Page title")).toHaveValue("Home");
  await expect(page.getByTestId("page-content")).toContainText("Purple line");
});

test("Import eines Obsidian-Vaults (ZIP): Ordner, Wikilinks als Erwähnungen, Bild (BSD-260)", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  await expect(dialog.getByTestId("import-sources")).toContainText("ObsidianChoose the vault folder"); // BSD-567: je App eine Zeile
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const vault = zip([
    { path: "Garden/.obsidian/app.json", data: Buffer.from("{}") },
    { path: "Garden/Welcome.md", data: Buffer.from("---\ntags: [start]\n---\nGo to [[Ideas/Seeds|my seeds]].\n\n![[pixel.png]]\n") },
    { path: "Garden/Ideas/Seeds.md", data: Buffer.from("Tomato seeds from [[Welcome]].") },
    { path: "Garden/assets/pixel.png", data: png },
  ]);
  await dialog.getByLabel("Choose files to import").setInputFiles({ name: "Garden.zip", mimeType: "application/zip", buffer: vault });
  await expect(dialog.getByTestId("import-summary")).toHaveText("Imported 4 pages, 1 attached file.");
  await dialog.getByRole("button", { name: "Done" }).click();
  await leaveSettings(page);
  await expect(page.getByRole("treeitem", { name: "Garden" })).toBeVisible();
  const hits = await quickFind(page, "Tomato seeds");
  await expect(hits.first()).toContainText("Seeds");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Page title")).toHaveValue("Seeds");
  // Erwähnung [[Welcome]] führt zur Seite
  await page.getByTestId("page-content").getByText("Welcome").first().click();
  await expect(page.getByLabel("Page title")).toHaveValue("Welcome");
  const content = page.getByTestId("page-content");
  await expect(content).toContainText(/Go to\s*Seeds/); // Erwähnung zeigt den Seitentitel
  await expect(content).not.toContainText("[[");
  await expect(content.locator("img").first()).toBeVisible();
});

test("Import eines Logseq-Graphs (ZIP): Journale, Namensräume, Alias-Links, Block-Verweise (BSD-260 Teil 8)", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  await expect(dialog).toContainText("Logseq");
  const id = "6573f1f2-1a2b-4c3d-8e9f-0123456789ab";
  const graph = zip([
    { path: "notes/logseq/config.edn", data: Buffer.from("{}") },
    { path: "notes/pages/Garden___Herbs.md", data: Buffer.from(`alias:: Herbs\n\n- Basil needs sun\n  id:: ${id}\n  collapsed:: true\n- Mint spreads`) },
    { path: "notes/journals/2026_11_12.md", data: Buffer.from(`- Planted [[Herbs]] today\n- Remember: ((${id}))`) },
  ]);
  await dialog.getByLabel("Choose files to import").setInputFiles({ name: "notes.zip", mimeType: "application/zip", buffer: graph });
  await expect(dialog.getByTestId("import-summary")).toContainText("Imported");
  await dialog.getByRole("button", { name: "Done" }).click();
  const hits = await quickFind(page, "Planted");
  await expect(hits.first()).toContainText("Nov 12th, 2026");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Page title")).toHaveValue("Nov 12th, 2026");
  const content = page.getByTestId("page-content");
  await expect(content).toContainText("Remember: Basil needs sun");
  await expect(content).not.toContainText("((");
  await content.getByText("Garden/Herbs").first().click();
  await expect(page.getByLabel("Page title")).toHaveValue("Garden/Herbs");
  await expect(page.getByTestId("page-content")).not.toContainText("collapsed::");
});

test("Import eines Bear-Exports (ZIP mit TextBundles): Seiten, Link, Hervorheben (BSD-260 Teil 9)", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  await expect(dialog.getByTestId("import-sources")).toContainText("Bear"); // BSD-567
  const bear = zip([
    { path: "Bear Notes/Shopping.textbundle/text.md", data: Buffer.from("# Shopping\n\n::Urgent:: buy for [[Dinner ideas]]\n- [ ] Lemons") },
    { path: "Bear Notes/Shopping.textbundle/info.json", data: Buffer.from(JSON.stringify({ version: 2, creatorIdentifier: "net.shinyfrog.bear" })) },
    { path: "Bear Notes/Dinner ideas.textbundle/text.md", data: Buffer.from("# Dinner ideas\n\nRisotto with ==lemon==") },
  ]);
  await dialog.getByLabel("Choose files to import").setInputFiles({ name: "Bear Notes.zip", mimeType: "application/zip", buffer: bear });
  await expect(dialog.getByTestId("import-summary")).toContainText("Imported");
  await dialog.getByRole("button", { name: "Done" }).click();
  const hits = await quickFind(page, "Urgent");
  await expect(hits.first()).toContainText("Shopping");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Page title")).toHaveValue("Shopping");
  const content = page.getByTestId("page-content");
  await expect(content).not.toContainText("::");
  await expect(content).toContainText("Lemons");
  await content.getByText("Dinner ideas").first().click();
  await expect(page.getByLabel("Page title")).toHaveValue("Dinner ideas");
  await expect(page.getByTestId("page-content")).not.toContainText("==");
});

test("Import von Apple-Notes-HTML (ZIP): Titel nicht doppelt, Liste und Text bleiben (BSD-260 Teil 10)", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  const notes = zip([
    { path: "Notes/Groceries.html", data: Buffer.from(`<html><head><meta charset="utf-8"></head><body><div><b><span style="font-size: 24px">Groceries</span></b></div><div>Buy oat milk</div><div><br></div><ul class="Apple-dash-list"><li>Eggs</li><li>Bread</li></ul></body></html>`) },
  ]);
  await dialog.getByLabel("Choose files to import").setInputFiles({ name: "Notes.zip", mimeType: "application/zip", buffer: notes });
  await expect(dialog.getByTestId("import-summary")).toContainText("Imported");
  await dialog.getByRole("button", { name: "Done" }).click();
  const hits = await quickFind(page, "oat milk");
  await expect(hits.first()).toContainText("Groceries");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Page title")).toHaveValue("Groceries");
  const content = page.getByTestId("page-content");
  await expect(content).toContainText("Buy oat milk");
  await expect(content).toContainText("Bread");
  await expect(content.getByText("Groceries", { exact: true })).toHaveCount(0);
});

test("Import eines Google-Docs-HTML-Exports (ZIP): Fett aus Klassen-CSS, Link ohne Google-Umleitung (BSD-260 Teil 11)", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  const doc = zip([
    { path: "Roadmap/Roadmap.html", data: Buffer.from(`<html><head><style type="text/css">.c1{font-weight:700}.c0{font-weight:400}</style><title>Roadmap</title></head><body class="doc-content"><p><span class="c0">Ship the </span><span class="c1">quarterly plan</span></p><p><span class="c0"><a href="https://www.google.com/url?q=https://example.org/plan&amp;sa=D">details</a></span></p></body></html>`) },
  ]);
  await dialog.getByLabel("Choose files to import").setInputFiles({ name: "Roadmap.zip", mimeType: "application/zip", buffer: doc });
  await expect(dialog.getByTestId("import-summary")).toContainText("Imported");
  await dialog.getByRole("button", { name: "Done" }).click();
  const hits = await quickFind(page, "quarterly plan");
  await expect(hits.first()).toContainText("Roadmap");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Page title")).toHaveValue("Roadmap");
  const content = page.getByTestId("page-content");
  await expect(content.locator(".bx2-b").filter({ hasText: "quarterly plan" })).toHaveCount(1);
  await expect(content.getByRole("link", { name: "details" })).toHaveAttribute("href", "https://example.org/plan");
});

test("Import einer einzelnen .excalidraw-Datei: ein Board mit Form, Verbindung und Bild (BSD-269)", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  await expect(dialog.getByTestId("import-sources")).toContainText("Excalidraw, JSON Canvas");
  await expect(dialog.getByLabel("Choose files to import")).toHaveAttribute("accept", /\.excalidraw,\.canvas/);
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const drawing = JSON.stringify({ type: "excalidraw", version: 2, elements: [
    { id: "a", type: "rectangle", x: 0, y: 0, width: 200, height: 100, backgroundColor: "#a5d8ff" },
    { id: "b", type: "ellipse", x: 320, y: 0, width: 160, height: 100 },
    { id: "c", type: "arrow", x: 200, y: 50, width: 120, height: 0, points: [[0, 0], [120, 0]], startBinding: { elementId: "a" }, endBinding: { elementId: "b" } },
    { id: "d", type: "image", x: 0, y: 160, width: 160, height: 120, fileId: "pic" },
  ], files: { pic: { id: "pic", mimeType: "image/png", dataURL: `data:image/png;base64,${png}` } } });
  await dialog.getByLabel("Choose files to import").setInputFiles({ name: "Launch flow.excalidraw", mimeType: "application/json", buffer: Buffer.from(drawing) });
  await expect(dialog.getByTestId("import-summary")).toHaveText("Imported 1 page, 1 attached file.");
  await dialog.getByRole("button", { name: "Open", exact: true }).click();
  const board = page.getByTestId("board");
  await expect(board).toHaveAttribute("data-objects", "4");
  await expect(page.getByRole("treeitem", { name: "Launch flow" })).toBeVisible();
});

test("Import eines Evernote-Notizbuchs (.enex) als Datenbank (BSD-260)", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  await expect(dialog).toContainText("Evernote");
  const enex = `<?xml version="1.0" encoding="UTF-8"?><en-export><note><title>Garden log</title><created>20230115T093000Z</created><tag>garden</tag>
<content><![CDATA[<en-note><div>Planted <b>basil</b> today.</div><div><en-todo checked="true"/>Water</div></en-note>]]></content></note></en-export>`;
  await dialog.getByLabel("Choose files to import").setInputFiles({ name: "Hobby.enex", mimeType: "application/xml", buffer: Buffer.from(enex) });
  await expect(dialog.getByTestId("import-summary")).toContainText("1 database");
  await dialog.getByRole("button", { name: "Done" }).click();
  await leaveSettings(page);
  await expect(page.getByRole("treeitem", { name: "Hobby" })).toBeVisible();
  const hits = await quickFind(page, "basil");
  await expect(hits.first()).toContainText("Garden log");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("page-content")).toContainText("Planted basil today.");
  await expect(page.getByTestId("page-content")).toContainText("Water");
});

test("OPML: Gliederung importieren und als OPML wieder exportieren (BSD-260)", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  const opml = '<?xml version="1.0"?><opml version="2.0"><head><title>Outline</title></head><body><outline text="Alpha"><outline text="Beta" _complete="true"/></outline></body></opml>';
  await dialog.getByLabel("Choose files to import").setInputFiles({ name: "outline.opml", mimeType: "text/x-opml", buffer: Buffer.from(opml) });
  await expect(dialog.getByTestId("import-summary")).toContainText("Imported 1 page");
  await dialog.getByRole("button", { name: "Done" }).click();
  await leaveSettings(page);
  await page.getByRole("treeitem", { name: "Outline" }).click();
  await expect(page.getByTestId("page-content")).toContainText("Beta");
  { await page.getByRole("button", { name: "Page menu" }).click(); await page.getByRole("menuitem", { name: "Export…" }).click(); }
  const exp = page.getByRole("dialog", { name: "Export page" });
  await exp.getByRole("radio", { name: /OPML/ }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), exp.getByRole("button", { name: "Export", exact: true }).click()]);
  expect(file.suggestedFilename()).toBe("Outline.opml");
  const xml = readFileSync((await file.path())!, "utf8");
  expect(xml).toContain('<outline text="Alpha">');
  expect(xml).toContain('<outline text="Beta" _complete="true"/>');
  // BSD-260 Teil 6: dieselbe Seite als Word-Dokument
  // Der Dialog bleibt nach dem Export offen
  const exp2 = page.getByRole("dialog", { name: "Export page" });
  if (!(await exp2.isVisible())) { await page.getByRole("button", { name: "Page menu" }).click(); await page.getByRole("menuitem", { name: "Export…" }).click(); }
  await exp2.getByRole("radio", { name: /Word/ }).click();
  const [doc] = await Promise.all([page.waitForEvent("download"), exp2.getByRole("button", { name: "Export", exact: true }).click()]);
  expect(doc.suggestedFilename()).toBe("Outline.docx");
  const bytes = readFileSync((await doc.path())!);
  expect(bytes.subarray(0, 2).toString()).toBe("PK");
  expect(bytes.includes(Buffer.from("word/document.xml"))).toBe(true);
});

test("Word-Dokument (.docx) importieren (BSD-260)", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  const docx = readFileSync(new URL("../../../fixtures/import/docx/pandoc-report.docx", import.meta.url));
  await dialog.getByLabel("Choose files to import").setInputFiles({ name: "report.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: docx });
  await expect(dialog.getByTestId("import-summary")).toHaveText("Imported 1 page, 1 attached file.");
  await dialog.getByRole("button", { name: "Done" }).click();
  await leaveSettings(page);
  await page.getByRole("treeitem", { name: "Quarterly report" }).click();
  const content = page.getByTestId("page-content");
  await expect(content.getByRole("heading", { name: "Summary" })).toBeVisible();
  await expect(content).toContainText("Nested bullet");
  await expect(content.locator("table")).toContainText("North");
  await expect(content.locator("img").first()).toBeVisible();
});

test("JSON Lines importieren: Liste von Objekten wird Datenbank (BSD-260 Teil 7)", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  const jsonl = '{"name":"Ada","age":36,"tags":["math","code"]}\n{"name":"Alan","age":41}\n';
  await dialog.getByLabel("Choose files to import").setInputFiles({ name: "people.jsonl", mimeType: "application/jsonl", buffer: Buffer.from(jsonl) });
  await expect(dialog.getByTestId("import-summary")).toContainText("Imported");
  await dialog.getByRole("button", { name: "Done" }).click();
  await leaveSettings(page);
  await page.getByRole("treeitem", { name: "people" }).click();
  await expect(page.getByText("Alan").first()).toBeVisible();
  await expect(page.getByText("math").first()).toBeVisible();
});

/** tar-Archiv (ustar, nur Dateien) – so schreibt Joplin seinen Export (.jex). */
function tar(files: { path: string; data: string }[]): Buffer {
  const out: Buffer[] = [];
  for (const f of files) {
    const data = Buffer.from(f.data, "utf8");
    const h = Buffer.alloc(512);
    h.write(f.path, 0, 100, "utf8");
    h.write("0000644\0", 100); h.write("0000000\0", 108); h.write("0000000\0", 116);
    h.write(data.length.toString(8).padStart(11, "0") + "\0", 124);
    h.write("00000000000\0", 136); h.write("        ", 148); h.write("0", 156); h.write("ustar\0" + "00", 257);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
    out.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  out.push(Buffer.alloc(1024));
  return Buffer.concat(out);
}

test("Import aus Joplin (.jex): Notizbuch wird Seite, Link zwischen Notizen wird Erwähnung (BSD-563)", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  await expect(dialog.getByTestId("import-sources")).toContainText("JEX (.jex)"); // BSD-567
  const id = (c: string) => c.repeat(32);
  const item = (title: string, body: string, meta: Record<string, string | number>) => `${title}\n\n${body}${body ? "\n\n" : ""}${Object.entries(meta).map(([k, v]) => `${k}: ${v}`).join("\n")}`;
  const jex = tar([
    { path: `${id("a")}.md`, data: item("Recipes", "", { id: id("a"), parent_id: "", type_: 2 }) },
    { path: `${id("b")}.md`, data: item("Pancakes", `Flour and eggs. See [syrup](:/${id("c")}).`, { id: id("b"), parent_id: id("a"), type_: 1 }) },
    { path: `${id("c")}.md`, data: item("Maple syrup", "Boil the sap.", { id: id("c"), parent_id: id("a"), type_: 1 }) },
  ]);
  await dialog.getByLabel("Choose files to import").setInputFiles({ name: "joplin.jex", mimeType: "application/octet-stream", buffer: jex });
  await expect(dialog.getByTestId("import-summary")).toHaveText("Imported 4 pages.");
  await dialog.getByRole("button", { name: "Done" }).click();
  await leaveSettings(page);
  await expect(page.getByRole("treeitem", { name: "joplin" })).toBeVisible();
  const hits = await quickFind(page, "Flour and eggs");
  await expect(hits.first()).toContainText("Pancakes");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Page title")).toHaveValue("Pancakes");
  await expect(page.getByTestId("page-content")).toContainText("syrup");
});

test("Import eines ChatGPT-Exports (ZIP): Unterhaltungen werden eine Datenbank (BSD-563)", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  const mapping = {
    r: { id: "r", parent: null, children: ["u"], message: null },
    u: { id: "u", parent: "r", children: ["a"], message: { author: { role: "user" }, content: { content_type: "text", parts: ["How do I prune tomatoes?"] }, recipient: "all" } },
    a: { id: "a", parent: "u", children: [], message: { author: { role: "assistant" }, content: { content_type: "text", parts: ["Pinch the **suckers** early."] }, recipient: "all" } },
  };
  const conversations = JSON.stringify([{ title: "Tomato pruning", create_time: 1700000000, update_time: 1700000100, mapping, current_node: "a" }]);
  const data = zip([{ path: "conversations.json", data: Buffer.from(conversations) }, { path: "chat.html", data: Buffer.from("<html><body></body></html>") }, { path: "user.json", data: Buffer.from("{}") }]);
  await dialog.getByLabel("Choose files to import").setInputFiles({ name: "chatgpt-export.zip", mimeType: "application/zip", buffer: data });
  await expect(dialog.getByTestId("import-summary")).toHaveText("Imported 1 page, 1 database, 1 row.");
  await dialog.getByRole("button", { name: "Done" }).click();
  const hits = await quickFind(page, "suckers");
  await expect(hits.first()).toContainText("Tomato pruning");
});

test("Export: Markdown mit Frontmatter und JSON (BSD-260)", async ({ page }) => {
  await page.getByRole("treeitem", { name: "Welcome to Based" }).click();
  { await page.getByRole("button", { name: "Page menu" }).click(); await page.getByRole("menuitem", { name: "Export…" }).click(); }
  const dialog = page.getByRole("dialog", { name: "Export page" });
  await dialog.getByRole("radio", { name: /Markdown/ }).click();
  await dialog.getByTestId("markdown-export-options").getByText("Properties as YAML front matter").click();
  const [md] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Export", exact: true }).click()]);
  const text = readFileSync((await md.path())!, "utf8");
  expect(text).toMatch(/^---\ntitle: Welcome to Based\n(icon: .+\n)?created: \d{4}-\d{2}-\d{2}T/);
  expect(text).toContain("---\n\n# Welcome to Based");
  await dialog.getByRole("radio", { name: /JSON/ }).click();
  await expect(dialog.getByTestId("markdown-export-options")).toHaveCount(0);
  const [json] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Export", exact: true }).click()]);
  expect(json.suggestedFilename()).toMatch(/^Welcome.to.Based\.json$/);
  const v = JSON.parse(readFileSync((await json.path())!, "utf8"));
  expect(v).toMatchObject({ format: "based.page", version: 1, title: "Welcome to Based" });
  expect(v.blocks.length).toBeGreaterThan(0);
});

test("Export: Seite als Markdown, Workspace als Based-Archiv", { tag: "@smoke" }, async ({ page }) => {
  await page.getByRole("treeitem", { name: "Welcome to Based" }).click();
  { await page.getByRole("button", { name: "Page menu" }).click(); await page.getByRole("menuitem", { name: "Export…" }).click(); }
  const dialog = page.getByRole("dialog", { name: "Export page" });
  await dialog.getByRole("radio", { name: /Markdown/ }).click();
  const [md] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Export", exact: true }).click()]);
  expect(md.suggestedFilename()).toMatch(/^Welcome.to.Based\.md$/); // WebKit ersetzt Leerzeichen
  const text = readFileSync((await md.path())!, "utf8");
  expect(text).toMatch(/^# Welcome to Based/);
  expect(text).toContain("press ⌘K");
  await dialog.getByRole("button", { name: "Done" }).click();

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Export workspace…" }).click();
  const ws = page.getByRole("dialog", { name: "Export workspace" });
  await ws.getByRole("radio", { name: /Based archive/ }).click();
  const [archive] = await Promise.all([page.waitForEvent("download"), ws.getByRole("button", { name: "Export", exact: true }).click()]);
  expect(archive.suggestedFilename()).toMatch(/\.based\.zip$/);
  const bytes = readFileSync((await archive.path())!);
  expect(bytes.subarray(0, 2).toString()).toBe("PK");
  expect(bytes.includes(Buffer.from("workspace.jsonl"))).toBe(true);
});

// BSD-423 (Mac-Test 14.11.): Archiv exportieren, alles löschen und den Papierkorb leeren, Archiv importieren → alles
// wieder da (vorher: Last-Writer-Wins gegen die neueren Löschungen, der Import zeigte nichts an). Auch nach Neuladen.
test("BSD-423: Based-Archiv nach „alles löschen, Papierkorb leeren“ importieren bringt alles zurück", async ({ page }) => {
  test.setTimeout(90_000);
  type Client = { command(c: unknown): Promise<unknown>; library(): Promise<{ id: string; title: string; parentID?: string; kind: string }[]> };
  const cmd = (c: unknown) => page.evaluate((x) => (globalThis as unknown as { __based: { client: Client } }).__based.client.command(x), c);
  const topLevel = () => page.evaluate(async () => (await (globalThis as unknown as { __based: { client: Client } }).__based.client.library()).filter((i) => i.parentID === undefined));
  const parent = await cmd({ op: "createPage", title: "Archive parent" }) as string;
  await cmd({ op: "createPage", title: "Archive child", parent });
  await cmd({ op: "createDatabase", rows: 3, title: "Archive tasks" });
  await expect(page.getByRole("treeitem", { name: "Archive parent" })).toBeVisible();
  const before = (await topLevel()).map((i) => i.title).sort();
  expect(before).toEqual(expect.arrayContaining(["Archive parent", "Archive tasks"]));

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Export workspace…" }).click();
  const ws = page.getByRole("dialog", { name: "Export workspace" });
  await ws.getByRole("radio", { name: /Based archive/ }).click();
  const [archive] = await Promise.all([page.waitForEvent("download"), ws.getByRole("button", { name: "Export", exact: true }).click()]);
  const bytes = readFileSync((await archive.path())!);
  await ws.getByRole("button", { name: "Done" }).click();

  await cmd({ op: "trash", ids: (await topLevel()).map((i) => i.id) });
  await cmd({ op: "emptyTrash" });
  await expect.poll(async () => (await topLevel()).length).toBe(0);
  await expect(page.getByRole("treeitem", { name: "Archive parent" })).toHaveCount(0);

  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  await dialog.getByLabel("Choose files to import").setInputFiles({ name: "Workspace 2026-11-14.based.zip", mimeType: "application/zip", buffer: bytes });
  await expect(dialog.getByTestId("import-summary")).toContainText(/came back from Trash or deletion/, { timeout: 30_000 });
  await dialog.getByRole("button", { name: "Done" }).click();
  await leaveSettings(page);
  await expect(page.getByRole("treeitem", { name: "Archive parent" })).toBeVisible();
  await expect(page.getByRole("treeitem", { name: "Archive tasks" })).toBeVisible();
  expect((await topLevel()).map((i) => i.title).sort()).toEqual(before);

  // Neuladen nur, wo der Workspace dauerhaft liegt (WebKit hat OPFS nur in einem dauerhaften Profil, siehe tabs.spec)
  if (await page.getByTestId("sync-status").getAttribute("data-state") !== "local") return;
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByRole("treeitem", { name: "Archive parent" })).toBeVisible();
  expect((await topLevel()).map((i) => i.title).sort()).toEqual(before);
  await page.getByRole("treeitem", { name: "Archive parent" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Archive parent");
});
