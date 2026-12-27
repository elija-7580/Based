// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { AiConfig } from "./aiConfig.js";

const thinking = vi.hoisted(() => ({ change: undefined as ((effort: string) => void) | undefined }));
vi.mock("./ModelPicker.js", () => ({
  ModelPicker: () => null,
  ThinkingPicker: (p: { onChange: (effort: string) => void }) => { thinking.change = p.onChange; return null; },
}));
const { NativeModels } = await import("./NativeModels.js");

it("eine andere Denkstufe am iPhone behält das gewählte Konto", async () => {
  const account = "11111111-2222-4333-8444-555555555555", server = "http://127.0.0.1:1";
  const local = new Map<string, string>([["based.ai", JSON.stringify({ v: 1, providers: { chatgpt: { baseURL: "", models: ["auto"] } }, permission: "ask" })]]);
  const config = new AiConfig({
    storage: { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => void local.set(k, v) },
    secrets: () => new SecretStore(memoryKV()), server: () => ({ url: server, token: "t" }),
  });
  config.setModel("chatgpt/gpt-a", account);
  await config.loadAccountModels("chatgpt/gpt-a", account, async () => ({
    agent: "codex", at: Date.now(), models: [{ id: "gpt-a", name: "GPT A", effort: "medium", efforts: [{ id: "medium", name: "Medium" }, { id: "high", name: "High" }] }],
  }) as never);
  const root = createRoot(document.createElement("div"));
  flushSync(() => root.render(<NativeModels config={config} />));
  await vi.waitFor(() => expect(thinking.change).toBeTypeOf("function"));
  flushSync(() => thinking.change!("high"));
  expect(config.activeModel()).toMatchObject({ ref: "chatgpt/gpt-a@high", account });
  flushSync(() => root.unmount());
});
