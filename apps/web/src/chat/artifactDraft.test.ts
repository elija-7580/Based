// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { artifactDraft } from "./artifactDraft.js";
import { previewInputs } from "./artifactStorage.js";

const html = (source: string) => ({ source, format: "html" as const, title: "T" });
beforeEach(() => sessionStorage.clear());

it("zwei Quellen mit derselben Kurzkennung („Aa“, „BB“) behalten jede ihren Entwurf", () => {
  const a = artifactDraft("chat", html("Aa")), b = artifactDraft("chat", html("BB"));
  a.write({ versions: ["a2"], draft: "a3" });
  b.write({ versions: ["b2"] });
  expect(a.read()).toEqual({ versions: ["a2"], draft: "a3" });
  expect(b.read()).toEqual({ versions: ["b2"] });
  a.write({ versions: [] });
  expect(b.read()).toEqual({ versions: ["b2"] });
});

it("merkt sich, woraus eine Fassung entstand, und liest Einträge von vorher", () => {
  const a = artifactDraft("chat", html("Aa"));
  a.write({ versions: ["x", "y"], bases: [0, 0], draft: "z", base: 1 });
  expect(a.read()).toEqual({ versions: ["x", "y"], bases: [0, 0], draft: "z", base: 1 });
  a.write({ versions: ["x"] });
  expect(a.read()).toEqual({ versions: ["x"] });
});

it("gleichnamige Felder einer Vorschau überschreiben einander nicht; das erste behält seinen alten Schlüssel", async () => {
  document.body.innerHTML = '<input type="text" name="price"><input type="text" name="price">';
  const old = JSON.stringify(["text", "", "price", ""]);
  const script = previewInputs(undefined, { controls: { [old]: "10", [old + "#2"]: "20" } }, "ticket").replace(/^<script>|<\/script>$/g, "");
  const sent: { raw: string }[] = [];
  const listen = (e: MessageEvent) => sent.push(e.data as { raw: string });
  window.addEventListener("message", listen);
  new Function(script)();
  document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
  const [one, two] = [...document.querySelectorAll("input")];
  expect([one!.value, two!.value]).toEqual(["10", "20"]);
  two!.value = "30";
  two!.dispatchEvent(new Event("input", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 120));
  expect(JSON.parse(sent.at(-1)!.raw).controls).toEqual({ [old]: "10", [old + "#2"]: "30" });
  window.removeEventListener("message", listen);
});
