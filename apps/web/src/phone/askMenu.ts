// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „+“ am Feld von „Ask Based“ am Handy (Elijá, 28.12.2026: „dass man da überhaupt keine Auswahlmöglichkeiten, keine Skills …
// hat“): Skill, Projekt und Modell des Hauptagenten, dieselben Wahlen wie auf Home am Rechner. Was für diese eine Frage gilt,
// steht als Marke über dem Text und lässt sich dort abwählen.
import { parsePlanModel, type SkillRecord } from "@based/brain";
import { useState, useSyncExternalStore } from "react";
import { accountRows } from "../chat/ModelPicker.js";
import type { AiConfig } from "../chat/aiConfig.js";
import { modelChoices, modelText, type ModelRow } from "../chat/modelChoices.js";
import type { NativeChoice } from "../mobile/nativeScreens.js";
import { askUser } from "../shell/prompts.js";
import type { Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";

/** Der Satz, mit dem auch „/“ am Rechner einen Skill nennt (useComposeCommands.tsx). */
export const withSkill = (name: string | undefined, text: string) => name ? `Use the skill “${name}”: ${text}` : text;

export function useAskMenu({ client, config, skills, leave, onError }: {
  client: StoreClient; config: AiConfig; skills: readonly SkillRecord[]; leave: (r: Route) => void; onError: (error: string | undefined) => void;
}) {
  useSyncExternalStore(config.subscribe, config.getState);
  const snap = client.getState().agents, [skillID, setSkill] = useState<string>(), [projectID, setProject] = useState<string>(), [saving, setSaving] = useState(false);
  const usable = skills.filter((s) => s.enabled !== false), skill = usable.find((s) => s.id === skillID);
  const projects = (snap?.projects ?? []).filter((p) => p.data.status === "active"), project = projects.find((p) => p.id === projectID);

  const main = snap?.main, chosen = main?.model ? config.taskModel(main.model, main.account) : undefined, fallback = config.taskModel();
  // Ein Menü ist keine Suche: Die langen Listen der API-Anbieter stehen in den Einstellungen.
  const rows = !main ? [] : accountRows(config, modelChoices(config, { id: "", label: "Auto", detail: fallback ? modelText(config, fallback).title : "" }), chosen).filter((r) => !r.catalog || r.subscription);
  const now = !main?.model ? "" : chosen?.account ? chosen.kind + "/" + (parsePlanModel(chosen.model).model ?? "auto") : config.rowRef(main.model);
  const paid = (r: ModelRow) => r.api || (r.id === "" && !!fallback && modelText(config, fallback).api);
  const pickModel = async (id: string) => {
    const row = rows.find((r) => r.id === id);
    if (!row || saving || id === now) return;
    onError(undefined);
    if (paid(row) && !await askUser(`${row.label}${row.detail ? " · " + row.detail : ""}. This may incur charges outside your subscription. It applies to all future requests to the main agent.`, { title: "Allow separate charges?", okLabel: "Use this option" })) return;
    if (row.catalog && !config.addModel(row.id)) return;
    const account = chosen && id.startsWith(chosen.kind + "/") ? chosen.account : undefined;
    setSaving(true);
    try {
      await client.agents(id ? { op: "saveMain", patch: { model: config.keepThinking(id, chosen?.ref, chosen?.account), ...(account ? { account } : {}) }, clear: account ? [] : ["account"] } : { op: "saveMain", patch: {}, clear: ["model", "account"] });
    } catch { onError("Could not change the model. Check your connection and try again."); }
    finally { setSaving(false); }
  };

  const menu: NativeChoice[] = [
    usable.length ? { id: "skill", label: "Skill", symbol: "wand.and.stars", choices: [{ id: "", label: "None", ...(skill ? {} : { on: true }) }, ...usable.map((s) => ({ id: s.id, label: s.name, ...(s.id === skill?.id ? { on: true } : {}) }))] }
      : { id: "skills", label: "Create a skill…", symbol: "wand.and.stars" },
    ...(projects.length ? [{ id: "project", label: "Project", symbol: "folder", choices: [{ id: "", label: "None", ...(project ? {} : { on: true }) }, ...projects.map((p) => ({ id: p.id, label: p.name, ...(p.id === project?.id ? { on: true } : {}) }))] }] : []),
    ...(rows.length > 1 ? [{ id: "model", label: "Model", symbol: "cpu", ...(saving ? { disabled: true as const } : {}), choices: rows.map((r) => ({ id: r.id, label: r.api && r.detail ? `${r.label} · ${r.detail}` : r.label, ...(r.id === now ? { on: true } : {}) })) }] : []),
    { id: "models", label: rows.length > 1 ? "Models and providers…" : "Set up a model…", symbol: "gearshape" },
  ];
  return {
    menu, skill, project, setSkill,
    chips: [...(skill ? [{ id: "skill", label: skill.name, on: true }] : []), ...(project ? [{ id: "project", label: project.name, on: true }] : [])],
    drop: (id: string) => { if (id === "skill") setSkill(undefined); else if (id === "project") setProject(undefined); },
    pick: (id: string, choice?: string) => {
      if (id === "skill") setSkill(choice || undefined);
      else if (id === "project") setProject(choice || undefined);
      else if (id === "model") void pickModel(choice ?? "");
      else if (id === "skills") leave({ name: "team", tab: "skills" });
      else if (id === "models") leave({ name: "settings", page: "agents" });
    },
  };
}
