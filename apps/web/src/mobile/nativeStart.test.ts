// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { heldStep } from "./nativeStart.js";
import { nativeTour, nativeTourHandlers } from "../screens/WelcomeTour.js";

const swift = (file: string) => readFileSync(new URL("../../../../apps/mobile/ios/App/Screens/" + file, import.meta.url), "utf8");
const envs = [{ mac: false, meetings: false }, { mac: true, meetings: true }, { mac: false, meetings: false, revisit: true }];

it("jede Figur, jede Farbe und jede Handschrift der Tour gibt es auch in SwiftUI", () => {
  const figures = swift("FigurePaths.swift"), pens = swift("StartPaths.swift"), desks = swift("Palette.swift");
  for (const step of envs.flatMap(nativeTour)) {
    expect(figures).toContain(`"${step.figure}": Drawing(`);
    expect(desks).toContain(`"${step.tone}": pair(`);
    // „this Mac“ kommt nur auf dem Mac vor und wird dort nie von SwiftUI gezeichnet.
    for (const pen of [step.fix?.pen, step.pen?.name]) if (pen && pen !== "this-Mac") expect(pens).toContain(`"${pen}": Pen(`);
  }
});

it("erneut geöffnet endet die Tour mit „Done“ und führt nicht zur Wahl", () => {
  const env = envs[2]!, steps = nativeTour(env), last = steps.at(-1)!, go = vi.fn(), close = vi.fn();
  expect(steps.map((s) => s.id)).toEqual(["welcome", "data", "beta"]);
  expect(last.next).toBeUndefined();
  expect(last.buttons.map((b) => b.label)).toEqual(["Done", "Back"]);
  expect(steps[0]!.buttons.at(-1)!.label).toBe("Close");
  nativeTourHandlers("beta", env, go, close).press("next");
  nativeTourHandlers("welcome", env, go, close).press("skip");
  expect(close).toHaveBeenCalledTimes(2);
  expect(go).not.toHaveBeenCalled();
  // Ein Schritt, den es nicht gibt, führt nirgendwohin.
  nativeTourHandlers("welcome", env, go, close).go("start");
  expect(go).not.toHaveBeenCalled();
  nativeTourHandlers("welcome", env, go, close).go("data");
  expect(go).toHaveBeenCalledWith("data");
});

it("lädt der Workspace schon, tut am Schritt nichts mehr etwas (Astra Pro P7-040)", () => {
  const held = heldStep({
    id: "join", tone: "sun", figure: "plug", title: "Open", lead: "", back: "question", link: true, fields: [{ id: "url", label: "Address", value: "https://a.example" }],
    tools: [{ id: "account", label: "Sign in" }], buttons: [{ id: "send", label: "Connect", primary: true }, { id: "leave", label: "Cancel" }],
  });
  expect(held).toMatchObject({ busy: true, fields: [{ disabled: true, value: "https://a.example" }], tools: [{ disabled: true }] });
  expect(held).not.toHaveProperty("back");
  expect(held).not.toHaveProperty("link");
  expect(held.buttons.map((b) => b.disabled)).toEqual([undefined, true]);
});
