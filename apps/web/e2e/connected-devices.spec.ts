// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";

for (const [width, height] of [[900,600],[1280,820],[1728,1000],[390,844]] as const) {
  for (const theme of ["light","dark"]) {
    test("control a connected browser " + width + " " + theme, async ({ page, browserName }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.setContent('<main style="font:30px system-ui;margin:12% auto;max-width:65%"><h1>Example Domain</h1><p>This domain is for use in documentation examples.</p><label>Search <input style="font:inherit" placeholder="Search this site"></label></main>');
      const frame = (await page.screenshot({ type: "jpeg" })).toString("base64");
      await page.setViewportSize({ width, height });
      await page.addInitScript(theme => {
        localStorage.setItem("based.appearance", JSON.stringify({ theme }));
        localStorage.setItem("based.sync", JSON.stringify({ url: location.origin, token: "device-ui-test" }));
      }, theme);
      let manual = false, stopped = false;
      const ops: string[] = [];
      await page.route("**/stations/v1", async route => {
        const req = route.request();
        if (req.method() === "GET") return route.fulfill({ json: { devices: [{ id: "mac", name: "MacBook", agents: ["chat"] }] } });
        const { action } = req.postDataJSON();
        ops.push(action.op);
        if (action.op === "pause") manual = true;
        if (action.op === "resume") manual = false;
        if (action.op === "stop") stopped = true;
        const status = { platform: "darwin", stopped, sessions: stopped ? [] : [{ id: "research", origin: "https://example.org", manual }],
          origins: ["https://example.org"], folders: ["Research"], apps: ["Preview"], commands: ["report"], vision: true, history: [] };
        return route.fulfill({ json: { text: JSON.stringify(status), ...(action.op === "preview" ? { jpeg: frame } : {}) } });
      });
      await page.goto("/#chat");
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await page.getByRole("button", {name:"Devices", exact:true}).click();
      const dialog = page.getByRole("dialog", { name: /Connected devices/ });
      await expect(dialog.getByText("MacBook", { exact: false }).first()).toBeVisible();
      await dialog.getByRole("button", { name: "Take over" }).click();
      await expect(dialog.getByText(/You have control/)).toBeVisible();
      const preview = dialog.getByRole("img", { name: "Live browser preview" });
      await expect(preview).toBeVisible();
      if (browserName === "chromium" && process.env.BASED_SCREENSHOTS === "1") {
        await page.screenshot({ path: "../../docs/design/screens/connected-" + width + "-" + theme + ".png" });
      }
      await preview.click();
      await expect.poll(() => ops.includes("manualClick")).toBe(true);
      await dialog.getByLabel("Private input").fill("private");
      await dialog.getByRole("button", { name: "Insert" }).click();
      await expect(dialog.getByLabel("Private input")).toHaveValue("");
      await expect.poll(() => ops.includes("manualText")).toBe(true);
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await dialog.getByRole("button", { name: "Resume agent" }).click();
      await expect(dialog.getByText("Private input")).toHaveCount(0);
      await dialog.getByRole("button", { name: "Stop access" }).click();
      await dialog.getByRole("button", { name: "Stop until restart" }).click();
      await expect(dialog.getByText(/Stopped until/)).toBeVisible();
      await dialog.getByRole("button", { name: "Done" }).click();
      await expect(dialog).toBeHidden();
    });
  }
}
