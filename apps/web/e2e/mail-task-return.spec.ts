// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { fork } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type APIRequestContext, type BrowserType } from "@playwright/test";
import { withWorkspaceOrigin } from "./persistent-workspace.js";

interface Stack { server: string; token: string; user: string; password: string; imap: number; smtp: number }

test("Mail tasks keep the calendar day and return to the original account after a restart", async ({ playwright, browserName, baseURL, request }) => {
  test.setTimeout(150_000);
  await withWorkspaceOrigin(baseURL!, origin => checkMail(playwright[browserName], request, origin));
});

async function checkMail(browser: BrowserType, request: APIRequestContext, baseURL: string) {
  const dir = mkdtempSync(join(tmpdir(), "based-mail-return-"));
  const child = fork("test/real-stack.ts", ["--web", baseURL, "--mails", "8"], {
    cwd: fileURLToPath(new URL("../../server", import.meta.url)), execArgv: ["--import", "tsx"],
  });
  const launch = (timezoneId: string) => browser.launchPersistentContext(dir, {
    ...test.info().project.use.launchOptions, baseURL, timezoneId, viewport: { width: 1280, height: 820 },
  });
  let context;
  try {
    const stack = await new Promise<Stack>((resolve, reject) => {
      child.once("message", m => resolve(m as Stack));
      child.once("error", reject);
      child.once("exit", code => reject(new Error("Mail stack exited " + code)));
    });
    const headers = { Authorization: "Bearer " + stack.token };
    const subject = "Contract draft v3";
    const tasks = [];
    for (const email of [stack.user, "studio@example.org"]) {
      const added = await request.post(stack.server + "/mail/v1/accounts", { headers, data: {
        email, user: stack.user, password: stack.password,
        imap: { host: "127.0.0.1", port: stack.imap, secure: true },
        smtp: { host: "127.0.0.1", port: stack.smtp, secure: true },
      } });
      expect(added.ok()).toBe(true);
      const { account } = await added.json() as { account: { id: string } };
      const find = async () => {
        const response = await request.get(stack.server + "/mail/v1/threads?account=" + account.id, { headers });
        const { threads } = await response.json() as { threads: { id: string; accountId: string; subject: string }[] };
        return threads.find(t => t.accountId === account.id && t.subject === subject)?.id;
      };
      await expect.poll(find, { timeout: 20_000 }).toBeTruthy();
      const threadID = (await find())!;
      tasks.push({ accountID: account.id, threadID, hash: "#mail/" + encodeURIComponent(threadID),
        title: email === stack.user ? "Review contract" : subject, dated: email === stack.user });
    }
    expect(tasks[0]!.threadID).not.toBe(tasks[1]!.threadID);
    context = await launch("Pacific/Kiritimati");
    await context.addInitScript(() => localStorage.setItem("based.ai.enabled", "false"));
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Sync & server" }).click();
    await page.getByLabel("Server URL").fill(stack.server);
    await page.getByLabel("Token").fill(stack.token);
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 30_000 });
    await page.keyboard.press("Escape");
    for (const { hash, accountID, threadID, title, dated } of tasks) {
      await page.goto("/" + hash);
      const reader = page.getByTestId("mail-reader");
      await expect(reader).toContainText("Clause 7", { timeout: 20_000 });
      await reader.locator(".mail-reader-subject").focus();
      await page.keyboard.press("t");
      const form = page.getByRole("form", { name: "Create linked task" });
      await expect(form.getByLabel("Task title")).toHaveValue(subject);
      if (dated) {
        await form.getByLabel("Task title").fill(title);
        await form.getByLabel("Due date").fill("2031-02-12");
        await form.getByRole("button", { name: /Priority/ }).click();
        await page.getByRole("menuitem", { name: "High" }).click();
      }
      const sent = page.waitForRequest(r => new URL(r.url()).pathname === "/mail/v1/task" && r.method() === "POST");
      await form.getByLabel("Task title").press("Enter");
      expect((await sent).postDataJSON()).toEqual({ accountID, threadID, title, ...(dated ? { due: "2031-02-12", priority: "High" } : {}) });
      await page.getByRole("form", { name: "Task linked" }).getByRole("button", { name: "Done" }).click();
      await expect(page.getByTestId("mail-connected")).toContainText(title, { timeout: 20_000 });
    }
    await context.close();
    context = await launch("America/Los_Angeles");
    const again = context.pages()[0] ?? await context.newPage();
    for (const { hash, title, dated } of tasks) {
      await again.goto("/#tasks");
      const tracker = again.getByTestId("tasks-tracker");
      const row = tracker.getByRole("row").filter({ hasText: title });
      await expect(row).toBeVisible({ timeout: 30_000 });
      if (dated) {
        await expect(row).toContainText("High");
        await expect(row).toContainText(/Feb 12\b/);
      } else await expect(row).not.toContainText(/High|Feb 12/);
      // Returning to Tasks restores the previous task preview above the table.
      const peek = again.getByTestId("row-peek");
      if (await peek.isVisible()) {
        await again.keyboard.press("Escape");
        await expect(peek).toBeHidden();
      }
      await row.getByText(title, { exact: true }).first().hover();
      await row.getByRole("button", { name: "Open " + title }).click();
      await expect(peek).toBeVisible();
      if (dated) {
        await expect(peek).toContainText("High");
        await expect(peek).toContainText(/Feb(?:ruary)? 12\b/);
      }
      await expect(peek).not.toContainText("Clause 7");
      await peek.getByTestId("connected").getByRole("button", { name: /^Mail thread/ }).click();
      await expect.poll(() => new URL(again.url()).hash).toBe(hash);
      await expect(again.getByTestId("mail-reader")).toContainText("Clause 7", { timeout: 20_000 });
      await expect(again.getByTestId("mail-connected")).toContainText(title);
    }
  } finally {
    await context?.close();
    child.kill();
    rmSync(dir, { recursive: true, force: true });
  }
}
