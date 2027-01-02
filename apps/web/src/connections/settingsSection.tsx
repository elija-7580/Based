// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einstellungen → Connections: dieselbe Liste wie im Bereich „Connections“ (ConnectionsScreen), ohne eigenen Kopf.
// Ersetzt die getrennten Abschnitte „MCP servers“ und „Calendars“ (früher auf zwei Seiten).
import { registerSettingsSection, type SettingsSectionProps } from "../screens/settings/registry.js";
import { Beeper } from "../messenger/Beeper.js";
import { searchItems } from "./model.js";
import { offerStatus, withoutBundled } from "./providers.js";
import { connectionSources } from "./sources.js";
import { sidePart } from "../shell/part.js";

// Die Liste braucht AI-Code (Modelle, MCP) und lädt erst, wenn sie gezeichnet wird (#1013).
const ConnectionsScreen = sidePart("Connections", () => import("./ConnectionsScreen.js").then((m) => m.ConnectionsScreen));

function ConnectionsSection({ client, navigate }: SettingsSectionProps) {
  return <ConnectionsScreen client={client} navigate={navigate} embedded />;
}

registerSettingsSection({ id: "connections", page: "connections", title: "Connections", order: 10, component: ConnectionsSection,
  // Jede Verbindung und jedes Angebot ist ein eigener Treffer und führt zu seiner Zeile.
  items: (view) => {
    const all = connectionSources.offers(), rows = connectionSources.items();
    return searchItems(rows, withoutBundled(all), (o) => offerStatus(o, all, rows) !== undefined, view);
  },
  provides: ["MCP connections", "Connected accounts"],
  keywords: ["Calendar", "Google Calendar", "iCloud", "iCal", "ics", "webcal", "Events", "Agenda", "Mail", "Gmail", "Google", "Contacts", "Accounts", "Connected accounts"],
  // Ohne AI zeigt die Seite keine Werkzeuge und keine Modelle.
  aiKeywords: ["MCP servers", "Add a server", "GitHub", "Linear", "API key", "Anthropic", "OpenAI", "Claude plan", "ChatGPT", "Ollama"] });

registerSettingsSection({ id: "beeper", page: "connections", title: "Beeper", order: 19, component: Beeper, keywords: ["Messenger", "Messages"] });
