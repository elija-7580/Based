// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { askBased, chatController } from "./runtime.js";

it("a question from another area is a new message, even while an earlier one is being edited", () => {
  const request = () => new Promise<never>(() => undefined);
  const client = new Proxy({} as StoreClient, { get: (_, key) => (key === "subscribe" ? () => () => undefined : key === "getState" ? () => ({ ready: false, status: {} }) : request) });
  const chat = chatController(client);
  const send = vi.spyOn(chat, "send"), ask = vi.spyOn(chat, "ask").mockReturnValue(undefined);
  expect(askBased("What did we agree on?")).toBe(true);
  expect(ask).toHaveBeenCalledWith("What did we agree on?");
  expect(send).not.toHaveBeenCalled();
});
