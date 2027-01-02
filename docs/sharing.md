# Sharing

Pages are shared through your own `based-server`, so a link opens in any browser on any system — and in the
Based app where it's installed (Universal Links). Workspaces that sync only through iCloud can't share links.

In the app: **Share** (⌥⌘S) on any page, like Notion: type a name or email and press Enter to invite (the owner also picks members of the server from a list), set **General access** (only people invited / anyone with the link + role), **Copy link** (⌘↩) gives you that link and asks first if it would open the page to anyone, and the **Publish** tab puts a read-only copy on the web.

A server that's only in your Tailscale network (`*.ts.net`, `100.64.0.0/10`) or on localhost can't be reached by others; the panel says so. Based doesn't send email itself: **Email invite** opens your mail program with the invite link filled in.

## Roles

Like Notion. A role on a page covers everything inside it (sub-pages, databases and their rows); if someone has
roles on several levels, the highest wins.

| Role | Can |
|---|---|
| **Full access** | edit, delete pages for good, share further (never above their own role), revoke, change others' roles |
| **Can edit** | edit content, add and move blocks *within* the shared area, move pages to the Trash and restore the ones they trashed themselves (not delete them for good, BSD-282) |
| **Can comment** | read and post plain-text comments on ordinary pages through the authenticated share API |
| **Can view** | read |

Readers of an ordinary page can see its comments through `GET /share/v1/pages/:page/comments`. Commenters, editors and full-access users can use POST on the same route with `{ "body": "…" }` (up to 8,000 UTF-16 units). An optional `anchor` (`{ "blockID": "…", "quote": "…", "start": 0 }`) ties a new thread to a passage of the page; replies cannot carry one. The quote is what the commenter sent, not a verified excerpt. `PATCH /share/v1/pages/:page/comments/:comment` edits (`{ "body": "…" }`) or resolves and reopens a thread (`{ "resolved": true }`), and `DELETE` on the same route removes a comment. Each listed comment carries `canEdit`, `canDelete` and `canResolve` for the caller; guests on a shared link can resolve but not edit or delete. Access is checked on every request. Comments are separate from task discussions. Mentions in them do not launch agents; only an explicit request does (see below). Published HTML does not include them. The endpoint requires a connection to the server.

### Ask an agent in a conversation

In the comments of a shared page, the workspace owner and admins can choose one agent and send it a request. The
request is an ordinary comment plus one run; the answer appears as a reply in the same conversation and names the agent,
who asked and the message it belongs to. Choosing an agent sends nothing, and ordinary comments, quotes, links, `@names`
and agent answers never start a run. To ask again or ask a second agent, send another request in the same conversation.

- `GET /share/v1/pages/:page/orders` lists the requests on a page for everyone who can read its comments. `agents` is
  filled, and `canOrder` true, only for people who may ask.
- `POST /share/v1/pages/:page/orders` with `{ "id": "<uuid>", "agentID": "…", "body": "…", "threadID": "…" }` sends one.
  Sending the same `id` again returns the same request. Different content under a used `id` is refused with 409.
- `POST /share/v1/pages/:page/orders/:order/cancel` stops a waiting or running request.

The agent gets the text of this one conversation and nothing else: no page content, no other pages, files, memory or
connections, and no tools. It does not use the agent's own instructions or model either, because both may contain things
that people on the page are not meant to see. Answers come from the model set in `BASED_PROJECT_MODEL`; without it, asking is
off. Access is checked when the request arrives, before the run starts and again in the step that posts the answer. If the
person who asked lost their rights, the page is in the Trash, the conversation was resolved, or a message the agent had read
was changed, nothing is posted and the request says why.

Members and guests cannot ask agents yet. They read requests and answers and can reply. Somebody who is invited later
sees the whole conversation, as with other comments. The Based apps for iOS and Android do not offer this yet.

## Ways to share

| Kind | URL | Who |
|---|---|---|
| **Access link** | `/s/<secret>` | anyone holding the URL, no account; view, comment or edit (never full access) |
| **Invite** | `/s/<secret>` → join page | one person (or *n* uses) enters a name and gets their own device token; any role |
| **Publish** | `/p/<id>` | public, read-only, server-rendered HTML incl. sub-pages; no JavaScript, no app needed |

Links can expire and be revoked at any time; the panel lists everyone with access, including access inherited
from pages above.

## How it's enforced

- `ShareService` (`BasedBrain/Sharing`) keeps users, grants and links in the server's local `meta` table — not in
  workspace records, so they never sync to devices. Secrets (link secrets `bdl_…`, device tokens `bdu_…`) are
  stored only as SHA-256 hashes; the owner keeps using `BASED_TOKEN`.
- Permission check = ReBAC tuples (subject, role, page) evaluated up the page tree (same shape as
  Zanzibar / OpenFGA, in-process).
- **Sync is filtered** per principal: `GET /share/v1/snapshot` and `/sync/v2/pull` return only readable records. A
  page moved out of the shared area arrives as a deletion — together with all its content.
- **Pushes are checked** record by record: edit role where the record is *and* where it goes; workspace records,
  view/comment roles and moves out of the shared area are rejected and rolled back with the server's copy.
- Shared principals can't reach MCP, agents, logs or any other owner endpoint.

## Endpoints

```
GET  /s/<secret>                      link landing: web client (access link) or join page (invite)
GET  /p/<id>[/<pageID>]               published page
POST /share/v1/invites/accept         {secret, name, attempt?} → {token, pageID}
GET  /share/v1/me                     who am I, which pages, which role
GET  /share/v1/snapshot               everything I can see + change-log position
GET  /share/v1/resolve?path=/s/…      page behind a share URL (owner; the app opens it natively)
GET  /share/v1/pages/<pageID>         access list (full access)
POST /share/v1/links                  {pageID, kind: access|invite|publish, role, label?, expiresInDays?, uses?}  (expiresInDays: at most 36500)
POST /share/v1/links/<id>/revoke
POST /share/v1/links/<id>/role        {role} – change the role of an access or invite link in place; the link stays
POST /share/v1/grants                 {userID, pageID, role | null}
GET  /.well-known/apple-app-site-association
```

## Server configuration

| Variable | Purpose |
|---|---|
| `BASED_PUBLIC_URL` | public base URL the links are built from (docker-compose sets it from `BASED_DOMAIN`) |
| `BASED_APPLE_APP_ID` | `<TeamID>.<bundle id>` — serves the association file so `/s/*` and `/p/*` open in the app |

For Universal Links the app additionally needs the *Associated Domains* capability with `applinks:<your domain>`
(Xcode → Signing & Capabilities). It isn't in the default entitlements because the domain is yours.

## TypeScript server (`apps/server`)

The TS server implements the same model (`src/share.ts`, `src/share-routes.ts`, `src/publish.ts`); the Swift
server stays the reference until it is switched off.

- **Stored the same way:** users, grants and links in `meta` under `share.v1`, same JSON as Swift (dates as seconds
  since 2001), so a database file keeps its shares when it moves between the two servers. Secrets only as SHA-256.
- **Router:** routes declare `access: "shared"` (owner token, device token or access-link secret) or `"owner"`. A
  valid guest token on an owner route gets **403** (MCP, Sync v1, `/sandbox/*` …); no token or a wrong one gets 401.
- **Sync:** `/sync/v2/info|pull|push|wait` and `/share/v1/snapshot` accept guests. Pull turns changed records the
  guest can't read into unstamped deletions; a page that leaves the shared area takes its content (sub-pages,
  database, rows, views) with it; a page that moves *into* the shared area (or a new grant for a connected user)
  brings its unchanged content once (table `share_moves`, BSD-284). Deletions reach a guest only if the record last
  lay in the guest's area (table `share_deleted`; deletions from before it existed still pass, BSD-285). Push
  applies only records with edit access where they are *and* where they go; the rest come back in `newer` (only if
  the guest may read them) and are listed in `rejected` (`[{kind, id}]`), so the device takes the server copy even
  though its own stamp is newer. Deleting for good (BSD-282): with **Can edit**, a push may delete content blocks and
  views, but not a page, a database row or a database, nothing inside one it tries to delete, and no block that
  would still hold a page afterwards. Those go to the Trash instead (`trashedAt`, an ordinary edit). Assets: guests read only files referenced from
  readable records and upload only with an edit role somewhere.
- **Permission checks are remembered per parent (25 Dec 2026):** `ShareService.area` keeps, for one principal, what holds
  under each parent, so siblings don't walk the page tree again. It lives until the end of the current event-loop step at
  most and ends earlier with any change to a record, a grant, a link or a guest's Trash. The next request always starts
  fresh, so revoking takes effect at once. `apps/server/test/share-speed.test.ts` compares it with the plain check after
  hundreds of random changes; `pnpm --filter @based/server bench:share` measures guests, files, devices and the log.
- **A guest's own Trash (22 Dec 2026):** the Trash is outside every shared area, with one exception. When the push
  of a guest with **Can edit** puts a page into the Trash, the server notes who did it (table `share_trashed`:
  block, `link:<id>` or `user:<id>`, the `trashedAt` of that push; the principal comes from the token, never from
  the record). That guest keeps reading the page and its content and may push it back without `trashedAt`. The note
  holds only while the record carries exactly that `trashedAt` and the guest still has an edit role; a trashed
  ancestor that somebody else trashed hides everything below it. Everything else in the Trash – the owner's, another
  guest's – stays unreadable *and* unwritable: a push that restores it, edits inside it, moves something in or out of
  it or deletes it comes back in `rejected`. A page that leaves the Trash is sent to guests like a page that moved
  into their area (`share_moves`), so it is back without a reload. All holders of one anonymous link are one
  principal and share that Trash. `/share/v1/me` says `ownTrash: true` on servers that do this.
- **Storage for guests (26 Dec 2026):** a guest who may edit can upload 5 GiB in total (`BASED_GUEST_STORAGE_MB` /
  `--guest-storage-mb`, `0` = no limit). Each person and each link counts for itself. Uploads that have begun count with their
  announced size, files the server has cleaned up no longer count, and files from before this date never did (table
  `share_asset_uploads`). Above the limit the upload answers `413` with `limit`; the page itself still syncs.
- **Files (24 Dec 2026):** a guest reads a file when a record they can read names it, but knowing a file's SHA-256 is
  not enough: a reference that a guest adds counts only if the guest could already read the file, or has uploaded its
  whole content (`share-assets.ts`; tables `share_asset_unproven`, `share_asset_proofs`). Until then the record is kept
  and the file answers `404` for every guest, link and published page, and a voice note gets no transcript. For such a
  file `status` reports an upload of the guest's own that has just begun, whether or not the server has the file, so
  the app uploads it. References from before this rule, and everything the owner writes, count as they are.
- **Publish:** `/p/<id>[/<page>]` is rendered with the core HTML exporter (`exportHTMLPage`, `offline: true`) and the
  token stylesheet from `@based/design-tokens/export-css` — no scripts, no fonts or scripts from other servers.
  CSP `default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self'; frame-src 'self'; …`.
  Images come from `/p/<id>/asset/<hash>` (only files of the published area). HTML blocks load from
  `/p/<id>/<page>/html/<block>` with `Content-Security-Policy: sandbox allow-scripts; default-src 'none'; …`
  (opaque origin, no network). Embeds of other sites don't load on published pages (frame-src `'self'`).
  Publishing a page twice returns the same link; links to pages outside the area become plain text.
  The server keeps a finished page for up to 10 seconds and sends it compressed. Any change in the workspace or to a
  share drops it at once, and the link is checked before every answer. Browsers store nothing (`no-store`).
- **Access links** (`/s/<secret>`) open a read-only rendering in the browser; commenting and editing happen in the
  web client's guest mode (below). **Invites** show a form (no JavaScript). After joining, with `--web-url` the page
  shows **Open in Based** and the personal link once (`<web-url>/#/share/<server>/s/<bdu_ token>`): the guest mode
  takes the person's token like a link secret. Without `--web-url` it shows server URL and token and says that the
  address of the Based web app is missing. The token does not go into Settings → Sync & server (only device tokens
  are accepted there).
- **Lost answer after Join:** the same browser may join again for 5 minutes, until the personal link is first used. It
  stays the same person and the same seat; the new link replaces the unused one. The join page has no JavaScript, so the
  server gives the browser a random attempt id in a cookie (`based_join`, only for this invitation's path, `HttpOnly`,
  one day). API clients send their own as `attempt` (at least 43 base64url characters). The id is stored as SHA-256 in
  the table `share_joins`. Another browser, another id, a revoked or expired invitation or a removed guest is refused as
  before.
- **Changing rights:** `POST /share/v1/links/<id>/role` changes the role of an existing link (same rules as creating
  one: needs full access, never more than the caller has, anonymous links never "full", published links stay
  read-only, a revoked link stays dead). Whoever already has the link keeps it and gets the new role on the next
  request.
- `/share/v1/me` also returns `guestApp` (does the server know its web app, `--web-url`?). If not, the share panel
  says that people can only read in the browser. The origin of `--web-url` gets CORS headers.
- **Guest mode (BSD-235, part 1):** with `--web-url` / `BASED_WEB_URL` (address of the web client), the read-only
  page of an access link shows "Open in Based" linking to `<web-url>/#/share/<share URL>` – the link travels in the
  fragment, which browsers never send to a server. `GET /share/v1/resolve?path=/s/…|/p/…` (owner) returns
  `{kind, linkID, pageID, rootPageID, role, title}`. Pages whose parent the device doesn't know (a guest only syncs the
  shared area) appear in the sidebar under "Shared with you". The web client boots as a guest from that address
  (`apps/web/src/shell/guest.ts`): own store, sync with the link secret or the invited person's token, start on the
  shared page.
- **What a guest sees (22 Dec 2026):** only what is shared. One rule table decides it,
  `apps/web/src/shell/guestScope.ts` (`guestAllowsRoute`, `guestAllowsCommand`, `guestAllowsShortcut`,
  `guestAllowsKey`), and shell, sidebar, ⌘K, the shortcut sheet and the keyboard all ask it through `isGuest()` –
  no per-button checks. A guest tab has no areas, no icon rail, no Create, no Settings and no AI; routes into the
  owner's areas (typed by hand, from a shortcut or from ⌘K) lead back to the shared page. The sidebar head names the
  workspace the page comes from (`workspace` in `/share/v1/me`, optional; the default name "My Workspace" is not
  sent), the page header says "Shared by <workspace> · Can edit" (narrow header and phone: the role only), and
  "Open Based" at the foot of the sidebar leaves the guest view for the browser's own workspace. A guest who trashed
  pages gets a "Trash" row above it (only while there is something in it, and only if the server says `ownTrash`):
  the usual Trash screen with "Restore", without "Delete forever"; "Moved to Trash · Undo" and ⌘Z work as for the
  owner. Restoring a page also restores the trashed pages above it (`shell/guestTrash.ts`). In the sidebar menu a
  guest gets no Favorites, no "Set as Home" and no quick moves; without an edit role also no Rename, Add, Duplicate,
  Move and Trash.
- **The open page is gone (22 Dec 2026):** when the owner trashes the page a guest has open, its title stays and
  one sentence says "The owner deleted this page" with the way on – "Back to “<shared page>”" if only a sub-page is
  gone, "Open Based" if the link has nothing left to show. When the owner restores it, it is back without a reload.
  A page the tab never saw says "This page isn’t shared with you" instead. An invited person whose access was
  removed keeps a valid token that names no page: "This page is no longer shared with you".
- **A share link in a tab that is already open** (`#/share/…` pasted, clicked or reached through "Open in Based";
  `apps/web/src/shell/shareLinks.ts`): if the tab syncs with the same server, the link points into the user's own
  workspace and the page opens right there – nobody becomes a guest of their own pages, and the session stays as it
  is (use a private window to see the page as a guest). Any other tab (another server, local only) switches to the
  guest view; the own workspace stays in the browser and "Open Based" returns to it. A link that was turned off says
  so in one sentence and the tab stays where it was.
- **Role changed while the page is open:** the guest tab asks `/share/v1/me` every 15 s, when the window gets focus
  and after a sync error. A revoked link shows "This link no longer works"; a changed role reloads the tab and says
  "The owner changed your access to “Can view”." (a guest store lives in memory, so nothing the server no longer
  accepts keeps looking saved).
- **Live on the page (27 Dec 2026):** everyone the page is shared with is on the same real-time document as the owner:
  text appears as it is typed, with names and carets. "Can view" and "Can comment" watch live and are shown, but
  can't change anything. Ending a link, removing a person, changing a role, moving the page out or trashing it closes
  their connection at once. The server sets a guest's name ("Guest" for a link). Rules: [server.md](server.md),
  "Echtzeit-Text". Through the public gate there is no live connection; edits there arrive with the normal sync.
- Link URLs are built by the client from the server URL it is connected to (`path` in the API answer); the TS
  server needs no `BASED_PUBLIC_URL` for that. Universal Links (`apple-app-site-association`) are not served yet.

In the web client: **Share** in the page header (`apps/web/src/components/Share.tsx`, rules in `shareModel.ts`, HTTP
in `@based/sync` `ShareAPI`). Mapping onto the server model: an invite = invite link with `uses: 1` and the typed name
or email as `label` (listed as "Invited" until it's used); "Anyone with the link" = the page's active access link
(changing its role keeps the link – `changeLinkRole` in `shareModel.ts`; only a server without that route gets the
old behaviour, a new link replacing the old one); "Copy link" makes a view-only access link if there is none (after a confirmation), and never
revokes one: if this device doesn't hold the link's secret, it makes another link with the same role. Changing the role
or choosing "Only people invited" applies to all of the page's access links. Link
secrets exist on the server only as hashes, so the device keeps them encrypted in its secret store
(`share.link.<linkID>`, `shell/secrets.ts`) to copy them again later.
Without a connected sync server the panel says so and offers the way to Settings.

## Embeds on published pages (BSD-236)

By default, embed blocks on `/p/<id>` render as link cards and the CSP allows no foreign frames (`frame-src 'self'`).
Opt-in per page in the share panel ("Allow embeds on this published page", `POST /share/v1/links/<id>/embeds
{allow}`; publish links only, full access needed): embeds render as `<iframe sandbox="allow-scripts
allow-same-origin allow-popups allow-presentation">`, and `frame-src` lists exactly the https origins of this page's
embeds. Stored as `allowEmbeds` on the link (missing in older data = off).
