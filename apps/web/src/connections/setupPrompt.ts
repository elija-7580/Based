// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Einrichtung beim Anbieter als Prompt zum Kopieren (Elijá, 22.12.2026: „für sowas wäre es gut einen prompt für die
// ai zu bekommen die die einrichtung übernehmen kann“). Wo eine Verbindung vorher Schritte beim Anbieter braucht
// (Google: Projekt, APIs, Zustimmungsseite, OAuth-Client), gibt Based den Auftrag für eine KI aus, die den Browser
// bedienen kann. Drei feste Regeln stehen in jedem Prompt: anmelden und zustimmen tut der Mensch, ein Geheimnis geht
// nie durch den Chat (der Mensch kopiert es selbst ins Feld in Based), und nichts Bestehendes wird geändert.
// Die Werte (Rechte, Weiterleitungsadresse, Dienste) kommen aus dem Formular, nie aus einer zweiten Liste.

const RULES = [
  "I sign in, answer two-factor prompts and accept terms myself. Stop and tell me what to do.",
  "Never read the client secret aloud, write it into this chat or store it anywhere. At the end, leave the page that shows the client ID and client secret open. I copy both into Based myself.",
  "Create nothing that costs money, and change no existing project or client.",
  "If a page looks different from what is described, do not guess. Tell me what you see.",
];

const SCOPE_PREFIX = "https://www.googleapis.com/auth/";

export interface GoogleSetup {
  /** Name der App, wie er im Client und auf der Zustimmungsseite steht (z. B. „Based Next“). */
  app: string;
  /** Weiterleitungsadresse dieses Geräts oder Servers; fehlt sie, sagt der Prompt, wo sie in Based steht. */
  redirect?: string | undefined;
  /** Volle Scope-Adressen, wie Based sie bei der Anmeldung verlangt. */
  scopes: readonly string[];
  /** Hosts der MCP-Dienste (drivemcp.googleapis.com …); leer bei Gmail-Abgleich und Kontakten. */
  mcpHosts?: readonly string[];
  /** Namen der APIs, die im Projekt an sein müssen („Google Drive API“ …). */
  apis: readonly string[];
  /** Workspace-Werkzeuge: Googles Haken „Use this client for an AI-powered agent“ ist Pflicht. */
  agent?: boolean;
}

const unique = (list: readonly string[]) => [...new Set(list)];

/** Auftrag für eine KI mit Browser: OAuth-Client bei Google so anlegen, wie Based ihn braucht. */
export function googleSetupPrompt(s: GoogleSetup): string {
  const scopes = unique(s.scopes).map((x) => (x.startsWith(SCOPE_PREFIX) ? x.slice(SCOPE_PREFIX.length) : x));
  const short = scopes.filter((x) => !x.includes("://"));
  const full = scopes.filter((x) => x.includes("://"));
  const hosts = unique(s.mcpHosts ?? []);
  const steps: string[] = [
    "Open https://console.cloud.google.com and create a new project named “Based” (or use an existing project with that name).",
  ];
  if (s.agent) steps.push("Open https://developers.google.com/workspace/guides/configure-mcp-servers. If it offers “Personal mode onboarding”, use it: it does the next three steps in one flow. The redirect address below still applies.");
  steps.push([
    "Enable in this project:",
    ...(hosts.length ? [`   - the MCP services ${hosts.join(", ")}`] : []),
    `   - the APIs ${unique(s.apis).join(", ")}`,
  ].join("\n"));
  steps.push([
    `Google Auth Platform → Branding: app name “${s.app}”, my email as support and contact address. Audience: “Internal” if available, otherwise “External” with me as a test user.`,
    "   Then Data Access → Add or Remove Scopes → “Manually add scopes” and add:",
    ...(short.length ? [`   ${short.join(", ")} (each starts with ${SCOPE_PREFIX})`] : []),
    ...full.map((x) => `   ${x}`),
  ].join("\n"));
  steps.push([
    "Google Auth Platform → Clients → Create Client:",
    "   - Application type: Web application",
    `   - Name: ${s.app}`,
    `   - Authorized redirect URIs: ${s.redirect || "the redirect address Based shows next to the client fields (ask me for it)"}`,
    ...(s.agent ? ["   - Tick “Use this client for an AI-powered agent”"] : []),
    "   - Create",
  ].join("\n"));
  steps.push("Stay on the page that shows the client ID and client secret and tell me that I can copy them now.");
  return [
    `Set up a Google Cloud OAuth client for the app “${s.app}”. I am already signed in to Google in this browser. Work through the steps in order and tell me briefly what you are doing.`,
    "",
    "Rules:",
    ...RULES.map((r) => `- ${r}`),
    "",
    "Steps:",
    ...steps.map((t, i) => `${i + 1}. ${t}`),
  ].join("\n");
}

/** API-Namen zu den Hosts der Google-MCP-Dienste (Tasks braucht keine eigene API). */
export const GOOGLE_API_FOR_HOST: Readonly<Record<string, string>> = {
  "drivemcp.googleapis.com": "Google Drive API", "docsmcp.googleapis.com": "Google Docs API", "sheetsmcp.googleapis.com": "Google Sheets API",
  "slidesmcp.googleapis.com": "Google Slides API", "gmailmcp.googleapis.com": "Gmail API", "calendarmcp.googleapis.com": "Google Calendar API",
};

export interface SecretSetup {
  /** Was erzeugt wird, so wie das Feld in Based heißt. */
  kind: "app password" | "access token";
  provider: string;
  /** Seite beim Anbieter, auf der man es anlegt. */
  url: string;
  /** Name, unter dem es beim Anbieter abgelegt wird. */
  name?: string;
  /** Zusätzliche Vorgaben, je eine Zeile (z. B. Rechte eines Tokens). */
  requirements?: readonly string[];
}

/** Auftrag für eine KI mit Browser: App-Passwort oder Zugriffstoken beim Anbieter anlegen, ohne es zu lesen. */
export function secretSetupPrompt(s: SecretSetup): string {
  const name = s.name ?? "Based";
  return [
    `Create a new ${s.kind} at ${s.provider} for the app “${name}”. I am already signed in to ${s.provider} in this browser. Tell me briefly what you are doing.`,
    "",
    "Rules:",
    "- I sign in, answer two-factor prompts and confirm with my password myself. Stop and tell me what to do.",
    `- Never read the ${s.kind} aloud, write it into this chat or store it anywhere. When it is shown, leave that page open and tell me. I copy it into Based myself. It is usually shown only once.`,
    `- Create exactly one new ${s.kind}. Change or delete nothing that already exists.`,
    "- If a page looks different from what is described, do not guess. Tell me what you see.",
    "",
    "Steps:",
    `1. Open ${s.url}`,
    `2. Find where ${s.kind}s are created and start a new one named “${name}”.`,
    ...(s.requirements?.length ? ["3. Set exactly this:", ...s.requirements.map((r) => `   - ${r}`)] : []),
    `${s.requirements?.length ? 4 : 3}. Create it, stay on the page that shows it and tell me that I can copy it now.`,
  ].join("\n");
}
