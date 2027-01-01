import { expect, test, type Page } from "@playwright/test";
import { moveCaretToEdge } from "./editor-helpers.js";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// BSD-235 Teil 2: Gast-Modus. Der Besitzer teilt eine Seite per Bearbeiten-Link; ein anderer Browser öffnet
// <web>/#/share/<Share-URL>, landet auf ?guest=<id>, sieht nur die geteilte Seite (mit Inhalt), seine Änderung
// kommt beim Server an. Das Geheimnis steht danach weder in der Adresse noch im localStorage.

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
// Je Browser ein eigener Server (die Projekte laufen parallel).
let serverURL = "";
const TOKEN = "e2e-guest-token-0123456789";
const serverDir = fileURLToPath(new URL("../../server", import.meta.url));
const owner = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "X-Based-Protocol": "3" }; // BSD-569: neue Server-Dateien sprechen Protokoll 3

let server: ChildProcess;
let dataDir: string;

// eslint-disable-next-line no-empty-pattern -- Playwright verlangt das Objektmuster
test.beforeAll(async ({}, info) => {
  const serverPort = 11_000 + webPort + (info.project.name === "webkit" ? 100 : 0);
  serverURL = `http://127.0.0.1:${serverPort}`;
  dataDir = mkdtempSync(join(tmpdir(), "based-e2e-guest-"));
  server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(serverPort), "--host", "127.0.0.1", "--public-url", `http://localhost:${webPort}`], {
    cwd: serverDir,
    env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (let i = 0; i < 150; i++) {
    try {
      if ((await fetch(`${serverURL}/health`)).ok) break;
    } catch {
      // startet noch
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  const stamp = { millis: Date.now(), counter: 0, node: "owner" };
  const block = (id: string, type: string, parent: string, sk: string, text: string) => ({ kind: "block", data: { id, type, parent, sk, text, createdAt: 0, updatedAt: 0, stamp } });
  const r = await fetch(`${serverURL}/sync/v2/push`, { method: "POST", headers: owner, body: JSON.stringify({ deletions: [], records: [
    block("11111111-1111-4111-8111-111111111111", "page", "w", "a0", "Team Wiki"),
    block("22222222-2222-4222-8222-222222222222", "text", "b:11111111-1111-4111-8111-111111111111", "a0", "Welcome to the shared wiki"),
    block("33333333-3333-4333-8333-333333333333", "page", "w", "a1", "Private Diary"),
    block("44444444-4444-4444-8444-444444444444", "text", "b:33333333-3333-4333-8333-333333333333", "a0", "secret thoughts"),
  ] }) });
  if (!r.ok) throw new Error(`push ${r.status}`);
});

test.afterAll(() => {
  server?.kill();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

test("Bearbeiten-Link öffnet den Gast-Modus: nur die geteilte Seite, Änderungen kommen an", async ({ page }) => {
  const link = await fetch(`${serverURL}/share/v1/links`, { method: "POST", headers: owner, body: JSON.stringify({ pageID: "11111111-1111-4111-8111-111111111111", kind: "access", role: "edit" }) });
  const { secret } = (await link.json()) as { secret: string };
  const shareURL = `${serverURL}/s/${secret}`;
  await page.goto("/#/share/" + encodeURIComponent(shareURL));
  await expect(page).toHaveURL(/\?guest=[0-9a-f]{16}/);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("page-content")).toContainText("Welcome to the shared wiki", { timeout: 20_000 });
  await expect(page.getByRole("treeitem", { name: "Team Wiki" })).toBeVisible();
  await expect(page.getByRole("treeitem", { name: "Private Diary" })).toHaveCount(0);
  await expect(page.getByText("secret thoughts")).toHaveCount(0);
  // Geheimnis weder in der Adresse noch im Klartext im localStorage
  expect(page.url()).not.toContain(secret);
  const stored = await page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
  expect(stored).not.toContain(secret);
  // Gast schreibt: neuer Absatz kommt beim Server an
  const editor = page.getByTestId("page-content").getByText("Welcome to the shared wiki");
  await editor.click();
  await moveCaretToEdge(editor, "end");
  await page.keyboard.type(" – edited by guest");
  await expect.poll(async () => {
    const pull = await fetch(`${serverURL}/sync/v2/pull?after=0&limit=5000`, { headers: owner });
    return JSON.stringify(await pull.json());
  }, { timeout: 20_000 }).toContain("edited by guest");
  // Neu laden: Gast-Modus bleibt (Konfiguration aus der verschlüsselten Ablage)
  await page.reload();
  await expect(page.getByTestId("page-content")).toContainText("edited by guest", { timeout: 20_000 });
});

test("Nur-Lesen-Link: Seite sichtbar, Editor und Titel gesperrt (BSD-235)", async ({ page }) => {
  const res = await fetch(`${serverURL}/share/v1/links`, { method: "POST", headers: owner, body: JSON.stringify({ pageID: "11111111-1111-4111-8111-111111111111", kind: "access", role: "view" }) });
  const link = (await res.json()) as { secret: string };
  await page.goto("/#/share/" + encodeURIComponent(`${serverURL}/s/${link.secret}`));
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const content = page.getByTestId("page-content");
  await expect(content).toContainText("Welcome to the shared wiki", { timeout: 20_000 });
  await expect(content.locator("[contenteditable='true']")).toHaveCount(0);
  await expect(page.getByLabel("Page title")).not.toBeEditable();
  // #789: Die Suche im Gast-Tab bleibt auf freigegebene Seiten beschränkt.
  await page.keyboard.press("ControlOrMeta+k");
  const search = page.getByRole("dialog", { name: "Quick Find" });
  const input = search.getByRole("combobox", { name: "Search pages" });
  await input.fill("Team Wiki");
  await expect(search.getByRole("option", { name: /Team Wiki/ })).toBeVisible();
  await expect(search.getByLabel("Content type")).toHaveCount(0);
  await input.fill("Private Diary");
  await expect(search.getByTestId("qf-none")).toBeVisible();
  await expect(search.getByRole("listbox", { name: "Results" }).getByRole("option")).toHaveCount(0);
  await input.press("Escape");
  await expect(search).toBeHidden();
  // Gast-Oberfläche: ein Abschnitt ohne „+“, keine Teamspaces, kein Papierkorb-Knopf an der Seite, Status „Shared link“
  const nav = page.getByRole("navigation", { name: "Workspace" });
  await expect(nav.getByText("Shared with you")).toBeVisible();
  await expect(nav.getByText("Create a teamspace")).toHaveCount(0);
  await expect(nav.getByRole("button", { name: /^New page in/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Move to Trash" })).toHaveCount(0);
  await expect(page.getByTestId("sync-status")).toContainText("Shared link");
  // BSD-402: kein „Share“, keine Favoriten; im „…“-Menü nur, was nicht schreibt
  await expect(page.getByRole("button", { name: "Share", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Favorites$/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Page menu" }).click();
  const pageMenu = page.getByRole("menu", { name: "Page menu" });
  await expect(pageMenu.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
  await expect(pageMenu.getByRole("menuitem", { name: "Version history" })).toBeVisible();
  for (const name of ["Duplicate", "Move to…", "Move to Trash", "Add to Favorites"]) await expect(pageMenu.getByRole("menuitem", { name })).toHaveCount(0);
  await expect(pageMenu.getByRole("menuitemcheckbox", { name: /Lock page|Full width/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(pageMenu).toHaveCount(0);
  // Abnahme Gast (22.12.2026): Einstellungen sind ein Bereich des Besitzers – der Gast hat weder den Knopf noch die
  // Adresse. Der Link ist die Verbindung; der Status unten nennt sie („Shared link“), ohne in die Einstellungen zu führen.
  await expect(page.getByRole("button", { name: "Settings" })).toHaveCount(0);
  await page.evaluate(() => { location.hash = "#prefs-sync"; });
  await expect(page).toHaveURL(/#page-11111111/);
  await expect(page.getByTestId("sync-guest")).toHaveCount(0);
  await expect(page.getByLabel("Token")).toHaveCount(0);
  await page.getByRole("treeitem", { name: "Team Wiki" }).click();
  await expect(content).toContainText("Welcome to the shared wiki");
  if (process.env.BASED_SCREENSHOTS === "1" && test.info().project.name === "chromium") {
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await page.reload();
      await expect(content).toContainText("Welcome to the shared wiki", { timeout: 20_000 });
      for (const [w, h, suffix] of [[1280, 820, ""], [900, 600, "-900"], [1728, 1000, "-1728"]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(150);
        await page.screenshot({ path: `test-results/screens/web-guest-view-only-${theme}${suffix}.png` });
      }
      // BSD-402: „…“-Menü des Gasts (nur Einträge, die nichts schreiben)
      await page.setViewportSize({ width: 1280, height: 820 });
      await page.getByRole("button", { name: "Page menu" }).click();
      await expect(page.getByRole("menu", { name: "Page menu" })).toBeVisible();
      await page.waitForTimeout(150);
      await page.screenshot({ path: `test-results/screens/web-guest-view-only-menu-${theme}.png` });
      await page.keyboard.press("Escape");
    }
  }
});

test("Teil 3: widerrufener Link zeigt „This link no longer works“ statt eines leeren Gast-Arbeitsbereichs", async ({ page }) => {
  const res = await fetch(`${serverURL}/share/v1/links`, { method: "POST", headers: owner, body: JSON.stringify({ pageID: "11111111-1111-4111-8111-111111111111", kind: "access", role: "view" }) });
  const link = (await res.json()) as { id: string; secret: string };
  await page.goto("/#/share/" + encodeURIComponent(`${serverURL}/s/${link.secret}`));
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  expect((await fetch(`${serverURL}/share/v1/links/${link.id}/revoke`, { method: "POST", headers: owner })).ok).toBe(true);
  await page.reload();
  await expect(page.getByRole("heading", { name: "This link no longer works" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("based-root")).toHaveCount(0);
  await page.getByRole("button", { name: "Open Based" }).click();
  await expect(page).not.toHaveURL(/guest=/);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 20_000 });
});

test("Teil 3: Widerruf wirkt, während der Gast die Seite offen hat (ohne Neuladen von Hand)", async ({ page }) => {
  const res = await fetch(`${serverURL}/share/v1/links`, { method: "POST", headers: owner, body: JSON.stringify({ pageID: "11111111-1111-4111-8111-111111111111", kind: "access", role: "edit" }) });
  const link = (await res.json()) as { id: string; secret: string };
  await page.goto("/#/share/" + encodeURIComponent(`${serverURL}/s/${link.secret}`));
  await expect(page.getByTestId("page-content")).toContainText("Welcome to the shared wiki", { timeout: 20_000 });
  expect((await fetch(`${serverURL}/share/v1/links/${link.id}/revoke`, { method: "POST", headers: owner })).ok).toBe(true);
  // Zurück ins Fenster (oder der nächste Sync-Fehler, spätestens der Takt) → Hinweis statt weiter bearbeitbarer Seite
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("heading", { name: "This link no longer works" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("page-content")).toHaveCount(0);
});

test("BSD-282: Gast mit „Can edit“ bekommt kein endgültiges Löschen angeboten", async ({ page }) => {
  const link = await fetch(`${serverURL}/share/v1/links`, { method: "POST", headers: owner, body: JSON.stringify({ pageID: "11111111-1111-4111-8111-111111111111", kind: "access", role: "edit" }) });
  const { secret } = (await link.json()) as { secret: string };
  await page.goto("/#/share/" + encodeURIComponent(`${serverURL}/s/${secret}`));
  await expect(page).toHaveURL(/\?guest=[0-9a-f]{16}/);
  await expect(page.getByTestId("page-content")).toContainText("Welcome to the shared wiki", { timeout: 20_000 });
  const go = (r: unknown) => page.evaluate((route) => (globalThis as unknown as { __based: { history: { navigate(r: unknown): void } } }).__based.history.navigate(route), r);
  // Abnahme Gast (22.12.2026): Einstellungen → Workspace („Empty Trash…“) gibt es für Gäste nicht mehr; die Adresse
  // führt zurück auf die geteilte Seite.
  await go({ name: "settings", page: "workspace" });
  await expect(page).toHaveURL(/#page-11111111/);
  await expect(page.getByRole("button", { name: "Empty Trash…" })).toHaveCount(0);
  // Papierkorb: Hinweis statt „endgültig löschen“
  await go({ name: "trash" });
  // Runde 3: dieser Server lässt dem Gast, was er selbst gelöscht hat – der Satz sagt, was er dort tun kann.
  await expect(page.getByTestId("trash-hint")).toHaveText("Pages deleted through this link. Restore them here; only the owner can delete them forever.");
  await expect(page.getByRole("button", { name: /Delete .*forever|Empty Trash/ })).toHaveCount(0);
});

test("comment grants allow replies without editing the document, view grants only read threads", async ({ page }) => {
  const pageID = "11111111-1111-4111-8111-111111111111";
  const comments = serverURL + "/share/v1/pages/" + pageID + "/comments";
  const seed = await fetch(comments, { method: "POST", headers: owner, body: JSON.stringify({ body: "Check the figures" }) });
  expect(seed.ok).toBe(true);
  for (const role of ["comment", "view"]) {
    const res = await fetch(serverURL + "/share/v1/links", {
      method: "POST", headers: owner, body: JSON.stringify({ pageID, kind: "access", role }),
    });
    const { secret } = await res.json() as { secret: string };
    await page.goto("about:blank");
    await page.goto("/#/share/" + encodeURIComponent(serverURL + "/s/" + secret));
    await expect(page.getByTestId("page-content")).toContainText("Welcome to the shared wiki", { timeout: 20000 });
    await expect(page.getByTestId("page-content").locator("[contenteditable='true']")).toHaveCount(0);
    await page.getByRole("button", { name: "Page comments" }).click();
    const dialog = page.getByTestId("page-discussion");
    const thread = dialog.locator(".discussion-thread").filter({ hasText: "Check the figures" }).last();
    await expect(thread).toBeVisible();
    if (role === "comment") {
      await thread.getByText("Reply", { exact: true }).click();
      await dialog.locator("textarea").fill("Checked by guest");
      await dialog.getByText("Post reply").click();
    } else {
      await expect(dialog.locator("textarea")).toHaveCount(0);
      await expect(dialog.getByText("Reply", { exact: true })).toHaveCount(0);
    }
    await expect(thread).toContainText("Checked by guest");
    await expect(page.getByTestId("page-content")).not.toContainText("Checked by guest");
  }
});

test("Eingeladene schreiben live mit und sind mit Namen zu sehen; wer nur lesen darf, sieht live zu", async ({ browser, baseURL, browserName }) => {
  test.setTimeout(150_000);
  const wiki = "11111111-1111-4111-8111-111111111111", line = "Welcome to the shared wiki";
  const access = async (role: "edit" | "view") => {
    const r = await fetch(`${serverURL}/share/v1/links`, { method: "POST", headers: owner, body: JSON.stringify({ pageID: wiki, kind: "access", role }) });
    return `/#/share/${encodeURIComponent(`${serverURL}/s/${((await r.json()) as { secret: string }).secret}`)}`;
  };
  const open = async (to: string, setUp?: (page: Page) => Promise<unknown>) => {
    const page = await (await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 820 }, serviceWorkers: "block" })).newPage();
    await setUp?.(page);
    await page.goto(to);
    await expect(page.getByTestId("page-content")).toContainText(line, { timeout: 30_000 });
    await expect(page.getByTestId("block-editor")).toHaveAttribute("data-collab", "", { timeout: 20_000 });
    return page;
  };
  const mine = await open(`/#page-${wiki}`, (p) => p.addInitScript(([url, token]) => { localStorage.setItem("based.sync", JSON.stringify({ url, token })); }, [serverURL, TOKEN]));
  const guest = await open(await access("edit"));
  const reader = await open(await access("view"));
  const at = (p: Page) => p.getByTestId("block-editor").locator("[data-block-id]", { hasText: line }).last();

  await at(guest).click();
  await moveCaretToEdge(at(guest).locator("[data-editable-id]"), "end");
  await guest.keyboard.type(" and hello from me");
  await expect(at(guest)).toContainText("and hello from me");
  for (const p of [mine, reader]) await expect(at(p)).toContainText("and hello from me", { timeout: 10_000 });
  await expect(mine.locator(".bx2-peer")).toHaveAttribute("data-peer", "Guest");
  await expect(reader.locator(".bx2-peer")).toHaveAttribute("data-peer", "Guest");
  // Oben stehen beide Gäste; der Lesende hat keine Schreibmarke
  await expect(mine.getByTestId("page-presence").locator(":scope > *")).toHaveCount(2);
  await expect(mine.getByTestId("page-presence").getByRole("button")).toHaveCount(1);

  await at(mine).click();
  await moveCaretToEdge(at(mine).locator("[data-editable-id]"), "start");
  await mine.keyboard.type("Hi! ");
  await expect(at(mine)).toContainText("Hi! Welcome to the shared wiki");
  for (const p of [guest, reader]) await expect(at(p)).toContainText("Hi! Welcome to the shared wiki", { timeout: 10_000 });
  await expect(guest.locator(".bx2-peer")).toHaveAttribute("data-peer", browserName === "webkit" ? /^Safari on / : /^Chrome on /);

  if (browserName === "chromium") for (const [width, height] of [[900, 600], [1280, 820], [1728, 1000]] as const) for (const theme of ["light", "dark"] as const) {
    await guest.setViewportSize({ width, height });
    await guest.emulateMedia({ colorScheme: theme });
    await guest.getByTestId("page-presence").getByRole("button").click();
    await guest.mouse.move(width / 2, height - 20);
    await expect(guest.locator(".bx2-peer[data-named] .bx2-peer-name")).toBeVisible();
    await guest.waitForFunction(() => document.getAnimations().every((x) => x.playState !== "running"));
    await guest.screenshot({ path: `test-results/screens/guest-live-${theme}-${width}.png` });
  }
  for (const p of [mine, guest, reader]) await p.context().close();
});
