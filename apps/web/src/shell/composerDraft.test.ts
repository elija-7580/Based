// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, test } from "vitest";
import { composerDraft } from "./composerDraft.js";

test("navigation restores the right prompt and a late acknowledgement preserves later typing", () => {
  const chat = composerDraft("chat-a");
  chat.write("name@ ü");
  expect(composerDraft("chat-a").read()).toBe("name@ ü");
  expect(composerDraft("chat-b").read()).toBe("");
  chat.write("🌍");
  chat.acknowledge("name@ ü");
  expect(chat.read()).toBe("🌍");
  chat.acknowledge("🌍");
  expect(chat.read()).toBe("");
});
