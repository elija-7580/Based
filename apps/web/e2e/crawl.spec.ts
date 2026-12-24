import { expect, test as base, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

type Client = { command: (c: Record<string, unknown>) => Promise<unknown> };
const command = (page: Page, c: Record<string, unknown>) =>
  page.evaluate((cmd) => (globalThis as unknown as { __based: { client: Client } }).__based.client.command(cmd), c);

/**
 * Nicht anklicken, mit Grund: endgültig Löschendes und Zerstörendes (verändert den Workspace für alle folgenden
 * Klicks), nach außen Gehendes (Links ins Netz, Konto, Updates), App-Steuerung.
 */
const SKIP: { re: RegExp; why: string }[] = [
  { re: /delete|remove|empty trash|discard|clear|reset|erase/i, why: "löscht oder setzt zurück" },
  { re: /sign (in|out)|log ?out|connect|disconnect|subscribe|upgrade|buy/i, why: "Konto oder Kauf, nach außen" },
  { re: /check for updates|install|restart|quit|relaunch/i, why: "App-Steuerung" },
  { re: /move to trash|trash page/i, why: "verschiebt die gerade geprüfte Seite" },
];

const CLICKABLE = 'button, [role=button], [role=tab], [role=menuitem], [role=switch], [role=radio], [role=checkbox], a[href], summary';

interface Target { name: string; nth: number }

/** Sichtbare, bedienbare Elemente im Bereich, als Name + laufende Nummer (übersteht neues Zeichnen). */
async function targets(page: Page, scope: string): Promise<Target[]> {
  return page.evaluate(([scope, sel]) => {
    const root = document.querySelector(scope);
    if (!root) return [];
    const seen = new Map<string, number>();
    const out: { name: string; nth: number }[] = [];
    for (const el of root.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > innerHeight) continue;
      if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true" || el.closest("[inert], [aria-hidden=true]")) continue;
      if (el.closest("[data-testid=block-editor]")) continue; // Editor-Inhalt prüfen die Editor-Tests
      if (el instanceof HTMLAnchorElement && /^https?:/.test(el.getAttribute("href") ?? "")) continue; // nach außen
      // Schon gewählt (Tab, Umschalter, aktuelle Seite): ein Klick darf nichts tun.
      if (["aria-selected", "aria-pressed", "aria-checked"].some((a) => el.getAttribute(a) === "true") || (el.closest("[aria-current]")?.getAttribute("aria-current") ?? "false") !== "false" || getComputedStyle(el).visibility === "hidden") continue;
      const name = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 60);
      const n = seen.get(name) ?? 0;
      seen.set(name, n + 1);
      out.push({ name, nth: n });
    }
    return out;
  }, [scope, CLICKABLE] as const);
}

/** Klickt ein Element und meldet, ob sich etwas getan hat. */
async function probe(page: Page, scope: string, t: Target): Promise<"ok" | "dead" | "missing"> {
  const found = await page.evaluate(([scope, sel, t]) => {
    document.querySelector("[data-crawl-target]")?.removeAttribute("data-crawl-target");
    const root = document.querySelector(scope);
    if (!root) return false;
    let n = 0;
    for (const el of root.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > innerHeight) continue;
      if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true" || el.closest("[inert], [aria-hidden=true]")) continue;
      if (el.closest("[data-testid=block-editor]")) continue;
      if (el instanceof HTMLAnchorElement && /^https?:/.test(el.getAttribute("href") ?? "")) continue;
      if (["aria-selected", "aria-pressed", "aria-checked"].some((a) => el.getAttribute(a) === "true") || (el.closest("[aria-current]")?.getAttribute("aria-current") ?? "false") !== "false" || getComputedStyle(el).visibility === "hidden") continue;
      const name = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 60);
      if (name !== t.name) continue;
      if (n++ === t.nth) {
        el.setAttribute("data-crawl-target", "");
        return true;
      }
    }
    return false;
  }, [scope, CLICKABLE, t] as const);
  if (!found) return "missing";
  const target = page.locator("[data-crawl-target]");
  await target.hover({ timeout: 500 }).catch(() => undefined);
  // Die App rendert weiter, während Playwright auf einen stabilen Treffer wartet.
  // Nach dem Lernfenster bis zum Zeigerdruck weder neue Störquellen noch Treffer zählen.
  const observation = await page.evaluateHandle(() => {
    const noise = new Set<Node>();
    const learnUntil = performance.now() + 200;
    let pressed: Element | null = null;
    let focus: Element | null = null;
    let href = "";
    let changed = false;
    const observe = (records: MutationRecord[]) => {
      for (const m of records) {
        if (m.type === "attributes" && m.attributeName === "data-crawl-target") continue;
        if (pressed) {
          if (!noise.has(m.target)) changed = true;
        } else if (performance.now() < learnUntil) noise.add(m.target);
      }
    };
    const observer = new MutationObserver(observe);
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    const start = (event: PointerEvent) => {
      const button = document.querySelector("[data-crawl-target]");
      if (!button || !event.composedPath().includes(button)) return;
      observer.takeRecords();
      focus = document.activeElement;
      href = location.href;
      pressed = button;
    };
    window.addEventListener("pointerdown", start, true);
    return () => {
      window.removeEventListener("pointerdown", start, true);
      observer.disconnect();
      if (!pressed) return false;
      const active = document.activeElement;
      const focusMoved = active !== focus && active !== pressed && active !== document.body;
      return changed || location.href !== href || focusMoved;
    };
  });
  await page.waitForTimeout(220);
  let events = 0;
  const count = () => { events += 1; };
  page.on("download", count);
  page.on("filechooser", count);
  page.on("popup", count);
  page.on("dialog", count);
  try {
    // Unter Last kann ein beim Überfahren eingeblendeter Knopf noch animieren („stable“): dann einmal direkt klicken.
    await target.click({ timeout: 1000, noWaitAfter: true })
      .catch(() => target.click({ timeout: 1000, noWaitAfter: true, force: true }))
      .catch((e: Error) => { if (process.env.CRAWL_DEBUG) console.log("click failed:", String(e).split("\n").slice(0, 12).join(" | ")); });
    await page.waitForTimeout(250);
    const changed = await observation.evaluate(finish => finish());
    return changed || events > 0 ? "ok" : "dead";
  } finally {
    page.off("download", count);
    page.off("filechooser", count);
    page.off("popup", count);
    page.off("dialog", count);
    await observation.dispose();
  }
}

/**
 * BSD-450: warten, bis die Seite ruhig ist (`ms` ohne DOM-Änderung, höchstens `max`). Unter Last rendert Home nach
 * dem Laden noch nach. Felder und Menüs sollen beim Tastatur-Durchlauf stabil sein.
 */
async function quiet(page: Page, ms = 400, max = 5000) {
  await page.evaluate(([ms, max]) => new Promise<void>((done) => {
    let timer = setTimeout(finish, ms);
    const obs = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(finish, ms); });
    const stop = setTimeout(finish, max);
    function finish() { obs.disconnect(); clearTimeout(timer); clearTimeout(stop); done(); }
    obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  }), [ms, max] as const);
}

async function ready(page: Page) {
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

async function goHash(page: Page, hash: string) {
  const moved = await page.evaluate((h) => {
    if (location.hash === h) return false;
    location.hash = h;
    return true;
  }, hash);
  if (moved) await page.waitForTimeout(250);
}

/** Zurück in den Ausgangszustand: Offenes schließen, Screen wieder öffnen. */
async function reset(page: Page, hash: string) {
  for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
  // Zeiger weg vom linken Rand (dort zeigt sich die ausgeblendete Seitenleiste schwebend) und von Tooltips.
  await page.mouse.move(700, 780);
  await goHash(page, hash);
  // „Hide sidebar“ gehört zum Durchlauf – danach wieder einblenden.
  const show = page.getByTestId("sidebar-show");
  if (await show.isVisible().catch(() => false)) await show.click();
}

async function crawl(page: Page, screen: { name: string; hash: string; scope: string; limit?: number }, dead: string[], skipped: string[]) {
  await reset(page, screen.hash);
  const list = await targets(page, screen.scope);
  let clicked = 0;
  for (const t of list) {
    if (clicked >= (screen.limit ?? 25)) break;
    const skip = SKIP.find((s) => s.re.test(t.name));
    if (skip) {
      skipped.push(`${screen.name}: „${t.name}“ (${skip.why})`);
      continue;
    }
    const t0 = Date.now();
    const r = await probe(page, screen.scope, t);
    clicked += 1;
    if (process.env.CRAWL_DEBUG) console.log(screen.name, JSON.stringify(t.name), r, Date.now() - t0, "ms");
    if (r === "dead") dead.push(`${screen.name}: „${t.name || "(ohne Namen)"}“ #${t.nth}`);
    await reset(page, screen.hash);
  }
  return clicked;
}

test.describe.configure({ timeout: 240_000 });

test("Klick-Durchlauf: jeder Screen, kein toter Knopf, keine Konsolenfehler", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    errors.push(`console: ${m.text()}`);
    if (process.env.CRAWL_DEBUG) console.log("CONSOLE ERROR", m.text().slice(0, 80));
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("dialog", (d) => void d.dismiss().catch(() => undefined));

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
    { name: "Datenbank", hash: dbHash, scope: main, limit: 20 },
    { name: "Library", hash: "#library", scope: main, limit: 10 },
    { name: "Trash", hash: "#trash", scope: main, limit: 8 },
    { name: "Chat", hash: "#chat", scope: main, limit: 8 },
    // Navigation der Einstellungen einmal, danach nur der Inhalt jeder Unterseite.
    { name: "Settings", hash: "#prefs-appearance", scope: main, limit: 25 },
    ...["workspace", "language", "import", "sync", "updates", "diagnostics", "agents", "about", "account"].map((p) => ({ name: "Settings " + p, hash: "#prefs-" + p, scope: "[data-testid=settings-page]", limit: 8 })),
  ];
  const dead: string[] = [];
  const skipped: string[] = [];
  let total = 0;
  for (const s of screens) total += await crawl(page, s, dead, skipped);

  info.annotations.push({ type: "crawl", description: JSON.stringify({ clicked: total, skipped: skipped.length }) });
  console.log(`[${info.project.name}] Klick-Durchlauf: ${total} Klicks, ${skipped.length} ausgelassen`);
  expect(total).toBeGreaterThan(60);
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

// Fotos der in BSD-300 geänderten Screens (Home ohne „Attach“, Chat mit „New chat“ aus, Diagnose-Kopieren), hell
// und dunkel in drei Größen: nur mit BASED_SCREENSHOTS=1 in Chromium.
test("Fotos: Home, Chat, Diagnose", async ({ page, browserName }) => {
  test.skip(process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium", "nur für Fotos");
  await page.goto("/");
  await ready(page);
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.reload();
    await ready(page);
    for (const [name, hash] of [["home", "#home"], ["chat-empty", "#chat"], ["settings-diagnostics", "#prefs-diagnostics"]] as const) {
      await goHash(page, hash);
      if (name === "settings-diagnostics") await page.getByRole("button", { name: "Copy report" }).click();
      for (const [w, h, suffix] of [[1280, 820, ""], [900, 600, "-900"], [1728, 1000, "-1728"]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await page.mouse.move(w - 10, h - 10);
        await page.waitForTimeout(400);
        await page.screenshot({ path: `../../docs/design/screens/web-crawl-${name}-${theme}${suffix}.png` });
      }
    }
  }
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
  await expect(input).toHaveValue(/^name@ \[Mention target ü\]\(based:\/\/page\/[^)]+\)x$/);
  await input.pressSequentially(" @");
  await expect(list).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(/x @$/);
});
