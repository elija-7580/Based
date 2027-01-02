// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Browser räumen Speicher (volle Platte, „Websitedaten löschen“) oder geben keinen her. Based sagt dann, was los ist:
// nie eine leere Willkommensseite ohne ein Wort, nie „Saved“, wenn nichts gespeichert wird.
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fullShell } from "./full-shell.js";

let ctx: BrowserContext;
let dir: string;
// WebKit hat OPFS nur in einem dauerhaften Profil (wie storage.spec.ts).
const open = async (playwright: typeof import("@playwright/test"), browserName: "chromium" | "webkit" | "firefox", baseURL: string, viewport = { width: 1280, height: 820 }, serviceWorkers: "allow" | "block" = "allow") => {
  dir = mkdtempSync(join(tmpdir(), "based-loss-"));
  ctx = await playwright[browserName].launchPersistentContext(dir, { baseURL, viewport, serviceWorkers });
  return ctx.pages()[0] ?? ctx.newPage();
};
test.afterEach(async () => {
  await ctx.close();
  rmSync(dir, { recursive: true, force: true });
});
const ready = async (page: Page, path: string) => {
  await page.goto(path);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
};
type Client = { command(c: object): Promise<string>; settled(): Promise<unknown>; getState(): { outline?: { nodes: Record<string, unknown> } } };
const makePage = (page: Page, title: string) => page.evaluate(async (t) => {
  const { client } = (globalThis as unknown as { __based: { client: Client } }).__based;
  return client.command({ op: "createPage", title: t });
}, title);
const notice = (page: Page) => page.getByTestId("storage-alert");
/** Kein Platz auf dem Gerät: Der Store bekommt keinen Ordner und arbeitet nur im Arbeitsspeicher. */
async function noRoom(page: Page) {
  await page.addInitScript(() => { (globalThis as { __basedStorageAlert?: boolean }).__basedStorageAlert = true; });
  await page.route(/store\.worker[^/]*\.js/, async (route) => {
    const r = await route.fetch();
    await route.fulfill({ response: r, body: `StorageManager.prototype.getDirectory = () => Promise.reject(new DOMException("No space available for this operation"));\n${await r.text()}` });
  });
}

test("Workspace weg beim Start: Based sagt es; erster Besuch und geleerter Workspace bleiben still", async ({ playwright, browserName, baseURL }) => {
  const page = await open(playwright as never, browserName, baseURL!);
  await ready(page, "/#home");
  await expect(notice(page)).toHaveCount(0);
  const id = await makePage(page, "Precious");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("based.workspaceHere"))).toContain("content");

  // Alles selbst gelöscht: kein Verlust.
  await page.evaluate(async () => {
    const { client } = (globalThis as unknown as { __based: { client: Client } }).__based;
    const ids = Object.keys(client.getState().outline!.nodes);
    await client.command({ op: "trash", ids });
    await client.command({ op: "deleteForever", ids });
  });
  await page.goto("/manifest.webmanifest");
  await ready(page, "/#home");
  await expect(notice(page)).toHaveCount(0);

  // Der Browser hat den Speicher geräumt, localStorage blieb. Der alte Worker lässt die Dateien erst kurz danach los.
  await page.goto("/manifest.webmanifest");
  await expect.poll(() => page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    return root.removeEntry(".based-sahpool", { recursive: true }).then(() => "gone", (e: Error) => e.name);
  })).toBe("gone");
  await ready(page, "/#page-" + id);
  await expect(notice(page)).toHaveAttribute("data-kind", "missing");
  await expect(page.getByText("This page isn’t on this device any more.")).toBeVisible();
  await expect(page.getByText("This page was deleted.")).toHaveCount(0);
  await page.goto("/manifest.webmanifest");
  await ready(page, "/#home");
  await expect(notice(page)).toBeVisible();
  await notice(page).getByRole("button", { name: "Import an archive…" }).click();
  await expect(page.getByRole("dialog", { name: "Import" })).toBeVisible();
  await page.getByRole("dialog", { name: "Import" }).getByRole("button", { name: "Close", exact: true }).last().click();
  await notice(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(notice(page)).toHaveCount(0);
  await page.goto("/manifest.webmanifest");
  await ready(page, "/#home");
  await expect(notice(page)).toHaveCount(0);
});

for (const [width, height] of [[1280, 820], [393, 852]] as const) {
  test(`Kein Platz beim ersten Besuch: der Hinweis steht, bis es wieder geht · ${width}`, async ({ playwright, browserName, baseURL }) => {
    const page = await open(playwright as never, browserName, baseURL!, { width, height }, "block"); // sonst holt mal der Service Worker den Store-Worker, an `route` vorbei
    await noRoom(page);
    await ready(page, "/#home");
    await expect(notice(page)).toHaveAttribute("data-kind", "full");
    await expect(notice(page)).toContainText("nothing is saved");
    await expect(notice(page)).toBeInViewport();
    const asked: string[] = [];
    page.on("dialog", (d) => { asked.push(d.type()); void d.accept(); });
    await makePage(page, "Speech");
    await page.locator("body").click({ position: { x: 5, y: height - 5 } }); // der Browser fragt nur nach einer Eingabe
    await page.reload();
    expect(asked).toEqual(["beforeunload"]);
    // Auch nach dem Neuladen steht der Hinweis. Ohne dieses Warten endete der Test, während `route` den Worker noch holte.
    await expect(notice(page)).toHaveAttribute("data-kind", "full");
  });
}

// #978: Der Knopf warf einen offenen Termin ohne Frage weg. In der Mac-App gibt es kein `beforeunload`, dort fragte niemand.
for (const mac of [false, true]) {
  test(`„Reload“ im Hinweis klärt erst, was offen ist${mac ? " · ohne beforeunload wie in der Mac-App" : ""}`, async ({ playwright, browserName, baseURL }) => {
    const page = await open(playwright as never, browserName, baseURL!, undefined, "block");
    await noRoom(page);
    if (mac) await page.addInitScript(() => addEventListener("beforeunload", (e) => e.stopImmediatePropagation(), true));
    const asked: string[] = [];
    page.on("dialog", (d) => { asked.push(d.type()); void d.accept(); });
    await ready(page, "/#calendar");
    await expect(notice(page)).toHaveAttribute("data-kind", "full");
    await page.evaluate(() => { (globalThis as { sameWindow?: boolean }).sameWindow = true; });
    const same = () => page.evaluate(() => (globalThis as { sameWindow?: boolean }).sameWindow === true);
    const reload = notice(page).getByRole("button", { name: "Reload" });

    await page.getByTestId("area-topbar").getByRole("button", { name: "New event" }).click();
    const title = page.getByTestId("event-dialog").getByRole("textbox", { name: "Title" });
    await title.fill("Piano lesson");
    await reload.click();
    const draft = page.getByRole("dialog", { name: "Unsaved changes" });
    await expect(draft).toContainText("“Piano lesson” has changes");
    await draft.getByRole("button", { name: "Keep editing" }).click();
    await expect(title).toHaveValue("Piano lesson");

    // Gespeichert ist der Termin hier nur in diesem Fenster: Das sagt die zweite Frage, und der Export steht daneben.
    await reload.click();
    await draft.getByRole("button", { name: "Save" }).click();
    const lesson = page.getByTestId("calendar-screen").getByText("Piano lesson");
    await expect(lesson.first()).toBeVisible();
    const only = page.getByRole("dialog", { name: "Reload without saving?" });
    await expect(only).toContainText("only in this window");
    await only.getByRole("button", { name: "Export…" }).click();
    const exporting = page.getByRole("dialog", { name: /^Export/ });
    await expect(exporting.getByRole("radio", { name: /Based archive/ })).toBeChecked();
    const [archive] = await Promise.all([page.waitForEvent("download"), exporting.getByRole("button", { name: "Export", exact: true }).click()]);
    const rescued = readFileSync((await archive.path())!);
    await exporting.getByRole("button", { name: "Done" }).click();
    await reload.click();
    await only.getByRole("button", { name: "Cancel" }).click();
    await expect(only).toBeHidden();
    expect(await same()).toBe(true);

    await reload.click();
    await only.getByRole("button", { name: "Reload anyway" }).click();
    await expect.poll(() => same().catch(() => true)).toBe(false);
    // Nichts mehr offen: keine Frage, auch nicht die des Browsers.
    await expect(notice(page)).toHaveAttribute("data-kind", "full");
    await page.evaluate(() => { (globalThis as { sameWindow?: boolean }).sameWindow = true; });
    await reload.click();
    await expect.poll(() => same().catch(() => true)).toBe(false);
    await expect(notice(page)).toHaveAttribute("data-kind", "full");
    expect(asked).toEqual([]);

    // Der gerettete Export bringt den Termin zurück, den das Neuladen verworfen hat.
    await expect(page.getByTestId("calendar-empty")).toBeVisible();
    await expect(lesson).toHaveCount(0);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
    await page.getByRole("button", { name: "Import…" }).click();
    const importing = page.getByRole("dialog", { name: "Import" });
    await importing.getByLabel("Choose files to import").setInputFiles({ name: "Workspace.based.zip", mimeType: "application/zip", buffer: rescued });
    await expect(importing.getByTestId("import-summary")).toBeVisible({ timeout: 30_000 });
    await importing.getByRole("button", { name: "Done" }).click();
    await page.evaluate(() => { location.hash = "#calendar"; });
    await expect(lesson.first()).toBeVisible();
  });
}

test("Websitedaten gelöscht, während Based offen ist: nicht mehr „On this device“", async ({ playwright, browserName, baseURL }) => {
  test.skip(browserName !== "chromium", "nur über das Protokoll von Chromium zu löschen");
  const page = await open(playwright as never, browserName, baseURL!);
  await ready(page, "/#home");
  await makePage(page, "One");
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Storage.clearDataForOrigin", { origin: new URL(baseURL!).origin, storageTypes: "all" });
  await makePage(page, "Two");
  await expect(notice(page)).toHaveAttribute("data-kind", "gone", { timeout: 25_000 });
  await expect(page.getByTestId("sync-status")).toHaveAttribute("data-state", "memory");
  await notice(page).getByRole("button", { name: "Export…" }).click();
  await expect(page.getByRole("dialog", { name: /Export/ })).toBeVisible();
});

test("Erster Besuch, dann offline: noch nie geöffnete Ansichten gehen auf", async ({ playwright, browserName, baseURL }) => {
  const page = await open(playwright as never, browserName, baseURL!);
  await fullShell(ctx);
  await ready(page, "/#prefs-account");
  await expect(page.getByTestId("web-app-status")).toHaveText("Ready", { timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await ctx.setOffline(true);
  for (const [route, heading] of [["chat", "Ask Based"], ["trash", "Trash"]] as const) {
    await page.evaluate((r) => { location.hash = r; }, route);
    await expect(page.getByRole("main").getByRole("heading", { name: heading }).first()).toBeVisible();
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  }
});
