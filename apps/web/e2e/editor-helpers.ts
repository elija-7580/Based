// BSD-407 Teil 3: gemeinsame Griffe für den Block-Editor (ADR 0016), der jetzt Standard ist. Ein Editor ist
// `getByTestId("block-editor")`, jeder Block `.bx2-block[data-block-id][data-type]`, jedes Textfeld
// `[data-editable-id]` (ein eigenes contenteditable pro Block).
import { expect, type Locator, type Page } from "@playwright/test";

type Scope = Page | Locator;

/** Der (erste) Block-Editor in `scope` – Seite oder z. B. Side Peek. */
export const blockEditor = (scope: Scope): Locator => scope.getByTestId("block-editor").first();
/** Textfelder der Blöcke in Dokumentreihenfolge. */
export const editorFields = (scope: Scope): Locator => blockEditor(scope).locator("[data-editable-id]");
/** Block nach ID. */
export const editorBlock = (scope: Scope, id: string): Locator => blockEditor(scope).locator(`.bx2-block[data-block-id="${id}"]`);
/** Blöcke eines Typs (Record-Typ, z. B. `bulletedList`, `databaseInline`, `image`). */
export const editorBlocksOfType = (scope: Scope, type: string): Locator => blockEditor(scope).locator(`.bx2-block[data-type="${type}"]`);

/** Editor sichtbar und bearbeitbar (er hat die Fläche unter dem letzten Block). */
export async function expectEditable(scope: Scope): Promise<void> {
  await expect(blockEditor(scope)).toBeVisible();
  await expect(blockEditor(scope).getByTestId("block-editor-tail")).toHaveCount(1);
}

/**
 * Schreibmarke ans Ende der Seite: Klick unter den letzten Block (wie in Notion). Ist der letzte Block leerer Text,
 * landet sie dort, sonst entsteht ein neuer leerer Absatz. Danach tippt `page.keyboard` in dieses Feld.
 */
export async function focusEditorEnd(scope: Scope): Promise<void> {
  // Oben in die Fläche klicken: ihre Höhe wächst auf langen Seiten (BSD-344), die Oberkante bleibt am letzten Block.
  await blockEditor(scope).getByTestId("block-editor-tail").click({ position: { x: 40, y: 12 } });
  await expect(blockEditor(scope).locator("[data-editable-id]:focus")).toHaveCount(1);
}

/** Einzeilige Felder: Auf dem Mac scrollen Home/End. Vor dem Tippen die tatsächliche Schreibmarke prüfen (#665). */
export async function moveCaretToEdge(field: Locator, edge: "start" | "end"): Promise<void> {
  const start = edge === "start";
  const mac = process.platform === "darwin";
  await field.page().keyboard.press(start ? (mac ? "Meta+ArrowLeft" : "Home") : (mac ? "Meta+ArrowRight" : "End"));
  await expect.poll(() => field.evaluate((el, atStart) => {
    const sel = el.ownerDocument.getSelection();
    if (!sel?.isCollapsed || !sel.focusNode || !el.contains(sel.focusNode)) return null;
    const range = el.ownerDocument.createRange();
    range.selectNodeContents(el);
    if (atStart) range.setEnd(sel.focusNode, sel.focusOffset);
    else range.setStart(sel.focusNode, sel.focusOffset);
    return range.toString();
  }, start), { message: `Text zwischen Schreibmarke und Feldrand (${edge})` }).toBe("");
}

/** Text in die Seite einfügen wie ⌘V (Klartext, Markdown wird zu Blöcken) – ins fokussierte Feld. */
export async function pasteText(page: Page, text: string): Promise<void> {
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", t);
    document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
}

/** Leere Zeilen in die Datenbank der offenen Seite schreiben (11.12.2026: neue Datenbanken starten leer).
 *  Nimmt die zuletzt angelegte Datenbank der Seite (inline oder die Seite selbst). */
export async function seedRows(page: Page, n = 3): Promise<void> {
  await page.evaluate(async (count) => {
    interface Tx { put(r: unknown): void }
    interface Store { blocks: Map<string, { id: string; type: string; props?: { databaseID?: string } }>; transact(n: string, f: (tx: Tx) => void): void }
    const b = (globalThis as unknown as { __based: { client: { openPage(id: string): Promise<{ store: Store }> } } }).__based;
    const pageID = location.hash.replace(/^#page-/, "").split(/[?&@]/)[0]!;
    const { store } = await b.client.openPage(pageID);
    const find = () => [...store.blocks.values()].filter((x) => (x.type === "databaseInline" || x.type === "databasePage") && x.props?.databaseID);
    let dbs = find();
    for (let i = 0; i < 50 && dbs.length === 0; i++) { await new Promise((r) => setTimeout(r, 100)); dbs = find(); }
    const dbID = dbs[dbs.length - 1]!.props!.databaseID!;
    const now = (Date.now() - 978_307_200_000) / 1000;
    store.transact("Seed", (tx) => {
      for (let i = 0; i < count; i++) tx.put({ kind: "block", data: { id: crypto.randomUUID(), type: "page", parent: "d:" + dbID, sk: "a" + String(i).padStart(4, "0"), createdAt: now, updatedAt: now } });
    });
  }, n);
}
