// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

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
  } finally { child.kill(); }
});
