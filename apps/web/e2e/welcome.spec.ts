import { expect, test, type BrowserContext, type BrowserType, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// BSD-275 (Mac-Beta): erster Start ohne Konto. Frischer Speicher → Willkommensbildschirm statt Home → „Start empty“
// (Anleitungsseiten unter „Welcome to Based“) bzw. „Import from Notion“ (Import-Dialog). AI bleibt aus, „Turn on
// agents“ führt nur zu Einstellungen → Agents. Andere Specs sehen den Bildschirm nicht (navigator.webdriver); hier
// schaltet `__basedWelcome` ihn ein. Eigenes Profil je Test: WebKit hat OPFS nur in einem dauerhaften Kontext.

const SHOTS = "test-results/screens/";

async function fresh(playwright: Record<"chromium" | "webkit" | "firefox", BrowserType>, browserName: "chromium" | "webkit" | "firefox", baseURL: string, force = true, autoLocal = true) {
  const dir = mkdtempSync(join(tmpdir(), "based-welcome-"));
  const ctx: BrowserContext = await playwright[browserName].launchPersistentContext(dir, { baseURL, viewport: { width: 1280, height: 820 } });
  if (force) await ctx.addInitScript(() => { (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true; });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  if (autoLocal) await page.addLocatorHandler(page.getByTestId("workspace-start"), async () => {
    await page.getByRole("button", { name: "Start on this device" }).click();
  });
  return { page, close: async () => { await ctx.close(); rmSync(dir, { recursive: true, force: true }); } };
}

async function ready(page: Page) {
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

const welcome = (page: Page) => page.getByTestId("welcome");
const step = (page: Page) => page.getByTestId("tour-step");
/** Die Schritte zum Einrichten mit KI (AiSetup.tsx). Was sie tun, prüft ai-setup.spec.ts; hier nur der Weg hindurch. */
const SETUP = ["models", "team", "context", "apps"] as const;
/** Der Knopf, der zum nächsten Schritt führt. Ohne Modell heißt er auch im Schritt „team“ „Continue“. */
const next = (page: Page) => welcome(page).getByRole("button", { name: "Continue" });
async function throughSetup(page: Page) {
  for (const s of SETUP) {
    await expect(step(page)).toHaveAttribute("data-step", s);
    await next(page).click();
  }
}

/** BSD-551: vom ersten Schritt des Einstiegs direkt zur Wahl („How do you want to start?“). */
async function toStart(page: Page) {
  await expect(step(page)).toHaveAttribute("data-step", "welcome");
  await welcome(page).getByRole("button", { name: "Skip" }).click();
  await expect(step(page)).toHaveAttribute("data-step", "start");
}

test("Frischer Speicher → Einstieg in Schritten → Set up connections → Start empty → Anleitungsseiten, danach Home", { tag: "@smoke" }, async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await page.goto("/");
    await ready(page);
    await expect(welcome(page)).toBeVisible();
    await expect(page.getByTestId("home")).toHaveCount(0);
    // BSD-551: Schritt 1, dann mit Return, → und ← durch die Schritte (im Browser ohne Meeting-Schritt)
    await expect(page.getByRole("heading", { level: 1, name: "Welcome to Based", exact: true })).toBeVisible();
    await expect(welcome(page).getByRole("button", { name: "Open workspace" })).toHaveCount(0);
    await expect(page.getByTestId("tour-progress")).toHaveAttribute("aria-label", "Step 1 of 8");
    await expect(welcome(page).getByRole("button", { name: "Continue" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(step(page)).toHaveAttribute("data-step", "data");
    await expect(page.getByRole("heading", { level: 1, name: "Your data stays on this device" })).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(step(page)).toHaveAttribute("data-step", "models");
    await page.keyboard.press("ArrowLeft");
    await expect(step(page)).toHaveAttribute("data-step", "data");
    // Neuladen mitten im Einstieg: derselbe Schritt
    await page.reload();
    await ready(page);
    await expect(step(page)).toHaveAttribute("data-step", "data");
    await next(page).click();
    await throughSetup(page);
    await expect(step(page)).toHaveAttribute("data-step", "beta");
    await expect(step(page)).toContainText("hello@basednotes.app");
    await next(page).click();
    await expect(step(page)).toHaveAttribute("data-step", "start");
    await expect(page.getByRole("heading", { level: 1, name: "How do you want to start?" })).toBeVisible();
    // der erste Weg hat den Fokus (Enter wählt ihn ohne Maus)
    await expect(welcome(page).getByRole("button", { name: /Import from Notion/ })).toBeFocused();
    // BSD-463: der Datei-Import bringt keine Ansichten – die Karte verspricht sie nur für die direkte Verbindung
    await expect(welcome(page).getByRole("button", { name: /Import from Notion/ })).toContainText("Views come along when you connect Notion directly");
    // kein Composer, keine Agenten-Bedienung auf dem ersten Bildschirm
    await expect(page.getByLabel("Tell Based", { exact: true })).toHaveCount(0);

    // Neuladen vor der Wahl: der Bildschirm bleibt
    await page.reload();
    await ready(page);
    await expect(welcome(page)).toBeVisible();

    // Optional setup reuses the connection forms and returns to the pending welcome choice.
    await welcome(page).getByRole("button", { name: "Set up connections" }).click();
    const setup = page.getByTestId("connections-setup");
    await expect(setup).toContainText("Mail · 1 of 3");
    await setup.getByRole("button", { name: /^(Skip|Next)$/ }).click();
    await expect(setup).toContainText("Calendar · 2 of 3");
    await setup.getByRole("button", { name: /^(Skip|Next)$/ }).click();
    await expect(setup).toContainText("AI models · 3 of 3");
    await setup.getByRole("button", { name: "Finish" }).click();
    await expect(welcome(page)).toBeVisible();

    await welcome(page).getByRole("button", { name: /Start empty/ }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Based");
    for (const t of ["Basics", "Databases", "Keyboard", "Your data"]) await expect(page.getByTestId("page-content").getByText(t, { exact: true })).toBeVisible();

    // danach die gewohnte Startseite, auch nach dem Neuladen
    await page.getByRole("button", { name: "Home" }).click();
    await expect(page.getByTestId("home")).toBeVisible();
    await expect(welcome(page)).toHaveCount(0);
    await page.reload();
    await ready(page);
    await page.getByRole("button", { name: "Home" }).click();
    await expect(page.getByTestId("home")).toBeVisible();
    await expect(welcome(page)).toHaveCount(0);
  } finally {
    await close();
  }
});

test("Willkommen → Import from Notion öffnet den Import-Dialog mit „Connect Notion directly“", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await page.goto("/");
    await ready(page);
    await toStart(page);
    await expect(welcome(page).getByRole("button", { name: /Import from Notion/ })).toBeFocused();
    await page.keyboard.press("Enter"); // ohne Maus
    const dialog = page.getByRole("dialog", { name: "Import" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Connect Notion directly/ })).toBeVisible();
    await dialog.getByRole("button", { name: /Connect Notion directly/ }).click();
    await expect(page.getByRole("dialog", { name: "Import from Notion" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // Abgebrochen ist nichts gewählt: der Einstieg steht noch da, auch die leere Seite und die Vorlagen
    await expect(welcome(page)).toBeVisible();
    await welcome(page).getByRole("button", { name: /Start empty/ }).click();
    await expect(welcome(page)).toHaveCount(0);
    await expect(page.getByTestId("page-content").getByText("Your data", { exact: true })).toBeVisible();
  } finally {
    await close();
  }
});

test("Automatisierter Browser ohne Haken: gewohnte Startseite (bestehende Specs)", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!, false);
  try {
    await page.goto("/");
    await ready(page);
    await expect(page.getByTestId("home")).toBeVisible();
    await expect(welcome(page)).toHaveCount(0);
  } finally {
    await close();
  }
});

test("Checkliste: 900 × 600 ohne waagrechten Rollbalken, beide Wege und „Set up connections“ ohne Scrollen sichtbar, nichts gekürzt", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await page.setViewportSize({ width: 900, height: 600 });
    await page.goto("/");
    await ready(page);
    await expect(welcome(page)).toBeVisible();
    // BSD-551: jeder Schritt passt ohne Scrollen, „Continue“ und „Skip“ sind sichtbar
    for (const s of ["welcome", "data", ...SETUP, "beta"]) {
      await expect(step(page)).toHaveAttribute("data-step", s);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), s).toBe(true);
      for (const name of ["Continue", "Skip"]) await expect(welcome(page).getByRole("button", { name }), `${s}: ${name}`).toBeInViewport({ ratio: 1 });
      const clippedTour = await step(page).locator(".tour-point strong").evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length);
      expect(clippedTour, s).toBe(0);
      await welcome(page).getByRole("button", { name: "Continue" }).click();
    }
    await expect(step(page)).toHaveAttribute("data-step", "start");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    for (const name of [/Import from Notion/, /Start empty/, /^Tasks$/, /^Notes$/, /^Journal$/, /^Wiki$/, /Set up connections/]) await expect(welcome(page).getByRole("button", { name })).toBeInViewport({ ratio: 1 });
    await page.mouse.move(0, 0);
    // Jede Vorlage hat ihre Figur: sie steht unten auf der Kante, ganz im Tisch, und lässt dem Namen Platz.
    const desks = () => welcome(page).locator(".welcome-template").evaluateAll((els) => els.map((e) => {
      const desk = e.getBoundingClientRect(), name = document.createRange(), figure = e.querySelector("img")!.getBoundingClientRect();
      name.selectNodeContents(e.querySelector("strong")!);
      const text = name.getBoundingClientRect();
      return { stands: Math.abs(desk.bottom - figure.bottom) < 1, inside: figure.left >= desk.left && figure.right <= desk.right,
        free: figure.top >= text.bottom || figure.left >= text.right };
    }));
    await expect.poll(desks).toEqual(Array.from({ length: 4 }, () => ({ stands: true, inside: true, free: true })));
    // Beschriftungen der Wege laufen nicht heraus
    const clipped = await welcome(page).locator(".welcome-choice strong, .welcome-template strong, .welcome-ai strong").evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length);
    expect(clipped).toBe(0);
  } finally {
    await close();
  }
});

// Bildschirmfotos (nur mit BASED_SCREENSHOTS=1, Chromium): Willkommen in 1280 × 820, 900 × 600 und 1728 × 1000, hell
// und dunkel; dazu die Willkommensseite mit den Anleitungsseiten in 1280 × 820.
test("Willkommen: Bildschirmfotos", async ({ playwright, browserName, baseURL }) => {
  test.skip(process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium", "nur auf Wunsch");
  test.setTimeout(120_000);
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await page.addInitScript(() => localStorage.setItem("based.appearance", JSON.stringify({ theme: "system", style: "default", marker: "butter", density: "comfortable", calm: false, agentDetails: false })));
    await page.goto("/");
    await ready(page);
    await expect(welcome(page)).toBeVisible();
    await expect(welcome(page).getByTestId("logo-intro")).toHaveAttribute("data-state", "done"); // Logo-Intro abwarten
    const sizes = [{ w: 1280, h: 820, s: "" }, { w: 900, h: 600, s: "-900" }, { w: 1728, h: 1000, s: "-1728" }];
    const shoot = async (name: string, all = true) => {
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        for (const z of all ? sizes : sizes.slice(0, 1)) {
          await page.setViewportSize({ width: z.w, height: z.h });
          await page.waitForTimeout(250);
          // kein waagrechter Rollbalken, nichts läuft heraus
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
          await page.screenshot({ path: `${SHOTS}web-welcome-${name}-${theme}${z.s}.png` });
        }
      }
      await page.emulateMedia({ colorScheme: "light" });
      await page.setViewportSize({ width: 1280, height: 820 });
    };
    await page.mouse.move(0, 0);
    await toStart(page);
    await shoot("start");
    await welcome(page).getByRole("button", { name: /Start empty/ }).click();
    await expect(page.getByTestId("page-content").getByText("Your data", { exact: true })).toBeVisible();
    await page.getByRole("treeitem", { name: "Welcome to Based" }).getByRole("button", { name: /Expand|Open/ }).first().click().catch(() => undefined);
    await shoot("guides", false);
    await page.getByTestId("page-content").getByText("Keyboard", { exact: true }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Keyboard");
    await shoot("guide-keyboard", false);
  } finally {
    await close();
  }
});

// BSD-461 (Mac-Beta, AI aus wie auf beta): nach „Start empty“ ist Home die Willkommensseite – keine leere Seite „Home“
// daneben, auch nicht nach dem Neuladen. Bildschirmfotos 1280 × 820 hell/dunkel.
test("ohne AI: Start empty → Home ist „Welcome to Based“, keine leere Seite „Home“", async ({ playwright, browserName, baseURL }) => {
  for (const theme of ["light", "dark"] as const) {
    const { page, close } = await fresh(playwright, browserName, baseURL!);
    try {
      await page.addInitScript((t) => {
        if (localStorage.getItem("based.ai") === null) localStorage.setItem("based.ai", "false");
        localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
      }, theme);
      await page.goto("/");
      await ready(page);
      await toStart(page);
      await welcome(page).getByRole("button", { name: /Start empty/ }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Based");
      await page.getByRole("button", { name: "Home" }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Based");
      await expect(page.getByTestId("page-content").getByText("Your data", { exact: true })).toBeVisible();
      await expect(page.getByRole("treeitem", { name: "Home", exact: true })).toHaveCount(0);
      await expect(page.getByRole("treeitem", { name: "Welcome to Based" })).toHaveCount(1);
      await page.reload();
      await ready(page);
      await page.getByRole("button", { name: "Home" }).click();
      await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Based");
      await expect(page.getByRole("treeitem", { name: "Home", exact: true })).toHaveCount(0);
      if (browserName === "chromium") {
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SHOTS}beta-first-start-home-${theme}.png` });
      }
    } finally {
      await close();
    }
  }
});

// BSD-436 (Mac-Beta): dritter Weg „Start from a template“ – Tasks öffnet ein Board mit Beispielaufgaben, die
// Anleitungsseiten liegen trotzdem unter „Welcome to Based“; nach dem Neuladen kein Willkommen mehr. Fotos hell/dunkel.
test("Willkommen → Vorlage Tasks: Board mit Aufgaben in < 3 s, Anleitungen bereit, danach kein Willkommen", async ({ playwright, browserName, baseURL }) => {
  for (const theme of ["light", "dark"] as const) {
    const { page, close } = await fresh(playwright, browserName, baseURL!);
    try {
      await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await page.goto("/");
      await ready(page);
      await toStart(page);
      const tpl = welcome(page).getByRole("group", { name: "Or start from a template" });
      await expect(tpl.getByRole("button")).toHaveText(["Tasks", "Notes", "Journal", "Wiki"]);
      if (browserName === "chromium") {
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SHOTS}web-welcome-templates-${theme}.png` });
      }
      const t0 = Date.now();
      await tpl.getByRole("button", { name: "Tasks" }).click();
      const board = page.locator(".shell-database.full");
      await expect(board).toBeVisible();
      await expect(board.getByText("Try Based for a day")).toBeVisible();
      expect(Date.now() - t0).toBeLessThan(3000);
      // jede Aufgabe hat einen Status: „No Status“ steht nur unter den ausgeblendeten Gruppen, nicht als Spalte
      await expect(board.getByRole("region", { name: "Hidden groups" })).toContainText("No Status");
      for (const col of ["Not started", "In progress", "Done"]) await expect(board.getByTestId("board").getByText(col, { exact: true }).first()).toBeVisible();
      await expect(page.getByRole("treeitem", { name: "Tasks" })).toHaveCount(1);
      if (browserName === "chromium") {
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SHOTS}web-template-tasks-${theme}.png` });
      }
      await page.getByRole("treeitem", { name: "Welcome to Based" }).click();
      await expect(page.getByTestId("page-content").getByText("Your data", { exact: true })).toBeVisible();
      await page.reload();
      await ready(page);
      await expect(welcome(page)).toHaveCount(0);
    } finally {
      await close();
    }
  }
});

test("Vorlagen auch später über ⌘N: Journal", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!, false);
  try {
    await page.goto("/");
    await ready(page);
    await page.keyboard.press("ControlOrMeta+n");
    await page.keyboard.type("journal");
    await page.keyboard.press("Enter");
    await expect(page.locator(".shell-database.full")).toBeVisible();
    await expect(page.getByRole("treeitem", { name: "Journal" })).toHaveCount(1);
  } finally {
    await close();
  }
});

test("Logo-Intro: läuft einmal und steht dann; mit „Bewegung reduzieren“ sofort das fertige Zeichen", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await page.goto("/");
    await ready(page);
    const logo = welcome(page).getByTestId("logo-intro");
    await expect(logo).toHaveAttribute("aria-label", "Based");
    await expect(logo).toHaveAttribute("data-state", "done");
    // steht im ruhenden Zeichen: nichts mehr verschoben, gedreht oder durchsichtig
    const moved = () => logo.evaluate((el) => [...el.querySelectorAll("g")].filter((g) => g.hasAttribute("transform") || g.hasAttribute("opacity")).length);
    expect(await moved()).toBe(0);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.reload();
    await ready(page);
    await expect(logo).toBeVisible();
    expect(await logo.getAttribute("data-state")).toBe("done"); // ohne Warten
    expect(await moved()).toBe(0);
  } finally { await close(); }
});

// BSD-551: „Skip“ auf jedem Schritt führt zur Wahl; danach (nach der Wahl) nie wieder automatisch.
test("Einstieg: Skip auf jedem Schritt führt zur Wahl, nach der Wahl kein Einstieg mehr", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(90_000);
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await page.goto("/");
    await ready(page);
    for (const [i, s] of (["welcome", "data", ...SETUP, "beta"] as const).entries()) {
      for (let k = 0; k < i; k++) await welcome(page).getByRole("button", { name: "Continue" }).click();
      await expect(step(page)).toHaveAttribute("data-step", s);
      await welcome(page).getByRole("button", { name: "Skip" }).click();
      await expect(step(page)).toHaveAttribute("data-step", "start");
      // Zurück zum Anfang (über „Back“ bis zum ersten Schritt)
      while ((await step(page).getAttribute("data-step")) !== "welcome") await welcome(page).getByRole("button", { name: "Back" }).click();
    }
    await toStart(page);
    await welcome(page).getByRole("button", { name: /Start empty/ }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Based");
    await page.reload();
    await ready(page);
    await page.getByRole("button", { name: "Home" }).click();
    await expect(welcome(page)).toHaveCount(0);
    await expect(step(page)).toHaveCount(0);
  } finally {
    await close();
  }
});

// BSD-551: ⌘K → „Show the tour“ (in der Mac-App auch Hilfe → Show Welcome Tour) zeigt den Einstieg erneut – ohne
// die Wahl am Ende, ohne etwas anzulegen; Done, Close und Escape schließen.
test("Einstieg erneut über ⌘K: nur lesen, nichts angelegt, Done/Close/Escape schließen", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(90_000);
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await page.goto("/");
    await ready(page);
    await toStart(page);
    await welcome(page).getByRole("button", { name: /Start empty/ }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Based");
    const tree = page.getByRole("treeitem");
    const before = await tree.count();
    const open = async () => {
      await page.keyboard.press("ControlOrMeta+k");
      await page.keyboard.type("tour");
      await page.getByRole("option", { name: /Show the tour/ }).click();
      await expect(page.getByTestId("welcome-tour")).toBeVisible();
    };
    await open();
    const tour = page.getByTestId("welcome-tour");
    await expect(tour.getByRole("heading", { level: 1, name: "Welcome to Based Notes" })).toBeVisible();
    await expect(tour.getByRole("button", { name: "Continue" })).toBeFocused();
    for (const s of ["data", "beta"]) {
      await page.keyboard.press("Enter");
      await expect(tour.getByTestId("tour-step")).toHaveAttribute("data-step", s);
    }
    // letzter Schritt: „Done“ statt der Wahl
    await expect(tour.getByRole("button", { name: /Start empty|Import from Notion/ })).toHaveCount(0);
    await tour.getByRole("button", { name: "Done" }).click();
    await expect(tour).toHaveCount(0);
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Based");
    expect(await tree.count()).toBe(before);
    await open();
    await tour.getByRole("button", { name: "Close" }).click();
    await expect(tour).toHaveCount(0);
    await open();
    await page.keyboard.press("Escape");
    await expect(tour).toHaveCount(0);
    // Wechsel zu einer Seite schließt ihn ebenfalls
    await open();
    await page.goto("/#trash");
    await expect(tour).toHaveCount(0);
    expect(await tree.count()).toBe(before);
    expect(await page.evaluate(() => localStorage.getItem("based.welcome"))).toBeNull();
  } finally {
    await close();
  }
});

// BSD-551: Workspaces aus 0.2.x mit noch ausstehendem Willkommen (Merker ohne Schritt) sehen den Einstieg nicht
// ungefragt, sondern direkt die Wahl.
test("Einstieg: alter Merker ohne Schritt (Update von 0.2.x) → direkt die Wahl", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await page.goto("/");
    await ready(page);
    await expect(step(page)).toHaveAttribute("data-step", "welcome");
    await page.evaluate(() => { const v = JSON.parse(localStorage.getItem("based.welcome")!) as { page: string }; localStorage.setItem("based.welcome", JSON.stringify({ page: v.page })); });
    await page.reload();
    await ready(page);
    await expect(step(page)).toHaveAttribute("data-step", "start");
    await expect(page.getByTestId("tour-progress")).toHaveCount(0);
    await expect(welcome(page).getByRole("button", { name: "Back" })).toHaveCount(0);
  } finally {
    await close();
  }
});

// BSD-551: Schritt „Meeting notes“ (sonst nur in der Mac-App) – hier mit `__basedTourMeetings` eingeschaltet.
test("Einstieg: Schritt Meeting notes mit „Turn on meeting notes“", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await page.addInitScript(() => { (globalThis as { __basedTourMeetings?: boolean }).__basedTourMeetings = true; });
    await page.goto("/");
    await ready(page);
    await expect(page.getByTestId("tour-progress")).toHaveAttribute("aria-label", "Step 1 of 9");
    await welcome(page).getByRole("button", { name: "Continue" }).click();
    await welcome(page).getByRole("button", { name: "Continue" }).click();
    await expect(step(page)).toHaveAttribute("data-step", "meetings");
    await expect(welcome(page).getByTestId("welcome-meetings")).toBeVisible();
    await expect(welcome(page).getByTestId("welcome-meetings")).toContainText("488 MB");
    await next(page).click();
    await throughSetup(page);
    await expect(step(page)).toHaveAttribute("data-step", "beta");
    await expect(step(page)).toContainText("meeting notes");
  } finally {
    await close();
  }
});

// Bildschirmfotos des Einstiegs (nur mit BASED_SCREENSHOTS=1, Chromium): jeder Schritt in 1280 × 820, 900 × 600 und
// 1728 × 1000, hell und dunkel; dazu „Everything in Based“ in 1280 × 820.
test("Einstieg: Bildschirmfotos", async ({ playwright, browserName, baseURL }) => {
  test.skip(process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium", "nur auf Wunsch");
  test.setTimeout(180_000);
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await page.addInitScript(() => { (globalThis as { __basedTourMeetings?: boolean }).__basedTourMeetings = true; });
    await page.goto("/");
    await ready(page);
    await expect(welcome(page).getByTestId("logo-intro")).toHaveAttribute("data-state", "done");
    const sizes = [{ w: 1280, h: 820, s: "" }, { w: 900, h: 600, s: "-900" }, { w: 1728, h: 1000, s: "-1728" }];
    const shoot = async (name: string, all = true) => {
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        for (const z of all ? sizes : sizes.slice(0, 1)) {
          await page.setViewportSize({ width: z.w, height: z.h });
          await page.waitForTimeout(250);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
          await page.screenshot({ path: `${SHOTS}web-welcome-tour-${name}-${theme}${z.s}.png` });
        }
      }
      await page.emulateMedia({ colorScheme: "light" });
      await page.setViewportSize({ width: 1280, height: 820 });
    };
    await page.mouse.move(0, 0);
    for (const s of ["welcome", "data", "meetings", ...SETUP, "beta", "start"]) {
      await expect(step(page)).toHaveAttribute("data-step", s);
      // Fokus sichtbar wie per Tastatur (nur auf dem ersten Foto je Schritt egal)
      await shoot(s);
      if (s !== "start") await welcome(page).getByRole("button", { name: "Continue" }).click();
    }
    await welcome(page).getByRole("button", { name: /Start empty/ }).click();
    await page.getByTestId("page-content").getByText("Everything in Based", { exact: true }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Everything in Based");
    await page.mouse.move(0, 0);
    await shoot("everything", false);
  } finally {
    await close();
  }
});

// BSD-620: Der Einstieg setzt den Fokus nach jedem Schritt selbst (Return drückt „Continue“, am Ende steht er auf der
// ersten Wahl). Mit der Maus durchgeklickt erscheint dabei kein Fokusrahmen (elements.md Abschnitt 3); mit der Tastatur
// bleibt er sichtbar, und die erste Taste nach einem Mausklick zeigt ihn wieder.
const ring = (page: Page) => page.evaluate(() => {
  const el = document.activeElement as HTMLElement | null;
  if (!el || el === document.body) return { name: "", ring: false };
  const s = getComputedStyle(el);
  // der Fokusrahmen ist eine Kontur (styles.css: :focus-visible → outline 2px focus-ring)
  return { name: (el.textContent ?? "").trim().slice(0, 20), ring: el.matches(":focus-visible") && s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0 };
});
test("Einstieg: nach Mausklick kein Fokusrahmen, mit der Tastatur schon", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(90_000);
  const mouse = await fresh(playwright, browserName, baseURL!);
  try {
    await mouse.page.goto("/");
    await ready(mouse.page);
    for (let i = 0; i < 12 && (await step(mouse.page).getAttribute("data-step")) !== "start"; i++) {
      await welcome(mouse.page).getByRole("button", { name: "Continue" }).click();
      const r = await ring(mouse.page);
      expect(r.ring, `nach Klick ${i + 1}: ${r.name}`).toBe(false);
    }
    await expect(step(mouse.page)).toHaveAttribute("data-step", "start");
    await expect(welcome(mouse.page).getByRole("button", { name: /Import from Notion/ })).toBeFocused();
    expect((await ring(mouse.page)).ring, "erste Wahl nach Mausklick").toBe(false);
    await mouse.page.keyboard.press("Tab");
    expect((await ring(mouse.page)).ring, "Tab nach Mausklick zeigt den Rahmen").toBe(true);
  } finally {
    await mouse.close();
  }
  const keys = await fresh(playwright, browserName, baseURL!);
  try {
    await keys.page.goto("/");
    await ready(keys.page);
    for (let i = 0; i < 12 && (await step(keys.page).getAttribute("data-step")) !== "start"; i++) {
      const before = await step(keys.page).getAttribute("data-step");
      // BSD-651: Return gilt dem Knopf, der den Fokus hat – erst drücken, wenn der Einstieg ihn auf „Continue“ gesetzt
      // hat (der Schritt kommt lazy nach data-ready, der Fokus im Effekt danach). Vorher ging Return in der CI (WebKit)
      // ins Leere und der Schritt blieb stehen. Prüft zugleich: nach jedem Schrittwechsel steht der Fokus auf „Continue“.
      await expect(welcome(keys.page).getByRole("button", { name: "Continue" })).toBeFocused();
      await keys.page.keyboard.press("Enter");
      await expect(step(keys.page)).not.toHaveAttribute("data-step", before!);
    }
    await expect(welcome(keys.page).getByRole("button", { name: /Import from Notion/ })).toBeFocused();
    expect((await ring(keys.page)).ring, "erste Wahl nach Return").toBe(true);
  } finally {
    await keys.close();
  }
});

test("choosing an existing workspace starts no worker before credentials are checked", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!, true, false);
  try {
    let checked = false;
    await page.route("https://sync.example/**", async route => {
      const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization", "Access-Control-Allow-Methods": "GET, OPTIONS" };
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      checked = route.request().headers().authorization === "Bearer bdo_test";
      return route.fulfill({ status: 401, headers });
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Open an existing workspace" }).click();
    await page.getByLabel("Server address or pairing link").fill("https://sync.example");
    await page.getByLabel("Device token").fill("bdo_test");
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("Access denied");
    expect(checked).toBe(true);
    expect(await page.evaluate(() => localStorage.getItem("based.device"))).toBeNull();
    await expect(page.getByTestId("based-root")).toHaveCount(0);
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByRole("button", { name: "Start on this device" }).click();
    await ready(page);
  } finally {
    await close();
  }
});

test("First launch: Skip leads to the choice, then home with bottom navigation and project chat", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await ready(page);
    // „Skip“ ist der eine Weg hinaus und führt zur Wahl (25. 12. 2026).
    await toStart(page);
    await welcome(page).getByRole("button", { name: /Start empty/ }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Based");
    await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Home" }).click();
    await expect(page.getByTestId("home")).toBeVisible();
    await page.getByTestId("phone-head-create").click();
    await page.getByRole("menuitem", { name: "New project", exact: true }).click();
    const dialog = page.getByRole("form", { name: "New project" });
    await dialog.getByRole("textbox", { name: /Name/ }).fill("Studio review");
    await dialog.getByRole("textbox", { name: "Goal" }).fill("Choose the cover");
    await dialog.getByRole("button", { name: /^Create project/ }).click();
    await expect(page.getByTestId("project-detail")).toBeVisible();
    await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Search" }).click();
    await page.getByTestId("qf-command").filter({ hasText: "Projects" }).click();
    const projects = page.getByTestId("projects");
    await expect(projects.getByRole("button", { name: /Status: All/ })).toBeVisible();
    const search = projects.getByRole("searchbox", { name: "Find projects" });
    await search.fill("Missing");
    await expect(projects.getByText("No matching projects.")).toBeVisible();
    await search.fill("cover");
    await projects.getByRole("button", { name: "More for Studio review" }).click();
    await page.getByRole("menuitem", { name: "Open chat" }).click();
    await expect(page.getByRole("textbox", { name: "Ask the main agent" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Context: Studio review" })).toBeVisible();
    await expect(welcome(page)).toHaveCount(0);
  } finally {
    await close();
  }
});

// Am Telefon liegt der Weg weiter auf jedem Schritt an derselben Stelle unten, und man wischt durch die Schritte.
test("Einstieg am Telefon: Knopf unten am selben Platz, wischen statt tippen", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    for (const [width, height] of [[402, 874], [375, 667]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto("/");
      await ready(page);
      const swipe = (by: number) => step(page).evaluate((el, x) => {
        const at = (clientX: number) => [new Touch({ identifier: 1, target: el, clientX, clientY: 300 })];
        const from = at(200), to = at(200 + x);
        el.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: from, changedTouches: from }));
        el.dispatchEvent(new TouchEvent("touchend", { bubbles: true, touches: [], changedTouches: to }));
      }, by);
      const main = async () => { const box = (await welcome(page).locator(".tour-actions [data-variant=primary]").boundingBox())!; return { width: box.width, end: Math.round(box.y + box.height) }; };
      // Auf dem iPhone SE stand die letzte Zeile unter dem Knopf. 20 px gehören dort noch der Statuszeile.
      const room = async () => (await welcome(page).locator(".tour-actions").boundingBox())!.y - Math.max(...await step(page).locator(".tour-point").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().bottom)));
      await expect(step(page)).toHaveAttribute("data-step", "welcome");
      await page.screenshot({ path: SHOTS + `phone-welcome-${width}.png` });
      if (browserName === "webkit") await welcome(page).getByRole("button", { name: /^Continue/ }).click(); else await swipe(-120);
      await expect(step(page)).toHaveAttribute("data-step", "data");
      const data = await main();
      expect(await room()).toBeGreaterThanOrEqual(20);
      expect(data.width).toBeGreaterThanOrEqual(width - 40); // 2 × 16 Rand und in WebKit am Rechner 8 für den Rollbalken
      // Darunter nur „Back“ und „Skip“, dann endet der Schirm: Vor dem ersten Ort gibt es keine Leiste.
      await expect(page.locator(".phone-dock")).toBeHidden();
      const panel = (await welcome(page).locator("xpath=ancestor::*[contains(@class,'panel')][1]").boundingBox())!, rest = panel.y + panel.height - data.end;
      expect(rest).toBeGreaterThanOrEqual(44);
      expect(rest).toBeLessThan(90);
      await page.screenshot({ path: SHOTS + `phone-welcome-data-${width}.png` });
      await welcome(page).getByRole("button", { name: "Continue" }).click();
      await expect(step(page)).toHaveAttribute("data-step", "beta");
      const beta = await main();
      expect(await room()).toBeGreaterThanOrEqual(20);
      expect(beta.end).toBe(data.end);
      // Rollt nur einer der Schritte, nimmt der Rollbalken eines Browsers am Rechner ihm 8 px. Am Telefon liegt er darüber.
      expect(Math.abs(beta.width - data.width)).toBeLessThanOrEqual(8);
      if (browserName === "webkit") { // WebKit lässt Skripte keine Touch-Ereignisse bauen.
        for (const name of ["data", "welcome"]) { await welcome(page).getByRole("button", { name: "Back" }).click(); await expect(step(page)).toHaveAttribute("data-step", name); }
        continue;
      }
      // Schräg ist Rollen, kein Schritt.
      await swipe(-40);
      await expect(step(page)).toHaveAttribute("data-step", "beta");
      await swipe(120);
      await expect(step(page)).toHaveAttribute("data-step", "data");
      await swipe(120);
      await expect(step(page)).toHaveAttribute("data-step", "welcome");
    }
    // Die Wahl: vier kleine Tische, zwei nebeneinander, jeder groß genug für den Daumen.
    await page.setViewportSize({ width: 402, height: 874 });
    await toStart(page);
    const desks = await welcome(page).locator(".welcome-template").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, h: r.height, end: r.bottom }; }));
    expect(new Set(desks.map((d) => d.x)).size).toBe(2);
    expect(new Set(desks.map((d) => d.y)).size).toBe(2);
    expect(Math.min(...desks.map((d) => d.h))).toBeGreaterThanOrEqual(44);
    await page.screenshot({ path: SHOTS + "phone-welcome-start-402.png" });
  } finally {
    await close();
  }
});

// Charakter der Website im Einstieg (Elija, 25.12.2026): Der Tisch bleibt auch in Dunkel hell, darauf muss alles lesbar
// sein. Durchgestrichenes wird nicht vorgelesen, und Punkte und Unterkante des Tischs springen nicht von Schritt zu Schritt.
test("Einstieg: Tisch in Dunkel lesbar, Titel ohne das Durchgestrichene, nichts springt", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!, true, false);
  try {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.addInitScript(() => localStorage.setItem("based.appearance", JSON.stringify({ theme: "system" })));
    await page.goto("/");
    const start = page.getByTestId("workspace-start");
    const light = (sel: string) => page.locator(sel).first().evaluate((el) => {
      const c = document.createElement("canvas").getContext("2d")!;
      c.fillStyle = getComputedStyle(el).color;
      c.fillRect(0, 0, 1, 1);
      return Math.max(...c.getImageData(0, 0, 1, 1).data.slice(0, 3));
    });
    await expect(start.getByRole("heading", { level: 1 })).toBeVisible();
    for (const sel of ["h1", ".welcome-lead", ".welcome-choices button:nth-child(2)"]) expect(await light(`.workspace-start ${sel}`), sel).toBeLessThan(110);
    // Auch die Hinweise unter den Feldern der Anmeldung sind auf dem Tisch lesbar (vorher Grau auf Gelb, 25.12.)
    await start.getByRole("button", { name: "Open an existing workspace" }).click();
    await start.getByRole("button", { name: "Sign in with email" }).click();
    await start.getByRole("button", { name: "Have a code?" }).click();
    await expect(start.getByText("At least 12 characters.")).toBeVisible();
    expect(await light('.workspace-start span:text-is("At least 12 characters.")'), "hint").toBeLessThan(90);
    await start.getByRole("button", { name: "Back", exact: true }).click();
    await start.getByRole("button", { name: "Start on this device" }).click();
    await ready(page);
    const places: string[] = [];
    for (const [s, title] of [["welcome", "Welcome to Based"], ["data", "Your data stays on this device"], ["models", "Bring your own brains"], ["team", "Meet your team"], ["context", "Bring what they know"], ["apps", "One memory for all of them"], ["beta", "This is a beta"], ["start", "How do you want to start?"]] as const) {
      await expect(step(page)).toHaveAttribute("data-step", s);
      await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
      for (const sel of ["h1", ".welcome-lead"]) expect(await light(`.desk ${sel}`), `${s} ${sel}`).toBeLessThan(110);
      expect(await welcome(page).evaluate((el) => el.scrollWidth - el.clientWidth), s).toBeLessThanOrEqual(0);
      if (s === "welcome") {
        // Breitere Systemschrift oder „Based Notes“ im Titel: der Text bekommt den Platz, die Figur gibt nach (WebKit-CI, 25.12.)
        const heights = await page.evaluate(() => {
          const desk = document.querySelector(".desk")!, title = desk.querySelector("h1")!, before = desk.getBoundingClientRect().height;
          title.style.letterSpacing = "0.12em";
          const wide = desk.getBoundingClientRect().height, over = desk.scrollWidth - desk.clientWidth;
          title.style.letterSpacing = "";
          return { before, wide, over };
        });
        expect(heights.wide).toBe(heights.before);
        expect(heights.over).toBeLessThanOrEqual(0);
      }
      places.push(await page.evaluate(() => [Math.round(document.querySelector(".tour-dots")!.getBoundingClientRect().top), Math.round(document.querySelector(".desk")!.getBoundingClientRect().bottom)].join(" ")));
      if (s !== "start") await welcome(page).locator(".tour-next button").click();
    }
    expect(new Set(places).size, places.join(" | ")).toBe(1);
  } finally {
    await close();
  }
});
