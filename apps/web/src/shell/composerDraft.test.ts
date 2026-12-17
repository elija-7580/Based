// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, test } from "vitest";
import { composerDraft, draftDelivery } from "./composerDraft.js";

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

test("returning to a project while sending shares delivery but not other projects or clients", () => {
  const client = {};
  const first = draftDelivery(client, "a");
  const leave = first.subscribe(() => {});
  expect(first.begin()).toBe(true);
  leave();
  const back = draftDelivery(client, "a");
  expect(back.busy()).toBe(true);
  expect(back.begin()).toBe(false);
  expect(draftDelivery(client, "b").busy()).toBe(false);
  expect(draftDelivery({}, "a").busy()).toBe(false);
  let accepted: string | undefined;
  const unsubscribe = back.subscribe(text => { accepted = text; });
  first.finish("sent");
  expect(accepted).toBe("sent");
  expect(back.begin()).toBe(true);
  back.finish();
  expect(back.busy()).toBe(false);
  unsubscribe();
});
