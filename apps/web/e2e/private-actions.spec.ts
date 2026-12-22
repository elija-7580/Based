// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

for (const [width, height] of [[900,600],[1280,820],[1728,1000],[390,844]] as const) {
  for (const theme of ["light","dark"] as const) {
    test("Private actions " + width + " " + theme, async ({ page, browserName }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript(theme => {
        localStorage.setItem("based.appearance", JSON.stringify({ theme }));
        localStorage.setItem("based.sync", JSON.stringify({ url: location.origin, token: "private-ui-test" }));
      }, theme);
      const action = { id: "verify", title: "Verify account", fields: ["Access token", "Reference number"], destination: "POST https://api.example.org/verify" };
      const latest = { id: "36040b65-e88c-4a60-a01e-34cf6341f825", action: action.id, status: "pending" };
      let requested = false;
      await page.route("**/private-actions/v1", async route => {
        const req = route.request();
        if (req.method() === "GET") return route.fulfill({ json: { ownerOrigin: "https://approval.test", actions: [{ ...action, ...(requested && { latest }) }] } });
        expect(req.postDataJSON()).toEqual({ op: "request", action: "verify" });
        requested = true;
        return route.fulfill({ json: latest });
      });
      await page.goto("/#chat");
      await expect(page.getByRole("button", { name: "Schedule", exact: true })).toBeVisible();
      // ohne verbundenes Gerät kein Knopf, der nur in einen leeren Dialog führt
      await expect(page.getByRole("button", { name: "Devices", exact: true })).toHaveCount(0);
      await page.getByRole("button", { name: "Private actions", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Private actions" });
      await expect(dialog.getByText(/Reference number/)).toBeVisible();
      await expect(dialog.locator("input,textarea")).toHaveCount(0);
      await dialog.getByRole("button", { name: "Request action" }).click();
      await expect(dialog.getByText(/Last request · pending/)).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Request action" })).toBeDisabled();
      await expect(dialog.getByText("https://approval.test", { exact: true })).toBeVisible();
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      if (browserName === "chromium" && process.env.BASED_SCREENSHOTS === "1") {
        await page.screenshot({ path: "../../docs/design/screens/private-" + width + "-" + theme + ".png" });
      }
      latest.status = "succeeded";
      await dialog.getByRole("button", { name: "Refresh" }).click();
      await expect(dialog.getByText(/Last request · succeeded/)).toBeVisible();
      await dialog.getByRole("button", { name: "Done" }).click();
      await expect(dialog).toBeHidden();
    });
  }
}

test("Private actions approval uses a separate origin and clears input", async ({ page }) => {
  const origin = "https://approval.test";
  const secret = "test-manual-value";
  // Browser UI contract. Real WebAuthn verification runs in private-actions-flow.mjs.
  await page.addInitScript(() => {
    Object.defineProperty(window, "PublicKeyCredential", { value: { parseRequestOptionsFromJSON: (options: unknown) => options } });
    Object.defineProperty(navigator, "credentials", { value: { get: async () => ({ toJSON: () => ({ id: "browser-fixture" }) }) } });
  });
  const job = { id: "request", title: "Submit form", action: "submit", agent: "chat", scope: "owner", destination: "POST https://api.test/send",
    slots: [{ label: "Insurance number", key: "number", from: "prompt" }], status: "pending", expires: Date.now()+300000 };
  await page.route(origin + "/**", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === "GET") {
      const file = path === "/" ? "index.html" : path.slice(1);
      if (!["index.html","owner.mjs","owner.css"].includes(file)) return route.abort();
      return route.fulfill({ body: await readFile("../../deploy/private-actions/src/" + file),
        contentType: file.endsWith("mjs") ? "text/javascript" : file.endsWith("css") ? "text/css" : "text/html" });
    }
    expect(req.headers().origin).toBe(origin);
    const body = req.postDataJSON();
    if (path === "/options") {
      if (body.purpose === "approve") expect(body.binding).toMatch(/^[a-f0-9]{64}$/);
      return route.fulfill({ json: { ticket: "fixture", options: {} } });
    }
    if (path === "/verify") return route.fulfill({ json: { session: "temporary" } });
    expect(req.headers().authorization).toBe("Bearer temporary");
    if (body.op === "approve") {
      expect(body).toEqual({ op: "approve", id: job.id, manual: [{ key: "number", value: secret }], standing: false,
        proof: { ticket: "fixture", response: { id: "browser-fixture" } } });
      job.status = "running";
    }
    return route.fulfill({ json: { jobs: [job], grants: [] } });
  });
  await page.goto(origin);
  await page.getByText("Unlock with passkey").click();
  await page.getByLabel(/Insurance number/).fill(secret);
  await expect(page.getByText(/Allow repeats/)).toHaveCount(0);
  await page.getByText("Approve once").click();
  await expect(page.getByText("chat · running")).toBeVisible();
  await expect(page.locator("input")).toHaveValue("");
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toEqual(0);
  expect(await page.content()).not.toContain(secret);
  await page.getByText("Lock", { exact: true }).click();
  await expect(page.getByText("Unlock with passkey")).toBeVisible();
});
