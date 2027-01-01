// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";

test("Google server consent opens from Settings before Mail has loaded, with Contacts off", async ({ page }) => {
  test.setTimeout(150_000);
  const url = "http://127.0.0.1:47999";
  await page.addInitScript(server => {
    localStorage.setItem("based.ai", "true");
    localStorage.setItem("based.sync", JSON.stringify({ url: server, token: "test" }));
  }, url);
  await page.routeWebSocket("ws://127.0.0.1:47999/**", () => {});
  await page.route(url + "/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes("/wait")) await new Promise(resolve => setTimeout(resolve, 1000));
    await route.fulfill({ headers: { "access-control-allow-origin": "*" },
      json: path.endsWith("/gmail/config") ? { configured: false, contactsAvailable: true, includeContacts: false, workspaceServices: [] }
        : path.endsWith("/sync/v2/pull") ? { records: [], deletions: [], more: false, next: 0 }
        : path.includes("/wait") ? { seq: 1, events: [] } : { accounts: [] } });
  });
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto("/#prefs-connections");
  await page.getByTestId("connections").waitFor({ timeout: 120_000 });
  // Abnahme K2: Gmail ist ein eigenes Angebot in der Gruppe „Google“ (vorher im Menü „Google services“).
  await page.getByRole("button", { name: "Connect Gmail", exact: true }).click();
  const form = page.getByTestId("mail-google-form");
  const include = form.getByRole("checkbox", { name: /Include Google Contacts/ });
  await expect(include).toHaveCount(1);
  await expect(include).not.toBeChecked();
  await expect(form).toHaveCSS("display", "flex");
  await form.getByText("Include Google Contacts", { exact: true }).click();
  await expect(include).toBeChecked();
  await expect(form.getByText(/Ask your administrator/)).toBeVisible();
  await expect(form.locator("input[type=password]")).toHaveCount(0);
  await form.getByRole("button", { name: "Set up Google manually" }).click();
  await expect(form.getByRole("link", { name: "People API" })).toBeVisible();
  const tools = form.getByRole("checkbox", { name: /Include Workspace chat tools/ });
  await expect(tools).not.toBeChecked();
  await form.getByText("Include Workspace chat tools", { exact: true }).click();
  const group = form.getByRole("group", { name: "Tools with Gmail" });
  await expect(group.getByRole("checkbox")).toHaveCount(6);
  await expect(group.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await group.getByText("Google Docs", { exact: true }).click();
  await expect(group.getByRole("checkbox", { checked: true })).toHaveCount(1);
  const action = form.getByRole("button", { name: "Sign in with Google" });
  await expect(action).toBeDisabled();
  // Felder auf der Seite: WebKit rollt beim Anhaken weniger weit mit als Chromium, der Knopf wird hingeholt.
  await action.scrollIntoViewIfNeeded();
  await expect(action).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 390, height: 844 });
  // Die Felder stehen auf der Seite (kein Fenster mit festem Fuß): nach dem Verkleinern ist der Knopf durch Scrollen
  // erreichbar und steht ganz in der Breite.
  await action.scrollIntoViewIfNeeded();
  await expect(action).toBeInViewport({ ratio: 1 });
  // The form itself uses negative margins for the focus ring. Check the two actual scroll containers.
  for (const surface of [page.getByTestId("connection-dialog"), form.locator(".mail-form-fields")]) {
    expect(await surface.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
});
