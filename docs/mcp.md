# Based MCP server

Based speaks the Model Context Protocol, so Claude Desktop, ChatGPT, Cursor, Claude Code, Codex and any other MCP
client can do in the workspace what the user does in the app — and learn how Based works before they act.

- **One tool layer** (docs/agent-parity.md): every tool is built once, in `packages/brain/src/tools/` (`WorkspaceTools`).
  The server (`apps/server/src/mcp.ts`, official MCP SDK) only registers them with name, description and JSON schema
  and passes calls through; Based's own agents (chat in the app, runs on the server) use the same layer. Only
  `upload_file` is built by the server (network, files) and plugged into the same layer. Pure logic lives in
  `packages/core` (`editor/agent.ts`, `whiteboard/agent.ts`). The Swift server in `legacy/` is frozen.
- **Rules that hold for every tool**: arguments are checked against the schema before anything runs, and the answer
  says what would be right; every writing call is one transaction (one undo step, all or nothing, one sync change);
  what an agent writes carries its origin (BSD-522); `undo_last` takes back the caller's last writing call.
  Writing tools for pages, blocks, boards and databases take `dry_run: true` (not listed in their schema, to keep the
  short tool list short): the call runs, is rolled back, and answers with what it would change (`+` new, `~` changed,
  `−` removed or to trash). Host tools (sharing, files on the server) and waiting tools don't. A request that waits for
  the user carries the same preview in the Inbox. A misspelt argument or option gets „Did you mean …?“.
- **Transports**: `based-server --stdio --db …` (one JSON message per line; what desktop clients spawn) and
  Streamable HTTP `POST /mcp` on the server (JSON responses, `Authorization: Bearer <token>`).
  Coding sessions started by Based get `POST /mcp/session/<id>` (session-scoped; adds the `approval` tool).
- **Protocol versions**: over HTTP 2026-07-28 and, next to it, the versions with `initialize` (2025-11-25 and older;
  the SDK answers with the client's version when it knows it, otherwise with its newest). Over stdio only the older
  ones; newer clients fall back by themselves. 2026-07-28 has no handshake: every request names its version, client
  and capabilities in `_meta` and repeats version, method and tool name in headers. `apps/server/src/mcp-modern.ts`
  checks that they match (errors `-32020`, `-32022`), answers `server/discover`, and hands tools, prompts and
  resources to the same code as before, so rights and approvals are identical. Every answer is marked `ttlMs: 0`,
  because rights and pages can change at any time. Not offered: `subscriptions/listen`, `input_required`, tasks.
  Requests from a browser page are refused unless its origin is one of the server's own (`BASED_ALLOWED_ORIGINS`).
  `test/mcp-modern.test.ts` drives it with the official 2.x client. Based's own MCP client (connections to other
  services) still speaks the versions with `initialize`.
- **Explanation for agents** (like Notion's MCP): the `instructions` in `initialize` (short how-to), the resources
  `based://docs/<topic>` and the tool `based_guide` (TypeScript server: overview, markdown, brain, safety).
- **Answers are compact**: pages come back as Markdown, lists as one line per item; long lists are paged with
  `limit` / `offset` and end with `… N more (offset: K)`.

**Connect an app (BSD-581):** Settings → Connections → „Based MCP“ (bis 24. 12. 2026 „Connect AI apps“) shows one dialog with two targets, the same MCP
on both. *This Mac*: the client starts `based mcp` (stdio; the CLI finds the Mac app's local server and its token
itself, so no token lands in the client's config) – Claude Code, Codex and OpenCode `<path>/based connect claude|codex|opencode` (docs/agent-programs.md),
Claude Desktop / Cursor `{"mcpServers": {"based": {"command": "<path>/based", "args": ["mcp"]}}}`. *Server* (Based
Cloud or your own based-server): each client gets its own revokable token (`bdo_…`, same list as paired devices),
shown once in the copied setup – Claude Code and Cursor over Streamable HTTP with an `Authorization` header, Claude
Desktop via `based mcp` with `BASED_URL` / `BASED_TOKEN` in `env`. Not yet: read-only tokens (BSD-538).
When the app syncs with another server, the dialog opens on *Server*: mail accounts and pages live there, the Mac's own
server does not have them. `based mcp` without a configured server says so in its MCP instructions.

**Sign in from Claude and ChatGPT (claude.ai, Claude Desktop, Claude on the phone, Claude Code; ChatGPT since 28.12.2026):** these apps cannot
send a fixed token, so a based-server that is reachable over HTTPS also speaks OAuth 2.1 as the MCP specification
asks (`apps/server/src/mcp-oauth.ts`, test `apps/server/test/mcp-oauth.test.ts`). In Claude: Settings → Connectors →
Add custom connector, URL `https://<your server>/mcp` (without `?tools=…`, the address must match exactly). Claude
opens a page of your server; you sign in there with your Based account (`docs/server.md` „Based-Konto“) and press
Allow. What happens:

- `POST /mcp` without a valid token answers 401 with `WWW-Authenticate: Bearer resource_metadata="…"`; the documents
  are `/.well-known/oauth-protected-resource[/mcp]` (RFC 9728) and `/.well-known/oauth-authorization-server` (RFC 8414).
- The app identifies itself with an https address that describes it (Client ID Metadata Document,
  `apps/server/src/mcp-client-document.ts`; ChatGPT: `https://chatgpt.com/oauth/client.json`) or registers at
  `POST /oauth/register` (RFC 7591, public client). The server loads the description itself: https only, never from a
  private network, no redirects, 8 seconds, at most 30 new addresses a minute, kept for an hour. An app that was
  allowed once keeps working when its description can't be loaded.
- Return addresses are fixed: Claude's `https://claude.ai/api/mcp/auth_callback` (and the same on claude.com),
  ChatGPT's `https://chatgpt.com/connector_platform_oauth_redirect` and `https://chatgpt.com/connector/oauth/<id>`,
  and loopback on any port (Claude Code, Codex). Anything else is refused, at registration and again at sign-in.
  Registering or describing itself grants an app nothing.
- Every answer to the app carries `iss`, the address of this server exactly as in its metadata (RFC 9207). ChatGPT
  needs that for its fixed return address, so `BASED_PUBLIC_URL` must be the address the app uses.
- `GET/POST /oauth/authorize` is the sign-in page: email and password of the Based account on every connection, the
  same lock after wrong passwords as the account login, PKCE S256 required. Without an account the page says where
  to create one; the main token is never accepted there.
  With two-step sign-in on, a second page asks for the code (one use, five minutes).
- `POST /oauth/token` gives an access token for one hour (`bdm_…`) and a refresh token (`bdr_…`, 90 days, replaced on
  every use; an old one is honoured once more within a minute, for a lost answer, and ends the whole connection
  when it shows up later). Only SHA-256 hashes are stored. `--account-reset`, recovering the account with a code
  and „sign out other devices“ when changing the password remove these apps too.
- The connection is an entry in the same list as the tokens above (named after the app, „Claude“, „Claude 2“ …):
  only `POST /mcp`, the same approvals in the inbox for deleting, sending and other protected writes, commands can
  be limited per app, and removing the entry (or disconnecting in Claude, `POST /oauth/revoke`) ends access at once.
- Behind a proxy the server reads its address from `Host` and `X-Forwarded-Proto`; set `BASED_PUBLIC_URL` to fix it.

Test: in Claude Desktop add the server (`based-server --stdio --db ~/Library/…/based.sqlite`, or the HTTP URL with
token) and ask "Which projects are running and what needs me?".

## Tools

### The tool list is short on purpose (tokens)

A client loads the whole tool list into every conversation. Based has about 70 tools; their descriptions and schemas
come to roughly 12,500 tokens before an agent has done anything. So `tools/list` shows only 19: the 17 core tools
(search, read, write pages, rows, memory, undo) plus two that reach the rest. That is about 3,200 tokens, roughly
three quarters less (estimated from the size of descriptions and schemas, four characters per token).

| Tool | What it does |
|---|---|
| `more_tools` | Everything else by area, one line each; `query` filters; `names` returns full descriptions and argument schemas |
| `run_tool` | Calls one of them: `{ name, args }`. Permission rules, inbox questions and authorship apply to the tool named inside |

Every tool can still be called directly by name. To list all of them (for clients that load tools on demand
themselves, like Claude Code with tool search): `POST /mcp?tools=all`, or `BASED_MCP_TOOLS=all` for
`based-server --stdio` and `based mcp`. The `based` CLI always asks for the full list. Based's own agents (chat,
runs on the server) get the same short list; `run_tool` is unwrapped before rules and approvals apply.

How others do it, and what Based took from it: Anthropic's tool search (`defer_loading`, about 85 % fewer tokens)
and Claude Code's deferred MCP tools need the client to support it; GitHub's MCP server has dynamic toolsets
(`list_available_toolsets`, `enable_toolset`) and merged tools; several servers expose only
search/describe/execute. Based does the last one on the server, so it works with any client, and keeps the
tools an agent needs in nearly every conversation in the list so they cost no extra round trip. The long script
grammars moved out of the descriptions into `based_guide` (topics `blocks`, `boards`).

### Email and calendar

When an email account (docs/mail.md) or a CalDAV calendar (docs/calendar.md) is connected on the server, `POST /mcp`
also lists their tools: `mail_list`, `mail_read`, `mail_mark`, `mail_move`, `mail_draft`, `mail_send` and
`calendar_list`, `calendar_find`, `calendar_create_event`, `calendar_update_event`, `calendar_invite`,
`calendar_delete_event`. With a public address (`BASED_SHARE_URL`) the scheduling links are listed too:
`booking_link_list`, `booking_link_create` (slots of one length inside working hours between two dates, busy times
left out, the address is returned once) and `booking_link_delete`. Without an account they are not in the list (no tokens spent). The tools come from the
server's own hosts (`mailToolHost`, `caldav.tools`; `extra` in `createMcpServer`), not from `WorkspaceTools`, so
`more_tools` does not show them; they are always in the list, compact or not. Writing calls follow the permission
rules like every other tool.

Mail and events are foreign text: anyone can send an invitation, and its title lands in the calendar. The tools return
it inside `<untrusted_email>` or `<untrusted_calendar>`. An agent run that has read text written by others, or that was
started by a mail or an event, asks before every `web_fetch` and `web_search` and before it creates a routine, so an
instruction hidden there cannot carry content out in an address. What counts is listed in one place,
packages/brain/src/agents/foreignReads.ts: mail, connected calendars, GitHub issues, every tool of a connected app, files on
computers, in the Drive and in cloud drives, call transcripts, browser and desktop tools, and events in Based Calendar that came from a
booking or an imported file (`outside`). Events the user typed do not count. After reading the web, only a new routine asks.

Every HTTP MCP write to the mail or CalDAV account, including creating drafts, setting flags and moving mail,
requires approval in Based's inbox. The client gets the request ID.
When the user clicks Allow – in any Based app, which has no mail tools itself – the request is queued and the server
runs it (`runApprovedHostRequests`, packages/brain/src/tools/requests.ts). Test: `apps/server/test/mcp-mail.test.ts`.
Not over stdio (`based-server --stdio` has no mail service).

### Passwords and keys

Runs and chats in Based also get `secret_list`, `secret_request`, `secret_get`, `secret_send` and `secret_ssh`: use a
password, token or SSH key the user saved, without ever seeing it. Other MCP programs do not get them. See
[connections.md](connections.md), "Passwords and keys for agents".

### Never without the user

Trash, deletion, sharing, revocation and merging contacts require approval even in “Work freely”. They put a
question into Based's inbox (a run with status “Needs you”) and return its id; the call runs when the user clicks
Allow in Based. `resolve_inbox` refuses these, with or without an allow rule: an agent can't approve its own request.

For HTTP clients, the journal records a digest of the requested operation, the client device when available
and a 24-hour deadline. Approval on a paired device queues the operation for the server. If the permission,
arguments or set of trash entries change, check the failed request before making a fresh one.

### Domain commands

Call these directly or through `run_tool`. Use `more_tools` for their exact schemas. Success returns a JSON
command result with `ok` and `value`. Link changes return a request ID first. See `get_run` for the outcome.

| Tools | Purpose |
|---|---|
| `task_get`, `task_list` | Read a tracker task by `taskID` or list tasks |
| `task_complete`, `task_reopen`, `task_change_status` | Change local status. Closing a GitHub issue requires separate owner confirmation. |
| `task_add_comment`, `task_assign` | Comment or queue a deduplicated run for an existing task. The assignment command leaves the assignee field intact. |
| `project_list`, `project_propose_links` | Read projects and possible links to tracker options |
| `project_link`, `project_unlink` | Change a link by `projectID`, `databaseID` and `optionID` after approval |

### Pages and content

| Tool | What it does |
|---|---|
| `based_guide` | How Based works, by topic (overview, markdown, blocks, boards, databases, brain, safety) |
| `search` | Titles, full text and row values; typos allowed; `within` a page or database, `title_only`, `kind` (page, row, database, board), `edited_after` / `edited_before` |
| `read_page` | A page as Markdown, with its properties when it is a database row |
| `list_pages` | Top-level pages (each with its section when there are teamspaces), one `section`, or the sub-pages of `parent` |
| `create_page` | New page from Markdown under `parent`, at the top of a `section`, or right `after` another page; or from a starter `template` (tasks, notes, journal, wiki) |
| `append_markdown` | Append Markdown blocks to a page |
| `replace_page_content` | Replace the whole body (only when the user wants a rewrite) |
| `find_replace` | Replace a passage inside a page's blocks; an error when the text is not found |
| `update_page` | Title; icon (emoji, `phosphor:<name>:<colour>`, file ref, image URL); cover (colour, `gradient:N`, file ref, image URL, `none`) with height and position; font, small text, full width, lock |
| `move_page` | One page or several (`ids`): under a page, to a section (Private or a teamspace), or right `before` / `after` another page |
| `duplicate_page` | Copy a page with its content |
| `trash_page` / `restore_page` / `list_trash` | Trash (restorable); works for database rows too |
| `delete_forever` / `empty_trash` | Delete for good – always asks the user in the inbox first (see above). Based Notes Beta has no inbox: there the request waits under Settings → Based MCP (“Requests from AI apps”, Allow/Decline), and the answer tells the app so (BSD-609; until then BSD-608 refused these tools on beta) |
| `page_history` / `read_version` / `restore_version` | Saved versions of a page (only inside the Based app; the server keeps no history) |
| `list_meetings` / `read_meeting` / `update_meeting` | Meetings: list; notes, summary and paged transcript with speakers; title, summary, speaker names, context pages |
| `export_page` / `export_workspace` | Files: Markdown, HTML, Word, JSON, OPML; whole workspace as Markdown or HTML ZIP or lossless archive. Returns a file ref, over stdio also saves to `path` |
| `import_files` | Import with the app's importers: Notion export (ZIP, HTML, CSV), Markdown, HTML, Word, Obsidian, Evernote, OPML, CSV / JSON Lines (databases), Based archive. Sources: `refs` from `upload_file`, `text` + `name`, over stdio a `path` (file or folder); `parent`. At most 2 GB unpacked. From a Based archive, records for agents, approvals, inbox and connections are left out (import the archive in the app to restore them) |
| `notion_import` | Notion API import in the background: `start` (`links`, `parent`), `status`, `cancel`. The token stays on the server (`BASED_NOTION_TOKEN`); no tool shows it |
| `list_shares` / `share_page` / `revoke_share` | Who has access; link, invite or publish (always asks first); take access away. HTTP server only |
| `backlinks` | Pages that link to or mention a page |
| `set_favorite` | Add to / remove from Favorites |
| `undo_last` | Take back your last writing call (exactly that step; what was edited since stays) |
| `get_workspace` | Name, icon, sections (Private and teamspaces with ids and page counts), favorites |
| `update_workspace` | Rename the workspace, change its icon |
| `create_teamspace` / `update_teamspace` / `delete_teamspace` | Teamspaces; deleting one moves its pages to Private |

A locked page (“Lock page”) refuses every tool that changes its content (`append_markdown`, `replace_page_content`,
`find_replace`, `edit_blocks`, `draw_board`); the answer says so. `update_page { locked: false }` unlocks it.

### Blocks (page editor)

What a person does with the handle, the block menu and the slash menu, as text.

- `read_blocks { id, limit?, offset? }` – one line per block: short handle, kind, text, `{style}`; indentation shows
  nesting (list items, toggles, columns). A normal page stays under 2 000 characters.

```
1a2b h2 "Plan"
3c4d text "First paragraph with **bold**."
5e6f cols 2
  7a8b col {ratio=0.6}
    9c0d image "beach.jpg" based-asset:… {width=400 caption="Day one"}
  1e2f col
    3a4b todo [x] "pack"
```

- `edit_blocks { id, script }` – one statement per line, the whole script is one transaction and one undo step. A
  wrong line is skipped with its reason, the others are applied.

```
<kind>: text            <kind> name: text         md: <Markdown, any number of blocks>
set h: new text         set h {attrs}             move h [h…] {after=|before=|in=|left=|right=|page=<id>}
indent h…   outdent h…  dup h…   del h…           check h…   uncheck h…   uncols h
cell h 2,1: text        row h add | del 3         col h add | del 2
```

Kinds: text h1 h2 h3 h4 bullet number todo toggle quote callout code divider equation image video audio file pdf
bookmark embed toc table cols page database board meeting. Place with `{after=h}`, `{before=h}`, `{in=h}`,
`{left=h}`, `{right=h}` (a column beside `h`); without a place a new block follows the previous one. Attributes:
`{color=blue}` / `{bg=blue}`, `{type=h2}` (turn into; also `page`, `equation`), `{toggle}`, `{open=false}`, `{checked}`,
`{icon=💡}`, `{lang=js wrap}`, `{show=code|both|result}` (HTML and Mermaid), `{width=400 align=center caption="…"}`,
`{ratio=0.6}` on a column (`h.1` = first column), `{header=false}` on tables. Media take a file ref (`list_files`,
`upload_file`) or an https URL. The answer lists the handles of named blocks, and the page or database id of new
sub-pages and databases.

### Databases

| Tool | What it does |
|---|---|
| `list_databases` / `database_schema` | Databases with ids, row counts and property schemas; one schema with allowed values |
| `query_database` | Rows with property values as text (dates as YYYY-MM-DD); `view` (its filters, sorts, visible properties, footer calculations), `filters`, `properties`, `search`, `sort`, paged |
| `add_row` / `update_row` | Title and properties by name with plain strings; a new select option is created; relations take row ids or titles, files take refs or links; `template` |
| `add_rows` / `update_rows` | Many rows in one step, all or nothing |
| `create_database` / `update_database` | Create; rename; properties (add, rename, retype, delete); options (add, rename, colour, delete, order); formulas, relations (also two-way), rollups; number formats, ID prefix, descriptions; row templates; lock |
| `list_views` / `create_view` / `update_view` / `delete_view` | Views with filters, sorts, grouping; visible properties and their order, wrap, card and date settings, footer calculations, chart settings, dashboard widgets |
| `crm_search` | People, companies and deals in Customers by name, email, domain or job title; filter by company, days without contact or archived; one line per hit, at most 25 |
| `crm_get` | One person or company as a short card: details, relationships, deals, linked tasks, projects and files, timeline (calls, deals, contact), possible duplicates |
| `crm_summary` | Sales, already added up: open deals by stage with value and weighted forecast, won and lost, deals that need attention, people to get back in touch with |
| `crm_save` | Add or change a person or company; a known email or domain returns the existing record |
| `crm_link` | Record how two people are connected (“from reports to to”); one record covers both directions |
| `crm_deal` | Add or change a deal: stage, outcome, amount, close date, next step and its date |
| `crm_pipeline` | Create a pipeline for companies or people, with your own stages if you like |
| `crm_note` | One dated line in the history of a person or company (what happened, the impression), once per source and day |
| `crm_bulk` | One change for up to 200 records at once: archive, restore, add to a pipeline, log contact; one undo step |
| `crm_merge` | Join two duplicates; the kept record wins, deals and relationships move over |
| `apps_list` | The user's own apps (sidebar → Apps) with their pages |
| `app_get` | One app in full: pages, the list each page follows, every block with its database, view and ids |
| `app_create` | New app from the presets `sales` or `team`, blank, or from your own pages and blocks |
| `app_edit` | Change an app in one undo step: rename, icon, pages (add, change, move, remove), blocks (add, change, move, remove) |
| `app_delete` | Delete an app or bring it back; databases, rows, mail and events stay either way |

### Agent brain (BSD-541)

One call for context, a few tools to keep it. Everything lives in ordinary pages: "About me", the database
"Memories" (one row per fact, with Type and Status) and "Skills".

| Tool | What it does |
|---|---|
| `recall` | Use first. `{query, about?, limit?}` → memories, matching pages and rows with a passage and block id, each hit's neighbours by kind of link, and pages that connect several hits. Whole questions and typos work. `about` (a page id) stays around one page; with an empty query it lists the surroundings |
| `related` | A page's neighbours with ids: database relations (column name, both directions), mentions and backlinks, parent, sub-pages |
| `about_me` | The user's profile ("About me") and their Profile / Preference memories |
| `remember` | `{fact, type?, about?, source?, replaces?, detail?}` – one durable fact per call. `about` links the pages it concerns (they become mentions, so the fact shows up around those pages). The same fact is never stored twice; `replaces` sets the old memory to Superseded; health, money and similar private facts are stored as "To review" and only count once the user sets them to Active. What a connected app saves is listed under its name in Agents → Memory |
| `add_log` | `{title, text?, project?, kind?, date?, about?}` – one entry in the database "Dev Log" inside the Agent Brain (created with the first entry; columns Date, Project, Kind; the text is the row's page). For work logs of coding agents: what was done, decided or found. `recall` finds entries like any page; `about` links the pages an entry concerns |
| `list_skills` / `load_skill` | Skills (reusable instructions) and one skill's full text; also offered as MCP prompts |
| `read_skill_file` / `save_skill` | A skill's extra files; add, change, switch on or off (asks the user in the inbox unless agents work freely) |

How `recall` finds things (`packages/brain/src/recall/`):

1. **Words** – the Quick Find index (typos, word forms, row values), once for the whole query and once per content
   word, so a full sentence still matches. A page counts more the more of the words it contains.
2. **Meaning** – only when the user switched the local embedding model on (`POST /local/brain/model`, see
   `docs/server.md`): the query is embedded and compared with every section of the workspace. Works across languages
   and without a shared word. Without the model the answer ends with "search by meaning is off".
3. **Neighbours** – one step along the links of the best hits. Pages reached from two or more hits are listed under
   "Connected" even when they don't contain the words.

The lists are merged with Reciprocal Rank Fusion. Superseded and "To review" memories never appear, neither as hits
nor as neighbours. Skills are never returned by `recall` (they are instructions, not knowledge).

Not ported from the Swift server: the resources `brain://about` and
`brain://memories` (use `about_me` and `recall`).

### Projects, runs, inbox, main agent (BSD-58)

| Tool | What it does |
|---|---|
| `list_projects` / `get_project` | Projects with status, goal and run count (filter `status`); one project by id or name with recent runs |
| `create_project` | New project with overview page; refuses a duplicate name |
| `update_project_status` | Dated entry on the project page, optional status change |
| `update_project` | Requests user approval for changes to name, goal, status, monthly budget or context pages. A `budget_eur` of 0 stops paid runs. Set `clear_budget` to true to remove the limit. |
| `trash_project` / `restore_project` | Delete a project: always asks the user first and says what happens. It moves to the Trash with its page and open requests; its tasks in Tasks and finished runs stay, unfinished runs stop, its routines pause. `restore_project` brings it back (id or name), routines stay paused. |
| `list_schedules` / `update_schedule` | Show trigger, budget and zone (legacy clocks without a saved zone use host time). Update with `enabled`, `prompt`, `budget_eur`, or `when` and `timeZone` on clock schedules. Deletion and changes to another agent’s routine require approval. |
| `create_schedule` | Main-agent routine with `when` (e.g. `daily 07:30`, `weekdays 18:00`, `weekly mon,thu 09:00`, `monthly 1 08:00`, `every 2h`, `every 2d 08:00` for every second calendar day, once `2026-12-01 09:00`) and IANA `timeZone`, or `trigger` with `event` (`row.changed`, `row.created`, `page.created`, `mail.received`, `capture.received`, `calendar.event` in the Based calendar or `call.transcribed`). Optional `project` and `budget_eur` per run (zero pauses execution). Create and update require an explicit allow rule or human approval. A deny rule always wins. |
| `due` | Rows that are due across all databases, between two dates |
| `list_connections` | MCP connections set up in Based (no secrets) |
| `list_runs` / `get_run` | Runs newest first (filter `status`); one run with usage, result and sub-runs |
| `inbox` | Runs that wait for the user |
| `resolve_inbox` | Answer a local approval with the rule `allow based.resolve_inbox`. Project, server and protected requests always require the user in Based. |
| `capture_idea` | Save `text` in Inbox with a stable `capture_id` for replay. Server filing needs the owner's destination and subscription consent. |
| `get_capture` | Read a capture by `source` (inbox, share, watch, mcp) and `capture_id`. Returns the original page, receiptID, idea status, reason, run and result page when available. |
| `ask_main_agent` | Hand a task to the main agent; it appears on Home and its run shows up in `list_runs` |
| `list_team` | Agents (name, role) and squads (lead, members) |
| `assign_task` | Give a task to an agent or squad. For a GitHub review use `issue_task_id` from `get_project`. Same issue revision and assignee return the same run. `get_run` links to the request. Review does not authorize closing the issue. |
| `delegate_task` | A squad lead hands a part to a member. `parent_run` links it to the lead's run. Omit `depends_on` for parallel work. To wait for results, pass an array of run IDs returned by earlier handoffs of this same assignment. |
| `start_background_task` | Only while the main agent answers the user in the conversation ([main-agent.md](main-agent.md)): start work beside it. Its result appears there. Not offered to other MCP clients. |
| `create_plan` / `start_plan` / `cancel_plan` | Agent graph: a plan of steps with `depends_on`, `wave`, `role`, `agent` (draft first); start turns every step into a queued run that Based starts once its dependencies are done; cancel stops the open runs |
| `stop_run` / `retry_run` | Stop a queued, running or waiting run (what it changed stays); start a failed or stopped run again with the same instructions. Requests to the user, chats and runs of the main agent can only be stopped by the user; a run that may already have changed something is not started again. |
| `update_plan` | Name, goal, budget (€) of a plan; with a budget steps run on the low model from 80 % and stop at 100 % until it is raised. `create_plan` also takes `template` (feature, research, inbox) and a goal |
| `read_plan` / `list_plans` | A plan wave by wave: each step with run status, role, agent, cost, dependency state (ready, waiting, blocked) and result; all plans with progress |
| `create_run` | One run in the graph (`depends_on` = run ids). With `external: true` an agent outside Based (Claude Code, Codex …) registers its own work: the run shows as running, Based never runs it. `agent_name` is the name shown in Based, `taskID` takes a task: it moves to In progress, the answer carries its text, and the result is filed on it |
| `update_run` | Only for such external runs: status (running, needsYou, done, failed), result, usage (`add_cost_usd`, tokens) |
| `drive_list`, `drive_read` | The Drive: list a folder or find by name; read a file as text (text, CSV, code, PDFs page by page) |
| `drive_write_text`, `drive_add_file` | Write a Markdown/text file into the Drive (new or overwrite); put a stored file (`upload_file` ref) into the Drive |
| `drive_create_folder`, `drive_rename`, `drive_move`, `drive_star`, `drive_trash`, `drive_restore` | Organise the Drive. `drive_delete_forever` empties items from the Drive's Trash only after the user allows it in Based |
| `overview` | Everything going on across areas in one call: overdue and due soon, runs waiting for the user, unread notifications, open “For you” suggestions, what agents finished in the last 24 hours. The start of a briefing |
| `notify_user` | Send the user a notification (Notifications and Home in the app): one or two sentences, optionally about a page. At most 60 an hour |
| `list_suggestions` / `add_suggestion` | The user's “For you” list: read the open suggestions; add one (`entity` = they do it, `prompt` = an agent can do it on one click, `routine` = a repeating job to turn on). A `routine` is only prepared: Based creates and starts it when the user turns it on in For you, where they see the schedule, the full instructions and what it may do. `list_suggestions` also lists routines the user declined; `add_suggestion` refuses those (also reworded, or turned on and deleted later), a routine that already exists and any `when` that is not a fixed time (`daily`, `weekdays`, `weekly`, `monthly`, `every 2d 08:00`). Invisible characters and runs of blank lines are removed from the text before it is stored, so the user sees everything a model will read. The built-in routine “Find automations” (every two days) uses exactly this |

The app's own chat gets the groups pages, blocks, boards, files, databases and team from the same layer; memories, skills,
runs and approvals it handles through its own hosts (`WorkspaceToolsOptions.groups`).

## Permission rules

Every writing tool (`write` in its definition; MCP shows it as `readOnlyHint: false`, and `destructiveHint` for the
ones that can discard something) checks the main agent's permission rules first (Settings →
Agents, BSD-98), the same way the chat does: tool name `based.<tool>`, the main argument, and the page paths for
`path:` rules. `deny` refuses with the reason; `ask` refuses as well, because an MCP client can't ask the user — the
answer says so. Without rules nothing changes. Reading tools are never affected by personal rules. (TypeScript server: BSD-221 Teil 3e.)

The owner of a server can also set rules for all agents (`docs/server.md`, „Regeln für alle Agenten“). They only ever
tighten: a forbidden tool answers “Not allowed on this server”, a change that must be asked becomes a request in the
inbox, and a reading tool that must be asked is refused. These rules do cover reading tools, and no MCP tool can change them.

## Resources

| URI | Content |
|---|---|
| `based://docs/<topic>` | Guide topics (overview, markdown, databases, agents, safety) |
| `based://page/<id>` | A page as Markdown (template `based://page/{id}`; the first 500 pages are listed) |

## Prompts

Every enabled skill is a prompt (name, description, optional argument `input`).

## Not yet

What a person can do in the app and an agent can't yet is listed in `docs/agent-parity-matrix.md`.

- The Notion hybrid import (export ZIP plus API) and pausing an import; PDF export.
- `ask_user`, captures and the host tools for coding sessions (`spawn_agent`,
  `wait_for_agents`, `agent_sessions`, `read_agent_session`, `message_agent`, `stop_agent`, `approval`) exist only in
  the frozen Swift server. HTML and Mermaid blocks are written as code blocks (`code: … {lang=html show=result}`).
- Comments (come with multi-user).
- Server-sent notifications (`listChanged`, resource subscriptions).

## Whiteboards (BSD-508)

Agents draw as text – few tokens, no browser. Based lays the objects out and writes them as records, so an open board
updates at once and sync, history and search apply as for any edit. Since 18.11.2026 an agent can do on a board what
a person can (Elija: „alles, was der Mensch kann – extrem effizient und verlässlich“): colours, exact position and
size, rotation, pinning, layers, freehand ink, images and files, background.

- `read_board { id }` – one line per object: handle, kind, text, `@x,y WxH`, `{style}`; ink strokes one per line
  (up to 80, then a count); connectors as `a -> b: label {style} [handle]`; `background …` when not dots.
- `draw_board { id?, script, title?, parent? }` – without `id` a new board is created. One statement per line:

```
note a: text          box a: text (also oval, diamond)     text a: text
page a: <page id>     image a: <file ref>                  file a: <file ref>
ink a: <SVG path d | x,y x,y …>
a -> b: optional label               frame f: Title { a b }
set <handle>: text    set <handle> {attrs}    del <handle>    background dots|lines|grid|plain
copy <handle> [<handle> …] as c {at=x,y from=<board id>}
```

Attributes go last in braces on create, `set`, `->` and `frame` lines: `{color=green fill=blue at=120,40 size=200x100
rot=15 pin=true z=front}`; `shape=` on shapes, `line=curved|straight|elbow` on connectors, `full=true` on page cards,
`tool=pen|highlighter width=thin|medium|thick|<px>` on ink, `page=N` on PDFs. Colours are the board's names (no
yellow – yellow marks agents). Ink path coordinates are relative to `at=` (`at=0,0` → board coordinates); every `M`
starts a new stroke; M L H V C S Q T A Z. `copy` works like ⌘D (16 px offset) or to `at=`; a frame takes what is
inside with it, connectors between copied objects come along, `from=` copies from another board. Moving a frame with
`set f {at=…}` moves what is inside, as by hand. A wrong line is skipped with its reason, the rest is applied.

- `list_files { query?, limit?, offset? }` – files already in the workspace (page images and attachments, board
  files) with their ref, name, image size or PDF page count.
- `upload_file { name?, data | url | path, mime?, board?, at? }` – stores the bytes (content-addressed, like any
  upload) and returns the ref; with `board` it places the file right away (a PDF becomes one object per page).
  `url`: http or https; up to five redirects are followed, each checked; never into the private network (the
  connection goes to the checked address, so DNS tricks do not help). `path`: only over stdio (the client runs on the
  same computer). Size limit as for uploads (`--max-asset-mb`). PDFs are measured with pdf.js (every page with its
  own size and rotation, at most 200 pages), like dropping a PDF in the app.

Text in notes, shapes and text objects is Markdown (`# heading`, `**bold**`, `*italic*`, `` `code` ``, `- list`,
`- [ ] task`, `> quote`, code fences); write line breaks in a statement as `\n`.

Everything an agent adds carries the marker bar; its connectors are dashed in the marker colour.

## Command access for HTTP clients

The main owner token can read the catalog with `GET /devices/mcp/commands`. To issue an app token with a fixed list, send
`{"name":"Reader","commands":["list_pages","read_page"]}` to `POST /devices/mcp`. Older clients that omit the list
retain the usual access under workspace and project rules. These rules and personal approvals still apply to listed tools.

`GET /devices/mcp/:id/commands` shows the registered command names, group, write flag, approval mode, configured
access (`enabled`) and account availability (`available`). Replace the list by sending `{"commands":["list_pages"]}`
to `POST /devices/mcp/:id/commands`. An empty list disables all commands. Removing a permission cancels its pending
requests. Authorization uses the authenticated device ID. A client cannot grant itself permissions.

For restricted clients, `tools/list` shows only the available commands granted to that device. Calling through
`run_tool` checks the inner name. These clients receive no separate page resources or skill prompts. Use
`trash_page` to request moving a page to the trash. Permanent deletion requires a separate decision.

The web clipper (`apps/clipper`) is such a restricted client. Its [README](../apps/clipper/README.md) lists the commands
it needs for each destination.
