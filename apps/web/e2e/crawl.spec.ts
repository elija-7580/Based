import { expect, test as base, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { command, crawl, goHash, probe, quiet, ready, reset, targets } from "./crawl-tools.js";

// BSD-300: Klick-Durchlauf. Jeder Screen wird geöffnet, alles Bedienbare darauf nacheinander angeklickt. Nach jedem
// Klick muss sich etwas tun (DOM, Adresse, Fokus woanders hin, Download, Dateiwahl, Rückfrage, neues Fenster) –
// sonst ist es ein toter Knopf. Während des ganzen Laufs: kein console.error, kein unbehandelter Fehler.
// Maßstab: docs/quality/checklist.md, Abschnitt 5.

const test = base.extend<{ page: Page }>({
  page: async ({ playwright, browserName, baseURL }, use) => {
    const dir = mkdtempSync(join(tmpdir(), "based-crawl-"));
    const ctx = await playwright[browserName].launchPersistentContext(dir, { baseURL: baseURL!, viewport: { width: 1280, height: 820 } });
    try {
      await use(ctx.pages()[0] ?? (await ctx.newPage()));
    } finally {
      await ctx.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
});

// Jeder Test hat sein eigenes Profil: sie laufen nebeneinander, ein langer Durchlauf hält nicht den ganzen Lauf auf.
test.describe.configure({ timeout: 240_000, mode: "parallel" });

// Der Durchlauf in drei Teilen (vorher ein Test über alle Bereiche); `min`: so viele Klicks müssen es mindestens sein.
const PARTS = [
  { part: "Home, Seitenleiste, Seite", min: 30, of: /^(Home|Seitenleiste|Seite)$/ },
  { part: "Datenbank, Library, Trash, Chat", min: 30, of: /^(Datenbank|Library|Trash|Chat)$/ },
  { part: "Settings", min: 40, of: /^Settings/ },
];
for (const { part, min, of } of PARTS) test(`Klick-Durchlauf ${part}: jeder Screen, kein toter Knopf, keine Konsolenfehler`, async ({ page }, info) => {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    errors.push(`console: ${m.text()}`);
    if (process.env.CRAWL_DEBUG) console.log("CONSOLE ERROR", m.text().slice(0, 80));
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("dialog", (d) => void d.dismiss().catch(() => undefined));

  // „ResizeObserver loop …“ sagt nicht, wer es war: Dann steht dabei, welche Beobachter in diesem Bild gemeldet haben.
  await page.addInitScript(() => {
    const Native = window.ResizeObserver;
    let seen: { at: unknown; what: string }[] = [];
    window.ResizeObserver = class extends Native {
      constructor(done: ResizeObserverCallback) {
        super((entries, me) => {
          const at = document.timeline.currentTime;
          seen = seen.filter((x) => x.at === at);
          seen.push({ at, what: entries.map((e) => `${e.target.tagName}.${e.target.getAttribute("class") ?? ""} ${e.contentRect.width}×${e.contentRect.height}`).join(", ") });
          done(entries, me);
        });
      }
    };
    window.addEventListener("error", (e) => {
      if (e.message.startsWith("ResizeObserver")) console.error(`${location.hash}: ${e.message}\n${seen.map((x) => x.what).join("\n")}`);
    });
  });
  await page.goto("/");
  await ready(page);
  const pageID = (await command(page, { op: "createPage", title: "Crawl page" })) as string;
  await command(page, { op: "createDatabase", rows: 3, title: "Crawl database" });
  await expect(page.getByRole("treeitem", { name: "Crawl database" })).toBeVisible();
  await page.getByRole("treeitem", { name: "Crawl database" }).click();
  await page.waitForTimeout(500);
  const dbHash = await page.evaluate(() => location.hash);

  const main = "main.main";
  const screens = [
    { name: "Home", hash: "#home", scope: main, limit: 15 },
    { name: "Seitenleiste", hash: "#home", scope: "nav.sidebar", limit: 20 },
    { name: "Seite", hash: "#page-" + pageID, scope: main, limit: 15 },
    { name: "Datenbank", hash: dbHash, scope: main, limit: 25 },
    { name: "Library", hash: "#library", scope: main, limit: 10 },
    { name: "Trash", hash: "#trash", scope: main, limit: 8 },
    { name: "Chat", hash: "#chat", scope: main, limit: 8 },
    // Navigation der Einstellungen einmal, danach nur der Inhalt jeder Unterseite.
    { name: "Settings", hash: "#prefs-appearance", scope: main, limit: 25 },
    ...["workspace", "language", "import", "sync", "updates", "diagnostics", "agents", "about", "account"].map((p) => ({ name: "Settings " + p, hash: "#prefs-" + p, scope: "[data-testid=settings-page]", limit: 8 })),
  ];
  // Kein Bereich darf durch die Aufteilung herausfallen.
  expect(screens.filter((s) => PARTS.filter((p) => p.of.test(s.name)).length !== 1)).toEqual([]);
  const dead: string[] = [];
  const skipped: string[] = [];
  let total = 0;
  for (const s of screens) if (of.test(s.name)) total += await crawl(page, s, dead, skipped);

  info.annotations.push({ type: "crawl", description: JSON.stringify({ clicked: total, skipped: skipped.length }) });
  console.log(`[${info.project.name}] Klick-Durchlauf ${part}: ${total} Klicks, ${skipped.length} ausgelassen`);
  expect(total).toBeGreaterThan(min);
  expect(dead, "tote Knöpfe").toEqual([]);
  expect(errors, "Konsolenfehler").toEqual([]);
});

test("Start in einem frischen Profil ohne Konsolenfehler (OPFS-Pool nur einmal je Worker)", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await ready(page);
  await command(page, { op: "createPage", title: "Persisted" });
  await page.waitForTimeout(800);
  await page.reload();
  await ready(page);
  await expect(page.getByRole("treeitem", { name: "Persisted" })).toBeVisible();
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
});

test("Der Klick bleibt beim Rollen und beim Tausch des Knopfs in derselben Tabellenzeile", async ({ page }) => {
  await page.setContent(`
    <main>
      <div class="dbui-scroll" style="height: 160px; overflow: auto">
        <div class="dbui-vrow" data-row-id="a" hidden><button>Duplicate</button></div>
        <div class="dbui-vrow" data-row-id="b"><button>Duplicate</button></div>
        <div style="height: 800px"></div>
      </div>
      <output></output>
    </main>
  `);
  const [target] = await targets(page, "main");
  await page.evaluate(() => {
    const table = document.querySelector(".dbui-scroll")!;
    table.scrollTop = table.scrollHeight;
    const original = table.querySelector('[data-row-id="b"] button')!;
    original.addEventListener("pointerenter", () => {
      // Wie bei RowTools verschwindet das markierte Element. Eine weitere Zeile mit demselben Namen kommt hinzu.
      const actual = document.createElement("button");
      actual.textContent = original.textContent;
      original.replaceWith(actual);
      table.querySelector<HTMLElement>("[hidden]")!.hidden = false;
    });
    table.addEventListener("click", event => {
      document.querySelector("output")!.textContent = (event.target as Element).closest<HTMLElement>(".dbui-vrow")?.dataset.rowId ?? "";
    });
  });
  expect(await probe(page, "main", target!)).toBe("ok");
  await expect(page.locator("output")).toHaveText("b");
});

test("Ein eingeschleuster toter Knopf fällt auf", async ({ page }) => {
  // Der Selbsttest braucht kontrollierte Änderungen. Auf Home können Uhr, Sync und
  // nachgeladene Einträge auch nach einer ruhigen Phase den nächsten Klick überlagern.
  await page.setContent(`
    <main>
      <button id="dead">Crawl dead probe</button>
      <button id="live">Crawl live probe</button>
      <button id="async">Crawl async probe</button>
    </main>
    <aside></aside>
    <output></output>
  `);
  const deadClicks = await page.evaluateHandle(() => {
    let clicks = 0;
    document.querySelector("#dead")!.addEventListener("click", () => { clicks++; });
    const live = document.querySelector<HTMLButtonElement>("#live")!;
    live.onclick = () => { live.textContent = "Crawl live probe ✓"; };
    document.querySelector<HTMLButtonElement>("#async")!.onclick = () => {
      requestAnimationFrame(() => {
        const output = document.querySelector("output")!;
        if (output.textContent === "Pending") output.textContent = "Done";
      });
    };
    return () => clicks;
  });
  // Zwischen Hover und echtem Klick ein letztes fremdes Update erzwingen.
  await page.addLocatorHandler(page.locator("#dead:hover"), async () => {
    await page.locator("aside").evaluate(el => { el.textContent = "Synced"; });
  }, { times: 1, noWaitAfter: true });
  expect(await probe(page, "main", { name: "Crawl dead probe", nth: 0 })).toBe("dead");
  expect(await deadClicks.evaluate(read => read())).toBe(1);
  await deadClicks.dispose();
  await expect(page.locator("aside")).toHaveText("Synced");
  expect(await probe(page, "main", { name: "Crawl live probe", nth: 0 })).toBe("ok");
  await expect(page.locator("#live")).toHaveText("Crawl live probe ✓");
  // Eine echte Folgeänderung am selben Knoten muss trotzdem zählen.
  await page.addLocatorHandler(page.locator("#async:hover"), async () => {
    await page.locator("output").evaluate(el => { el.textContent = "Pending"; });
  }, { times: 1, noWaitAfter: true });
  expect(await probe(page, "main", { name: "Crawl async probe", nth: 0 })).toBe("ok");
  await expect(page.locator("output")).toHaveText("Done");
});

const hostile = ["@", "name@", "ü", "🌍", "مرحبا", "a".repeat(5000), "<b>hello</b>", "%", "/", ""];
const editable = 'input:not([type]),input:is([type=text],[type=search],[type=email],[type=url],[type=tel],[type=password]),textarea,[contenteditable=true]';

async function checkFocus(page: Page) {
  await expect.poll(() => page.evaluate(() => !!document.activeElement && document.activeElement !== document.body), {
    message: `Expected keyboard focus to remain in the app at ${page.url()}`,
  }).toBe(true);
  expect(await page.locator(":focus-visible").count()).toBeLessThanOrEqual(1);
}

async function exerciseFields(page: Page, scope: string) {
  const fields = page.locator(scope).locator(editable);
  let count = 0;
  for (const field of await fields.all()) {
    if (!await field.isVisible() || !await field.isEditable()) continue;
    const before = await field.evaluate(el => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : el.textContent ?? "");
    const route = page.url();
    for (const value of hostile) {
      if (!await field.isVisible()) break;
      await field.fill(value);
      await expect(page.getByTestId("view-error")).toHaveCount(0);
      if (!await field.isVisible()) break;
      const mention = page.getByRole("dialog", { name: "Mention", exact: true });
      if (value === "@" && await mention.isVisible()) await page.keyboard.press("Escape");
      await expect(field).toBeFocused();
      expect(page.url()).toBe(route);
      await field.press("ControlOrMeta+z");
      count++;
    }
    if (await field.isVisible()) {
      await field.fill(before);
      await field.press("Escape");
    }
  }
  return count;
}

test("keyboard and hostile text crawl in an isolated workspace", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  page.on("dialog", dialog => void dialog.dismiss());
  await page.goto("/");
  await ready(page);
  const id = await command(page, { op: "createPage", title: "Input probe" });
  let count = 0;
  for (const hash of ["#home", "#library", "#page-" + String(id), "#chat", "#customers", "#calls", "#team", "#tasks", "#connections", "#prefs-appearance", "#trash"]) {
    const before = page.url();
    await reset(page, hash);
    await quiet(page);
    if (before !== page.url()) await checkFocus(page);
    count += await exerciseFields(page, "main.main");
    // Open dialog and menu launchers only. Never submit credentials or run a command.
    const launchers = page.locator('main.main :is([aria-haspopup=dialog],[aria-haspopup=menu]):visible');
    for (const trigger of await launchers.all()) {
      if (!await trigger.isVisible() || !await trigger.isEnabled()) continue;
      await trigger.press("Enter");
      await quiet(page, 100);
      count += await exerciseFields(page, '[role=dialog]:visible');
      if (await page.locator('[role=dialog]:visible,[role=menu]:visible').count()) {
        await page.keyboard.press("Escape");
        await checkFocus(page);
      }
      await expect(page.getByTestId("view-error")).toHaveCount(0);
    }
  }
  info.annotations.push({ type: "hostile-inputs", description: String(count) });
  expect(count).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("Trash selects a range and restores and undoes the batch", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  const ids = [];
  for (const title of ["Review A", "Review B", "Review C"]) ids.push(await command(page, { op: "createPage", title }));
  await command(page, { op: "trash", ids });
  await goHash(page, "#trash");
  const list = page.getByRole("list", { name: "Pages in Trash" });
  const select = list.getByRole("button", { name: /^Select Review/ });
  await expect(select).toHaveCount(3);
  await select.first().click();
  await select.last().click({ modifiers: ["Shift"] });
  await expect(list.getByRole("button", { name: /^Deselect Review/ })).toHaveCount(3);
  await page.getByRole("button", { name: "Restore selected" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Restored 3" })).toBeVisible();
  await checkFocus(page);
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(select).toHaveCount(3);
});

test("linked task opens from Quick Find and has its source", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  await command(page, { op: "createPage", title: "Agenda source" });
  await page.keyboard.press("ControlOrMeta+k");
  const input = page.getByRole("combobox", { name: "Search pages" });
  await input.fill("Agenda source");
  await expect(page.getByRole("option", { name: /Agenda source/ })).toBeVisible();
  await input.press("ArrowRight");
  await page.getByRole("option", { name: /Create linked task/ }).click();
  const field = page.getByLabel("Task title", { exact: true });
  await expect(field).toBeFocused();
  await field.fill("Follow up ü");
  await field.press("Enter");
  await page.getByRole("button", { name: "Open task", exact: true }).click();
  await expect(page.getByTestId("connected").getByText("Agenda source")).toBeVisible();
});

test("Team creation through New opens the correct editor with its first field focused", async ({ page }) => {
  // Eigenes persistentes Profil: Die Team-Befehle brauchen eingeschaltete KI.
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.goto("/");
  await ready(page);
  for (const kind of ["agent", "squad", "routine", "plan"]) {
    await page.keyboard.press("ControlOrMeta+n");
    const palette = page.getByTestId("new-palette");
    await palette.locator("input").fill("New " + kind);
    await palette.locator("input").press("Enter");
    // Alle vier stehen als Formular auf der Seite.
    const editor = page.getByRole("form", { name: new RegExp("New " + kind, "i") });
    await expect(editor).toBeVisible();
    await expect(editor.getByRole("textbox", { name: kind === "plan" ? /^Goal\b/ : /^Name\b/ })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);
  }
});

test("Home mentions keep the caret and literal email text through keyboard selection", async ({ page }) => {
  await page.goto("/#home");
  await ready(page);
  await command(page, { op: "createPage", title: "Mention target ü" });
  const input = page.locator("#home-ask");
  await input.fill("name");
  await input.pressSequentially("@");
  // 24.12.2026: im Eingabefeld von Home und Chat ist es eine Liste am Feld, kein Dialog; der Fokus bleibt im Text.
  const list = page.getByTestId("mention-list");
  await expect(list).toHaveCount(0);
  await input.pressSequentially(" @");
  await expect(list).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Mention" })).toHaveCount(0);
  await input.pressSequentially("Mention target");
  await expect(input).toBeFocused();
  await expect(list.getByRole("option").first()).toContainText("Mention target ü");
  await input.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(input).toBeFocused();
  await input.pressSequentially("x");
  // Das Feld zeigt „@Titel“; dass Entwurf und Nachricht den Link behalten, prüft compose-mention.spec.ts.
  await expect(input).toHaveValue("name@ @Mention target üx");
  await input.pressSequentially(" @");
  await expect(list).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(/x @$/);
});
