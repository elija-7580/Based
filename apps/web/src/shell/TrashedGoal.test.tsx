// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Ein Ziel aus der Suche, dessen Seite im Papierkorb liegt (#1048): eine ausdrückliche Wahl, genau einmal.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { later, mount, settle } from "./testDom.js";
import { TrashedGoal } from "./TrashedGoal.js";

let ui: ReturnType<typeof mount> | undefined;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => { ui?.unmount(); ui = undefined; vi.unstubAllGlobals(); });

it("fragt, bevor etwas geschieht, und Cancel lässt alles, wie es ist", () => {
  const onChoose = vi.fn(async () => undefined), onClose = vi.fn();
  ui = mount(<TrashedGoal title="Plan my day" onChoose={onChoose} onClose={onClose} />);
  expect(ui.text()).toContain("“Plan my day” is still there. Nothing has changed yet.");
  ui.press("Cancel");
  expect(onClose).toHaveBeenCalledOnce();
  expect(onChoose).not.toHaveBeenCalled();
});

it.each([["Restore it", "restore"], ["Start a new one", "fresh"]])("„%s“ gilt einmal, auch bei doppeltem Klick, und schließt erst danach", async (label, choice) => {
  const done = later<undefined>(), onChoose = vi.fn(() => done.promise), onClose = vi.fn();
  ui = mount(<TrashedGoal title="Plan my day" onChoose={onChoose} onClose={onClose} />);
  const way = ui.button(label)!;
  way.click();
  way.click();
  await settle();
  expect(onChoose.mock.calls).toEqual([[choice]]);
  expect(onClose).not.toHaveBeenCalled();
  done.resolve(undefined);
  await settle();
  expect(onClose).toHaveBeenCalledOnce();
});

it("scheitert es, steht der Grund im Dialog, und der andere Weg geht noch", async () => {
  const onChoose = vi.fn(async (choice: string) => { if (choice === "restore") throw new Error("That page is no longer in the Trash. Start a new one instead."); }), onClose = vi.fn();
  ui = mount(<TrashedGoal title="Plan my day" onChoose={onChoose} onClose={onClose} />);
  ui.press("Restore it");
  await settle();
  expect(document.querySelector("[role=alert]")?.textContent).toBe("That page is no longer in the Trash. Start a new one instead.");
  expect(onClose).not.toHaveBeenCalled();
  ui.press("Start a new one");
  await settle();
  expect(onClose).toHaveBeenCalledOnce();
});
