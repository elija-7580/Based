// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Knopf des Blatts von iOS drückt genau den Knopf im Web, den er meint (Funde von Astra Pro, 26.12.2026). Die
// Dialoge hier sind nachgestellt: Es geht um die Regeln in mobile/NativePanel.tsx, nicht um einen bestimmten Bereich.
import { expect, test, type Page } from "@playwright/test";
import { act, ask, openShell, part, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });
test.beforeEach(({ page }) => openShell(page));

interface Item { id: string; kind: string; label: string }
interface Form { title: string; save?: { label: string; id: string }; sections: { items: Item[] }[] }
const sheet = async (page: Page) => (await part(page, "form")) as unknown as Form | null | undefined;
const titled = (page: Page, title: string) => expect.poll(async () => (await sheet(page))?.title).toBe(title);
const gone = (page: Page) => expect.poll(() => part(page, "form")).toBeNull();
/** Was gedrückt wurde, in der Reihenfolge. */
const did = (page: Page) => page.evaluate(() => (window as unknown as { did: string[] }).did);
/** Ein Dialog mit diesen Knöpfen; `*` davor: hervorgehoben. Jeder schließt ihn. */
const open = (page: Page, title: string, buttons: string[], first = false) => page.evaluate(([title, buttons, first]) => {
  const w = window as unknown as { did: string[] }, box = document.createElement("dialog");
  w.did ??= [];
  box.setAttribute("aria-label", title);
  box.append(Object.assign(document.createElement("h2"), { textContent: title }), Object.assign(document.createElement("input"), { placeholder: "Name" }));
  for (const name of buttons) {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: name.replace("*", "") });
    if (name.startsWith("*")) b.dataset["variant"] = "primary";
    b.onclick = () => { w.did.push(title + ": " + b.textContent); box.close(); };
    box.append(b);
  }
  if (first) document.body.prepend(box); else document.body.append(box);
  box.showModal();
}, [title, buttons, first] as const);

test("„Cancel“ bricht ab, auch wenn „Done“ daneben speichert", async ({ page }) => {
  await open(page, "Edit fields", ["Cancel", "*Done"]);
  await titled(page, "Edit fields");
  await act(page, "form", "close");
  await gone(page);
  expect(await did(page)).toEqual(["Edit fields: Cancel"]);
  // Ohne „Cancel“ schließt Escape, der hervorgehobene Knopf bleibt unberührt.
  await open(page, "Rename", ["*Done"]);
  await titled(page, "Rename");
  await act(page, "form", "close");
  await gone(page);
  // Eine Ansicht ohne Speichern endet mit „Done“.
  await open(page, "Details", ["Cancel sync", "Done"]);
  await titled(page, "Details");
  await act(page, "form", "close");
  await gone(page);
  expect(await did(page)).toEqual(["Edit fields: Cancel", "Details: Done"]);
});

test("„Save“ gilt nur für den Knopf, der oben stand", async ({ page }) => {
  await open(page, "Send invite", ["Cancel", "*Review"]);
  await titled(page, "Send invite");
  const id = (await sheet(page))!.save!.id;
  // Zwischen Zeichnen und Tipp steht dort ein anderer Knopf.
  await page.evaluate((id) => {
    const old = document.querySelector<HTMLElement>("dialog [data-variant=primary]")!, next = old.cloneNode(true) as HTMLElement;
    next.textContent = "Send";
    next.onclick = () => { (window as unknown as { did: string[] }).did.push("sent"); };
    old.replaceWith(next);
    void (window as unknown as Shell).basedScreens!.act("form", "save", id);
  }, id);
  await expect.poll(async () => (await sheet(page))?.save?.label).toBe("Send");
  expect(await did(page)).toEqual([]);
  await act(page, "form", "save", (await sheet(page))!.save!.id);
  expect(await did(page)).toEqual(["sent"]);
});

test("Fragt der Dialog bei Escape selbst nach, bleibt er offen", async ({ page }) => {
  await open(page, "New rule", ["*Create"]);
  await titled(page, "New rule");
  await page.evaluate(() => { const box = document.querySelector("dialog")!; box.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); (window as unknown as { did: string[] }).did.push("asked"); } }); });
  await act(page, "form", "close");
  await expect.poll(() => did(page)).toEqual(["asked"]);
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  await titled(page, "New rule");
});

test("Oben liegt der zuletzt geöffnete Dialog, wo immer er im Dokument steht", async ({ page }) => {
  await open(page, "First", ["Cancel"]);
  await titled(page, "First");
  await open(page, "Second", ["Cancel"], true);
  await titled(page, "Second");
  await act(page, "form", "close");
  await titled(page, "First");
  await act(page, "form", "close");
  await gone(page);
  expect(await did(page)).toEqual(["Second: Cancel", "First: Cancel"]);
});

test("Kommentare: Ist der Wortlaut gelöscht, sagt es das Blatt", async ({ page }) => {
  await page.evaluate(async () => {
    const { client } = (window as unknown as { __based: { client: { command(c: unknown): Promise<string>; agents(c: unknown): Promise<unknown>; openPage(id: string): Promise<{ store: { transact(n: string, f: (tx: { put(r: unknown): void }) => void): void } }> } } }).__based;
    const id = await client.command({ op: "createPage", title: "Lease" }), { store } = await client.openPage(id), block = id + "-t";
    store.transact("Seed", (tx) => tx.put({ kind: "block", data: { id: block, type: "text", parent: "b:" + id, sk: "a", text: "We move out in March.", createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "seed" } } }));
    await client.agents({ op: "pageDiscussion", pageID: id, message: { body: "April is safer", anchor: { blockID: block, quote: "in March", start: 12 } } });
    await client.agents({ op: "pageDiscussion", pageID: id, message: { body: "Who is we?", anchor: { blockID: block, quote: "in the old flat", start: 3 } } });
    location.hash = "page-" + id;
  });
  await expect.poll(async () => (await part(page, "page"))?.title).toBe("Lease");
  // Erst mit der Zahl: Solange sie lädt, steht dort ein anderer Knopf, und ein Druck auf dessen Kennung geht ins Leere.
  const comments = () => page.evaluate(() => (window as unknown as Shell).bars!.actions.find((a) => a.label === "Page comments, 2")?.id);
  await expect.poll(comments).toBeTruthy();
  await page.evaluate((id) => { (window as unknown as Shell).basedBars!["press"]!(id!); }, await comments());
  await expect.poll(async () => JSON.stringify(await sheet(page))).toContain("April is safer");
  const all = JSON.stringify(await sheet(page));
  expect(all).toContain("Who is we?");
  expect(all.split("No longer in the text")).toHaveLength(2);
});

test("Verbindungen: Vor der Anmeldung steht da, was gelesen und geschrieben wird", async ({ page }) => {
  await page.evaluate(() => { location.hash = "connections"; });
  type Row = Item & { row?: { detail?: string; actions?: { id: string; label: string }[] } };
  const row = async () => ((await part(page, "panel")) as unknown as { sections: { items: Row[] }[] } | null)?.sections.flatMap((s) => s.items).find((x) => x.label === "Google Contacts");
  await expect.poll(async () => (await row())?.row?.detail).toBe("Sync your contacts with People in both directions.");
  const at = (await row())!;
  await ask(page, "panel", "action", at.id, at.row!.actions![0]!.id);
  await expect.poll(async () => JSON.stringify(await part(page, "form")) + JSON.stringify(await part(page, "panel"))).toMatch(/Read and write.*Sign in with Google/);
});

const flat = async (page: Page, name: string) => ((await part(page, name)) as unknown as Form | null)?.sections.flatMap((s) => s.items) ?? [];
const found = async (page: Page, name: string, label: string) => { await expect.poll(async () => (await flat(page, name)).some((x) => x.label === label), { message: label }).toBe(true); return (await flat(page, name)).find((x) => x.label === label)!; };

test("Ändert sich nur, was ein Feld verlangt, weiß es das Blatt", async ({ page }) => {
  await open(page, "New key", ["Cancel", "*Save"]);
  await titled(page, "New key");
  await page.evaluate(() => { document.querySelector("dialog[open] input")!.setAttribute("placeholder", "Paste the key"); });
  await expect.poll(async () => JSON.stringify(await sheet(page))).toContain("Paste the key");
});

test("Leerer Dialog mit zwei Wegen und Filter: alle drei stehen im Blatt; nur Reiter reichen auch", async ({ page }) => {
  await page.evaluate(() => {
    const w = window as unknown as { did: string[] }, box = document.createElement("dialog");
    w.did = [];
    box.setAttribute("aria-label", "Files");
    box.innerHTML = '<div class="panel-tools"><button type="button" role="switch" aria-checked="false">Only mine</button></div><div class="based-empty"><strong class="astryx-empty-state-title">No files</strong><button type="button">Upload</button><button type="button">Browse</button></div>';
    for (const b of box.querySelectorAll("button")) b.onclick = () => { w.did.push(b.textContent!); };
    document.body.append(box);
    box.showModal();
  });
  await titled(page, "Files");
  for (const label of ["Upload", "Browse"]) await act(page, "form", "press", (await found(page, "form", label)).id);
  await act(page, "form", "set", (await found(page, "form", "Only mine")).id, true);
  expect(await did(page)).toEqual(["Upload", "Browse", "Only mine"]);
  // Bis der andere Reiter geladen ist, gibt es nichts als die Reiter und einen Satz. Das Blatt bleibt.
  await page.evaluate(() => { document.querySelector("dialog[open]")!.innerHTML = '<div role="tablist"><button role="tab" aria-selected="true">All</button><button role="tab" aria-selected="false">Mine</button></div>'; });
  await expect.poll(async () => ((await sheet(page)) as unknown as { tabs?: { choices: unknown[] } } | null)?.tabs?.choices.length).toBe(2);
  await page.evaluate(() => { document.querySelector("dialog[open]")!.innerHTML = '<p class="t-desc">Loading…</p>'; });
  await expect.poll(async () => JSON.stringify(await sheet(page))).toContain("Loading…");
});
