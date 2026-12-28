// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Einrichtung beim Anbieter als Prompt zum Kopieren (Elijá, 22.12.2026: „für sowas wäre es gut einen prompt für die
// ai zu bekommen die die einrichtung übernehmen kann“). Wo eine Verbindung vorher Schritte beim Anbieter braucht
// (Google: Projekt, APIs, Zustimmungsseite, OAuth-Client), gibt Based den Auftrag für eine KI aus, die den Browser
// bedienen kann. Drei feste Regeln stehen in jedem Prompt: anmelden und zustimmen tut der Mensch, ein Geheimnis sieht
// die KI nie, und nichts Bestehendes wird geändert. Seit 26.12.2026: die KI bereitet nur vor und übergibt, bevor das
// Geheimnis entsteht; der Mensch erzeugt, kopiert und verbirgt es. Eine KI auf der Seite mit dem Geheimnis hätte es
// sonst im Bildschirmfoto oder Seitentext, auch wenn sie es nicht ausspricht.
// Die Werte (Rechte, Weiterleitungsadresse, Dienste) kommen aus dem Formular, nie aus einer zweiten Liste.

/** Regel und Übergabe, in beiden Prompts gleich. `button`: was der Mensch drückt. */
const secretRule = (secret: string) =>
  `I create and copy the ${secret} myself. Never create, read, repeat or store it. Hand over to me before any step that would create or show it. If it is visible anyway, stop reading the page and tell me to hide it.`;
const handOver = (button: string, copy: string) =>
  `Stop here and do not press ${button}. Tell me to press it, copy ${copy} into Based and hide the secret again. Until I say it is hidden, take no screenshots and do not read the page.`;

/** Nur eine schlichte Webadresse kommt in den Auftrag: keine Zugangsdaten, kein Zusatz, keine zweite Zeile. */
function plainURL(value: string | undefined): string | undefined {
  if (!value || /\s/.test(value)) return undefined;
  try {
    const u = new URL(value);
    return /^https?:$/.test(u.protocol) && !u.username && !u.password && !u.search && !u.hash ? value : undefined;
  } catch { return undefined; }
}

const RULES = [
  "I sign in, answer two-factor prompts and accept terms myself. Stop and tell me what to do.",
  secretRule("client secret"),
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
    "Open https://console.cloud.google.com, tell me which Google account is signed in and wait until I confirm it.",
    "Create a new project named “Based”. If there already is one, ask me before you use it.",
  ];
  if (s.agent) steps.push("Open https://developers.google.com/workspace/guides/configure-mcp-servers. If it offers “Personal mode onboarding”, use it: it covers the next three steps in one flow. The redirect address and the handover before the client is created still apply.");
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
    "Google Auth Platform → Clients → Create Client. Fill in the form:",
    "   - Application type: Web application",
    `   - Name: ${s.app}`,
    `   - Authorized redirect URIs: ${plainURL(s.redirect) ?? "the redirect address Based shows next to the client fields (ask me for it)"}`,
    ...(s.agent ? ["   - Tick “Use this client for an AI-powered agent”"] : []),
  ].join("\n"));
  steps.push(handOver("Create", "the client ID and client secret"));
  steps.push("Once I say it is hidden, check that the APIs above are enabled and finish. Do not open the client again.");
  return [
    `Set up a Google Cloud OAuth client for the app “${s.app}”. Work through the steps in order and tell me briefly what you are doing.`,
    "",
    "Rules:",
    ...RULES.map((r) => `- ${r}`),
    "",
    "Steps:",
    ...steps.map((t, i) => `${i + 1}. ${t}`),
  ].join("\n");
}

/** Auftrag für eine KI mit Browser: App bei Microsoft Entra für die Anmeldung mit Code. Es entsteht kein Geheimnis; die ID ist öffentlich. */
export function microsoftSetupPrompt(app: string): string {
  return [
    `Register an app in Microsoft Entra for “${app}”. Work through the steps in order and tell me briefly what you are doing.`,
    "",
    "Rules:",
    ...RULES.filter((r) => !r.includes("client secret")).map((r) => `- ${r}`),
    "- Do not create a client secret or certificate. This app does not need one.",
    "",
    "Steps:",
    ...[
      "Open https://entra.microsoft.com, tell me which account is signed in and wait until I confirm it.",
      `App registrations → New registration. Name: ${app}. Supported account types: accounts in any organizational directory and personal Microsoft accounts. Leave the redirect address empty. If an app named “${app}” already exists, ask me first.`,
      "Open the new app → Authentication and set “Allow public client flows” to Yes. Save.",
      "Tell me the “Application (client) ID” from the overview so I can enter it in Based. It is not a secret.",
    ].map((t, i) => `${i + 1}. ${t}`),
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

/** Auftrag für eine KI mit Browser: App-Passwort oder Zugriffstoken beim Anbieter vorbereiten; erzeugt wird es vom Menschen. */
export function secretSetupPrompt(s: SecretSetup): string {
  const name = s.name ?? "Based";
  return [
    `Prepare a new ${s.kind} at ${s.provider} for the app “${name}”. Tell me briefly what you are doing.`,
    "",
    "Rules:",
    "- I sign in, answer two-factor prompts and confirm with my password myself. Stop and tell me what to do.",
    `- ${secretRule(s.kind)}`,
    `- Prepare exactly one new ${s.kind}. Change or delete nothing that already exists.`,
    "- If a page looks different from what is described, do not guess. Tell me what you see.",
    "",
    "Steps:",
    ...[
      `Open ${s.url}, tell me which account is signed in and wait until I confirm it.`,
      `Find where ${s.kind}s are created and fill in the form for a new one named “${name}”.`,
      ...(s.requirements?.length ? [["Set exactly this:", ...s.requirements.map((r) => `   - ${r}`)].join("\n")] : []),
      handOver("the button that creates it", `the ${s.kind} (it is usually shown only once)`),
      `Once I say it is hidden, check that “${name}” is in the list and finish.`,
    ].map((t, i) => `${i + 1}. ${t}`),
  ].join("\n");
}

export interface AppSetup {
  provider: string;
  /** Wie der Anbieter die App nennt („MCP app“, „MCP connector“). */
  kind: string;
  url: string;
  /** Rückkehr-Adresse dieses Geräts. */
  redirect?: string | undefined;
  settings?: readonly string[] | undefined;
}

/** Auftrag für eine KI mit Browser: beim Anbieter eine eigene App für Based anlegen (Slack, Asana, HubSpot …). */
export function appSetupPrompt(s: AppSetup): string {
  return [
    `Set up a new ${s.kind} named “Based” in my ${s.provider} account. Tell me briefly what you are doing.`,
    "",
    "Rules:",
    ...RULES.map((r) => `- ${r}`),
    "",
    "Steps:",
    ...[
      `Open ${s.url}, tell me which account is signed in and wait until I confirm it.`,
      `Fill in the form for a new ${s.kind} named “Based”. If there already is one, ask me before you use it.`,
      ["Set exactly this:",
        `   - Redirect address: ${plainURL(s.redirect) ?? "the redirect address Based shows next to the client fields (ask me for it)"}`,
        ...(s.settings ?? []).map((r) => `   - ${r}`)].join("\n"),
      handOver("the button that creates it or shows the secret", "the client ID and client secret"),
      `Once I say it is hidden, check that “Based” is in the list and finish.`,
    ].map((t, i) => `${i + 1}. ${t}`),
  ].join("\n");
}
