// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Verdrahtung von „Write anywhere“ im Hauptfenster der Mac-App: Einstellung, Chat-Modell, Gedächtnis, Privacy-Redact.
import { BrainClient } from "../brain/client.js";
import { brainSettings } from "../brain/settings.js";
import { loadChatRuntime } from "../chat/load.js";
import { aiSetting } from "../shell/ai.js";
import type { StoreClient } from "../worker/client.js";
import { startAnywhere } from "./anywhere.js";

export function startAnywhereService(client: StoreClient): () => void {
  const brain = new BrainClient(client);
  return startAnywhere({
    enabled: () => aiSetting.get() && brainSettings().getState().anywhere === true,
    shortcut: () => brainSettings().getState().anywhereShortcut,
    subscribe: (fn) => {
      const a = brainSettings().subscribe(fn), b = aiSetting.subscribe(fn);
      return () => { a(); b(); };
    },
    // Wie beim Zusammenfassen im Chat: ein Modell außer Haus bekommt Anweisung und Gedächtnis geschwärzt, wenn das
    // eingeschaltet oder „erst fragen“ gewählt ist (hier wird niemand gefragt). Fehlen die Namen dafür, wirft es vorher.
    write: async (system, prompt, signal) => {
      const write = await (await loadChatRuntime()).chatController(client).maskedWrite({});
      signal.throwIfAborted();
      return write(system, prompt, signal);
    },
    personal: (query) => brain.personal(query),
  });
}
