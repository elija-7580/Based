// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Ein Entwurf vom gewählten Modell, ohne Werkzeuge und ohne Lauf (AgentDesigner, Squad-Vorschlag). Namen und Adressen
// werden wie im Chat maskiert, wenn das eingestellt ist.
import { runTurn } from "@based/brain";
import type { StoreClient } from "../worker/client.js";
import type { aiConfig } from "../chat/aiConfig.js";

type Config = ReturnType<typeof aiConfig>;
export type DraftChoice = NonNullable<ReturnType<Config["activeModel"]>>;

export async function draftText(o: { client: StoreClient; config: Config; choice: DraftChoice; data: string; system: string; signal: AbortSignal; maxTokens: number }): Promise<string> {
  const { client, config, choice, data, system, signal } = o;
  const { brainChatOf } = await import("../brain/setup.js");
  const { chatController } = await import("../chat/runtime.js");
  const mask = await brainChatOf(chatController(client))?.comparisonMask();
  const engine = await config.engine(choice, { policy: { mode: "plan" }, maxSteps: 1, maxTokensPerReply: o.maxTokens });
  let answer = "";
  signal.throwIfAborted();
  for await (const event of runTurn(engine, { prompt: mask?.redact(data).text ?? data, system }, signal)) {
    if (event.type === "failed" || (event.type === "result" && event.isError)) throw new Error("The model could not complete the draft. Check the selected account.");
    if (event.type === "text") answer += event.text;
    if (event.type === "result") answer = event.text || answer;
  }
  signal.throwIfAborted();
  return mask?.restore(answer) ?? answer;
}
