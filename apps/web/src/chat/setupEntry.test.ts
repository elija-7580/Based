// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { AiConfig } from "./aiConfig.js";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { needsModelSetup } from "./runtime.js";

it("offers model setup only after loading and checking, with no active model", async () => {
  const secrets = new SecretStore(memoryKV());
  const config = new AiConfig({ storage: { getItem: () => null, setItem: vi.fn() }, secrets: () => secrets });
  expect(needsModelSetup(config)).toBe(false);
  await config.load();
  expect(needsModelSetup(config)).toBe(true);
  const check = vi.spyOn(config, "serverModel").mockReturnValue({ checking: true });
  expect(needsModelSetup(config)).toBe(false);
  check.mockRestore();
  config.setProvider("ollama", { models: ["local"] });
  expect(needsModelSetup(config)).toBe(false);
});
