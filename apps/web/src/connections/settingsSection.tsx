// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einstellungen → Connections: dieselbe Liste wie im Bereich „Connections“ (ConnectionsScreen), ohne eigenen Kopf.
// Ersetzt die getrennten Abschnitte „MCP servers“ und „Calendars“ (früher auf zwei Seiten).
import { registerSettingsSection, type SettingsSectionProps } from "../screens/settings/registry.js";
import { ConnectionsScreen } from "./ConnectionsScreen.js";

function ConnectionsSection({ client, navigate }: SettingsSectionProps) {
  return <ConnectionsScreen client={client} navigate={navigate} embedded />;
}

registerSettingsSection({ id: "connections", page: "connections", title: "Connections", order: 10, component: ConnectionsSection,
  provides: ["MCP connections", "Connected accounts"],
  keywords: ["Calendar", "Google Calendar", "iCloud", "iCal", "ics", "webcal", "Events", "Agenda", "Mail", "Gmail", "Google", "Contacts", "Accounts", "Connected accounts"],
  // Ohne AI zeigt die Seite keine Werkzeuge und keine Modelle.
  aiKeywords: ["MCP servers", "Add a server", "GitHub", "Linear", "API key", "Anthropic", "OpenAI", "Claude plan", "ChatGPT", "Ollama"] });
