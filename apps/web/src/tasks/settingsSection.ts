// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einstellungen → Agents → „Main agent“. Nur die Anmeldung steht hier: Der Abschnitt braucht AI-Code und lädt erst, wenn
// er gezeichnet wird (#1013). Die Suche kennt seine Stichwörter trotzdem gleich.
import { registerSettingsSection } from "../screens/settings/registry.js";
import { sidePart } from "../shell/part.js";

const AgentSettingsSection = sidePart("Main agent", () => import("./AgentSettingsSection.js").then((m) => m.AgentSettingsSection));

registerSettingsSection({ id: "main-agent", page: "agent-work", title: "Main agent", order: 20, ai: true, component: AgentSettingsSection, provides: ["Agents and the main agent"], keywords: ["Planner model", "Budget", "Schedules", "Check in", "Browser for agents", "Reach out", "Rules for everyone", "Company rules"] });
