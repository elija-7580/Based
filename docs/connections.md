<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->
# Connections and the marketplace

The Connections area (`#connections`, `g o`) lists what Based is connected to and, below, a marketplace of apps that
can be connected: calendars, mail, AI models and MCP servers whose tools Based's AI and agents use. Code:
`apps/web/src/connections/`, catalog `packages/brain/src/mcp/catalog.ts`.

## Order of the marketplace

One rule for every provider, in one file (`apps/web/src/connections/providers.ts`); the sources still supply the forms
and the offer ids, which never change (deep links and `connectIntent` use them).

- A provider with several parts (Google, iCloud, Infomaniak, Fastmail) is one group at the top of the marketplace, with
  one sentence saying which sign-in covers what. Everything else follows under "Other mail & calendar", "Your own services", the tool
  categories, "Agent tools" and "AI models".
- An entry is named provider + part ("Gmail", "Google Contacts", "iCloud Mail and Calendar", "Infomaniak Calendar").
  A calendar that is only subscribed by its link is called "… calendar link" and says "Read only"; it is never
  "Google Calendar". That name belongs to the entry that connects the calendar itself (read and write, see below).
- Every entry says where it works ("Works in Mail", "Works in Calendar and Home"), whether Based writes there and how
  to sign in. After connecting, the note repeats where it works and that the row manages or removes it, and the new row
  is selected. If the first check fails (wrong MCP token), the note gives the row's reason instead.
- What is already connected stands at the offer ("Connected · me@icloud.com", button "Add another"), so nobody signs
  in twice by accident. A calendar link counts by its host.
- Google's seven tools are one entry ("Google Workspace tools", one sign-in) under "All connections" and single
  entries under "MCP servers".
- The category filter also filters by part (Mail, Calendar, Contacts). Empty areas jump there:
  `connectIntent.set("part:calendar")` from Calendar, `"part:contacts"` from People.
- Places are not actions: Guided setup, Sync & server, Apps with access and Cloud storage are in the head's "More".

A new provider or part gets its line in `LISTINGS` there, not a new menu.

## Cards and fields on the page (22 December 2026)

Offers are cards in a grid (`.conn-cards`, `.conn-card`), grouped by provider as described above. A card shows the
mark, the name, one sentence on what the connection is for, the state, and one line of facts (where it works, what it
may do, how you sign in). Nothing in a card is cut off: text wraps, and the line of facts only breaks between two facts.

Connecting and editing never open a window. "Connect" opens the fields inside the card, which then takes the full
width (`data-open`); editing a connected entry opens them inside its row. An offer without a card of its own (for
example Google Drive, which is part of the Workspace tools) opens in a section at the top of the page. Escape and
"Back" close the fields. The only window left is the question before removing a connection. The test id of the fields
is still `connection-dialog`, so areas that register a form with `registerConnectionSource` need no change.

## Setup prompt (22 December 2026)

Some connections need steps at the provider first: a Google Cloud project with APIs, consent screen and OAuth client,
an app password, a fine-grained GitHub token. Next to those fields Based shows **Copy setup prompt**
(`SetupPromptButton.tsx`). It copies a task for an AI that can use the browser. `setupPrompt.ts` builds the text from the
values of the form itself (scopes, redirect address of this device or server, selected services), never from a second
list. Three rules are in every prompt and are covered by `setupPrompt.test.ts`: the person signs in and accepts terms,
the AI never sees a secret (it hands over before the secret is created; the person creates it, copies it into Based and
hides it, and only then the AI continues), and nothing that already exists is changed. Covered: Google Workspace tools, Gmail on the server with Contacts, Google Calendar
(CalDAV API, scope `calendar`) and tools, Google Contacts, iCloud, Infomaniak and Fastmail app passwords, GitHub
issues and pull requests. A new form with a setup at the provider gets the button too.

## Logos

`apps/web/src/connections/logoMarks.ts` holds every mark, and `logoFor(id)` decides what an offer shows.
`ConnectionIcon.tsx` only draws it. The rule (22 December 2026, changed on 28 December 2026):

- **Original logo** wherever there is one, unmodified and in its own colour, or in the text colour for one-colour marks
  that would be hard to see on a light or dark page (Intercom, PayPal, Miro, PostHog). Sources: Simple Icons 16.41.0 and
  13.0.0 for Canva (CC0-1.0), gilbarbara/logos for Slack and monday.com (CC0-1.0), theSVG 4.1.11 for Fastmail, Granola
  and Attio (MIT); the four-colour Google "G" follows Google's sign-in branding guidelines.
- **Neutral sign or a letter** where there is no mark: iCloud shows a plain cloud (Apple does not let third parties use
  the Apple logo or its product icons, only the name), Fireflies its first letter.
- **Vendors with their own terms** (their logos are shown by Elijá's decision of 28 December 2026): Atlassian, HubSpot and Cloudflare
  ask for written permission, Asana allows its logo only to authorised partners, Slack allows only its name. Check this
  again before a commercial release. If a vendor objects, remove its mark in `logoMarks.ts` and add a letter to `LETTERS`.
- **AI providers** show their logo wherever a model, a subscription or an AI app is named (Elijá, 26 December 2026):
  `ModelLogo` / `ModelName` in `ConnectionIcon.tsx`, chosen by `modelMark(model)`: the maker of the model, else the
  service it runs on, nothing when unknown. Ollama models always show Ollama, because their names are free text.
  OpenAI, ChatGPT and Codex use the OpenAI mark, unmodified and in one colour. OpenAI's brand page asks to use logos
  within its usage terms or with separate permission, so check this again before a commercial release. To go back to
  a letter, remove `openai` from `MARKS`, `MAKERS`, `NAMES` and the list in `logoFor`.
  `openai`, `qwen` and `grok` come from Lobe Icons 1.107.0 (MIT), the others from Simple Icons.
- **iPhone:** `node apps/mobile/ios/signs.mjs` writes the same marks to `LogoPaths.swift`; a sign named `logo.<id>` draws them.
  Marks in `COLOR_MARKS` (Slack, monday.com, Fastmail, Granola, Attio) are not drawn there yet; the row shows its first letter.
- Read on the vendors' pages on 22 December 2026: Apple, Slack, OpenAI, Google (product icons and Drive), GitHub.
  The other marks (Notion, Stripe, Linear, Sentry, Vercel, Supabase, Neon, Netlify, Airtable, Infomaniak, Claude,
  Ollama, OpenRouter) follow the common practice of naming a compatible product and were not read one by one.
- Read on 28 December 2026: Atlassian, HubSpot, Cloudflare and Asana (see above). Not read: ClickUp, monday.com, Todoist,
  GitLab, Intercom, Zapier, PayPal, Miro, Webflow, PostHog, Hugging Face, Box, Canva, Fastmail, Granola, Attio.
- The marks are trademarks of their owners. They are not part of Based's AGPL licence and say nothing about a
  partnership. For a new provider read its usage rules first; if they forbid the logo, ask before adding it.
- No mark is loaded from the network. Everything is an inline path in the bundle.

## Signing in with the browser (OAuth)

Remote MCP servers that support MCP authorization (OAuth 2.1 with PKCE and dynamic client registration) need no app
of our own: Notion, Linear, Sentry, Stripe, Airtable, Canva, Vercel and the others in the catalog with `auth: "oauth"`.
The official MCP SDK runs the protocol; Based stores tokens, the registered client and the PKCE verifier as one JSON
under `mcp-oauth:<connection id>` in the device's encrypted store (`packages/brain/src/mcp/oauth.ts`), or on the Based
server (see "One sign-in for every device"). Nothing of it is in the record or synced.

- Mac app: the sign-in page opens in the default browser and returns to the local Based server
  (`http://127.0.0.1:<port>/oauth/callback`, `apps/server/src/oauth-routes.ts`), which keeps code and state in memory
  for ten minutes and hands them once to the owner (`GET /local/oauth/result`). The page is
  opened with `open_external`, the same way as every link in the app, and only over https. A new provider needs no
  entry in the desktop app.
- Browser: a small window returns to the app's own address; `connections/oauthReturn.ts` passes the code to the tab
  over a `BroadcastChannel` and closes the window.

### Slack, Asana, Dropbox, Box and HubSpot

In **Connections**, choose the service, leave **Use on all my devices** on and select **Sign in with …**.
Choose the account on the provider’s page. Each service needs its own approval. Other devices on this Based
server can use the same connection. Agents start with access off. If the provider withdraws access, choose
**Sign in again** on the existing connection. Switch to **Use in chat only** first if agents had access.

The operator registers an app once per provider. Use the provider’s setup page linked under **Set up … manually**,
with the Based server’s exact HTTPS address followed by `/oauth/callback` for the server registration.
Configure the matching pair in the protected server environment and recreate the Based service.
The [Compose example](../deploy/.env.example) lists the available settings.

| Service | Client ID | Client secret |
| --- | --- | --- |
| Slack | `BASED_SLACK_CLIENT_ID` | `BASED_SLACK_CLIENT_SECRET` |
| Asana | `BASED_ASANA_CLIENT_ID` | `BASED_ASANA_CLIENT_SECRET` |
| Dropbox | `BASED_DROPBOX_CLIENT_ID` | `BASED_DROPBOX_CLIENT_SECRET` |
| Box | `BASED_BOX_CLIENT_ID` | `BASED_BOX_CLIENT_SECRET` |
| HubSpot | `BASED_HUBSPOT_CLIENT_ID` | `BASED_HUBSPOT_CLIENT_SECRET` |

Only the owner can start a server sign-in. Based checks the service against its catalog and sends the secret
only to that provider’s token endpoint. Access and refresh tokens stay encrypted on the server.
If you use an older server or prefer a device-only connection, choose **Set up … manually** or **Advanced setup**.
For the manual path use the redirect address shown in the form. The device keeps the registration in its
encrypted store until you share or remove that connection.

Not in the catalog, as of 28 December 2026: Figma, Shopify and Square only accept clients they approved. Calendly wants
an https redirect address, which the Mac app does not have. Microsoft's own servers for Outlook and Teams are a preview
for companies. Outlook and Teams actions are available through Zapier. The addresses come from the vendors' documentation;
none of the services added on that day was tried with a real account.

Tokens are renewed with the refresh token before each connect. Without a valid sign-in the row says "Not connected"
and its action is "Sign in again".

## One sign-in for every device

A sign-in used to live on the device where it was made: the phone asked again, and agents on the server had none. With a
Based server that supports it (`sharedConnections` in `/server/info`), every form that takes a secret has the checkbox
**Use on all my devices**. It is on for new entries (decided by Elijá, 22 Dec 2026); what is already on a device stays
there until **Manage → Use on all my devices**.

- With the checkbox on, the secret goes once to the Based server (`apps/server/src/shared-accounts.ts`, sealed with
  AES-256-GCM next to the database) and is not kept on the device. An API key also stays on the device that entered it,
  so chat there keeps talking to the provider directly.
- No answer of the server contains a secret. Devices send their MCP messages to
  `POST /connections/v1/mcp/<id>/relay`; the server adds the sign-in and only ever sends it to the address it was saved
  for. Changing the address needs the token again.
- The server renews OAuth tokens, one renewal at a time, because providers replace the refresh token. If the provider
  refuses, every device shows "Sign in again"; signing in on any device fixes it for all.
- **Agents**: a run on the server gets the tools of a connection when "Let agents use it" is on, the agent is allowed to
  use it and the project permits it, checked again before every call. A tool that writes waits for Allow in the inbox.
  Chat with a Claude or ChatGPT plan gets the same tools through the server's own MCP endpoint.
- **API keys** of Anthropic, OpenAI, OpenRouter and OpenAI-compatible servers: their models appear in chat on every
  device. A subscription or a key set up on the server stays the default. Servers on `localhost` are never shared.
- **Calendar links** are fetched by the server; devices only see name and host.
- A device that is only paired can use what is there but not add to it. Adding needs a signed-in device.
- **Google Drive** can live on the server too (a server that answers `drive: true`; an older one leaves it on the device).
  It covers the whole Drive. **Drive → AI access** then sets Off, Read (default) or Edit once for chat and agents on
  every device, and the server checks it before every call. In Edit, each change waits for approval, also when Based may
  work freely. Agents use Google's MCP server; the file view goes through `/connections/v1/mcp/<id>/files`, which passes
  only listing, details, download, new folder and upload. A Drive limited to chosen folders cannot be shared, because
  Google's tools know no such limit; it stays on the device until "All accessible folders" is chosen.
- Google tools that come with Gmail are shared on their own, since that sign-in is on the server already.
- **What a run on the server can use**, with an API key and with a Claude or ChatGPT plan alike: shared connections,
  `calendar_events` from shared calendar links, GitHub and the connected folders of the server. Company rules, project
  limits and "Let agents use it" apply to each. Only in the open app: sign-ins kept on one device, and MCP servers
  started as a local program.
- **Infomaniak kDrive** can live on the server too (a server whose list has the field `kdrive`). The server checks the
  sign-in, seals the application password and talks only to that one drive over WebDAV. In **Drive → Infomaniak kDrive**,
  "Chat read access" lets chats list and read. "Let agents use it" lets agents list, read, create text files and change
  existing ones. Every create and change waits for approval in every mode, there is no tool to delete or move. An
  approval counts for that drive and that version of the file: if the file changed since, nothing is saved. A file
  that kDrive returns without a strong ETag cannot be changed, only read. The switches are checked again right before each write. Agents and
  projects with their own list of connections need `kdrive` in it. In a paired-only device the switches are locked.
  An existing sign-in stays on its device until "Use on all my devices" is chosen there. Code: `kdrive.ts`,
  `kdrive-tools.ts`.
- Row text: "all devices" or "this device only". Without such a server nothing changes and the row says nothing.
- "Remove" takes the sign-in away everywhere. A sign-in whose connection is gone from the workspace is dropped after a
  week.

Client: `apps/web/src/connections/shared.ts`, checkbox `ShareCheck.tsx`. Tests: `apps/server/test/shared-accounts.test.ts`,
`connections/shared.test.ts`, `apps/web/e2e/shared-accounts.spec.ts` (two devices, one real server).

## Your own services (28 December 2026)

“Your own service” connects what you run yourself: an app on your server, a device in your home network or a program on
your Mac. Code: `apps/web/src/connections/OwnServiceForm.tsx` and `ownServices.ts`, `apps/server/src/own-services.ts` and
`bridge.ts`, `packages/brain/src/mcp/service.ts`.

1. **Enter an address or a command and press “Check”.** Based looks for an MCP server or an OpenAPI/Swagger file (JSON or
   YAML) at the address and in the usual places, and shows what it found, where requests go and which actions change data.
   Nothing is saved before “Connect”.
2. **Every service becomes MCP tools.** Up to 40 described actions become one tool each. Larger APIs get `find_actions`,
   `read_action` and `change_action`; an API without a description gets `read` and `send`. Chat and agents use them like
   any other connection.
3. **Changes always ask,** in chat and for agents in the background, also with “Work freely”. An API can be set to read
   only; then the tools that change something do not exist.

**Where it runs.** *Based server:* the server calls the service. *This Mac:* address, sign-in and programs stay with the
server inside the Mac app. The Mac asks the Based server for waiting calls over an outgoing connection, so nothing is
opened to the outside. It works while Based is open on that Mac; otherwise the connection says which computer is missing.
Programs run only on the Mac, with the rights of the person, and stop after ten minutes without a call.

**Safety.**

- Only the owner, on a signed-in device, can check, add or change a service.
- An address in a private network works only after ticking “Allow this address in your own network”, for this one
  service. The check uses the resolved address of every connection. Cloud metadata and link-local addresses never work.
  `http://` works only in a private network. Redirects are never followed. All other network guards are unchanged.
- Sign-ins are sealed on the server that uses them, go only to the service's own host, never reach another device and are
  removed from answers. A saved sign-in is not used for another address.
- The bridge between Based server and Mac needs a random key that both sides hold; the Mac answers only for services set
  up for that key.

Self-signed certificates are not accepted. Tests: `apps/server/test/own-services.test.ts`,
`packages/brain/test/service.test.ts`, `apps/web/e2e/own-services.spec.ts`.

## Google Workspace

Drive, Docs, Sheets, Slides, Gmail, Calendar and Tasks use Google's official remote MCP servers
(`https://<product>mcp.googleapis.com/mcp/v1`, see developers.google.com/workspace/guides/configure-mcp-servers).
In **Connections → Google Workspace tools**, select the tools, leave **Use on all my devices** on and choose
**Sign in with Google**. On a configured server the owner can approve several tools at once without adding a mailbox.
Based requests the selected scopes and stores the grant encrypted on the server. Agent access starts off.

For Workspace tools, register a Google web client with **Use this client for an AI-powered agent** and the
server’s exact `/oauth/callback` redirect URI. Set `BASED_GOOGLE_WORKSPACE_CLIENT_ID` and
`BASED_GOOGLE_WORKSPACE_CLIENT_SECRET` on the server. Keep the ordinary Gmail client separate for mail,
calendar and contacts. If both Workspace settings are empty, Based retains the legacy Google client fallback.
Google requires the AI agent setting for MCP access. A partial pair disables the Workspace sign-in.
Enable the selected [Workspace services and AI agent access](https://developers.google.com/workspace/guides/configure-mcp-servers).
For device-only use, manual setup saves a separate client under `google:oauth-client` on the device.

Google's Workspace AI terms (from 1 Feb 2027) only allow AI agents to reach Workspace through Google's MCP servers or
`gwscli`, not the REST APIs. Features that act in Google therefore use these connections' tools.

## Google Calendar

**Google Calendar** (offer `caldav:google`) shows the Google calendars in Calendar and on Home, read and write. There
is no second Google sign-in: the calendar rides on the one the Based server holds for Gmail (scope
`https://www.googleapis.com/auth/calendar` added to the same grant), and the server talks to Google's CalDAV endpoint
(`https://apidata.googleusercontent.com/caldav/v2/…`) with the OAuth access token as Bearer. Reading, creating,
changing and deleting use the same CalDAV client as iCloud, including `If-Match` (a change made elsewhere is never
overwritten). Google's CalDAV rules are followed: no `If-None-Match` on create, no Basic auth.

- A Gmail sign-in exists: "Google Calendar" asks Google once more ("Sign in with Google") and keeps mail, contacts and
  tools as they are (`keep` on `POST /mail/v1/gmail/start`). No second account; the row reads "… · Mail and Calendar".
- No Google sign-in yet: the dialog shows the Gmail form with **Include Google Calendar** checked and says that mailbox
  and calendars connect together. A calendar without Gmail is not possible yet.
- The Google Cloud project needs the **CalDAV API** enabled, next to the web client Gmail already uses.
- Google gives no access-rights information over CalDAV, so a subscribed calendar looks writable; a refused change reads
  "Google did not allow this change. The calendar may be read-only for your account."
- Consent withdrawn or expired: the row and the Calendar warning line say "Google no longer lets Based use this
  calendar. Sign in again to bring it back." with **Sign in again**. An expired access token is renewed silently.
- **Manage → Disconnect calendar** drops only the calendar; **Remove** drops the whole sign-in.
- Chat and agents get no tools from this connection (Workspace AI terms above): the server serves it only to the
  Calendar view (`view: true` on `POST /calendar/v1/tool`). Agents use "Google Workspace tools". A routine's
  "before a calendar event" trigger still sees these events, because it reads the same list the view shows.

Played through against a local fake (`apps/server/test/google-stack.ts`, `apps/web/e2e/google-kalender.spec.ts`).

## Outlook and other contacts

**Outlook Contacts** signs in with a code: the form shows the code and opens Microsoft's page, no redirect address and no
secret. It needs one Microsoft Entra app registration (a client ID), either typed into the form or set once on the server
as `BASED_MICROSOFT_CLIENT_ID`; then the form asks for nothing. **Other contacts (CardDAV)** takes a server address, a
user name and an app password, over https only. Rules and steps: [contact-sync.md](contact-sync.md). Neither has been
checked against a real account.

## Gmail and Google Contacts

Choose **Gmail → Include Google Contacts** in the marketplace for one server sign-in. The optional People API
scope shares the encrypted mailbox grant. Enable two-way sync in the account row's **Manage → Enable contact sync**
after reviewing the upload warning. Deletions require separate approval. Gmail-only and contacts-only sign-ins remain available.
Gmail and Google Contacts offer **Sign in with Google** when the server has a Google client.
**Advanced setup** reveals the fields for a different client. If the server needs setup, ask the operator to
enable Google sign-in or choose **Set up Google manually**.

A failed MCP connection reads as a sentence in its row ("The server did not accept the token. Check it and try
again.", `toolProblem` in `connections/model.ts`) instead of the transport's raw message.

With AI enabled and an updated server, **Include Workspace chat tools** adds Drive, Docs, Sheets, Slides,
Gmail, Calendar or Tasks to that same consent. Each tool starts in chat only. Google tokens stay on the server.
A local binding for each service is kept in the device vault. The server accepts tool requests only for the
selected catalogue entries. Signing in again replaces those bindings. Pause Gmail to suspend the linked tools.

Direct device sign-in is still available and remains necessary for a Drive limited to chosen folders.
Older servers may offer Workspace only through the Gmail form. That path also grants full mail access.

The row of an API key says where it works (`keyReach` in `connections/model.ts`): "all devices", "this device only", or
"also set up on your server" when the server has a key of its own. Based copies a key from the device to the server only
when the checkbox or the action "Use on all my devices" says so.
Existing direct connections keep their own grants. See [Gmail setup](mail-google.md).

## Writing

Every tool without `readOnlyHint` counts as writing and goes through the approval in chat, runs and tasks unless the
user lets Based work freely. Changes in a Google Drive held by the server are always asked.

### Live Notion

Connect Notion once under Connections. Choose Open Notion to search the connected workspace. In Quick Find type `notion: garden` or paste an HTTPS Notion page link. In a page type `@notion: garden` to mention a result. Only the text after the prefix goes to Notion, starting at two characters. Ordinary searches and mentions send nothing to Notion. A pasted Notion link requests only its page ID. Pausing the connection disables these lookups.

A Based link uses the separate `based://notion/<uuid>` address. An explicitly saved mention can contain its label. Choose Embed preview on the live page to link it to a Based page, task or project. The Connected section loads an excerpt when visible. Only the reference is saved. An imported Based page remains independent even when it has the same ID.

The view requests the visible page and up to 25 rows at a time. It shows the load time and the identity when reported. Text renders without executing embedded HTML or downloading remote images. The title directory holds up to 32 entries in memory, cleared when the connection closes. Page bodies do not enter the store. A chat or agent with permission to use Notion can request its own reads. No preview content is automatically attached to a conversation.

The [official MCP tool list](https://developers.notion.com/guides/mcp/mcp-supported-tools) depends on plan and workspace. Based uses the advertised tools, with no REST fallback and no changes to the import's REST version. See the [API changelog](https://developers.notion.com/page/changelog). Unavailable tools and unsupported formats require Open in Notion.

A change requires a single-use approval in the live view. A connected agent can propose one change, even in free mode. Review local or server proposals from Open Notion. Proposals are temporary and can expire on restart or disconnect. Before writing, Based reads the page again and compares the returned content and properties. MCP has no atomic compare-and-set. A simultaneous remote change between that read and the write remains possible.

If Notion refuses a change, correct the draft and approve it again. A rate limit may require a wait. After an uncertain delivery, Based checks the current page and blocks further writes on that connection if the result is still unclear. Never retry a creation without checking its parent in Notion first.

## Passwords and keys for agents

An agent that needs a password, API key, token or SSH key asks for it with `secret_request`. The user types it into a
protected field below the answer (or adds it under **Settings → Connections → Passwords and keys**), and only the Based
server keeps it (`apps/server/src/secrets.ts`, sealed with AES-256-GCM). The agent names the saved sign-in and what it wants
to do; the server signs in.

| Tool | What it does | Asks the user |
| --- | --- | --- |
| `secret_list` | names, places and kinds, never a value | no |
| `secret_request` | ask for one, for exactly one host | the field is the question |
| `secret_get` | GET to the saved host over HTTPS | no |
| `secret_send` | POST, PUT, PATCH, DELETE to the saved host | yes, unless allowed for this entry |
| `secret_ssh` | one command on the saved server | yes, unless allowed for this entry |

- A value is bound to its place (protocol, host, port, user). A tool cannot name another host, and redirects are not followed.
- An SSH sign-in is tried before it is saved. The server's fingerprint is remembered then; if it changes, nothing is sent.
  The first connection trusts the server it finds, so compare the fingerprint in the settings if that matters.
- An approval covers the exact call and the exact version of the sign-in. Replacing the key voids open approvals.
- Known values are removed from every output, also as Base64 or URL-encoded. This is a safety net, not a guarantee: whoever may
  run commands on a server can print what is stored there in another form.
- Chats with a plan, runs on the server and chats with an API key get the same tools. External MCP programs and agents with a
  restricted list of connections do not. Values are never entered from a device that is only paired.
- `SecretStore.reveal` is the only place a value comes out: from our own file, or fresh from a password vault (below).
  `deploy/private-actions` (PR 287) stays the stricter, separate way with a passkey per action.

### Password vaults

**Settings → Connections → Password vaults** connects a vault to the Based server (`apps/server/src/vaults.ts`). The owner
then picks single entries with "Choose from vault…", in the field an agent asked for or under "Add password or key…". Each
becomes a normal saved sign-in, bound to one place. Agents get no tool for the vault and never see the names in it.

| Vault | Signs in with | Checked against |
| --- | --- | --- |
| Vaultwarden, Bitwarden | personal API key and master password | a real Vaultwarden with items from the official CLI and web vault; Bitwarden's cloud not yet |
| 1Password | token of a service account | stand-ins only, no real account yet |
| 1Password Connect | address and access token | stand-ins only |
| HashiCorp Vault, OpenBao | token or AppRole, KV version 1 and 2 | a real OpenBao |
| Infisical | machine identity with Universal Auth | a real server; self-hosted ones must be recent (API v4) |

- **The value is fetched for every use** and never saved. Change it in the vault and the next call uses the new one. If the
  vault cannot be reached, the sign-in does not work.
- **Based only reads.** It never writes to a vault.
- **What the server can open:** For Bitwarden and Vaultwarden it keeps the API key and the account key, sealed, but not the master
  password. That opens the whole account, so use a separate account for Based and share a collection with it. The other vaults limit
  access themselves: a service account to its vaults, a token to its policy, an identity to its project.
- Bitwarden items that ask for the master password again are not offered. Neither are cards, identities, deleted items or
  keys with a passphrase.
- 1Password counts requests: 1,000 per hour for service accounts and, by plan, 1,000 to 50,000 per day. Each use costs one or two.
- When a vault refuses the sign-in, it says so in the settings. "Sign in again…" keeps the chosen entries;
  "Disconnect…" removes them from Based.
- Addresses need `https`, except inside a private network (loopback, private ranges, Tailscale, `.local`).
- Not possible: Proton Pass, LastPass, Dashlane and Apple Passwords have no access for a server that we know of, and a KeePass
  file would first have to reach the server. For these, enter the single value.

`apps/server/test/vaults.test.ts` runs with stand-ins; `vaults-real.test.ts` runs against real programs when their addresses are
set (`REAL_VAULTWARDEN`, `REAL_OPENBAO`, `REAL_INFISICAL`).
