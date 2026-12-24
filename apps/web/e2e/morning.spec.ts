// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";
import { installMailFake } from "./mail-fake.js";

for (const [width, height] of [[900, 600], [1280, 820], [1728, 1000], [390, 844], [430, 932]] as const) {
  const phone = width < 600;
  test.describe("Home " + width, () => {
    test.use({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
    for (const theme of ["light", "dark"]) test("reopens an answer and keeps fast typing · " + theme, async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem("based.layout.v1", JSON.stringify({ notes: true, lastMeeting: false })));
      await page.addInitScript(installMailFake, { accounts: 1 as const, replyReview: true });
      await page.addInitScript(theme => {
        try { localStorage.setItem("based.appearance", JSON.stringify({ theme, font: theme === "dark" ? "based" : "system" })); } catch { /* isolated mail frame */ }
      }, theme);
      await page.goto("/");
      const home = page.getByTestId("home");
      const list = home.getByTestId("home-list");
      const ask = home.locator("#home-ask");
      const section = (label: string) => home.getByTestId("phone-sections").getByText(label).tap();
      if (phone) await section("Agenda");
      await expect(home.getByTestId("home-empty")).toBeVisible();
      if (phone) {
        await section("Ask");
        const initialSend = home.getByRole("button", { name: "Send", exact: true });
        await expect.poll(() => initialSend.evaluate(button => {
          const box = button.getBoundingClientRect();
          const dock = document.querySelector(".phone-dock")!.getBoundingClientRect();
          return box.top >= 0 && box.bottom <= dock.top;
        })).toBe(true);
      }
      await page.waitForFunction(() => "__basedTasks" in globalThis);
      const id = await page.evaluate(async () => {
        const api = globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } }; __basedTasks: { useRules(delay: number): void } };
        api.__basedTasks.useRules(0);
        await api.__based.client.command({ op: "seedDueTasks" });
        return api.__based.client.command({ op: "createPage", title: "Packing list" });
      });
      await page.goto("/#page-" + id);
      await expect(page.getByTestId("block-editor")).toBeVisible();
      await page.goto("/#home");
      if (phone) await section("Agenda");
      await expect(list.getByText("Pay rent", { exact: true })).toBeVisible();
      await list.focus();
      const question = "What is the capital of Portugal?";
      await page.keyboard.press("i");
      await page.keyboard.type(question);
      await expect(ask).toHaveValue(question);
      const send = home.getByRole("button", { name: "Send", exact: true });
      await expect.poll(() => send.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= innerHeight && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      })).toBe(true);
      if (phone) await send.tap();
      else await page.keyboard.press("Enter");
      const answer = home.getByTestId("home-task-answer");
      await expect(answer).toContainText("You asked");
      const text = await answer.innerText();
      await home.getByRole("button", { name: "Put card away" }).click();
      if (phone) await section("Agenda");
      const row = list.getByTestId("home-row").filter({ hasText: question });
      await expect(row).toBeVisible();
      await page.goto("/#library");
      await expect(home).toHaveCount(0);
      await page.goto("/#home");
      if (phone) await section("Agenda");
      await expect(row).toBeVisible();
      await list.focus();
      await page.keyboard.press("End");
      await expect(row).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Enter");
      await expect(answer).toHaveText(text);
      await expect(answer).toBeFocused();
      await expect(row).toContainText("Since last visit");
      await page.keyboard.press("Escape");
      await expect(list).toBeFocused();
      await expect(home.getByTestId("home-preview")).toHaveCount(0);
      // Am Rechner steht der Hinweis links unter „Needs you“ mit eigenem Knopf, am Telefon als Zeile der Liste
      const replies = home.getByTestId("home-review-replies");
      await (phone ? replies : replies.getByRole("button", { name: /^Review:/ })).press("Enter");
      await expect(page.getByTestId("mail-reply-review")).toContainText("When are you free?");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("mail-reply-review")).toHaveCount(0);
      if (phone) await section("Start");
      const recent = home.getByTestId("home-recent").getByRole("button", { name: "Open Packing list" });
      await expect(recent).toBeVisible();
      if (phone) await recent.tap();
      else await recent.press("Enter");
      await expect(page).toHaveURL(new RegExp("#page-" + id + "$"));
      await expect(page.getByLabel("Page title")).toHaveValue("Packing list");
    });
  });
}

for (const width of [390, 430]) {
  test.describe("Touch " + width, () => {
    const height = width === 390 ? 844 : 932;
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });
    for (const theme of ["light", "dark"]) test("keeps Send and a draft reachable when the viewport shrinks · " + theme, async ({ page }) => {
      await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t, font: t === "dark" ? "system" : "based" })), theme);
      await page.goto("/");
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<unknown> } } }).__based.client.command({ op: "seedDueTasks" }));
      await page.getByTestId("phone-sections").getByText("Agenda").tap();
      await expect(page.getByTestId("home-list").getByText("Pay rent", { exact: true })).toBeVisible();
      await page.getByTestId("phone-sections").getByText("Ask").tap();
      const field = page.locator("#home-ask");
      await field.tap();
      await page.setViewportSize({ width, height: height - 300 });
      await page.keyboard.type("Review the draft");
      await page.keyboard.press("Shift+Enter");
      const next = "Check with the team. ".repeat(14);
      await page.keyboard.insertText(next);
      const send = page.getByTestId("home").getByRole("button", { name: "Send", exact: true });
      await expect.poll(() => send.evaluate(button => {
        const r = button.getBoundingClientRect(), v = visualViewport!;
        return r.top >= v.offsetTop && r.bottom <= v.offsetTop + v.height && button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })).toBe(true);
      await page.setViewportSize({ width, height });
      await page.goto("/#library");
      await expect(field).toHaveCount(0);
      await page.goBack();
      await page.getByTestId("phone-sections").getByText("Ask").tap();
      await expect(field).toHaveValue("Review the draft\n" + next);
    });
  });
}

for (const away of ["library", "hidden tab"]) test("Home shows work completed while away and Enter opens the result · " + away, async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("home-empty")).toBeVisible();
  await page.waitForFunction(() => !!localStorage.getItem("based.homeVisit"));
  const visibility = (hidden: boolean) => page.evaluate(hidden => {
    Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  if (away === "library") {
    await page.goto("/#library");
    await expect(page.getByTestId("home")).toHaveCount(0);
  } else await visibility(true);
  await page.evaluate(async () => {
    type Client = { agents(a: unknown): Promise<{ id: string }> };
    const c = (globalThis as unknown as { __based: { client: Client } }).__based.client;
    const r = await c.agents({ op: "assign", to: { agentID: "00000000-0000-4000-8000-0000000a6e17" }, task: "Summarize launch notes" });
    await c.agents({ op: "updateRun", id: r.id, patch: { status: "done", result: "Launch confirmed for Monday." } });
    await c.agents({ op: "inboxSync" });
  });
  if (away === "library") await page.goBack();
  else await visibility(false);
  const list = page.getByTestId("home-list");
  const run = list.getByTestId("home-row").filter({ hasText: "Summarize launch notes" });
  await expect(run).toContainText("Since last visit");
  await expect(run).toContainText("Launch confirmed for Monday.");
  await list.focus();
  await page.keyboard.press("End");
  await expect(run).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("agent-result")).toContainText("Launch confirmed for Monday.");
  await page.goBack();
  await expect(run).toBeVisible();
  await expect(run).not.toContainText("Since last visit");
});

test("Home keeps older finished work under More after a weekend", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.homeVisit", String(Date.now() - 72 * 3600_000)));
  await page.goto("/");
  // 24.12.2026: Auf die Begrüßung folgt, was einen braucht; älteres Fertiges steht unter „More“.
  await expect(page.getByTestId("home-history")).toHaveCount(0);
  await expect(page.getByTestId("home-summary")).toHaveCount(0);
  await page.getByTestId("area-topbar").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /Completed work/ }).click();
  const history = page.getByTestId("finished-history");
  await expect(history).toContainText("No completed work in this period.");
  await page.keyboard.press("Escape");
  await expect(history).toHaveCount(0);
});

test("all four long recent names stay reachable by keyboard on a phone", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.layout.v1", JSON.stringify({ notes: true, lastMeeting: false })));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("phone-sections")).toBeVisible();
  for (let i = 0; i < 4; i++) {
    const id = await page.evaluate(i => {
      const api = globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } };
      return api.__based.client.command({ op: "createPage", title: i + " " + "Long page name ".repeat(11) });
    }, i);
    await page.goto("/#page-" + id);
    await expect(page.getByTestId("block-editor")).toBeVisible();
  }
  await page.goto("/#home");
  const buttons = page.getByTestId("home-recent").getByRole("button");
  await expect(buttons).toHaveCount(4);
  await buttons.first().focus();
  for (let i = 0; i < 4; i++) {
    if (i) await page.keyboard.press("Tab");
    await expect(buttons.nth(i)).toBeFocused();
    await expect.poll(() => buttons.nth(i).evaluate(el => {
      const box = el.getBoundingClientRect();
      return [box.left >= 0, box.right <= innerWidth, box.height >= 44,
        el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))].join();
    })).toBe("true,true,true,true");
  }
});
