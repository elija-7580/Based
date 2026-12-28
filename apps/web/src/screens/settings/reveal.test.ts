// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { findSettingRow, reveal } from "./reveal.js";

Element.prototype.scrollIntoView = vi.fn();
const section = (html: string) => {
  document.body.innerHTML = `<section tabindex="-1">${html}</section>`;
  return document.querySelector("section")!;
};
let end: (() => void) | undefined;
afterEach(() => { end?.(); end = undefined; });

const ROWS = `<h2>New pages</h2><div class="settings-group">
  <div id="hint">Default font<p>Small text is separate</p></div><div id="small">Small text</div>
  <div id="field"><input aria-label="Server URL"></div></div>`;

it("der Name einer Zeile geht vor einem Hinweis, der ihn nur erwähnt; sonst zählt der Name der Bedienung", () => {
  const s = section(ROWS);
  expect(findSettingRow(s, "Small text")?.id).toBe("small");
  expect(findSettingRow(s, "default-font")?.id).toBe("hint");
  expect(findSettingRow(s, "Server URL")?.id).toBe("field");
  expect(findSettingRow(s, "Tailscale")).toBeUndefined();
});

it("markiert und fokussiert die Zeile bis zum nächsten Klick; ohne Zeile bekommt der Abschnitt den Fokus", () => {
  const s = section(ROWS);
  end = reveal(s, { row: "Small text" });
  expect(document.activeElement?.id).toBe("small");
  expect(s.querySelectorAll("[data-found]")).toHaveLength(1);
  window.dispatchEvent(new Event("pointerdown"));
  expect(s.querySelector("[data-found]")).toBeNull();
  end = reveal(s, { row: "Tailscale" });
  expect(document.activeElement).toBe(s);
  expect(s.querySelector("[data-found]")).toBeNull();
});

it("eine Zeile, die erst später geladen wird, bekommt die Markierung nachträglich", async () => {
  const s = section(ROWS);
  end = reveal(s, { item: "add:github" });
  s.insertAdjacentHTML("beforeend", `<ul><li data-row="add:github">GitHub</li></ul>`);
  await vi.waitFor(() => expect(document.activeElement?.getAttribute("data-row")).toBe("add:github"));
});

it("öffnet nur ausgezeichnete Reiter, nie eine Einstellung", () => {
  const s = section(`<span data-reveal-opens><button id="tab">Log</button></span><div class="settings-group"><div><button id="theme">Dark</button></div></div>`);
  const tab = vi.fn(), theme = vi.fn();
  s.querySelector("#tab")!.addEventListener("click", tab);
  s.querySelector("#theme")!.addEventListener("click", theme);
  reveal(s, { row: "Log" })();
  reveal(s, { row: "Dark" })();
  expect(tab).toHaveBeenCalledTimes(1);
  expect(theme).not.toHaveBeenCalled();
});
