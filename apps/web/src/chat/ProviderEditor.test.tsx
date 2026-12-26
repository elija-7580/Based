// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { AiConfig } from "./aiConfig.js";
import { KEY_NEEDS_HTTPS } from "./modelCatalog.js";

vi.mock("@based/ui/astryx", async (original) => ({
  ...await original<object>(),
  BasedButton: ({ label, disabled }: { label: string; disabled?: boolean }) => <button disabled={disabled}>{label}</button>,
  BasedField: ({ label, value, onChange, error }: { label: string; value: string; onChange: (v: string) => void; error?: string }) =>
    <label><input aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />{error}</label>,
}));

const { ProviderEditor } = await import("./ProviderEditor.js");

it("says at the address why a key cannot go there, and blocks loading and saving", () => {
  const vault = new SecretStore(memoryKV());
  const root = createRoot(document.body.appendChild(document.createElement("main")));
  flushSync(() => root.render(<ProviderEditor config={new AiConfig({ storage: undefined, secrets: () => vault })} kind="compatible" />));
  const set = (label: string, value: string) => {
    const el = document.querySelector<HTMLInputElement>(`[aria-label='${label}']`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    flushSync(() => el.dispatchEvent(new Event("input", { bubbles: true })));
  };
  const load = () => [...document.querySelectorAll("button")].find((b) => b.textContent === "Load models")!;
  set("Server", "http://models.example/v1");
  expect(document.body.textContent).not.toContain(KEY_NEEDS_HTTPS);
  expect(load().disabled).toBe(false);
  set("API key", "sk-secret");
  expect(document.body.textContent).toContain(KEY_NEEDS_HTTPS);
  expect(load().disabled).toBe(true);
  // Derselbe Server über https behält den Schlüssel, ein anderer nicht.
  const key = () => document.querySelector<HTMLInputElement>("[aria-label='API key']")!.value;
  set("Server", "https://models.example/v1");
  expect(key()).toBe("sk-secret");
  expect(load().disabled).toBe(false);
  set("Server", "http://models.example/v1");
  expect(key()).toBe("");
  set("Server", "http://192.168.1.4:1234/v1");
  set("API key", "sk-local");
  expect(document.body.textContent).not.toContain(KEY_NEEDS_HTTPS);
  expect(load().disabled).toBe(false);
  flushSync(() => root.unmount());
});
