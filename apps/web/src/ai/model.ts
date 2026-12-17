// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useSyncExternalStore } from "react";
import { aiConfig, type AiConfig } from "../chat/aiConfig.js";

/** Dieselbe flüchtige Entscheidung für Chat, Aufgaben und Anzeigen. */
export function resolveModel(config: AiConfig = aiConfig()) {
  const choice = config.activeModel();
  if (choice) return {
    ready: true, checking: false, source: choice.source ?? (config.isLocal(choice) ? "local" : "device"), ref: choice.ref,
    provider: choice.ref.slice(0, choice.ref.indexOf("/")), model: choice.model,
  } as const;
  if (config.needsDeviceModel()) return {
    ready: false, checking: false, settings: "connections",
    fix: "Gewähltes Modell auf diesem Gerät prüfen oder ein anderes Modell wählen.",
  } as const;
  const status = config.serverModel();
  return {
    ready: false, checking: status?.checking === true,
    settings: status?.fix && config.serverReachable() ? "connections" : "sync",
    fix: status?.fix ?? "Based-Server unter „Sync & server“ verbinden.",
  } as const;
}

export function useModel(config: AiConfig = aiConfig()) {
  useSyncExternalStore(config.subscribe, config.getState, config.getState);
  return resolveModel(config);
}
