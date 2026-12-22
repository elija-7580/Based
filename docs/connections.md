<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->
# Connections and the marketplace

The Connections area (`#connections`, `g o`) lists what Based is connected to and, below, a marketplace of apps that
can be connected: calendars, mail, AI models and MCP servers whose tools Based's AI and agents use. Code:
`apps/web/src/connections/`, catalog `packages/brain/src/mcp/catalog.ts`.

## Signing in with the browser (OAuth)

Remote MCP servers that support MCP authorization (OAuth 2.1 with PKCE and dynamic client registration) need no app
of our own: Notion, Linear, Sentry, Stripe, Airtable, Canva, Vercel and the others in the catalog with `auth: "oauth"`.
The official MCP SDK runs the protocol; Based stores tokens, the registered client and the PKCE verifier as one JSON
under `mcp-oauth:<connection id>` in the device's encrypted store (`packages/brain/src/mcp/oauth.ts`). Nothing of it
is in the record or synced.

- Mac app: the sign-in page opens in the default browser and returns to the local Based server
  (`http://127.0.0.1:<port>/oauth/callback`, `apps/server/src/oauth-routes.ts`), which keeps code and state in memory
  for ten minutes and hands them once to the owner (`GET /local/oauth/result`). The opener may only open the
  providers' sign-in hosts (`apps/desktop/src-tauri/capabilities/default.json`); a new provider needs its host there.
- Browser: a small window returns to the app's own address; `connections/oauthReturn.ts` passes the code to the tab
  over a `BroadcastChannel` and closes the window.

Tokens are renewed with the refresh token before each connect. Without a valid sign-in the row says "Not connected"
and its action is "Sign in again".

## Google Workspace

Drive, Docs, Sheets, Slides, Gmail, Calendar and Tasks use Google's official remote MCP servers
(`https://<product>mcp.googleapis.com/mcp/v1`, see developers.google.com/workspace/guides/configure-mcp-servers).
Google offers no dynamic client registration, so the user creates one OAuth client once in Google Cloud (an "AI agent"
client, personal mode is enough) and pastes its ID and secret into the first Google connection. Based keeps them under
`google:oauth-client` on the device and uses them for the selected Workspace tools.

Google's Workspace AI terms (from 1 Feb 2027) only allow AI agents to reach Workspace through Google's MCP servers or
`gwscli`, not the REST APIs. Features that act in Google therefore use these connections' tools.

## Gmail and Google Contacts

Choose **Google → Gmail in Based Mail → Include Google Contacts** for one server sign-in. The optional People API
scope shares the encrypted mailbox grant. Enable two-way sync in **Google → Enable contact sync** after reviewing
the upload warning. Deletions require separate approval. Gmail-only and contacts-only sign-ins remain available.
The contacts-only form no longer asks for a Google client when the server already has one (`BASED_GMAIL_CLIENT_ID` /
`_SECRET`, the client Gmail uses): it shows "Sign in with Google" only; "Use a different Google client" brings the two
fields back. So Google needs at most two entries: the web client on the server (Gmail, Contacts, Workspace tools
through the server) and, only for Workspace tools signed in on the device, the "AI agent" client above.

A failed MCP connection reads as a sentence in its row ("The server did not accept the token. Check it and try
again.", `toolProblem` in `connections/model.ts`) instead of the transport's raw message.

With AI enabled and an updated server, **Include Workspace chat tools** adds Docs, Sheets, Slides, Gmail,
Calendar or Tasks to that same consent. Each tool starts in chat only. Google tokens stay on the server.
A local binding for each service is kept in the device vault. The server accepts tool requests only for the
selected catalogue entries. Signing in again replaces those bindings. Pause Gmail to suspend the linked tools.

Direct device sign-in is still available and remains necessary for Drive with its folder controls.
Existing direct connections keep their own grants. See [Gmail setup](mail-google.md).

## Writing

Every tool without `readOnlyHint` counts as writing and goes through the approval in chat, runs and tasks unless the
user lets Based work freely.
