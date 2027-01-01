import { expect, test, type Page } from "@playwright/test";

// BSD-417 Teil 1: Bewegung. Ohne Einstellung blenden Quick Find und Dialoge mit den Motion-Tokens ein (180 ms,
// ease-out); mit „Bewegung reduzieren“ des Systems läuft nirgends eine Animation oder ein Übergang – auch nicht beim
// Öffnen und Schließen von Quick Find, Dialogen und Menüs –, und alles öffnet und schließt trotzdem.

/** Laufende Animationen und Übergänge im Dokument (Web Animations API, auch CSS). */
const running = (page: Page) => page.evaluate(() => document.getAnimations().filter((a) => {
  if (a.playState !== "running") return false;
  // Astryx holds the invisible ::after lens at rest via a 1 ms WAAPI effect.
  // It can still report "running" at mount. Only exclude two fully transparent
  // frames without any other animated property, never a fade or a movement.
  const e = a.effect;
  if (!(e instanceof KeyframeEffect) || !e.target?.classList.contains("astryx-segmented-control")
    || e.pseudoElement !== "::after" || e.getTiming().duration !== 1 || e.getTiming().fill !== "both") return true;
  const frames = e.getKeyframes();
  return frames.length !== 2 || !frames.every(frame => frame.opacity === "0" && frame.composite === "auto" && frame.easing === "linear" &&
    Object.keys(frame).every(k => ["opacity", "composite", "offset", "computedOffset", "easing"].includes(k)));
}).map((a) => {
  const t = a.effect instanceof KeyframeEffect ? a.effect.target : null;
  return `${a.constructor.name}:${(a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? ""}@${t instanceof Element ? t.className.toString().slice(0, 40) : "?"}`;
}));

async function ready(page: Page) {
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

test("Einblenden nutzt die Motion-Tokens (Quick Find)", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  // Beim Einhängen auslesen: eine Abfrage erst nach dem Tastendruck kam auf langsamen Rechnern nach den 180 ms.
  await page.evaluate(() => {
    new MutationObserver((_, mo) => {
      const el = document.querySelector(".qf");
      if (!el) return;
      mo.disconnect();
      (window as unknown as { __timing: unknown }).__timing = el.getAnimations().map((a) => {
        const e = a.effect as KeyframeEffect;
        // CSS-Animationen tragen die Kurve an den Keyframes, nicht am Timing
        return { duration: e.getTiming().duration, easing: String(e.getKeyframes()[0]?.easing ?? e.getTiming().easing) };
      });
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.keyboard.press("ControlOrMeta+k");
  const timing = await (await page.waitForFunction(() => (window as unknown as { __timing?: { duration: number; easing: string }[] }).__timing)).jsonValue() as { duration: number; easing: string }[];
  expect(timing.length).toBeGreaterThan(0);
  expect(timing[0]!.duration).toBe(180);
  expect(timing[0]!.easing.replace(/\s/g, "")).toBe("cubic-bezier(0.2,0,0,1)");
});

test.describe("Bewegung reduzieren", () => {
  test.use({ reducedMotion: "reduce" });

  test("a real fade still counts during the segmented control’s static hold", async ({ page }) => {
    await page.goto("/#prefs-kit");
    const control = page.getByTestId("kit-switcher").getByRole("radiogroup");
    await expect(control).toBeVisible();
    await control.evaluate(el => {
      for (const frames of [
        [{ opacity: 0 }, { opacity: 0 }],
        [{ opacity: 0 }, { opacity: 1 }],
        [{ opacity: 0, transform: "translateX(0px)" }, { opacity: 0, transform: "translateX(5px)" }],
      ]) {
        const animation = el.animate(frames, { duration: 1, fill: "both", pseudoElement: "::after" });
        animation.playbackRate = 0;
        animation.currentTime = 0.5;
      }
    });
    expect((await running(page)).filter(item => item.includes("astryx-segmented-control"))).toHaveLength(2);
  });

  test("tab focus and order survive rapid keyboard selection and a cancelled drag", async ({ page }) => {
    await page.goto("/#tasks");
    await ready(page);
    await page.keyboard.press("ControlOrMeta+t");
    const strip = page.getByRole("tablist", { name: "Tabs", exact: true });
    const tabs = strip.getByRole("tab");
    await expect(tabs).toHaveCount(2);
    const order = () => tabs.evaluateAll(items => items.map(el => el.getAttribute("data-tab-id")));
    const start = await order();
    await tabs.last().focus();
    for (const key of ["ArrowLeft", "ArrowRight", "ArrowLeft"]) await page.keyboard.press(key);
    await expect(tabs.first()).toBeFocused();
    await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
    const target = (await tabs.last().boundingBox())!;
    const transfer = await page.evaluateHandle(() => new DataTransfer());
    try {
      await tabs.first().dispatchEvent("dragstart", { dataTransfer: transfer });
      await tabs.last().dispatchEvent("dragover", { dataTransfer: transfer, clientX: target.x + target.width - 1 });
      await expect(tabs.last()).toHaveClass(/drop-after/);
      expect(await order()).toEqual(start);
      // A native cancellation ends the drag without delivering a drop event.
      await tabs.first().dispatchEvent("dragend", { dataTransfer: transfer });
      await expect(strip.locator(".drop-after, .drop-before")).toHaveCount(0);
      expect(await order()).toEqual(start);
      await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
      expect(await running(page)).toEqual([]);
    } finally { await transfer.dispose(); }
  });

  test("keine Animation und kein Übergang beim Öffnen und Schließen", async ({ page }) => {
    await page.goto("/");
    await ready(page);
    const found: string[] = [];
    const look = async (where: string) => { for (const a of await running(page)) found.push(`${where}: ${a}`); };
    await look("Home");
    // Quick Find auf und zu
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.getByRole("dialog", { name: "Quick Find" })).toBeVisible();
    await look("Quick Find offen");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Quick Find" })).toHaveCount(0);
    // Überfahren in der Seitenleiste
    await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Search" }).first().hover();
    await look("Seitenleiste überfahren");
    // Design-Kit: Dialog und Menü (Astryx) öffnen und schließen trotzdem
    await page.goto("/#prefs-kit");
    const kit = page.getByTestId("astryx-kit");
    await expect(kit).toBeVisible();
    const views = kit.getByTestId("kit-switcher");
    await views.getByRole("radio", { name: "Pages" }).focus();
    for (const key of ["ArrowRight", "ArrowRight", "ArrowLeft"]) await page.keyboard.press(key);
    const graph = views.getByRole("radio", { name: "Graph" });
    await expect(graph).toBeFocused();
    await expect(graph).toBeChecked();
    await look("Umschalter per Tastatur");
    await kit.getByRole("button", { name: "Open dialog" }).click();
    const dialog = page.getByRole("dialog", { name: "Rename page" });
    await expect(dialog).toBeVisible();
    await look("Dialog offen");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await kit.getByRole("button", { name: "Page menu" }).click();
    await expect(page.getByRole("menuitem", { name: "Duplicate" })).toBeVisible();
    await look("Menü offen");
    await page.getByRole("menuitem", { name: "Duplicate" }).click();
    await expect(page.getByTestId("kit-picked")).toHaveText("Last menu choice: Duplicate");
    expect(found).toEqual([]);
  });
});
