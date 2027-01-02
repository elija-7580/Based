import { expect, test, type Page } from "@playwright/test";
import { buttonCaps, capProblems, controlRects, hold, hudRows, inlineHints, release } from "./key-hold.js";
import { expectAgentClear } from "./agent-geometry.js";
import { installMailFake } from "./mail-fake";

// BSD-270: Kürzel erscheinen erst beim langen Halten von ⌘ (Strg) – an den Stellen, die sie auslösen (Seitenleiste,
// Tabs). Kurze Kombinationen lassen nichts aufblitzen; Loslassen blendet aus. Screenshots (Mac-Beschriftung) hell/dunkel.

async function ready(page: Page, mac = false) {
  if (mac) await page.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}
const shown = (page: Page) => page.evaluate(() => document.documentElement.hasAttribute("data-show-keys"));

test("⌘/Strg halten zeigt Plaketten, Loslassen blendet aus; ⌘/Strg+Taste lässt nichts aufblitzen", async ({ page }) => {
  await ready(page);
  // wie die App (shell/keyHints.ts): Playwright-WebKit meldet sich als Mac (User-Agent) → ⌘
  const apple = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform) || /Mac OS X|iPhone|iPad/.test(navigator.userAgent));
  const mod = apple ? "Meta" : "Control";
  const searchKey = page.locator('[data-nav-id=search] [data-key-target="quickFind"]');
  await expect(searchKey).toBeHidden();
  await page.keyboard.down(mod);
  await expect.poll(() => shown(page), { timeout: 3000 }).toBe(true);
  await expect(searchKey).toBeVisible();
  await expect(searchKey).toHaveText(apple ? "⌘K" : "Ctrl+K");
  await expect(page.locator("[data-nav-id=create] [data-key-target=palette]")).toHaveText(apple ? "⌘N" : "Ctrl+N");
  await expect(page.getByTestId("shortcut-hud")).toHaveCount(0);
  const settings = page.locator("[data-nav-id=settings] [data-key-target=settings]");
  await expect(settings).toHaveText(apple ? "⌘," : "Ctrl+,");
  await expect(settings).toBeInViewport({ ratio: 1 });
  expect(await settings.evaluate((badge) => {
    const b = badge.getBoundingClientRect(), rail = badge.closest("button")!.getBoundingClientRect();
    return b.left >= rail.left && b.right <= rail.right && b.bottom <= rail.bottom;
  })).toBe(true);
  await page.keyboard.up(mod);
  await expect.poll(() => shown(page)).toBe(false);
  await expect(searchKey).toBeHidden();
  await expect(page.getByTestId("shortcut-hud")).toHaveCount(0);

  // schnelle Kombination: Quick Find öffnet, keine Plaketten
  await page.keyboard.press(`${mod}+k`);
  await expect(page.getByRole("dialog", { name: "Quick Find" })).toBeVisible();
  await page.waitForTimeout(700);
  expect(await shown(page)).toBe(false);
});

for (const theme of ["light", "dark"] as const) {
  test(`Screenshot Kürzel-Plaketten (${theme})`, async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Screenshots nur einmal");
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await ready(page, true);
    await page.keyboard.press("ControlOrMeta+t"); // zweiter Tab, damit die Tab-Plaketten zu sehen sind
    await page.keyboard.down("Meta");
    await expect.poll(() => shown(page), { timeout: 3000 }).toBe(true);
    await expect(page.locator(".tabbar .key-badge")).toHaveText(["⌘1", "⌘2"]);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `test-results/screens/web-key-hints-${theme}.png` });
    await page.keyboard.up("Meta");
  });
}

test("List hints stay hidden unless pinned in Keyboard shortcuts", async ({ page }) => {
  await ready(page);
  await page.goto("/#library");
  const hints = page.getByTestId("library-keys");
  await expect(hints).toBeAttached();
  await expect(hints).toBeHidden();
  await page.keyboard.press("ControlOrMeta+Shift+/");
  const sheet = page.getByTestId("shortcut-sheet");
  await sheet.getByText("Always show keyboard hints below lists").click();
  await page.keyboard.press("Escape");
  await expect(hints).toBeVisible();
  await page.reload();
  await expect(hints).toBeVisible();
});

// 23.12.2026 (Elija: „Neben Assign steht dauernd ein W … sollte erst auftauchen, wenn man lange Command gedrückt hält“,
// „in Mail werden keine Kürzel gezeigt“): Kappen an Knöpfen sind in jedem Bereich unsichtbar, bis ⌘ (Strg) lange
// gehalten wird; dann zeigt jeder Bereich etwas – Kappen an seinen Knöpfen und unten die Tasten ohne Knopf.
// Dabei verschiebt sich nichts, und keine Kappe ist abgeschnitten. Fotos für die Abnahme: BASED_KEY_SHOTS=<Ordner>.

type Agents = { agents: (a: unknown) => Promise<{ id: string }> };
type Based = { client: Agents & { command(c: unknown): Promise<string> } };
const based = <T,>(page: Page, f: (b: Based) => Promise<T>) => page.evaluate(f as never, undefined) as Promise<T>;

/** Drei Läufe: fertig, gescheitert und einer, der auf eine Freigabe wartet (Home, Inbox, Agents, Runs). */
async function seedRuns(page: Page) {
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await page.evaluate(async () => {
    const c = (globalThis as unknown as { __basedTasks: { runtime: { client: Agents } } }).__basedTasks.runtime.client;
    const MAIN = "00000000-0000-4000-8000-0000000a6e17";
    const run = async (task: string, status: string, result: string) => {
      const r = await c.agents({ op: "assign", to: { agentID: MAIN }, task });
      await c.agents({ op: "updateRun", id: r.id, patch: { status, result } });
    };
    await run("Draft the launch plan", "done", "The plan is on the page.");
    await run("Compare competitor pricing", "failed", "No model is set up.");
    const w = await c.agents({ op: "assign", to: { agentID: MAIN }, task: "Clean up the wiki" });
    await c.agents({ op: "updateRun", id: w.id, patch: { status: "needsYou", approval: { callID: "c1", name: "trash_page", arguments: {} } } });
  });
}

async function prepareTeam(page: Page) {
  await seedRuns(page);
  // Die Kopfzeile erhält die Freigabe mit dem nächsten Snapshot. Sie gehört schon zur ersten Messung.
  await expect(page.getByTestId("team-tab-runs")).toContainText("1");
}

interface Area {
  name: string;
  hash?: string;
  mail?: 1 | 2;
  /** Nach dem Laden: Daten anlegen, Zeile öffnen, Fokus setzen. */
  prepare?: (page: Page, first: boolean) => Promise<void>;
  /** Auch dunkel und in 900 × 600 fotografieren. */
  wide?: boolean;
}

const go = async (page: Page, hash: string) => { await page.evaluate((h) => { location.hash = h; }, hash); };
const openMail = async (page: Page, subject: string) => {
  await expect(page.getByTestId("mail-screen")).toHaveAttribute("data-state", "ready");
  await page.getByTestId("mail-row").filter({ hasText: subject }).first().click();
  await expect(page.getByTestId("mail-reader")).toBeVisible();
};

const AREAS: Area[] = [
  { name: "home", hash: "home", wide: true, prepare: async (page, first) => { if (first) await seedRuns(page); await expect(page.getByTestId("home-row").first()).toBeVisible(); await page.getByTestId("home-row").filter({ hasText: "Clean up the wiki" }).first().click(); } },
  { name: "inbox", hash: "notifications", wide: true, prepare: async (page, first) => {
    if (first) await seedRuns(page);
    await page.getByTestId("notifications-list").getByRole("option").filter({ hasText: "Clean up the wiki" }).first().click();
    await expect(page.getByTestId("run-approval")).toBeVisible();
  } },
  { name: "mail-list", hash: "mail", mail: 1, wide: true, prepare: async (page) => { await expect(page.getByTestId("mail-screen")).toHaveAttribute("data-state", "ready"); await expect(page.getByTestId("mail-row").first()).toBeVisible(); } },
  { name: "mail-open", hash: "mail", mail: 1, wide: true, prepare: async (page) => {
    await openMail(page, "Quarterly numbers are in");
    // Fokus im Mailtext: ein Klick in den Text der Nachricht
    await page.getByTestId("mail-text").first().click({ position: { x: 8, y: 8 } });
  } },
  { name: "tasks", hash: "tasks", prepare: async (page) => { await expect(page.locator(".panel").getByRole("grid").first()).toBeVisible(); } },
  { name: "agents", hash: "team", prepare: prepareTeam },
  { name: "runs", hash: "team-runs", prepare: prepareTeam },
  { name: "projects", hash: "team-projects" },
  { name: "project", prepare: async (page) => {
    await page.waitForFunction(() => "__basedTasks" in globalThis);
    const id = await based(page, async () => (await (globalThis as unknown as { __based: Based }).__based.client.agents({ op: "createProject", name: "Spring launch", goal: "Launch post and pricing page" })).id);
    await go(page, "project-" + id);
    // die Meilensteine werden nach der Seite gelesen und schieben „Link…“ nach unten: erst danach messen
    await expect(page.getByTestId("project-roadmap")).toBeVisible();
  } },
  { name: "calendar", hash: "calendar" },
  { name: "drive", hash: "drive" },
  { name: "people", hash: "customers" },
  { name: "calls", hash: "calls" },
  { name: "chat", hash: "chat" },
  { name: "page", prepare: async (page) => {
    const id = await based(page, () => (globalThis as unknown as { __based: Based }).__based.client.command({ op: "createPage", title: "Trip notes" }));
    await go(page, "page-" + id);
    await page.getByTestId("block-editor-tail").click();
    await page.keyboard.type("Pack the bags");
  } },
  { name: "database", prepare: async (page) => {
    const id = await based(page, () => (globalThis as unknown as { __based: Based }).__based.client.command({ op: "createDatabase", rows: 3, title: "Trips" }));
    await go(page, "page-" + id);
    const grid = page.locator(".shell-database.full").getByRole("grid");
    await grid.focus();
    await page.keyboard.press("ArrowDown");
  } },
  { name: "settings", hash: "appearance" },
];

const shotDir = process.env.BASED_KEY_SHOTS;

for (const area of AREAS) {
  test(`⌘ halten · ${area.name}: im Ruhezustand keine Kappe am Knopf, beim Halten Tasten, nichts verschiebt sich`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    const looks = shotDir && browserName === "chromium" ? (area.wide ? [["light", 1280, 820], ["dark", 1280, 820], ["light", 900, 600], ["dark", 900, 600]] as const : [["light", 1280, 820]] as const) : [["light", 1280, 820]] as const;
    for (const [theme, width, height] of looks) {
      await page.addInitScript((t) => { localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); }, theme);
      if (area.mail) await page.addInitScript(installMailFake, { accounts: area.mail });
      await page.setViewportSize({ width, height });
      await page.goto("/#" + (area.hash ?? "home"));
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await area.prepare?.(page, theme === looks[0]![0] && width === looks[0]![1]);
      await page.waitForTimeout(400);

      // Ruhezustand: der Knopf sieht aus wie einer ohne Taste
      expect(await buttonCaps(page)).toEqual([]);
      await expect(page.getByTestId("shortcut-hud")).toHaveCount(0);
      // Erst messen, wenn die Fläche fertig geladen ist und steht
      let before = await controlRects(page);
      await expect.poll(async () => { const was = before; await page.waitForTimeout(400); before = await controlRects(page); return was.join() === before.join(); }).toBe(true);
      const tag = `${area.name}-${theme}-${width}`;
      if (shotDir && browserName === "chromium") await page.screenshot({ path: `${shotDir}/${tag}-rest.png` });

      const mod = await hold(page);
      const caps = await buttonCaps(page), rows = await hudRows(page), hints = await inlineHints(page);
      if (shotDir && browserName === "chromium") await page.screenshot({ path: `${shotDir}/${tag}-held.png` });
      // etwas Brauchbares: eine Kappe an einem Knopf oder die Zeile am Fuß der Fläche
      // (Chat: der Fokus steht im Eingabefeld, Einstellungen: nur die Suche; dort zeigen Leiste und Suchfeld ihre Tasten)
      expect(caps.length + rows.length + (["chat", "settings"].includes(area.name) ? hints.length : 0), `${tag}: ${JSON.stringify({ caps, rows, hints })}`).toBeGreaterThan(0);
      // nichts verschiebt sich, kein Knopf wird breiter, keine Leiste bricht um
      expect(await controlRects(page)).toEqual(before);
      if (area.name === "drive") await expectAgentClear(page.locator(".panel > .area-keys > .based-hints"));
      // keine Kappe abgeschnitten, verdeckt oder über dem Wort eines Nachbarn
      expect(await capProblems(page)).toEqual([]);

      await release(page, mod);
      expect(await buttonCaps(page)).toEqual([]);
      await expect(page.getByTestId("shortcut-hud")).toHaveCount(0);
      expect(await controlRects(page)).toEqual(before);
    }
  });
}

test("Im Textfeld zeigt langes Halten die Tasten; ⌘A wirkt weiter und blendet sie aus", async ({ page, browserName }) => {
  await page.addInitScript(installMailFake, { accounts: 1 as const });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#mail");
  await expect(page.getByTestId("mail-screen")).toHaveAttribute("data-state", "ready");
  const search = page.locator(".mail-search input");
  await search.click();
  await search.pressSequentially("hello");
  const mod = await hold(page);
  expect((await buttonCaps(page)).some((cap) => cap.startsWith("Compose"))).toBe(true);
  // die Kombination gehört weiter dem Feld: alles markiert, die Kappen sind weg
  await page.evaluate(() => window.addEventListener("keydown", (e) => { if (e.key === "a") document.documentElement.dataset.taken = String(e.defaultPrevented); }));
  await page.keyboard.press("a");
  await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute("data-show-keys"))).toBe(false);
  await page.keyboard.up(mod);
  // Die App lässt die Taste dem Feld. Das Markieren selbst macht der Browser; WebKit unter Linux nennt sich zwar Mac,
  // kennt dafür aber nur Strg+A, deshalb zählt dort allein, dass die App nicht dazwischengeht.
  expect(await page.evaluate(() => document.documentElement.dataset.taken)).toBe("false");
  const native = browserName !== "webkit" || process.platform === "darwin";
  expect(await search.evaluate((input: HTMLInputElement) => [input.value, input.selectionStart, input.selectionEnd])).toEqual(["hello", native ? 0 : 5, 5]);
  expect(await buttonCaps(page)).toEqual([]);
});

test("Klick und Fensterwechsel blenden die Tasten aus; ein gesperrter Knopf zeigt keine Kappe", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#calendar");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  let mod = await hold(page);
  const caps = await buttonCaps(page);
  expect(caps.some((cap) => cap.startsWith("New event"))).toBe(true);
  // „Today“ ist heute gesperrt: keine Taste, keine Kappe
  if (await page.getByRole("button", { name: "Today", exact: true }).isDisabled()) expect(caps.some((cap) => cap.startsWith("Today"))).toBe(false);
  await page.mouse.click(640, 500);
  await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute("data-show-keys"))).toBe(false);
  await page.keyboard.up(mod);
  mod = await hold(page);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute("data-show-keys"))).toBe(false);
  expect(await buttonCaps(page)).toEqual([]);
  await page.keyboard.up(mod);
});
