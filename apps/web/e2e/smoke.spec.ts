import { expect, test } from "@playwright/test";

// BSD-178: Shell lädt, Navigation, und die Darstellungs-Umschalter setzen die Wurzel-Attribute (persistiert).
// BSD-153: auf echten Daten – Erststart mit Willkommensseite statt Demo-Seite.
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
});

test("Shell mit Seitenleiste und Home", { tag: "@smoke" }, async ({ page }) => {
  await expect(page.getByTestId("based-root")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Workspace" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Good (morning|afternoon|evening|night)/);
  await expect(page.getByRole("button", { name: "Home" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("treeitem", { name: "Welcome to Based" })).toBeVisible();
  await page.getByRole("treeitem", { name: "Welcome to Based" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Based");
  await expect(page.getByTestId("page-content")).toContainText("This is your workspace");
  await expect(page.getByRole("treeitem", { name: "Welcome to Based" })).toHaveAttribute("aria-selected", "true");
});

// Codex-Review F25: Home bietet keine Wahl an, die beim Senden nicht mitgeht (früher Demo-Knöpfe „Compute“ u. a.)
test("Composer zeigt nur Wahlen, die etwas bewirken", { tag: "@smoke" }, async ({ page }) => {
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Good (morning|afternoon|evening|night)/);
  await expect(page.getByRole("button", { name: /Compute:/ })).toHaveCount(0);
});

test("Theme-, Stil- und Calm-Umschalter ändern die Wurzel-Attribute", { tag: "@smoke" }, async ({ page }) => {
  const html = page.locator("html");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Appearance" }).click();

  await page.getByRole("radio", { name: "Dark" }).click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.getByRole("radio", { name: "Bold" }).click();
  await expect(html).toHaveAttribute("data-style", "bold");
  await page.getByRole("radio", { name: "Mint" }).click();
  await expect(html).toHaveAttribute("data-marker", "mint");
  await page.getByTestId("settings-section-appearance").getByRole("radio", { name: "Compact" }).click();
  await expect(html).toHaveAttribute("data-density", "compact");
  await page.getByRole("switch", { name: "Calm mode" }).click();
  await expect(html).toHaveAttribute("data-calm", "");

  // bleibt nach dem Neuladen
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(html).toHaveAttribute("data-calm", "");

  // „Default“ gibt es auch bei Writing → Font (BSD-168): im Abschnitt Appearance wählen
  await page.getByTestId("settings-section-appearance").getByRole("radio", { name: "Default" }).click();
  await expect(html).not.toHaveAttribute("data-style", /.*/);
  await page.getByRole("switch", { name: "Calm mode" }).click();
  await expect(html).not.toHaveAttribute("data-calm", /.*/);
});

// Bis 24. 12. 2026 stand mit dem Schalter „planner auto · ready“ im Eingabefeld; der Modellknopf sagt es jetzt selbst.
test("Show agent details lässt das Eingabefeld auf Home ohne Technik-Zeile", { tag: "@smoke" }, async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Appearance" }).click();
  await page.getByRole("switch", { name: "Show agent details" }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("switch", { name: "Show agent details" })).toHaveCount(0);
  await expect(page.locator(".home-dock .composer-field")).toBeVisible();
  await expect(page.getByTestId("home-planner")).toBeVisible();
  await expect(page.getByText(/^planner /)).toHaveCount(0);
});
