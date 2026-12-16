// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Integrationstest aus apps/server/test/agent-providers.test.ts. Kein Browser und kein aktiver Workspace nötig.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { ChatStore } from "@based/brain";
import { aiConfig } from "../chat/aiConfig.js";
import { ChatController } from "../chat/controller.js";
import { syncConfig } from "../shell/storage.js";
import { useModel } from "./model.js";

export async function pairedChat(connection: { url: string; token: string }) {
  const config = aiConfig();
  const chats = new ChatStore(new WorkspaceStore({ node: "phone", persistence: new MemoryPersistence() }));
  const chat = new ChatController({ config, backend: {
    chatCreate: async title => chats.create({ title }),
    chatLoad: async id => ({ info: chats.get(id)!, events: chats.load(id) }),
    chatList: async () => chats.list(),
    chatSave: async (id, base, events) => chats.save(id, base, events),
    chatDelete: async id => { chats.delete(id); },
    chatToolSpecs: async () => ({ specs: [], write: [] }),
    chatTool: async () => { throw new Error("Unexpected tool"); },
  } });
  function Model() {
    const state = useModel(config);
    return state.ready ? state.ref : "pending";
  }
  const before = renderToString(createElement(Model));
  await syncConfig.save(connection);
  await config.refreshProviders();
  const current = renderToString(createElement(Model));
  if (!chat.getState().ready) throw new Error("Chat not ready");
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { off(); reject(new Error("No chat result")); }, 10_000);
    const off = chat.subscribe(() => {
      if (chat.getState().running || !chat.getState().events.length) return;
      clearTimeout(timer);
      off();
      resolve();
    });
    chat.send("hello");
  });
  await syncConfig.save(undefined);
  return { before, current, text: chat.answerText(1) };
}
