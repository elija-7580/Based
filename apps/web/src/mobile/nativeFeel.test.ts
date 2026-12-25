// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { feel, feelOf } from "@based/ui/native";
import { phoneHaptics } from "../phone/phonePrefs.js";
import { letsGo } from "../phone/sheetDrag.js";
import { installFeel } from "./nativeFeel.js";

const at = (html: string) => { document.body.innerHTML = html; return feelOf(document.querySelector("[data-hit]") ?? document.body.firstElementChild!); };
const soon = () => new Promise((done) => setTimeout(done, 5));
afterEach(() => { document.body.innerHTML = ""; phoneHaptics.set("on"); });

it("gibt jeder Bedienung ihr Gefühl", () => {
  expect(at("<button><span data-hit>Open</span></button>")).toBe("soft");
  expect(at(`<a href="#x">Lease</a>`)).toBe("soft");
  expect(at(`<button role="checkbox" aria-checked="false"></button>`)).toBe("medium");
  expect(at(`<button role="checkbox" aria-checked="true"></button>`)).toBe("light");
  expect(at(`<input type="checkbox" checked>`)).toBe("medium");
  expect(at(`<button role="switch" aria-checked="false"></button>`)).toBe("light");
  for (const role of ["tab", "radio", "option", "menuitem"]) expect(at(`<div role="${role}">Week</div>`)).toBe("selection");
  expect(at(`<button aria-pressed="false">Mine</button>`)).toBe("selection");
});

it("schweigt, wo nichts geschieht", () => {
  expect(at("<p>Text</p>")).toBeUndefined();
  expect(at("<input>")).toBeUndefined();
  expect(at("<button disabled>Allow</button>")).toBeUndefined();
  expect(at(`<button aria-disabled="true">Allow</button>`)).toBeUndefined();
  expect(at(`<button data-feel="none">Record</button>`)).toBeUndefined();
  expect(at(`<div data-feel="warning"><p data-hit>Delete</p></div>`)).toBe("warning");
});

it("macht aus einer Handlung ein Gefühl, das stärkste", async () => {
  const sent: string[] = [];
  const stop = installFeel({ postMessage: async (m) => { if (m.op === "feel") sent.push(m.kind); return null; } });
  feel("soft"); feel("success"); feel("light");
  await soon();
  expect(sent).toEqual(["success"]);
  phoneHaptics.set("off");
  feel("error");
  await soon();
  expect(sent).toEqual(["success"]);
  stop();
  phoneHaptics.set("on");
  feel("error");
  await soon();
  expect(sent).toEqual(["success"]);
});

it("ein Blatt geht mit Weg oder Schwung, sonst bleibt es", () => {
  expect(letsGo(120, 400, 0)).toBe(true);
  expect(letsGo(60, 400, 0)).toBe(false);
  expect(letsGo(60, 400, 0.8)).toBe(true);
  expect(letsGo(10, 400, 2)).toBe(false);
  // Wer zurückschiebt, hat es sich anders überlegt.
  expect(letsGo(150, 400, -0.6)).toBe(false);
});
