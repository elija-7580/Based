// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Modell und Konto, die für genau einen Auftrag feststehen (store.ts: `assign`, `say`).
import type { AgentData } from "./records.js";

export interface ModelSelection { model: string; account?: string }

/** Eine Wahl, der jemand zugestimmt hat. `main`: was dabei am Main Agent selbst eingestellt war, auch wenn das nichts war. */
export interface ConfirmedSelection extends ModelSelection { main: { model?: string | undefined; account?: string | undefined } }

/** Nur Abos kennen mehrere Konten. */
export const takesAccount = (model: string): boolean => /^(chatgpt|claude)\//.test(model);

/** Prüft die Form und lässt alles weg, was nicht dazugehört. */
export function checkSelection({ model, account }: ModelSelection): ModelSelection {
  if (typeof model !== "string" || model.length > 200 || !model.includes("/") || /[\p{C}]/u.test(model) || model.includes("#account="))
    throw new Error("Choose a model for this task.");
  if (account !== undefined && (!takesAccount(model) || typeof account !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(account)))
    throw new Error("Choose an account for this subscription.");
  return { model, ...(account && { account }) };
}

/** Steht am Main Agent inzwischen etwas anderes, gilt die Zusage nicht mehr. */
export function confirmedSelection(selection: ConfirmedSelection, main: Pick<AgentData, "model" | "account">): ModelSelection {
  const checked = checkSelection(selection), was = selection.main;
  if ((main.model || undefined) !== (was.model || undefined) || (main.account || undefined) !== (was.account || undefined))
    throw new Error("The main agent’s model or account changed. Check where this goes, then confirm it.");
  return checked;
}
