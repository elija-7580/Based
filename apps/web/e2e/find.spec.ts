import { installMailFake } from "./mail-fake.js";
import { expect, test, type Page } from "@playwright/test";
import { blockEditor, expectEditable, focusEditorEnd } from "./editor-helpers.js";

// BSD-206: Suchen in der Seite (⌘F), Wortzahl im •••-Menü, Filter in Quick Find. BSD-244: Zurück/Vor per Maustaste,
// Tastatur und Wischen.

const based = (page: Page, fn: string) => page.evaluate(`(async () => { const b = globalThis.__based; ${fn} })()`);

async function ready(page: Page) {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

async function newPageWith(page: Page, lines: string[]) {
  await page.keyboard.press("ControlOrMeta+Alt+n");
  const editor = blockEditor(page);
  await expectEditable(page);
  await focusEditorEnd(page);
  for (const l of lines) {
    await page.keyboard.type(l);
    await page.keyboard.press("Enter");
  }
  return editor;
}

test("⌘F: Fundstellen zählen, Enter/⇧Enter/⌘G wandern, Tippen im Editor zählt nach, Esc schließt", { tag: "@smoke" }, async ({ page }) => {
  await ready(page);
  const editor = await newPageWith(page, ["Café notes for the café team", "Nothing here", "A third CAFE line"]);
  await page.keyboard.press("ControlOrMeta+f");
  const bar = page.getByTestId("find-bar");
  await expect(bar).toBeVisible();
  await expect(bar.getByRole("textbox")).toBeFocused();
  await page.keyboard.type("cafe");
  await expect(bar.getByRole("textbox")).toHaveValue("cafe");
  const count = page.getByTestId("find-count");
  await expect(count).toHaveText("1 of 3");
  expect(await page.evaluate(() => (CSS as unknown as { highlights?: Map<string, unknown> }).highlights?.has("based-find") ?? true)).toBe(true);
  await page.keyboard.press("Enter");
  await expect(count).toHaveText("2 of 3");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.press("Shift+Enter");
  await expect(count).toHaveText("3 of 3");
  await page.keyboard.press("ControlOrMeta+g");
  await expect(count).toHaveText("1 of 3");
  // Der Editor-Text bleibt unberührt (keine Markierung im Dokument).
  await expect(editor.locator("mark")).toHaveCount(0);

  await focusEditorEnd(page);
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("one more cafe");
  await expect(count).toHaveText(/of 4$/);

  await page.keyboard.press("ControlOrMeta+f");
  await expect(bar.getByRole("textbox")).toBeFocused();
  await page.keyboard.type("zzz");
  await expect(count).toHaveText("No results");
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
  expect(await page.evaluate(() => (CSS as unknown as { highlights?: Map<string, unknown> }).highlights?.has("based-find") ?? false)).toBe(false);
});

test("•••-Menü: Find in page und Wortzahl", async ({ page }) => {
  await ready(page);
  await newPageWith(page, ["one two three", "four five"]);
  await page.getByRole("button", { name: "Page menu" }).click();
  await expect(page.getByTestId("page-menu-words")).toHaveText("5 words · 22 characters");
  await page.getByRole("menuitem", { name: /Find in page/ }).click();
  await expect(page.getByTestId("find-bar").getByRole("textbox")).toBeFocused();
});

test("Quick Find: Title only, In this page und Sortierung filtern die Treffer", { tag: "@smoke" }, async ({ page }) => {
  await ready(page);
  await newPageWith(page, ["the zebra lives in this text"]);
  await page.getByLabel("Page title").fill("Animals");
  await based(page, `await b.client.command({ op: "seed", count: 3, prefix: "Zebra" });`);

  await page.keyboard.press("ControlOrMeta+k");
  const qf = page.getByRole("dialog", { name: "Quick Find" });
  await qf.getByRole("combobox", { name: "Search pages" }).fill("zebra");
  const options = qf.getByRole("listbox", { name: "Results" }).getByRole("option");
  await expect(options).toHaveCount(4);

  await qf.getByRole("button", { name: "Title only" }).click();
  await expect(options).toHaveCount(3);
  await expect(options.filter({ hasText: "Animals" })).toHaveCount(0);
  await qf.getByRole("button", { name: "Title only" }).click();

  await qf.getByRole("button", { name: "In this page" }).click();
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText("Animals");
  await qf.getByRole("button", { name: "In this page" }).click();

  await qf.getByLabel("Sort").selectOption("createdOldest");
  await expect(options.first()).toContainText("Animals");
  await qf.getByLabel("Edited").selectOption("today");
  await expect(options).toHaveCount(4);
});

test("Quick Find: Tippfehler finden, markieren und heißen „Closest matches“; kein Treffer sagt, was hilft", async ({ page }) => {
  await ready(page);
  await newPageWith(page, ["Die Umsatzprognose wird nach oben korrigiert"]);
  await page.getByLabel("Page title").fill("Quartalsabschluss");
  await page.keyboard.press("ControlOrMeta+k");
  const qf = page.getByRole("dialog", { name: "Quick Find" });
  const input = qf.getByRole("combobox", { name: "Search pages" });
  const options = qf.getByRole("listbox", { name: "Results" }).getByRole("option");
  await input.fill("Umsatzprognsoe");
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText("Quartalsabschluss");
  await expect(qf.getByTestId("qf-head")).toHaveText("Closest matches");
  await expect(options.first().locator("mark")).toHaveText("Umsatzprognose");
  await input.fill("Quartalsabschluss");
  await expect(qf.getByTestId("qf-head")).toHaveCount(0); // genaue Treffer brauchen keine Überschrift
  await expect(options.first().locator("strong mark")).toHaveText("Quartalsabschluss");
  await input.fill("xqzvwy");
  await expect(qf.getByTestId("qf-none")).toContainText("No results for “xqzvwy”");
  await expect(qf.getByTestId("qf-none").getByRole("button", { name: "Clear search" })).toBeVisible();
  // Mit Filter: der Leerzustand nennt den Filter und räumt ihn auf Wunsch weg
  await input.fill("Umsatzprognose");
  await qf.getByRole("button", { name: "Title only" }).click();
  await expect(qf.getByTestId("qf-none")).toContainText("filters");
  await qf.getByRole("button", { name: "Clear filters" }).click();
  await expect(options).toHaveCount(1);
  await expect(input).toBeFocused();
});

// Review 20.11. (Beta-Weg 6): Enter gleich nach dem Tippen öffnete die zuletzt besuchte Seite statt des Treffers, weil
// die Suche im Worker noch lief. Die Suche wird hier künstlich verzögert, damit der Fall jedes Mal eintritt.
test("Quick Find: Enter gleich nach dem Tippen öffnet den Treffer, nicht die zuletzt besuchte Seite", async ({ page }) => {
  await ready(page);
  for (const t of ["Kestrel plans", "Osprey notes"]) {
    await page.keyboard.press("ControlOrMeta+Alt+n");
    await expect(page.getByLabel("Page title")).toHaveValue("");
    await page.getByLabel("Page title").fill(t);
    await expect(page.getByRole("treeitem", { name: t })).toBeVisible();
  }
  await expect(page.getByLabel("Page title")).toHaveValue("Osprey notes");
  const qf = page.getByRole("dialog", { name: "Quick Find" });
  const input = qf.getByRole("combobox", { name: "Search pages" });
  // Erst wenn der Index die neue Seite kennt (sonst gibt es nichts zu öffnen)
  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("kestrel");
  await expect(qf.getByRole("listbox", { name: "Results" }).getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(qf).toHaveCount(0);
  await based(page, `const c = b.client, s = c.search.bind(c); c.search = (...a) => new Promise((ok) => setTimeout(ok, 600)).then(() => s(...a));`);
  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("kestrel");
  await page.keyboard.press("Enter");
  await expect(qf).toHaveCount(0);
  await expect(page.getByLabel("Page title")).toHaveValue("Kestrel plans");
});

// BSD-643: Endet die Suche mit einem Fehler, blieb ein wartendes Enter für immer stehen (Enter tat nichts mehr, bis man
// die Eingabe änderte). Jetzt zeigt Quick Find zu dieser Eingabe keine Treffer, und Enter geht danach wieder.
test("Quick Find: scheitert die Suche, hängt Enter nicht", async ({ page }) => {
  await ready(page);
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await page.getByLabel("Page title").fill("Kestrel plans");
  await expect(page.getByRole("treeitem", { name: "Kestrel plans" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await expect(page.getByLabel("Page title")).toHaveValue("");
  const qf = page.getByRole("dialog", { name: "Quick Find" });
  const input = qf.getByRole("combobox", { name: "Search pages" });
  const results = qf.getByRole("listbox", { name: "Results" }).getByRole("option");
  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("kestrel");
  await expect(results).toHaveCount(1);
  await page.keyboard.press("Escape");
  // BSD-644: Esc schließt Quick Find immer (vorher nahm sich der eben angelegte Titel spät den Fokus, Esc ging dorthin)
  await expect(qf).toHaveCount(0);
  // Die nächste Suche wirft (nach kurzer Zeit, damit Enter wartet); danach wieder die echte Suche
  await based(page, `const c = b.client, s = c.search.bind(c); let fail = true; c.search = (...a) => fail ? new Promise((ok) => setTimeout(ok, 300)).then(() => { fail = false; throw new Error("worker gone"); }) : s(...a);`);
  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("kestrel");
  await page.keyboard.press("Enter");
  // Codex H10: eine gescheiterte Suche sagt das ehrlich (mit Retry) statt „No results“; Enter hängt trotzdem nicht
  await expect(qf.getByRole("status").filter({ hasText: "Couldn’t load all search results" })).toBeVisible();
  await expect(qf.getByText(/No results for/)).toHaveCount(0);
  await expect(qf).toBeVisible();
  await input.fill("kestrel p");
  await expect(results).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(qf).toHaveCount(0);
  await expect(page.getByLabel("Page title")).toHaveValue("Kestrel plans");
});

test("Quick Find: hilft auch der neue Versuch nicht, steht der Rat zum Neuladen da, ohne Knopf dafür, und „Retry“ bleibt ganz lesbar", async ({ page }) => {
  await ready(page);
  await based(page, `b.client.search = () => Promise.reject(new Error("Part of Based couldn't load."));`);
  await page.keyboard.press("ControlOrMeta+k");
  const qf = page.getByRole("dialog", { name: "Quick Find" });
  await qf.getByRole("combobox", { name: "Search pages" }).fill("kestrel");
  const status = qf.getByRole("status").filter({ hasText: "Couldn’t load all search results" });
  await status.getByRole("button", { name: "Retry" }).click();
  await expect(status).toContainText("Save any open work, then reload Based.");
  await expect(qf.getByRole("button", { name: "Reload" })).toHaveCount(0);
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 820 });
    const cut = await status.getByRole("button", { name: "Retry" }).evaluate((b) => [b, ...b.querySelectorAll("*")].some((e) => e.clientWidth > 1 && e.scrollWidth > e.clientWidth));
    expect(cut, `Retry bei ${width}`).toBe(false);
  }
});

test("Quick Find: die Auswahl bleibt beim Blättern mit den Pfeiltasten sichtbar", async ({ page }) => {
  await ready(page);
  await page.setViewportSize({ width: 900, height: 600 });
  await based(page, `await b.client.command({ op: "seed", count: 30, prefix: "Zebra" });`);
  await page.keyboard.press("ControlOrMeta+k");
  const qf = page.getByRole("dialog", { name: "Quick Find" });
  await qf.getByRole("combobox", { name: "Search pages" }).fill("zebra");
  const list = qf.getByRole("listbox", { name: "Results" });
  await expect(list.getByRole("option")).toHaveCount(30);
  const visible = () => list.evaluate((ul) => {
    const sel = ul.querySelector("[aria-selected='true']")!.getBoundingClientRect(), box = ul.getBoundingClientRect();
    return sel.top >= box.top - 1 && sel.bottom <= box.bottom + 1;
  });
  for (let i = 0; i < 17; i++) await page.keyboard.press("ArrowDown");
  await expect(list.getByRole("option").nth(17)).toHaveAttribute("aria-selected", "true");
  expect(await visible()).toBe(true);
  await page.keyboard.press("PageDown");
  await expect(list.getByRole("option").nth(25)).toHaveAttribute("aria-selected", "true");
  expect(await visible()).toBe(true);
  for (let i = 0; i < 4; i++) await page.keyboard.press("PageUp");
  await expect(list.getByRole("option").nth(0)).toHaveAttribute("aria-selected", "true");
  expect(await visible()).toBe(true);
});

test("Quick Find: bei vielen Treffern rollt nur die Trefferliste, nie der Dialog mit Suchfeld und Filtern", async ({ page }) => {
  await ready(page);
  await based(page, `await b.client.command({ op: "seed", count: 30, prefix: "Zebra" });`);
  await page.keyboard.press("ControlOrMeta+k");
  const qf = page.getByRole("dialog", { name: "Quick Find" });
  await qf.getByRole("combobox", { name: "Search pages" }).fill("zebra");
  const list = qf.getByRole("listbox", { name: "Results" });
  await expect(list.getByRole("option")).toHaveCount(30);
  // Ragt etwas aus der Liste in den Dialog, lässt er sich per Programm rollen: Suchfeld weg, offene Auswahlliste zu.
  const rolled = (box: Element) => { box.scrollTop = 200; return box.scrollTop; };
  expect(await list.evaluate(rolled)).toBe(200);
  expect(await page.locator(".quick-find").evaluate(rolled)).toBe(0);
});

test("Zurück/Vor: Maustasten 4/5, Tastatur außerhalb von Text, Wischen mit Hinweis", async ({ page }) => {
  await ready(page);
  await based(page, `b.history.navigate({ name: "library" }); b.history.navigate({ name: "trash" });`);
  const at = () => page.evaluate(() => location.hash);
  await expect.poll(at).toBe("#trash");
  const button = (b: number) => page.evaluate((b) => {
    window.dispatchEvent(new MouseEvent("mousedown", { button: b, cancelable: true }));
    window.dispatchEvent(new MouseEvent("mouseup", { button: b, cancelable: true }));
  }, b);
  await button(3);
  await expect.poll(at).toBe("#library");
  await button(4);
  await expect.poll(at).toBe("#trash");

  // Tastatur: ⌘← auf Apple, Alt+← sonst (WebKit-Testprofil meldet Mac).
  const mac = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform));
  await page.locator(".panel").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press(mac ? "Meta+ArrowLeft" : "Alt+ArrowLeft");
  await expect.poll(at).toBe("#library");
  await page.keyboard.press(mac ? "Meta+ArrowRight" : "Alt+ArrowRight");
  await expect.poll(at).toBe("#trash");

  // Wischen: zwei Finger nach rechts = zurück; halber Weg zeigt nur den Hinweis.
  const wheel = (dx: number, n: number) => page.evaluate(async ({ dx, n }) => {
    for (let i = 0; i < n; i++) {
      document.querySelector(".panel")!.dispatchEvent(new WheelEvent("wheel", { deltaX: dx, deltaY: 0, bubbles: true }));
      await new Promise((r) => setTimeout(r, 8));
    }
  }, { dx, n });
  await wheel(-20, 6);
  await expect(page.locator(".swipe-hint")).toHaveAttribute("data-side", "back");
  await expect.poll(at).toBe("#trash");
  await page.waitForTimeout(400);
  await expect(page.locator(".swipe-hint")).toHaveAttribute("data-side", "");
  await wheel(-20, 14);
  await expect.poll(at).toBe("#library");
});

// Checkliste: das Suchfenster in drei Größen, hell und dunkel – Treffer, Tippfehler, kein Treffer, offenes Menü.
for (const theme of ["light", "dark"] as const) {
  for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
    test(`Quick Find ${w}×${h} ${theme}: passt ins Fenster, nichts läuft heraus`, async ({ page, browserName }) => {
      await page.setViewportSize({ width: w, height: h });
      await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await page.goto("/");
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await based(page, `await b.client.command({ op: "seed", count: 30, prefix: "Budget meeting notes" });
        await b.client.command({ op: "createPage", title: "Besprechungsnotiz Quartalsabschluss mit einem wirklich sehr langen Titel, der nicht in eine Zeile passt und umbrechen muss, ohne das Fenster zu sprengen" });`);
      await page.keyboard.press("ControlOrMeta+k");
      const qf = page.getByRole("dialog", { name: "Quick Find" });
      const input = qf.getByRole("combobox", { name: "Search pages" });
      const shots = process.env.BASED_SCREENSHOTS && browserName === "chromium";
      const shot = async (name: string) => { if (shots) await page.screenshot({ path: `test-results/screens/web-quick-find-${name}-${theme}-${w}x${h}.png` }); };
      const inside = async () => {
        const box = (await qf.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(w);
        expect(box.y + box.height).toBeLessThanOrEqual(h);
        // kein Eintrag und kein Text ragt rechts aus dem Fenster der Suche
        expect(await qf.evaluate((el) => {
          const right = el.getBoundingClientRect().right;
          return [...el.querySelectorAll("li, li strong, li .t-desc, .qf-filters > *, .qf-foot > *")].every((e) => e.getBoundingClientRect().right <= right + 1);
        })).toBe(true);
      };
      await input.fill("budget");
      await expect(qf.getByRole("listbox", { name: "Results" }).getByRole("option")).toHaveCount(31); // 30 Seiten und die Einstellung „Budget“
      await inside();
      await shot("hits");
      await input.fill("Quartalsabschlus mti");
      await expect(qf.getByTestId("qf-head")).toHaveText("Closest matches");
      await inside();
      await shot("typo");
      await input.fill("xqzvwy");
      await expect(qf.getByTestId("qf-none")).toBeVisible();
      await inside();
      await qf.locator("select[aria-label=Sort]").click();
      await expect(page.getByRole("listbox", { name: "Sort" })).toBeVisible();
      await shot("none-menu");
    });
  }
}

// Elija 22.11.2026 (Vergleich App ↔ Website, Runde 2): das leere Suchfeld zeigt keine Filterzeile – sie erscheint mit
// dem ersten Zeichen und bleibt, solange ein Filter gesetzt ist. Fotos mit BASED_SCREENSHOTS=1 (Chromium):
// test-results/screens/web-find-empty-<theme>-<breite>.png.
for (const theme of ["light", "dark"] as const) {
  test(`Quick Find: Filterzeile erst beim Tippen (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.goto("/");
    await ready(page);
    await page.keyboard.press("ControlOrMeta+k");
    const qf = page.getByRole("dialog", { name: "Quick Find" });
    const input = qf.getByRole("combobox", { name: "Search pages" });
    const filterRow = qf.getByRole("group", { name: "Filters" });
    await expect(input).toBeFocused();
    for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
      await page.setViewportSize(size);
      await expect(filterRow).toHaveCount(0);
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") await page.waitForTimeout(400); // Einblenden abgeschlossen
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") await page.screenshot({ path: `test-results/screens/web-find-empty-${theme}-${size.width}.png` });
    }
    await input.fill("w");
    await expect(filterRow).toBeVisible();
    await expect(input).toBeFocused();
    // Ein gesetzter Filter hält die Zeile offen, auch wenn das Feld wieder leer ist
    await filterRow.getByRole("button", { name: "Title only" }).click();
    await input.fill("");
    await expect(filterRow).toBeVisible();
    await filterRow.getByRole("button", { name: "Title only" }).click();
    await expect(filterRow).toHaveCount(0);
  });
}

test("Quick Find: search by type before limits, retain the query and open the selected result", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 1 as const });
  await ready(page);
  await based(page, `
    await b.client.command({ op: "newTask", title: "Lunora task" });
    await b.client.command({ op: "seed", count: 40, prefix: "Lunora" });
    await b.client.chatCreate("Lunora chat");
    const notes = await b.client.chatCreate("Daily notes");
    await b.client.chatSave(notes.id, 0, Array.from({ length: 8 }, (_, i) => ({ type: "userMessage", text: "Lunora " + i })));
    await b.client.customers({ op: "createContact", name: "Lunora contact" });
    await b.client.drive({ op: "addFile", asset: { id: "a".repeat(64), name: "Lunora.pdf", size: 12, mime: "application/pdf" } });
    const folder = await b.client.drive({ op: "createFolder", name: "Lunora archive" });
    await b.client.drive({ op: "addFile", folderID: folder.id, asset: { id: "b".repeat(64), name: "Minutes.pdf", size: 12, mime: "application/pdf" } });
    const rows = Array.from({ length: 6 }, (_, i) => ({ id: "mail-" + i, subject: i === 5 ? "Lunora offer" : "Invoice " + i, body: "Lunora", participants: [] }));
    b.mailApi.threads = async ({ q, limit }) => ({
      threads: rows.filter(r => (q.startsWith("subject:") ? r.subject : r.body).toLowerCase().includes(q.replace(/^subject:/, ""))).slice(0, limit), more: false
    });
  `);
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Quick Find" });
  const input = dialog.getByRole("combobox", { name: "Search pages" });
  const type = dialog.getByLabel("Content type");
  const hits = dialog.getByRole("listbox", { name: "Results" }).getByRole("option");
  await input.fill("lunora");
  await page.keyboard.press("Tab");
  if (!(await type.evaluate(el => el === document.activeElement))) await page.keyboard.press("Tab");
  await expect(type).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("listbox", { name: "Content type" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(type).toHaveValue("page");
  await expect(hits).toHaveCount(30);
  for (const [kind, title] of [["task", "Lunora task"], ["person", "Lunora contact"]] as const) {
    await type.selectOption(kind);
    await expect(hits).toHaveCount(1);
    await expect(hits.first()).toContainText(title);
  }
  const titleOnly = dialog.getByRole("button", { name: "Title only" });
  await type.selectOption("chat");
  await expect(hits).toHaveCount(8);
  await expect(hits.filter({ hasText: "Daily notes" }).first()).toBeVisible();
  await titleOnly.click();
  await expect(hits).toHaveCount(1);
  await expect(hits.first()).toContainText("Lunora chat");
  await titleOnly.click();
  await type.selectOption("file");
  await expect(hits).toHaveCount(2);
  await expect(hits.filter({ hasText: "Minutes.pdf" })).toHaveCount(1);
  await titleOnly.click();
  await expect(hits).toHaveCount(1);
  await expect(hits.first()).toContainText("Lunora.pdf");
  await titleOnly.click();
  await type.selectOption("mail");
  await expect(hits).toHaveCount(5);
  await titleOnly.click();
  await expect(hits).toHaveCount(1);
  await expect(hits.first()).toContainText("Lunora offer");
  if (process.env.BASED_SCREENSHOTS) await dialog.screenshot({ path: `test-results/screens/quick-find-mail-${test.info().project.name}.png` });
  await type.selectOption("all");
  await expect(input).toHaveValue("lunora");
  await type.selectOption("person");
  await expect(hits.first()).toContainText("Lunora contact");
  await input.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Lunora contact", { exact: true }).first()).toBeVisible();
});

test("Quick Find: a late mail stays out after switching type and a failure offers retry", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 1 as const });
  await ready(page);
  await based(page, `
    await b.client.command({ op: "createPage", title: "Lunora page" });
    b.mailApi.threads = async () => ({ threads: [], more: false });
  `);
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Quick Find" });
  const input = dialog.getByRole("combobox", { name: "Search pages" });
  const type = dialog.getByLabel("Content type");
  await input.fill("lunora");
  await type.selectOption("page");
  await expect(dialog.getByText("Lunora page")).toBeVisible();
  await based(page, `
    b.mailApi.threads = () => new Promise(resolve => {
      b.finishMail = () => resolve({ threads: [{ id: "late", subject: "Lunora mail", participants: [] }], more: false });
    });
  `);
  await type.selectOption("mail");
  await expect(dialog.getByTestId("qf-head")).toHaveText("Searching…");
  await expect(dialog.getByTestId("qf-none")).toHaveCount(0);
  await expect.poll(() => based(page, "return !!b.finishMail")).toBe(true);
  await type.selectOption("page");
  await based(page, 'b.finishMail(); b.mailApi.threads = async () => { throw new Error("Offline"); };');
  await expect(dialog.getByText("Lunora page")).toBeVisible();
  await expect(dialog.getByText("Lunora mail")).toHaveCount(0);
  await type.selectOption("mail");
  await expect(dialog.getByRole("status").filter({ hasText: "Couldn’t load" })).toBeVisible();
  await expect(dialog.getByTestId("qf-none")).toHaveCount(0);
  await based(page, "b.mailApi.threads = async () => ({ threads: [], more: false });");
  await dialog.getByRole("button", { name: /retry|try again/i }).click();
  await expect(dialog.getByTestId("qf-none")).toBeVisible();
  await dialog.getByRole("button", { name: "Clear filters" }).click();
  await expect(type).toHaveValue("all");
  await expect(input).toHaveValue("lunora");
});

test("Quick Find: a late chat cannot replace the selected page or capture Enter", async ({ page }) => {
  await ready(page);
  await based(page, `
    await b.client.command({ op: "createPage", title: "Lunora North" });
    await b.client.command({ op: "createPage", title: "Lunora South" });
    b.client.searchChats = () => new Promise(resolve => {
      b.finishChat = () => resolve([{ id: "late", title: "Lunora chat" }]);
    });
  `);
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Quick Find" });
  const input = dialog.getByRole("combobox", { name: "Search pages" });
  const type = dialog.getByLabel("Content type");
  const hits = dialog.getByRole("listbox", { name: "Results" }).getByRole("option");
  await input.fill("lunora");
  await type.selectOption("chat");
  await expect.poll(() => based(page, "return !!b.finishChat")).toBe(true);
  await expect(dialog.getByTestId("qf-head")).toHaveText("Searching…");
  await input.press("Enter");
  await type.selectOption("page");
  await expect(hits).toHaveCount(2);
  await input.press("ArrowDown");
  await expect(hits.nth(1)).toHaveAttribute("aria-selected", "true");
  const title = await hits.nth(1).locator("strong").innerText();
  await based(page, "b.finishChat(); await new Promise(requestAnimationFrame);");
  await expect(hits).toHaveCount(2);
  await expect(dialog.getByText("Lunora chat")).toHaveCount(0);
  await input.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel("Page title")).toHaveValue(title);
});

test("Quick Find: the board page picker only offers pages and returns the selection", async ({ page }) => {
  await ready(page);
  await newPageWith(page, ["Board selection proof"]);
  await page.getByLabel("Page title").fill("Lunora page");
  await based(page, 'await b.client.chatCreate("Lunora chat");');
  await page.keyboard.press("ControlOrMeta+n");
  await page.keyboard.type("board");
  await page.getByTestId("new-palette").getByRole("option", { name: "New board" }).click();
  await page.getByTestId("board").press("@");
  const dialog = page.getByRole("dialog", { name: "Quick Find" });
  const input = dialog.getByRole("combobox", { name: "Search pages" });
  await input.fill("lunora");
  const hits = dialog.getByRole("listbox", { name: "Results" }).getByRole("option");
  await expect(hits).toHaveCount(1);
  await expect(hits.first()).toContainText("Lunora page");
  await expect(dialog.getByLabel("Content type")).toHaveCount(0);
  await input.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("board-embed")).toContainText("Board selection proof");
});
