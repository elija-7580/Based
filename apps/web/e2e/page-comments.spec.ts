// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { fork } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

test("Besitzer kommentiert ohne Verbindung; die Zahl steht am Knopf und bleibt nach Neuladen", async ({ playwright, browserName, baseURL }) => {
  // Dauerhaftes Profil: im flüchtigen speichert WebKit nichts (BSD-416, persist-reload.spec.ts).
  const dir = mkdtempSync(join(tmpdir(), "based-comments-"));
  const ctx = await playwright[browserName].launchPersistentContext(dir, { baseURL: baseURL! });
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    // Ein Server ist eingetragen, aber nicht erreichbar.
    await page.goto("/#prefs-sync");
    await page.getByLabel("Server URL").fill("http://127.0.0.1:9");
    await page.getByLabel("Token").fill("test-token-0123456789");
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    const id = await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: object): Promise<string> } } }).__based.client.command({ op: "createPage", title: "Offer" }));
    await page.goto("/#page-" + id);
    await page.getByRole("button", { name: "Page comments" }).click();
    const dialog = page.getByRole("dialog", { name: "Comments" });
    await dialog.getByLabel("New comment").fill("Price is missing");
    await dialog.getByRole("button", { name: "Post comment" }).click();
    await expect(dialog.getByText("Price is missing")).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).last().click();
    await expect(page.getByRole("button", { name: "Page comments, 1" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Page comments, 1" })).toBeVisible();
  } finally {
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Kommentar bearbeiten, beantworten, erledigen, wieder öffnen und löschen", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const id = await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: object): Promise<string> } } }).__based.client.command({ op: "createPage", title: "Offer" }));
  await page.goto("/#page-" + id);
  await page.getByRole("button", { name: "Page comments" }).click();
  const dialog = page.getByRole("dialog", { name: "Comments" });
  const count = (n: number) => expect(page.locator(n ? `button[aria-label="Page comments, ${n}"]` : 'button[aria-label="Page comments"]')).toBeAttached();
  await dialog.getByLabel("New comment").fill("Prise is missing");
  await dialog.getByRole("button", { name: "Post comment" }).click();
  await expect(dialog.getByText("Prise is missing")).toBeVisible();

  await dialog.getByRole("button", { name: "Actions for comment by Owner" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await expect(dialog.getByLabel("Edit comment")).toBeFocused();
  await expect(dialog.getByLabel("New comment")).toHaveCount(0);
  await dialog.getByLabel("Edit comment").fill("Price is missing");
  // ⌘↩ speichert die Bearbeitung, statt einen neuen Kommentar abzuschicken.
  await dialog.getByLabel("Edit comment").press("ControlOrMeta+Enter");
  await expect(dialog.getByTestId("page-comment")).toHaveCount(1);
  await expect(dialog.getByTestId("page-comment")).toContainText("Price is missing");
  await expect(dialog.getByTestId("page-comment")).toContainText("edited");

  await dialog.getByRole("button", { name: "Reply" }).click();
  await expect(dialog.getByLabel(/^Reply to Owner/)).toBeFocused();
  await page.keyboard.type("Added");
  await dialog.getByRole("button", { name: "Post reply" }).click();
  await expect(dialog.getByTestId("page-comment")).toHaveCount(2);
  await count(2);

  await dialog.getByRole("button", { name: "Resolve", exact: true }).click();
  await expect(dialog.getByText("No open comments.")).toBeVisible();
  await count(0);
  await dialog.getByRole("button", { name: "Show resolved (1)" }).click();
  await expect(dialog.getByText(/^Resolved by Owner/)).toBeVisible();
  await dialog.getByRole("button", { name: "Reopen" }).click();
  await expect(dialog.getByRole("button", { name: "Resolve", exact: true })).toBeVisible();
  await count(2);

  await dialog.getByRole("button", { name: "Actions for comment by Owner" }).first().click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Delete this thread?");
  await confirm.getByRole("button", { name: "Delete" }).click();
  await expect(dialog.getByText("No comments yet.")).toBeVisible();
  await count(0);
});

test("Gast kann über die Freigabe kommentieren, lesender Gast nur lesen", async ({ page, baseURL }) => {
  const child = fork("test/comments-browser.ts", [baseURL!], {
    cwd: fileURLToPath(new URL("../../server", import.meta.url)), execArgv: ["--import", "tsx"],
  });
  try {
    const fixture = await new Promise<{ url: string; pageID: string; comment: string; view: string }>((resolve, reject) => {
      child.once("message", resolve);
      child.once("error", reject);
      child.once("exit", code => reject(new Error("Testserver beendet " + code)));
    });
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const result = await page.evaluate(async ({ url, pageID, comment, view }) => {
      const path = url + "/share/v1/pages/" + pageID + "/comments";
      const post = (token: string) => fetch(path, { method: "POST", headers: {
        Authorization: "Bearer " + token, "Content-Type": "application/json",
      }, body: JSON.stringify({ body: "@main bleibt Text" }) });
      const allowed = await post(comment);
      const denied = await post(view);
      const list = await fetch(path, { headers: { Authorization: "Bearer " + view } });
      return [allowed.status, denied.status, await list.json()];
    }, fixture);
    expect(result).toMatchObject([200, 403, { canComment: false, comments: [{ author: "link", body: "@main bleibt Text" }] }]);

    // Der Besitzer erfährt davon im Eingang und kommt mit einem Klick auf die Seite.
    await page.goto("/#prefs-sync");
    await page.getByLabel("Server URL").fill(fixture.url);
    await page.getByLabel("Token").fill("test-token-0123456789");
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20000 });
    await page.goto("/#notifications");
    const row = page.getByRole("option", { name: /Guest commented/ });
    await expect(row).toContainText("Comments");
    await row.dblclick();
    await expect(page).toHaveURL(new RegExp("#page-" + fixture.pageID));
    await expect(page.getByRole("button", { name: "Page comments, 1" })).toBeVisible();
  } finally { child.kill(); }
});
