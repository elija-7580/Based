// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Astras zweite Durchsicht der Einstellungen zu Skills, Memory und Privacy (E4).
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { settingsRegistry } from "../screens/settings/registry.js";
import { PrivacySection } from "./BrainSettings.js";
import { jumpToBlock } from "./jump.js";
import { brainSettings } from "./settings.js";

let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  window.dispatchEvent(new StorageEvent("storage", { key: null }));
  host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
type Props = ComponentProps<typeof PrivacySection>;
const props = (request: (r: { action: { op: string } & Record<string, unknown> }) => Promise<unknown>) => ({ client: { request }, state: { outline: {} }, navigate: () => undefined }) as unknown as Props;
const names = () => [...host.querySelectorAll("label")].find((l) => l.textContent?.startsWith("Names to redact"))!.control as HTMLTextAreaElement;
const type = (el: HTMLTextAreaElement, v: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label)!;

it("E4-001: die Liste der Namen folgt einem anderen Fenster, statt dessen Namen zu ersetzen", async () => {
  brainSettings().update((s) => ({ ...s, redact: { ...s.redact, names: ["Eva"] } }));
  await act(async () => root.render(<PrivacySection {...props(async () => [])} />));
  await act(async () => {
    localStorage.setItem("based.brain", JSON.stringify({ ...brainSettings().getState(), redact: { ...brainSettings().getState().redact, names: ["Eva", "Anna"] } }));
    window.dispatchEvent(new StorageEvent("storage", { key: "based.brain" }));
  });
  expect(names().value).toBe("Eva\nAnna");
  await type(names(), "Eva\nAnna\n");
  expect(names().value, "eine neue leere Zeile bleibt beim Tippen stehen").toBe("Eva\nAnna\n");
  await type(names(), "Eva\nAnna\nMax");
  expect(brainSettings().getState().redact.names).toEqual(["Eva", "Anna", "Max"]);
});

it("E4-008: nimmt der Speicher nichts an, gilt das Geänderte trotzdem weiter und die Seite sagt es", async () => {
  brainSettings().update((s) => ({ ...s, redact: { ...s.redact, names: ["Eva"] } }));
  await act(async () => root.render(<PrivacySection {...props(async () => [])} />));
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("", "QuotaExceededError"); });
  await type(names(), "Eva\nAda");
  await act(async () => { brainSettings().update((s) => ({ ...s, redact: { ...s.redact, check: true } })); });
  expect(brainSettings().getState().redact).toMatchObject({ names: ["Eva", "Ada"], check: true });
  expect(host.querySelector("[role=alert]")?.textContent).toContain("could not save these settings");
  full.mockRestore();
  await act(async () => { brainSettings().update((s) => s); });
  expect(host.querySelector("[role=alert]")).toBeNull();
  expect(JSON.parse(localStorage.getItem("based.brain")!)).toMatchObject({ redact: { names: ["Eva", "Ada"] } });
});

it("E4-009, E4-010: ein abgelehnter Schalter springt zurück; Import und Export melden jeden Versuch für sich", async () => {
  const fails = new Set(["setSkillEnabled", "exportSkills"]);
  const request = async ({ action }: { action: { op: string } }) => {
    if (fails.has(action.op)) throw new Error("Based is busy.");
    return action.op === "status" ? { exists: true, rootID: "r", memories: 0 } : action.op === "skills" ? [{ id: "s", name: "Plan", description: "", enabled: true }]
      : action.op === "importSkills" ? { imported: [{ name: "Alpha" }], errors: [] } : undefined;
  };
  const Skills = settingsRegistry.sectionsFor("agent-skills").find((s) => s.id === "brain-skills")!.component;
  await act(async () => root.render(<Skills {...props(request)} />));
  const toggle = () => [...host.querySelectorAll<HTMLInputElement>("[role=switch], input[type=checkbox]")].at(-1)!;
  expect(toggle().checked).toBe(true);
  await act(async () => toggle().click());
  expect(toggle().checked).toBe(true);
  expect(host.textContent).toContain("“Plan” could not be turned off. Based is busy.");
  const pick = (name: string, broken = false) => act(async () => {
    const input = host.querySelector<HTMLInputElement>("[data-testid=skill-import-input]")!, file = new File(["x"], name);
    file.arrayBuffer = broken ? async () => { throw new Error("Not readable."); } : async () => new ArrayBuffer(1);
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await pick("a.md");
  expect(host.textContent).toContain("Imported Alpha.");
  await pick("b.md", true);
  expect(host.textContent).toContain("b.md could not be imported. Not readable.");
  expect(host.textContent).not.toContain("Imported Alpha.");
  await act(async () => button("Export all (ZIP)").click());
  expect(host.textContent).toContain("Your skills could not be exported. Based is busy.");
});

it("E4-013: der letzte Sprung gewinnt, auch wenn der Block des ersten später erscheint", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const seen: string[] = [];
  Element.prototype.scrollIntoView = function () { seen.push((this as HTMLElement).dataset.blockId!); };
  const block = (id: string) => host.insertAdjacentHTML("beforeend", `<div class="bx2-block" data-block-id="${id}"></div>`);
  jumpToBlock("page-one", "A");
  jumpToBlock("page-one", "B");
  block("B");
  await vi.advanceTimersByTimeAsync(200);
  block("A");
  await vi.advanceTimersByTimeAsync(500);
  expect(seen).toEqual(["B"]);
  jumpToBlock("page-one", "C");
  location.hash = "#page-other";
  block("C");
  await vi.advanceTimersByTimeAsync(500);
  expect(seen).toEqual(["B"]);
});
