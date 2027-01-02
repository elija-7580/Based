// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expectAgentClear } from "./agent-geometry.js";
import { expect, test as base, type Page } from "@playwright/test";
import { inWorkspace } from "./persistent-workspace.js";
import { seedRows } from "./editor-helpers.js";
import { classicHome } from "./classic-home.js";
import { fillWorkspace } from "./full-workspace.js";

// WebKit bietet OPFS nur mit einem persistenten Profil. Playwright legt für "" pro Test ein temporäres Profil an.
const test = base.extend({
  page: async ({ playwright, browserName, baseURL }, use) => {
    await inWorkspace(playwright[browserName], baseURL!, async page => {
      await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
      await use(page);
    });
  },
});

// Der Hauptagent unten rechts auf jeder Seite (Elijá, 28.12.2026: „da rechts unten kann man immer überall auf Agents
// zugreifen und der hat einfach den kompletten Kontext von dem, wo du grad hinschaust“). Fotos: BASED_SCREENSHOTS=1.
// It now lives inside the existing Home field and uses a free edge elsewhere.

const AREAS = ["home", "tasks", "team", "mail", "calendar", "library", "notifications", "drive", "connections"];
const button = (page: Page) => page.getByTestId("agent-button");

async function open(page: Page, hash: string, theme = "light") {
  await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
}
/** Was der Knopf gerade verdeckt und selbst anklickbar ist. Gezählt wird, was im Rollbereich wirklich zu sehen ist. */
const covered = (page: Page) => page.evaluate(() => {
  const at = document.querySelector(".agent-tab")!.getBoundingClientRect();
  const shown = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    let { top, bottom } = r;
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (getComputedStyle(p).overflowY === "visible") continue;
      const from = p.getBoundingClientRect().top + p.clientTop;
      top = Math.max(top, from);
      bottom = Math.min(bottom, from + p.clientHeight);
    }
    return { left: r.left, right: r.right, width: r.width, top, bottom };
  };
  return [...document.querySelectorAll<HTMLElement>("main button, main a[href], main input, main textarea")].filter((el) => {
    if (el.closest(".agent-tab")) return false;
    const r = shown(el);
    return r.width > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && r.width < 600 && r.left < at.right && r.right > at.left && r.top < Math.min(at.bottom, r.bottom) && r.bottom > at.top;
  }).map((el) => el.getAttribute("aria-label") || el.textContent || el.tagName);
});
/** Oben, mitten in der Liste und am Ende: Auch beim Rollen liegt nie ein Knopf unter ihm. */
async function neverCovers(page: Page, area: string) {
  for (const part of [0, 0.5, 1]) {
    await page.evaluate((to) => {
      for (const el of document.querySelectorAll<HTMLElement>("main, main *"))
        if (/auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1) el.scrollTop = (el.scrollHeight - el.clientHeight) * to;
    }, part);
    await expect.soft.poll(() => covered(page), { message: `${area} · ${part * 100} %` }).toEqual([]);
  }
}
const shot = async (page: Page, name: string, browserName: string) => {
  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") await page.screenshot({ animations: "disabled", path: `test-results/screens/web-agent-button-${name}.png` });
};

for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
  test(`Der Hauptagent sitzt im Home-Feld oder weicht Bedienelementen aus und verdeckt keinen Knopf (${width} × ${height})`, async ({ page, browserName }) => {
    await classicHome(page);
    await page.setViewportSize({ width, height });
    await open(page, "home");
    for (const area of AREAS) {
      await page.evaluate((h) => { location.hash = h; }, area);
      await expect(page.locator(".shell")).toHaveAttribute("data-route", area);
      await expect(button(page)).toBeVisible();
      await expect(page.locator(".screen-loading")).toHaveCount(0);
      if (area === "home") {
        await expect(page.locator(".home-dock .composer-field .agent-tab")).toHaveCount(1);
        await expect(page.getByTestId("home-flow").getByRole("button", { name: "New project" })).toBeInViewport({ ratio: 0.99 });
      } else {
        await expect.poll(() => page.locator(".agent-tab").evaluate(el => {
          const pane = document.querySelector(".main .panel[data-active], .main .panel:not([data-pane])") ?? document.querySelector("main")!;
          const r = el.getBoundingClientRect();
          return [pane, document.querySelector(".sidebar")].some(container => {
            const p = container?.getBoundingClientRect();
            return !!p && r.left >= p.left && r.right <= p.right && r.top >= p.top && r.bottom <= p.bottom;
          }) && el.getAnimations().every(animation => animation.playState !== "running");
        }), { message: area }).toBe(true);
        await expect(button(page)).toBeInViewport({ ratio: 1 });
      }
      await shot(page, `${area}-${width}`, browserName);
      await neverCovers(page, area);
    }
    // Auf Home rollt der letzte Knopf über das Feld am unteren Rand hinaus.
    await page.evaluate(() => { location.hash = "home"; });
    await page.getByTestId("home-flow").getByRole("button", { name: "New project" }).click({ trial: true });
    // Im Chat selbst braucht es ihn nicht.
    await page.evaluate(() => { location.hash = "chat"; });
    await expect(button(page)).toHaveCount(0);
  });
}

test("Auch mit vollen Listen verdeckt er keinen Knopf und lässt „Assign task“ frei", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 900, height: 600 });
  await open(page, "home");
  await fillWorkspace(page);
  const project = await page.evaluate(async () => (await (globalThis as unknown as { __based: { client: { agents(a: unknown): Promise<{ id: string }> } } }).__based.client.agents({ op: "createProject", name: "Garden party" })).id);
  for (const area of ["library", "team-squads", "team-routines", "team-projects", "templates", "notifications", "trash", "project-" + project]) {
    await page.evaluate((h) => { location.hash = h; }, area);
    await expect(page.locator(".screen-loading")).toHaveCount(0);
    for (const [width, height] of [[900, 600], [1280, 820]] as const) {
      await page.setViewportSize({ width, height });
      await neverCovers(page, `${area} ${width}`);
    }
  }
  // Ohne Modell steht der Weg zur Einrichtung unter den Knöpfen des Formulars, also genau dort, wo der Reiter sitzt.
  await page.getByRole("button", { name: "Assign task" }).first().click();
  await expect(page.locator(".project-page-dock")).toBeVisible();
  for (const [width, height] of [[1280, 820], [900, 600]] as const) {
    await page.setViewportSize({ width, height });
    await neverCovers(page, `Assign task ${width}`);
    await page.locator(".project-page-dock").getByRole("button", { name: "Set up a model" }).click({ trial: true });
  }
});

for (const theme of ["light", "dark"]) {
  test(`Er weiß, was offen ist, und zeigt, dass er arbeitet (${theme})`, async ({ page, browserName }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page, "home", theme);
    const id = await page.evaluate(async () => {
      const rt = (globalThis as unknown as { __basedTasks: { runtime: { client: { agents(a: unknown): Promise<{ id: string }> } } } }).__basedTasks.runtime;
      return (await rt.client.agents({ op: "createProject", name: "Reservations", goal: "Take reservations online" })).id;
    });
    await page.evaluate((p) => { location.hash = "project-" + p; }, id);
    await expect(page.getByTestId("project-detail")).toBeVisible();
    // Das eigene Feld des Projekts ist dafür weg.
    await expect(page.getByRole("textbox", { name: /Tell Based about/ })).toHaveCount(0);
    await shot(page, `project-${theme}`, browserName);
    await expect(button(page)).toHaveAccessibleName("Ask about this project");
    await button(page).click();
    const dock = page.getByTestId("chat-dock"), field = dock.getByRole("textbox", { name: "Message the main agent" });
    await expect(field).toBeFocused();
    await expect(button(page)).toHaveCount(0);
    await expect(dock.getByTestId("chat-context-chip")).toContainText("Project “Reservations”");
    // Im leeren Gespräch stehen die ersten Fragen zu dem, was offen ist; im Kopf nur, was dazu gehört.
    await shot(page, `first-${theme}`, browserName);
    await expect(dock.getByRole("button", { name: "New chat" })).toHaveCount(0);
    await page.evaluate(() => (globalThis as unknown as { __basedTasks: { useTalkScript(a: unknown, b: unknown, d: number): void } }).__basedTasks.useTalkScript([{ wait: 2500 }, { text: "Next step: pick a date for the test evening." }], [], 0));
    await dock.getByRole("button", { name: "What is the next step here?" }).click();
    await expect(dock.getByTestId("user-message")).toHaveText("What is the next step here?");
    await expect.poll(() => page.evaluate(async () => {
      const rt = (globalThis as unknown as { __basedTasks: { runtime: { client: { agents(a: unknown): Promise<{ runs: { data: { conversation?: string } }[] }> } } } }).__basedTasks.runtime;
      return JSON.stringify((await rt.client.agents({ op: "snapshot" })).runs.filter((r) => r.data.conversation));
    })).toContain(id);
    // Das Panel schließen: Der Knopf ist wieder da und trägt den Kreis, bis die Antwort steht.
    await page.keyboard.press("ControlOrMeta+j");
    await expect(page.getByRole("button", { name: "Main agent is working" })).toBeVisible();
    await shot(page, `working-${theme}`, browserName);
    await expect(page.locator(".agent-tab")).toContainText("Answer ready");
    await expect(page.locator(".agent-tab .based-agent-mark")).toHaveAttribute("data-shape", "done");
    await button(page).click();
    await expect(dock.getByText("Next step: pick a date for the test evening.")).toBeVisible();
    await shot(page, `open-${theme}`, browserName);
  });
}

test("Tabelle mit Summenzeile: sie bleibt am Ende der Tabelle und der Hauptagent weicht aus", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await open(page, "home");
  await page.keyboard.press("ControlOrMeta+n");
  await expect(page.getByTestId("new-palette")).toBeVisible();
  await page.keyboard.type("datab");
  await page.keyboard.press("Enter");
  await expect(page.locator(".shell-database.full")).toBeVisible();
  await seedRows(page, 24);
  const table = page.locator(".page-database .dbui-scroll").first(), foot = table.locator(".dbui-tfoot");
  await expect(foot).toBeVisible();
  await table.evaluate((el) => { el.scrollTop = 0; });
  const [t, f] = [(await table.boundingBox())!, (await foot.boundingBox())!];
  expect(await table.evaluate((el) => el.scrollHeight - el.clientHeight), "Tabelle rollt").toBeGreaterThan(0);
  expect(Math.abs(t.y + t.height - f.y - f.height)).toBeLessThanOrEqual(1);
  await expectAgentClear(foot);
  await shot(page, "table-900", browserName);
  const height = await table.evaluate(el => el.clientHeight);
  await button(page).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Hide main agent" }).click();
  await expect(button(page)).toHaveCount(0);
  expect(await table.evaluate(el => el.clientHeight)).toBe(height);
});

// Werte stehen in den Einstellungen rechts am Rand. Welche Zeile unten liegt, hängt vom Inhalt ab („p50 282 ms“ bei Hängern).
for (const [width, height] of [[1280, 820], [900, 600]] as const) {
  test(`Der Hauptagent lässt die letzte Einstellung frei (${width} × ${height})`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height });
    await open(page, "prefs-diagnostics");
    await expect(button(page)).toBeVisible();
    for (const area of ["prefs-diagnostics", "prefs-agents", "prefs-sync", "prefs-appearance"]) {
      await page.evaluate((h) => { location.hash = h; }, area);
      await expect(page.locator(".settings-page")).toBeVisible();
      const ends = () => page.evaluate(() => {
        const scroller = document.querySelector(".settings-page")!.closest(".astryx-layout-content")!, last = document.querySelector(".settings-page")!.lastElementChild!;
        scroller.scrollTop = scroller.scrollHeight;
        const tab = document.querySelector(".agent-tab")!.getBoundingClientRect(), end = last.getBoundingClientRect();
        return end.bottom <= scroller.getBoundingClientRect().bottom + 1 &&
          (end.right <= tab.left || tab.right <= end.left || end.bottom <= tab.top || tab.bottom <= end.top);
      });
      await expect.poll(ends, { message: area }).toBe(true);
      await neverCovers(page, area);
      await shot(page, `${area}-${width}`, browserName);
    }
  });
}

test("Tasks → Requests zeigt nur noch die Liste, kein Feld", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await open(page, "tasks");
  await page.getByRole("button", { name: /^Requests/ }).first().click();
  await expect(page.getByRole("heading", { name: "No requests yet" })).toBeVisible();
  await expect(page.getByTestId("tasks-screen").getByRole("textbox")).toHaveCount(0);
  await expect(button(page)).toBeVisible();
  await shot(page, "requests", browserName);
});

type TalkHarness = {
  __basedTasks: { useTalkScript(script: unknown[], tools: unknown[], delay: number): void };
  voiceTest: { starts: number; stops: number; aborts: number; read: string[]; quiet: number; late?: () => void };
};

test("Home grows its existing field into the conversation and keeps the agenda and projects clear", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await open(page, "home");
  await page.evaluate(() => (globalThis as unknown as TalkHarness).__basedTasks.useTalkScript([{ text: "The call is at noon." }], [], 0));
  const home = page.getByTestId("home"), dock = home.getByTestId("chat-dock");
  const field = dock.getByRole("textbox", { name: "Message the main agent" });
  await button(page).click();
  await expect(field).toBeFocused();
  await expect(dock).not.toHaveAttribute("data-floating");
  await field.fill("When is the call?");
  await field.press("Enter");
  await expect(dock.getByTestId("assistant-message")).toContainText("at noon");
  await field.fill("Keep this draft");
  for (const [width, height] of [[1280, 820], [900, 600], [760, 600]] as const) {
    await page.setViewportSize({ width, height });
    await expect(home.locator(".composer-input:visible")).toHaveCount(1);
    await expect.poll(() => dock.evaluate(el => {
      const area = el.closest(".home")!, bottom = el.getBoundingClientRect();
      const clipped = (name: string) => {
        const part = area.querySelector(name)!.getBoundingClientRect();
        const section = area.querySelector(".home-sections")!.getBoundingClientRect();
        return Math.min(part.bottom, section.height ? section.bottom : innerHeight) > bottom.top + 1
          && part.left < bottom.right - 1 && part.right > bottom.left + 1;
      };
      return !clipped(".home-main") && !clipped(".home-side") && bottom.bottom <= innerHeight && bottom.height < innerHeight / 2;
    }), { message: "The conversation has its own row at " + width }).toBe(true);
    await expect(field).toBeInViewport();
    await shot(page, "inline-" + width, browserName);
  }
  await page.keyboard.press("Escape");
  await expect(button(page)).toBeFocused();
  await expect(home.locator("#home-ask")).toHaveValue("Keep this draft");
});

test("An upcoming event reaches the user without a prompt, keeps the draft and can be postponed", async ({ page, browserName }) => {
  await page.clock.install();
  await open(page, "home");
  const field = page.locator("#home-ask");
  await field.fill("Keep this draft");
  const original = await field.boundingBox();
  await page.evaluate(async () => {
    const client = (globalThis as unknown as { __based: { client: { agents(action: unknown): Promise<unknown> } } }).__based.client;
    const now = Date.now();
    await client.agents({ op: "inboxSync", extra: { events: [
      { id: "garden", title: "Garden planning", startMs: now + 8 * 60_000, endMs: now + 38 * 60_000, allDay: false, calendar: "Work" },
    ] } });
  });
  await expect(button(page)).toHaveAccessibleName("Main agent · Calendar reminder");
  await expect(page.locator(".home-agent-hint")).toContainText("Calendar reminder");
  await expect.poll(() => field.boundingBox()).toEqual(original);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Keep this draft");
  await expect(page.getByTestId("chat-panel")).toHaveCount(0);
  await expect(page.locator(".agent-tab")).not.toContainText("Garden planning");
  await shot(page, "home-reminder", browserName);
  // Moving up from the resting mark crosses a gap before reaching the reminder.
  const later = page.locator(".home-agent-hint").getByRole("button", { name: "Later" });
  await page.clock.fastForward(8500);
  await expect(later).toBeHidden();
  await button(page).hover();
  await expect(later).toBeVisible();
  await page.mouse.move(10, 10);
  await later.hover();
  await expect(field).toBeFocused();
  await page.evaluate(() => { location.hash = "tasks"; });
  await expect(page.locator(".agent-tab")).toContainText("Calendar reminder");
  await shot(page, "reminder", browserName);
  await button(page).click();
  const note = page.getByTestId("agent-reminder");
  await expect(note).toContainText("Garden planning");
  await expect(note.getByRole("button", { name: "Open calendar" })).toBeVisible();
  await expect(page.getByTestId("user-message")).toHaveCount(0);
  await note.getByRole("button", { name: "In 5 minutes" }).click();
  await expect(note).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(button(page)).toHaveAccessibleName("Ask about your tasks");
  await page.evaluate(() => { location.hash = "home"; });
  await expect(field).toHaveValue("Keep this draft");
});

test("A quick action follows its view, can be interrupted, and does not post the draft", async ({ page }) => {
  await open(page, "tasks");
  const tab = page.locator(".agent-tab");
  await expect(tab.locator(".based-agent-mark")).toHaveAttribute("data-shape", "tasks");
  await page.evaluate(() => (globalThis as unknown as TalkHarness).__basedTasks.useTalkScript([{ wait: 4500 }, { text: "Late plan" }], [], 0));
  await button(page).click();
  const panel = page.getByTestId("chat-dock"), field = panel.getByRole("textbox", { name: "Message the main agent" });
  await field.fill("Save for later");
  await page.keyboard.press("Escape");
  await expect(button(page)).toBeFocused();
  const plan = tab.getByRole("button", { name: "Plan my day" });
  await plan.hover();
  await expect(tab.locator(".based-agent-mark")).toHaveAttribute("data-shape", "calendar");
  await plan.press("Enter");
  await expect(tab).toHaveAttribute("data-state", "running");
  await tab.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(tab).toContainText("Stopped");
  await button(page).click();
  await expect(field).toHaveValue("Save for later");
  await expect(panel.getByTestId("user-message")).toHaveCount(1);
  await expect(panel.getByTestId("user-message")).toContainText("Plan my day");
  await expect(panel).not.toContainText("Late plan");
});

test("Hide persists, settings restore the node, reduced motion keeps the calendar still", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "calendar");
  const tab = page.locator(".agent-tab");
  await button(page).hover();
  await expect(tab.getByRole("button", { name: "Find a time" })).toBeVisible();
  expect(await tab.evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.playState === "running").length)).toBe(0);
  await button(page).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Hide main agent" }).click();
  await expect(tab).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(tab).toHaveCount(0);
  await page.evaluate(() => { location.hash = "prefs-agent-work"; });
  await page.getByRole("switch", { name: "Show the main agent in the workspace" }).click();
  await expect(button(page)).toBeVisible();
  const reminders = page.getByRole("switch", { name: "Show reminders on the agent" });
  await expect(reminders).toBeChecked();
  await reminders.click();
  await expect(reminders).not.toBeChecked();
  await expect(button(page)).toBeVisible();
  await button(page).press("Enter");
  await expect(page.getByTestId("chat-dock")).toHaveAttribute("data-node");
  await page.getByTestId("chat-panel").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Hide main agent" }).click();
  await expect(page.getByTestId("chat-panel")).toHaveCount(0);
  await expect(tab).toHaveCount(0);
});

async function voice(page: Page) {
  await page.addInitScript(() => {
    const target = globalThis as unknown as TalkHarness;
    const mock = globalThis as Record<string, unknown>;
    target.voiceTest = { starts: 0, stops: 0, aborts: 0, read: [], quiet: 0 };
    const stats = target.voiceTest;
    mock.SpeechRecognition = mock.webkitSpeechRecognition = class {
      onstart?: () => void;
      onresult?: (event: unknown) => void;
      onend?: () => void;
      start() {
        stats.starts++;
        const result = this.onresult, ended = this.onend;
        stats.late = () => { result?.({ results: [{ isFinal: true, 0: { transcript: "Never send this" } }] }); ended?.(); };
        this.onstart?.();
        this.onresult?.({ results: [{ isFinal: false, 0: { transcript: "Preview only" } }] });
      }
      stop() {
        stats.stops++;
        this.onresult?.({ results: [{ isFinal: true, 0: { transcript: "What is next?" } }] });
        this.onend?.();
      }
      abort() { stats.aborts++; }
    };
    Object.defineProperty(globalThis, "SpeechSynthesisUtterance", { configurable: true, value: class { constructor(public text: string) {} } });
    Object.defineProperty(globalThis, "speechSynthesis", { configurable: true, value: {
      getVoices: () => [{ localService: true, lang: navigator.language }], cancel: () => { stats.quiet++; }, speak: (line: { text: string }) => stats.read.push(line.text),
    } });
  });
  await open(page, "tasks");
  await expect(button(page)).toBeVisible();
  await page.evaluate(() => (globalThis as unknown as TalkHarness).__basedTasks.useTalkScript([{ text: "Meet at noon. Then work." }], [], 0));
}

const talkKey = "ControlOrMeta+Shift+Space";
test("Voice shortcut confirms the service, sends only final speech and silences the matching answer", async ({ page }) => {
  await voice(page);
  await page.keyboard.press(talkKey);
  const dock = page.getByTestId("chat-dock"), field = dock.getByRole("textbox", { name: "Message the main agent" });
  const start = dock.getByRole("button", { name: "Start talking" });
  await expect(start).toBeVisible();
  expect(await page.evaluate(() => (globalThis as unknown as TalkHarness).voiceTest.starts)).toBe(0);
  await field.fill("Keep my draft");
  await start.click();
  await expect(dock.getByTestId("voice-status")).toContainText("Preview only");
  await expect(dock.getByTestId("dictate")).toBeDisabled();
  await field.press("Enter");
  await expect(field).toHaveValue("Keep my draft");
  await expect(dock.getByTestId("user-message")).toHaveCount(0);
  await page.keyboard.press(talkKey);
  await expect(dock.getByTestId("user-message")).toHaveText(["What is next?"]);
  await expect(field).toHaveValue("Keep my draft");
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as TalkHarness).voiceTest.read)).toEqual(["Meet at noon."]);
  await page.keyboard.press(talkKey);
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as TalkHarness).voiceTest.quiet)).toBe(1);
  await expect(dock.getByTestId("dictate")).toBeEnabled();
  await expect(dock.getByTestId("assistant-message")).toContainText("Then work.");
  await page.keyboard.press(talkKey);
  await expect(dock.getByTestId("voice-status")).toContainText("Preview only");
  await page.keyboard.press("Escape");
  await page.evaluate(() => (globalThis as unknown as TalkHarness).voiceTest.late?.());
  await expect(field).toHaveValue("Keep my draft");
  await expect(dock.getByTestId("user-message")).toHaveCount(1);
  expect(await page.evaluate(() => (globalThis as unknown as TalkHarness).voiceTest.aborts)).toBe(1);
});

test("Closing the voice panel aborts the microphone and ignores late recognition", async ({ page }) => {
  await voice(page);
  await button(page).click();
  await page.getByTestId("agent-talk").click();
  await page.getByRole("button", { name: "Start talking" }).click();
  await expect(page.getByTestId("voice-status")).toContainText("Preview only");
  await page.getByRole("button", { name: "Close chat" }).click();
  await expect(button(page)).toBeVisible();
  await page.evaluate(() => (globalThis as unknown as TalkHarness).voiceTest.late?.());
  expect(await page.evaluate(() => (globalThis as unknown as TalkHarness).voiceTest.aborts)).toBe(1);
  await button(page).click();
  await expect(page.getByTestId("main-conversation")).toBeAttached();
  await expect(page.getByTestId("user-message")).toHaveCount(0);
});

test("The node returns to the pending decision and leaves the approval on its own turn", async ({ page }) => {
  await open(page, "tasks");
  await page.evaluate(() => (globalThis as unknown as TalkHarness).__basedTasks.useTalkScript([
    { tool: "create_page", input: { title: "Test checklist", markdown: "- Check dates" } },
    { text: "The checklist is ready." },
  ], [], 0));
  await button(page).click();
  const dock = page.getByTestId("chat-dock"), field = dock.getByRole("textbox", { name: "Message the main agent" });
  await field.fill("Make a checklist");
  await field.press("Enter");
  await expect(dock.getByTestId("run-approval")).toBeVisible();
  const id = await dock.locator(".talk-turn").first().getAttribute("data-object");
  await dock.getByRole("button", { name: "Close chat" }).click();
  await expect(button(page)).toHaveAccessibleName("Main agent needs you");
  await expect(page.locator(".based-agent-mark")).toHaveAttribute("data-shape", "ask");
  await page.locator(".agent-tab").getByRole("button", { name: "Review", exact: true }).click();
  const approval = dock.getByTestId("run-approval");
  await expect(approval).toBeInViewport();
  await expect(dock.locator(".talk-turn").first()).toHaveAttribute("data-object", id!);
  await approval.getByRole("button", { name: /^Allow/ }).first().click();
  await expect(dock.getByText("The checklist is ready.")).toBeVisible();
  await expect(approval).toHaveCount(0);
  await expect(dock.locator(".talk-turn")).toHaveCount(1);
});

test("Quiet mode reverses on approach and the same input stays focused while typing", async ({ page }) => {
  await open(page, "calendar");
  const tab = page.locator(".agent-tab"), offer = tab.getByRole("button", { name: "Find a time" });
  await expect(offer).toBeVisible();
  await expect(page.getByRole("button", { name: "New event" }).first()).toBeVisible();
  const scroll = page.locator("main").evaluate(el => {
    const list = [...el.querySelectorAll<HTMLElement>("*")].find(node => /auto|scroll/.test(getComputedStyle(node).overflowY)
      && node.clientHeight > 160 && node.scrollHeight - node.clientHeight > 160);
    if (!list) return false;
    list.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 94 }));
    list.scrollTop += 94;
    return true;
  });
  expect(await scroll).toBe(true);
  await expect(tab).toHaveAttribute("data-quiet");
  await expect.poll(() => tab.evaluate(el => el.getAnimations().some(a => a.playState === "running"))).toBe(false);
  const dot = (await button(page).boundingBox())!;
  const point = { x: dot.x + dot.width / 2, y: dot.y + dot.height / 2 };
  await page.mouse.move(point.x, point.y);
  await expect(offer).toBeVisible();
  // Don't let a locator aim again after the mark has unfolded.
  expect(await button(page).evaluate((b, p) => b.contains(document.elementFromPoint(p.x, p.y)), point)).toBe(true);
  await page.mouse.click(point.x, point.y);
  const dock = page.getByTestId("chat-dock");
  await expect(dock).toHaveAttribute("data-node");
  const field = dock.getByRole("textbox", { name: "Message the main agent" });
  await field.fill("No plans yet");
  await expect(field).toBeFocused();
  await dock.getByRole("button", { name: "Open as side panel" }).click();
  await expect(field).toHaveValue("No plans yet");
});
