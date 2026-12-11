// BSD-222: Katalog bekannter MCP-Server (öffentliche Endpunkte laut Anbieter-Doku). `auth: "token"` = ein Token
// (z. B. Personal Access Token) im Header genügt; `"oauth"` = Anmeldung per Browser-Flow; `"none"` = offen.
// `stdio` braucht die Desktop-Hülle oder den Server (ein Prozess auf dem Gerät).

// BSD-222 / Marktplatz (Elijá 11.12.2026: „Connection-Marketplace“, Dateien in Google bearbeiten): `"oauth"` meldet
// sich im Browser an (MCP-Autorisierung mit Dynamic Client Registration, oauth.ts); `oauthClient: "google"` braucht
// zusätzlich einen eigenen OAuth-Client des Nutzers, weil Google keine Registrierung zur Laufzeit anbietet.
// Adressen laut Anbieter-Doku bzw. developers.google.com/workspace/guides/configure-mcp-servers (Stand 12/2026).

export type CatalogAuth = "token" | "oauth" | "none";

/** Abschnitte im Marktplatz, in dieser Reihenfolge. */
export const CATALOG_CATEGORIES = ["Google Workspace", "Docs & notes", "Projects & code", "Sales & payments", "Design", "Developer platforms", "On this computer"] as const;
export type CatalogCategory = (typeof CATALOG_CATEGORIES)[number];

export interface CatalogEntry {
  id: string;
  name: string;
  /** Kurz, was man damit macht (Einstellungen). */
  purpose: string;
  category: CatalogCategory;
  /** Was die KI dort darf: nur lesen oder auch ändern (Schreiben fragt je nach Einstellung vorher nach). */
  access: "read" | "write";
  transport: "http" | "stdio";
  /** HTTP: Endpunkt. */
  url?: string;
  /** stdio: Befehl und Argumente; `secretEnv` bekommt das Token. */
  command?: string;
  args?: string[];
  secretEnv?: string;
  auth: CatalogAuth;
  /** OAuth: eigener Client des Nutzers nötig (Google). */
  oauthClient?: "google";
  /** OAuth: Berechtigungen, um die gebeten wird (sonst entscheidet der Server). */
  scopes?: string[];
  keywords?: string[];
  /** Wo man das Token bekommt bzw. die Doku des Servers. */
  docs: string;
}

const GOOGLE_DOCS = "https://developers.google.com/workspace/guides/configure-mcp-servers";
const google = (id: string, name: string, host: string, purpose: string, scopes: string[], keywords: string[] = []): CatalogEntry => ({
  id: `google-${id}`, name, purpose, category: "Google Workspace", access: "write", transport: "http", url: `https://${host}/mcp/v1`,
  auth: "oauth", oauthClient: "google", scopes, keywords: ["google", "workspace", ...keywords], docs: GOOGLE_DOCS,
});
const oauth = (id: string, name: string, url: string, category: CatalogCategory, purpose: string, docs: string, keywords: string[] = []): CatalogEntry => ({
  id, name, purpose, category, access: "write", transport: "http", url, auth: "oauth", keywords, docs,
});

export const MCP_CATALOG: readonly CatalogEntry[] = [
  google("drive", "Google Drive", "drivemcp.googleapis.com", "Find, read, upload and organise files in Drive.", ["https://www.googleapis.com/auth/drive.file", "https://www.googleapis.com/auth/drive.readonly"], ["files"]),
  google("docs", "Google Docs", "docsmcp.googleapis.com", "Read and edit documents.", ["https://www.googleapis.com/auth/documents"], ["documents", "text"]),
  google("sheets", "Google Sheets", "sheetsmcp.googleapis.com", "Read and change spreadsheets.", ["https://www.googleapis.com/auth/spreadsheets"], ["spreadsheet", "excel", "table"]),
  google("slides", "Google Slides", "slidesmcp.googleapis.com", "Read and edit presentations.", ["https://www.googleapis.com/auth/presentations"], ["presentation", "deck"]),
  google("gmail", "Gmail", "gmailmcp.googleapis.com", "Search mail, read threads and write drafts.", ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.compose"], ["mail", "email"]),
  google("calendar", "Calendar (Google Workspace)", "calendarmcp.googleapis.com", "Read the calendar and schedule meetings.", ["https://www.googleapis.com/auth/calendar.events"], ["calendar", "meetings"]),
  google("tasks", "Google Tasks", "tasksmcp.googleapis.com", "Read and create tasks.", ["https://www.googleapis.com/auth/tasks"], ["todo"]),
  oauth("notion", "Notion", "https://mcp.notion.com/mcp", "Docs & notes", "Search, read and edit Notion pages and databases.", "https://developers.notion.com/docs/mcp", ["wiki"]),
  oauth("airtable", "Airtable", "https://mcp.airtable.com/mcp", "Docs & notes", "Read and change bases and records.", "https://support.airtable.com/docs/using-the-airtable-mcp-server", ["database"]),
  oauth("granola", "Granola", "https://mcp.granola.ai/mcp", "Docs & notes", "Meeting notes and transcripts.", "https://www.granola.ai/", ["meetings"]),
  oauth("fireflies", "Fireflies", "https://api.fireflies.ai/mcp", "Docs & notes", "Meeting transcripts and summaries.", "https://docs.fireflies.ai/", ["meetings", "calls"]),
  {
    id: "github", name: "GitHub", purpose: "Issues, pull requests, code search and repositories.", category: "Projects & code", access: "write",
    transport: "http", url: "https://api.githubcopilot.com/mcp/", auth: "token", keywords: ["code", "git"],
    docs: "https://github.com/github/github-mcp-server",
  },
  oauth("linear", "Linear", "https://mcp.linear.app/mcp", "Projects & code", "Issues, projects and cycles.", "https://linear.app/docs/mcp", ["issues"]),
  oauth("sentry", "Sentry", "https://mcp.sentry.dev/mcp", "Projects & code", "Errors, issues and releases.", "https://docs.sentry.io/product/sentry-mcp/", ["errors"]),
  oauth("stripe", "Stripe", "https://mcp.stripe.com", "Sales & payments", "Customers, payments, invoices and subscriptions.", "https://docs.stripe.com/mcp", ["billing"]),
  oauth("attio", "Attio", "https://mcp.attio.com/mcp", "Sales & payments", "CRM records, lists and notes.", "https://attio.com/", ["crm", "customers"]),
  oauth("canva", "Canva", "https://mcp.canva.com/mcp", "Design", "Find, create and export designs.", "https://www.canva.dev/docs/mcp/"),
  oauth("vercel", "Vercel", "https://mcp.vercel.com", "Developer platforms", "Projects, deployments and logs.", "https://vercel.com/docs/mcp", ["deploy"]),
  oauth("supabase", "Supabase", "https://mcp.supabase.com/mcp", "Developer platforms", "Databases, tables and edge functions.", "https://supabase.com/docs/guides/getting-started/mcp", ["database", "postgres"]),
  oauth("neon", "Neon", "https://mcp.neon.tech/mcp", "Developer platforms", "Postgres projects, branches and queries.", "https://neon.com/docs/ai/neon-mcp-server", ["database", "postgres"]),
  oauth("netlify", "Netlify", "https://netlify-mcp.netlify.app/mcp", "Developer platforms", "Sites, deploys and forms.", "https://docs.netlify.com/welcome/build-with-ai/netlify-mcp-server/", ["deploy"]),
  {
    id: "filesystem", name: "Files on this computer", purpose: "Read and write files in a folder you choose (desktop app).", category: "On this computer", access: "write",
    transport: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem"], auth: "none",
    docs: "https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem",
  },
];

export function catalogEntry(id: string | undefined): CatalogEntry | undefined {
  return id ? MCP_CATALOG.find((e) => e.id === id) : undefined;
}

/** Lässt sich der Eintrag hier verbinden? OAuth nur, wo die Anmeldung im Browser geht (`oauth`). */
export function catalogUsable(e: CatalogEntry, opts: { stdio: boolean; oauth?: boolean }): boolean {
  if ((e.auth === "oauth" && !opts.oauth) || (e.transport === "http" && !e.url)) return false;
  return e.transport === "http" || opts.stdio;
}
