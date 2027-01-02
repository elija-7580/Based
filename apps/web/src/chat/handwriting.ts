// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: Handschrift liest ein verbundenes Modell mit Bildverständnis. Der Chat-Code lädt erst, wenn jemand
// „Read handwriting“ wählt.
import { HANDWRITING_PROMPT, HANDWRITING_SYSTEM, parseReading, type HandwritingReader } from "@based/editor";
import { useMemo, useSyncExternalStore } from "react";
import { aiSetting } from "../shell/ai.js";
import { isGuest } from "../shell/guest.js";
import type { StoreClient } from "../worker/client.js";
import { loadChatRuntime } from "./load.js";

const offline = () => globalThis.navigator?.onLine === false;

export function handwritingReader(client: StoreClient): HandwritingReader {
  const chat = async () => (await loadChatRuntime()).chatController(client);
  return {
    async readiness() {
      const model = (await chat()).pictureModel();
      if (!model.ready) return model;
      if (!model.local && offline()) return { ready: false, reason: "You’re offline. Your handwriting stays as it is. Try again when you’re connected." };
      return { ready: true, id: model.id, model: model.model, local: model.local, server: model.server };
    },
    async read(picture, id, signal) {
      try {
        return parseReading(await (await chat()).readPicture(id, { system: HANDWRITING_SYSTEM, prompt: HANDWRITING_PROMPT, images: [picture] }, signal));
      } catch (e) {
        if (!signal.aborted && offline()) throw new Error("The connection was lost. Your handwriting stays as it is.");
        throw e;
      }
    },
  };
}

/** Der Leser für die Fläche; ohne AI und für Gäste keiner. */
export function useHandwriting(client: StoreClient | undefined): HandwritingReader | undefined {
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  return useMemo(() => (client && ai && !isGuest() ? handwritingReader(client) : undefined), [client, ai]);
}
