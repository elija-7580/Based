// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: ein einzelner Modellaufruf mit Bild, ohne Werkzeuge und ohne Verlauf (Handschrift lesen). Er nimmt denselben
// Weg wie der Chat: am Server gelten Modellrichtlinie und Budget, und der Verbrauch zählt wie bei jedem Turn.
import { modelDetails, runTurn, type ChatEngine, type ChatEvent, type ChatImage, type StoredChatEvent } from "@based/brain";
import { resolveModel } from "../ai/model.js";
import { maskingOn } from "../brain/mask.js";
import { providerInfo, type AiConfig, type ModelChoice } from "./aiConfig.js";
import { modelText } from "./modelChoices.js";

export type PictureModel = { ready: true; id: string; model: string; local: boolean; server: boolean; choice: ModelChoice } | { ready: false; reason: string };

/** Antwort auf ein Bild: genug für eine dicht beschriebene Seite. */
const MAX_TOKENS = 4096;
const NO_TOOLS = "Your subscription works through an agent with its own tools, so it does not get pictures of your handwriting. Add a model with an API key or one on this device in Settings → Models.";
const NO_PICTURES = "The selected model cannot read pictures. Choose one that can in Settings → Models.";
const HIDING = "Based hides private details from models, but it cannot hide them in a picture. Choose a model on this device, or turn hiding off in Settings → Privacy.";

/** Abos und Agentenprogramme laufen als Sitzung mit eigenen Werkzeugen. Die Erkennung bekommt keine. */
const isSession = (m: ModelChoice) => providerInfo(m.kind).viaServer === true;
/** Wofür eine Zustimmung gilt: Modell und Ziel. Zeigt die Adresse später auf einen anderen Rechner, fragt Based neu. */
const idOf = (config: AiConfig, m: ModelChoice) => JSON.stringify([m.ref, m.source ?? "", m.account ?? "", config.addressOf(m), config.isLocal(m) ? "local" : "remote"]);

/**
 * Das gewählte Modell, wenn es Bilder lesen kann. Sonst ein verbundenes, das es nachweislich kann; von einem Modell auf
 * dem Gerät wird dabei nie nach außen gewechselt. Wer das Bild bekommt, steht vor dem Senden da.
 */
export function pictureModel(config: AiConfig): PictureModel {
  const active = config.activeModel();
  if (!active) {
    const model = resolveModel(config);
    return { ready: false, reason: model.ready ? NO_PICTURES : model.checking ? "Checking the connection. Try again in a moment." : model.fix };
  }
  if (config.needsApproval()) return { ready: false, reason: "Open the chat and review the server’s model before sending." };
  const images = (m: ModelChoice) => modelDetails(m.kind, m.model, config.isLocal(m) ? "local" : "api").images;
  const others = config.models().filter((m) => m.usable && m.ref !== active.ref && images(m) === true && (!config.isLocal(active) || config.isLocal(m)));
  const able = [...(images(active) === false ? [] : [active]), ...others].filter((m) => !isSession(m));
  const choice = able.find((m) => !maskingOn() || config.isLocal(m));
  if (choice) return { ready: true, id: idOf(config, choice), model: modelText(config, choice).title, local: config.isLocal(choice), server: choice.source !== undefined, choice };
  return { ready: false, reason: able.length ? HIDING : isSession(active) ? NO_TOOLS : NO_PICTURES };
}

/** Engine ohne Werkzeuge; die Schwärzung der App bleibt davor und lehnt Bilder ab. */
export const pictureEngine = (config: AiConfig, choice: ModelChoice, fetch?: typeof globalThis.fetch): Promise<ChatEngine> =>
  config.engine(choice, { policy: { mode: "plan" }, maxSteps: 1, maxTokensPerReply: MAX_TOKENS, ...(fetch ? { fetch } : {}) });

/** Ein Turn; Fehler und Abbruch kommen als Ausnahme. `spent` bekommt den Verbrauch, auch nach einem Abbruch. */
export async function pictureTurn(engine: ChatEngine, ask: { system: string; prompt: string; images: readonly ChatImage[] }, signal: AbortSignal, spent: (events: StoredChatEvent[]) => void): Promise<string> {
  const events: StoredChatEvent[] = [];
  let text = "", failed: Extract<ChatEvent, { type: "failed" }> | undefined;
  try {
    for await (const e of runTurn(engine, ask, signal)) {
      // Der gelesene Text gehört nicht in die Liste der Läufe.
      if (e.type === "usage" || e.type === "started") events.push(e);
      else if (e.type === "text") text = e.text;
      else if (e.type === "failed") failed = e;
    }
  } finally {
    if (events.some((e) => e.type === "usage")) spent(events);
  }
  if (signal.aborted) throw new DOMException("Stopped.", "AbortError");
  if (failed) throw new Error(failed.message);
  return text;
}
