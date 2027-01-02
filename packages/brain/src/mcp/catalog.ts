// BSD-222: Katalog bekannter MCP-Server (öffentliche Endpunkte laut Anbieter-Doku). `auth: "token"` = ein Token
// (z. B. Personal Access Token) im Header genügt; `"oauth"` = Anmeldung per Browser-Flow; `"none"` = offen.
// `stdio` braucht die Desktop-Hülle oder den Server (ein Prozess auf dem Gerät).

// BSD-222 / Marktplatz (Elijá 11.12.2026: „Connection-Marketplace“, Dateien in Google bearbeiten): `"oauth"` meldet
// sich im Browser an (MCP-Autorisierung mit Dynamic Client Registration, oauth.ts); `oauthClient: "google"` braucht
// zusätzlich einen eigenen OAuth-Client des Nutzers, weil Google keine Registrierung zur Laufzeit anbietet.
// Adressen laut Anbieter-Doku bzw. developers.google.com/workspace/guides/configure-mcp-servers (Stand 12/2026).

export type CatalogAuth = "token" | "oauth" | "none";

/** Abschnitte im Marktplatz, in dieser Reihenfolge. */
export const CATALOG_CATEGORIES = ["Google Workspace", "Docs & notes", "Projects & code", "Team & automation", "Sales & payments", "Design", "Developer platforms", "On this computer"] as const;
export type CatalogCategory = (typeof CATALOG_CATEGORIES)[number];

export interface CatalogEntry {
  id: string;
  name: string;
  /** Bei wem man sich anmeldet, wo der Name des Eintrags etwas anderes sagt (Jira → Atlassian). */
  vendor?: string;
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
  /**
   * OAuth ohne Registrierung zur Laufzeit (Slack, Asana, HubSpot …): der Nutzer legt beim Anbieter eine eigene App an
   * und trägt Kennung und Geheimnis einmal ein. Beides liegt mit der Anmeldung im verschlüsselten Speicher, nie im Record.
   */
  ownApp?: OwnApp;
  /** Ein Satz für das Formular, wenn beim Anbieter vorher etwas nötig ist. */
  note?: string;
  /** OAuth: Berechtigungen, um die gebeten wird (sonst entscheidet der Server). */
  scopes?: string[];
  keywords?: string[];
  /** Wo man das Token bekommt bzw. die Doku des Servers. */
  docs: string;
}

export interface OwnApp {
  /** Pinned endpoints from the provider's published OAuth metadata. Only this token URL receives the server secret. */
  authorize: string;
  token: string;
  /** Seite beim Anbieter, auf der die App angelegt wird. */
  url: string;
  /** Wie der Anbieter sie nennt („MCP app“, „MCP connector“). */
  kind: string;
  /** Was außer Name und Rückkehr-Adresse einzustellen ist, je eine Zeile (Einrichtungs-Prompt und Formular). */
  settings?: readonly string[];
}

const GOOGLE_DOCS = "https://developers.google.com/workspace/guides/configure-mcp-servers";
const google = (id: string, name: string, host: string, purpose: string, scopes: string[], keywords: string[] = []): CatalogEntry => ({
  id: `google-${id}`, name, purpose, category: "Google Workspace", access: "write", transport: "http", url: `https://${host}/mcp/v1`,
  auth: "oauth", oauthClient: "google", scopes, keywords: ["google", "workspace", ...keywords], docs: GOOGLE_DOCS,
});
const oauth = (id: string, name: string, url: string, category: CatalogCategory, purpose: string, docs: string, keywords: string[] = [], more: Pick<CatalogEntry, "ownApp" | "note" | "scopes" | "vendor"> = {}): CatalogEntry => ({
  id, name, purpose, category, access: "write", transport: "http", url, auth: "oauth", keywords, docs, ...more,
});
/** Was Based bei Slack darf: suchen, mitlesen, wo der Nutzer Mitglied ist, schreiben und Canvases. Nichts verwalten. */
const SLACK_SCOPES = ["search:read.public", "search:read.private", "search:read.im", "search:read.mpim", "search:read.files", "search:read.users", "channels:read", "groups:read", "channels:history", "groups:history", "im:history", "mpim:history", "users:read", "files:read", "canvases:read", "canvases:write", "chat:write"];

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
  // Häufige Dienste (Elijá, 28.12.2026: „Die häufigsten Dienste“), Adressen und Regeln laut Anbieter-Doku am 28.12.2026.
  // Weggelassen, weil sie fremde Apps nur nach Freischaltung annehmen: Figma, Shopify, Square; Calendly verlangt eine
  // https-Rückkehr-Adresse, die es am Mac nicht gibt; Microsoft 365 gibt es nur als Vorschau für Firmen.
  oauth("dropbox", "Dropbox", "https://mcp.dropbox.com/mcp", "Docs & notes", "Find, read, upload and share files.", "https://help.dropbox.com/integrations/connect-dropbox-mcp-server", ["files", "cloud", "storage"], {
    ownApp: {
      authorize: "https://www.dropbox.com/oauth2/authorize", token: "https://api.dropboxapi.com/oauth2/token",
      url: "https://www.dropbox.com/developers/apps", kind: "app", settings: ["Access: Scoped access, Full Dropbox", "Permissions: files.content.read, files.content.write, sharing.write, account_info.read"],
    },
  }),
  oauth("box", "Box", "https://mcp.box.com", "Docs & notes", "Find, read and organise files in Box.", "https://developer.box.com/guides/box-mcp/setup", ["files", "cloud", "storage"], {
    scopes: ["root_readwrite", "ai.readwrite"], note: "Only an admin of your Box account can set this up.",
    ownApp: {
      authorize: "https://account.box.com/api/oauth2/authorize", token: "https://api.box.com/oauth2/token",
      url: "https://app.box.com/master/integrations", kind: "MCP server integration", settings: ["Admin Console → Integrations → Box MCP server → Configure → Additional Configuration → Add Integration Credentials", "Access scopes: root_readwrite, ai.readwrite"],
    },
  }),
  {
    id: "github", name: "GitHub", purpose: "Issues, pull requests, code search and repositories.", category: "Projects & code", access: "write",
    transport: "http", url: "https://api.githubcopilot.com/mcp/", auth: "token", keywords: ["code", "git"],
    docs: "https://github.com/github/github-mcp-server",
  },
  oauth("linear", "Linear", "https://mcp.linear.app/mcp", "Projects & code", "Issues, projects and cycles.", "https://linear.app/docs/mcp", ["issues"]),
  oauth("sentry", "Sentry", "https://mcp.sentry.dev/mcp", "Projects & code", "Errors, issues and releases.", "https://docs.sentry.io/product/sentry-mcp/", ["errors"]),
  oauth("atlassian", "Jira and Confluence", "https://mcp.atlassian.com/v2/mcp", "Projects & code", "Issues, projects and pages in your Atlassian account.", "https://github.com/atlassian/atlassian-mcp-server", ["atlassian", "jira", "confluence", "issues", "wiki", "bitbucket", "compass"], { vendor: "Atlassian" }),
  oauth("asana", "Asana", "https://mcp.asana.com/v2/mcp", "Projects & code", "Tasks, projects and goals.", "https://developers.asana.com/docs/integrating-with-asanas-mcp-server", ["tasks", "todo"], {
    ownApp: {
      authorize: "https://app.asana.com/-/oauth_authorize", token: "https://app.asana.com/-/oauth_token",
      url: "https://app.asana.com/0/my-apps", kind: "MCP app",
    },
  }),
  oauth("clickup", "ClickUp", "https://mcp.clickup.com/mcp", "Projects & code", "Tasks, lists, docs and time tracking.", "https://developer.clickup.com/docs/connect-an-ai-assistant-to-clickups-mcp-server", ["tasks", "todo"]),
  oauth("monday", "monday.com", "https://mcp.monday.com/mcp", "Projects & code", "Boards, items and updates.", "https://developer.monday.com/api-reference/docs/mondaycom-mcp", ["tasks", "boards", "crm"], { note: "An admin of your monday.com account may have to approve Based first." }),
  oauth("todoist", "Todoist", "https://ai.todoist.net/mcp", "Projects & code", "Tasks, projects and labels.", "https://github.com/Doist/todoist-mcp", ["tasks", "todo"]),
  oauth("gitlab", "GitLab", "https://gitlab.com/api/v4/mcp", "Projects & code", "Issues, merge requests and pipelines on gitlab.com.", "https://docs.gitlab.com/user/model_context_protocol/mcp_server/", ["code", "git", "issues", "merge request", "ci"], { note: "Access to the MCP server must be allowed in your GitLab group." }),
  oauth("slack", "Slack", "https://mcp.slack.com/mcp", "Team & automation", "Search and read conversations, send messages and edit canvases.", "https://docs.slack.dev/ai/slack-mcp-server/", ["chat", "messages", "channels", "team"], {
    scopes: SLACK_SCOPES,
    ownApp: {
      authorize: "https://slack.com/oauth/v2_user/authorize", token: "https://slack.com/api/oauth.v2.user.access",
      url: "https://api.slack.com/apps", kind: "app", settings: ["Agents: switch on “Slack Model Context Protocol (MCP) Server”", `OAuth & Permissions → User Token Scopes: ${SLACK_SCOPES.join(", ")}`],
    },
  }),
  oauth("intercom-us", "Intercom (US)", "https://mcp.intercom.com/mcp", "Team & automation", "Conversations, contacts and help articles of a workspace hosted in the US.", "https://developers.intercom.com/docs/guides/mcp", ["support", "customers", "help desk"], { vendor: "Intercom" }),
  oauth("intercom-eu", "Intercom (EU)", "https://mcp.eu.intercom.com/mcp", "Team & automation", "Conversations, contacts and help articles of a workspace hosted in the EU.", "https://developers.intercom.com/docs/guides/mcp", ["support", "customers", "help desk"], { vendor: "Intercom" }),
  {
    id: "zapier", name: "Zapier", purpose: "Actions in thousands of other apps, the ones you choose at Zapier.", category: "Team & automation", access: "write",
    transport: "http", url: "https://mcp.zapier.com/api/v1/connect", auth: "token", keywords: ["automation", "zap", "outlook", "teams", "microsoft"],
    docs: "https://docs.zapier.com/mcp/get-started/connect/other", note: "Create a server at mcp.zapier.com, choose its actions and generate the token in its settings.",
  },
  oauth("stripe", "Stripe", "https://mcp.stripe.com", "Sales & payments", "Customers, payments, invoices and subscriptions.", "https://docs.stripe.com/mcp", ["billing"]),
  oauth("attio", "Attio", "https://mcp.attio.com/mcp", "Sales & payments", "CRM records, lists and notes.", "https://attio.com/", ["crm", "customers"]),
  oauth("hubspot", "HubSpot", "https://mcp.hubspot.com", "Sales & payments", "Contacts, companies, deals and tickets.", "https://developers.hubspot.com/docs/apps/developer-platform/build-apps/create-a-custom-mcp-connector", ["crm", "customers", "sales"], {
    ownApp: {
      authorize: "https://mcp.hubspot.com/oauth/authorize/user", token: "https://mcp.hubspot.com/oauth/v3/token",
      url: "https://app.hubspot.com/", kind: "MCP connector", settings: ["Development → MCP Connectors → Create MCP connector"],
    },
  }),
  oauth("paypal", "PayPal", "https://mcp.paypal.com/http", "Sales & payments", "Invoices, orders, subscriptions and disputes.", "https://developer.paypal.com/ai-tools/mcp-server", ["billing", "payments", "invoice"]),
  oauth("canva", "Canva", "https://mcp.canva.com/mcp", "Design", "Find, create and export designs.", "https://www.canva.dev/docs/mcp/"),
  oauth("miro", "Miro", "https://mcp.miro.com/", "Design", "Read boards and add diagrams and notes.", "https://developers.miro.com/docs/miro-mcp", ["whiteboard", "board", "diagram"]),
  oauth("webflow", "Webflow", "https://mcp.webflow.com/mcp", "Design", "Pages, collections and styles of your sites.", "https://developers.webflow.com/mcp/reference/getting-started", ["website", "cms"]),
  oauth("vercel", "Vercel", "https://mcp.vercel.com", "Developer platforms", "Projects, deployments and logs.", "https://vercel.com/docs/mcp", ["deploy"]),
  oauth("supabase", "Supabase", "https://mcp.supabase.com/mcp", "Developer platforms", "Databases, tables and edge functions.", "https://supabase.com/docs/guides/getting-started/mcp", ["database", "postgres"]),
  oauth("neon", "Neon", "https://mcp.neon.tech/mcp", "Developer platforms", "Postgres projects, branches and queries.", "https://neon.com/docs/ai/neon-mcp-server", ["database", "postgres"]),
  oauth("netlify", "Netlify", "https://netlify-mcp.netlify.app/mcp", "Developer platforms", "Sites, deploys and forms.", "https://docs.netlify.com/welcome/build-with-ai/netlify-mcp-server/", ["deploy"]),
  oauth("cloudflare", "Cloudflare", "https://mcp.cloudflare.com/mcp", "Developer platforms", "DNS, Workers, storage and everything else in the Cloudflare API.", "https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/", ["dns", "workers", "domains"]),
  oauth("posthog", "PostHog", "https://mcp.posthog.com/mcp", "Developer platforms", "Analytics, feature flags and errors.", "https://posthog.com/docs/model-context-protocol", ["analytics", "statistics"]),
  oauth("huggingface", "Hugging Face", "https://huggingface.co/mcp?login", "Developer platforms", "Models, datasets, papers and Spaces.", "https://huggingface.co/docs/hub/agents-mcp", ["models", "ai", "datasets"]),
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
