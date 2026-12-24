// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Modelle eines Abos (ChatGPT über Codex, Claude über Claude Code): Based trägt keine Modellnamen fest ein, sondern
// fragt die angemeldete CLI über ihren ACP-Adapter (`configOptions` der Sitzung: Modell und Denkstufe). So steht nur
// zur Wahl, was das Abo annimmt, und neue Modelle erscheinen ohne Update.
//
// Schreibweise im Modellfeld (`<anbieter>/<wahl>`, offen und additiv, siehe docs/data-format.md):
//   auto                     Modell und Denkstufe der CLI (wie bisher)
//   low | high               Modell der CLI, Denkstufe niedrig bzw. hoch (wie bisher, BSD-242)
//   <modell>                 dieses Modell, seine eigene Denkstufe
//   <modell>@<stufe>         dieses Modell mit dieser Denkstufe
//   auto@<stufe>             Modell der CLI mit einer Stufe, die es früher nicht gab (z. B. xhigh)
import type { ComputeLevel } from "../routing.js";

export interface PlanEffort { id: string; name: string; description?: string }

export interface PlanModel {
  id: string;
  name: string;
  description?: string;
  /** Denkstufen dieses Modells; fehlt die Angabe, hat die CLI sie für dieses Modell nicht gemeldet. */
  efforts?: PlanEffort[];
  /** Stufe, die die CLI für dieses Modell von sich aus nimmt. */
  effort?: string;
}

/** Antwort von `GET /coding/models?agent=…`. */
export interface PlanModels {
  agent: string;
  models: PlanModel[];
  /** Modell, das die CLI ohne Wahl nimmt. */
  current: string | undefined;
  /** Wann gelesen (ms). */
  at: number;
}

export interface PlanChoice {
  /** Bestimmtes Modell; ohne: das der CLI. */
  model: string | undefined;
  /** Bestimmte Denkstufe, wie die CLI sie nennt; ohne: die des Modells. */
  effort: string | undefined;
  /** Alte Schreibweise (`auto`, `low`, `high`): die Stufe für den Codex-Override. */
  level: ComputeLevel | undefined;
}

const isLevel = (v: string): v is ComputeLevel => v === "low" || v === "auto" || v === "high";

/** Wahl hinter `<anbieter>/` lesen. Alles Unbekannte gilt als Modellname; die CLI entscheidet, ob es ihn gibt. */
export function parsePlanModel(value: string | undefined): PlanChoice {
  const v = (value ?? "").trim();
  if (v === "" || isLevel(v)) return { model: undefined, effort: v === "low" || v === "high" ? v : undefined, level: v === "" ? "auto" : (v as ComputeLevel) };
  const at = v.lastIndexOf("@");
  const model = at < 0 ? v : v.slice(0, at);
  const effort = at < 0 ? undefined : v.slice(at + 1) || undefined;
  return { model: model === "" || model === "auto" ? undefined : model, effort, level: undefined };
}

/** Wahl schreiben. Was sich in der alten Form sagen lässt, bleibt in der alten Form (ältere Versionen lesen sie). */
export function planModelValue(model: string | undefined, effort: string | undefined): string {
  if (!model || model === "auto") return !effort ? "auto" : effort === "low" || effort === "high" ? effort : "auto@" + effort;
  return effort ? `${model}@${effort}` : model;
}

/** Nur das Modell der Wahl („auto“ = das der CLI): die Zeile, zu der eine Wahl in der Liste gehört. */
export function planModelBase(value: string | undefined): string {
  return parsePlanModel(value).model ?? "auto";
}

/**
 * Was eine Sitzung aus der Wahl bekommt. `level` ist der alte Codex-Override (nur dort, nur für `auto`/`low`/`high`);
 * `model` und `thinking` setzt die Sitzung selbst über die Auswahl der CLI. Claude Code kennt den Override nicht:
 * dort geht auch `low`/`high` als Denkstufe über die Sitzung.
 */
export function planSessionChoice(value: string | undefined, codexOverride: boolean): { level: ComputeLevel; model?: string; thinking?: string } {
  const p = parsePlanModel(value);
  const thinking = p.level && codexOverride ? undefined : p.effort;
  return { level: codexOverride ? p.level ?? "auto" : "auto", ...(p.model ? { model: p.model } : {}), ...(thinking ? { thinking } : {}) };
}
