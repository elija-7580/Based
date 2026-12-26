// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Android-App zeichnet, was Compose schon kann, und lässt den Rest beim Web (`lacks` in apps/android/…/bridge.js).
// Hier steht, dass dort dann auch wirklich etwas zu sehen und zu bedienen ist, statt einer leeren Fläche hinter der WebView.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { act, bars, edit, openShell, part, text, type Shell } from "./native-shell.js";

const LACKS = JSON.parse(/lacks: (\[[^\]]*\])/.exec(readFileSync(new URL("../../android/app/src/main/assets/bridge.js", import.meta.url), "utf8"))![1]!) as string[];
test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });
test.beforeEach(({ page }) => openShell(page, LACKS));

const go = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
const screen = async (page: Page) => (await bars(page))?.screen;
const make = (page: Page, title: string) => page.evaluate((t) => (window as unknown as Shell).__based.client.command({ op: "createPage", title: t }), title);

test("Text zeichnet die App; mit einer Tabelle und im Papierkorb steht die Seite im Web", async ({ page }) => {
  const id = await make(page, "Costs");
  await go(page, "page-" + id);
  await expect.poll(() => screen(page)).toBe("page:" + id);
  await edit(page, { op: "start", text: "Van" });
  await expect.poll(async () => (await text(page))!.lines.map((l) => l.runs?.map((r) => r.t).join(""))).toContain("Van");
  await expect(page.getByTestId("block-editor")).toHaveCount(0);

  await edit(page, { op: "end" });
  for (const c of "/table") { const from = (await text(page))!.caret?.from ?? 0; await edit(page, { op: "text", from, to: from, insert: c }); }
  const hit = async () => (await text(page))!.suggest.find((s) => s.title === "Simple table");
  await expect.poll(async () => !!(await hit())).toBe(true);
  await edit(page, { op: "pick", id: (await hit())!.id });
  await expect(page.getByTestId("block-editor")).toBeVisible();
  await expect(page.getByTestId("block-editor").getByRole("table")).toBeVisible();
  await expect.poll(() => screen(page)).toBeUndefined();

  const other = await make(page, "Old list");
  await go(page, "page-" + other);
  await expect.poll(() => screen(page)).toBe("page:" + other);
  await page.evaluate((x) => (window as unknown as Shell).__based.client.command({ op: "trash", ids: [x] }), other);
  await expect.poll(() => screen(page)).toBeUndefined();
  await expect(page.getByRole("button", { name: "Restore" }).first()).toBeVisible();
});

test("Aufgaben als Liste zeichnet die App, als Tabelle das Web, und der Graph bleibt dort", async ({ page }) => {
  await go(page, "tasks");
  await expect.poll(() => screen(page), { timeout: 20000 }).toMatch(/^list:/);
  await act(page, "list", "tool", "table");
  await expect(page.getByTestId("database-view").getByRole("grid")).toBeVisible();
  await expect.poll(() => screen(page)).toBeUndefined();

  await make(page, "Trip to Graz");
  await go(page, "graph");
  await expect(page.getByTestId("graph-canvas")).toBeVisible();
  expect(await part(page, "graph")).toBeFalsy();
});

test("eine Rückfrage steht unter ihrer Antwort und wird dort entschieden", async ({ page }) => {
  await go(page, "chat");
  await expect.poll(async () => (await part(page, "list"))?.["page"], { timeout: 20000 }).toBe("chats");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await act(page, "list", "clear");
  await expect.poll(() => screen(page)).toBe("chat:main");
  await page.evaluate(async () => {
    const client = (window as unknown as Shell).__based.client as unknown as Shell["__based"]["client"] & { chatTool(name: string, input: unknown): Promise<{ text: string }> };
    const id = /\(id: ([^)]+)\)/.exec((await client.chatTool("create_page", { title: "Old notes" })).text)![1]!;
    const run = await client.agents({ op: "createRun", data: { kind: "request", status: "needsYou", agentID: "Claude", title: "Move to Trash: “Old notes”",
      approval: { callID: "request", name: "trash_page", arguments: { id } }, requestedBy: { kind: "agent", name: "Claude" } } });
    (globalThis as unknown as { __basedChat: { useScript(s: unknown, d: number): void } }).__basedChat.useScript([[
      { event: { type: "toolUse", id: "q", name: "mcp__based__run_tool", input: { kind: "other", rawInput: { name: "trash_page", args: { id } } } } },
      { event: { type: "toolResult", id: "q", isError: false, output: `Asked the user in Based's inbox (request ${run.id}): “Move to Trash: “Old notes””. The request waits there until they answer. Nothing was changed yet; it runs when the user allows it.` } },
      { event: { type: "text", text: "Done." } },
    ]], 0);
  });
  await act(page, "chat", "send", "Clean up");
  const turns = async () => (await part(page, "asked"))?.["turns"] as { asks: { key: string; title: string; hold?: true }[]; pages?: { rows: unknown[] }; outcomes: { text: string }[] }[] | undefined;
  await expect.poll(async () => (await turns())?.[0]?.asks.map((a) => a.hold)).toEqual([undefined]);
  const ask = (await turns())![0]!.asks[0]!;
  expect(ask.title).toContain("Old notes");
  await act(page, "asked", "answer", ask.key, false, false);
  await expect.poll(async () => { const t = (await turns())?.[0]; return [t?.asks.length, t?.outcomes.length]; }).toEqual([0, 1]);
});
