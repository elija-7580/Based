> **Archived assignment.** This records a past review. Its deadlines, file ownership and merge instructions have expired. Follow [AGENTS.md](../../AGENTS.md) for current work.

# Task A of 2: Finish the automation so Based replaces Notion. Server and Mac app only

You are working on **Based** (`github.com/elija-7580/Based`, branch `main`, at or after `5b60cbfa`). The owner, Elijá,
wants to stop using Notion. This run makes that possible **on his Mac app and his self-hosted Based server**.
The iPhone app is finished later by someone else: do not build phone features, do not touch `apps/mobile/**`,
`apps/web/src/phone/**`, `apps/web/src/mobile/**` or `e2e/phone*.spec.ts`, and do not let a phone test decide a merge
(only keep them green).

Read this whole prompt first. Then read, in this order: `AGENTS.md`, `.claude/CLAUDE.md`, `docs/data-format.md`,
`docs/notion-import.md`, `docs/reviews/2026-12-17-agents-ready.md`, and the audit
`/mnt/project-files/codex-review/audit-astra-2026-12-17.md` if you can reach it (its content is summarised in
section 2). Everything addressed to the owner is written **in German**; code, commits and PR titles may be English.

## 0. Working discipline (binding)

1. **State on disk.** First action: save this prompt unchanged as `docs/reviews/2026-12-18-notion-exit-prompt.md`
   and start `docs/reviews/2026-12-18-notion-exit-ledger.md`: each flow with state, branch, PR, next step,
   decisions, failed attempts. Update and commit after every step. After any context compaction, re-read both.
2. **Branches `automation/<flow>` from fresh `main`; fetch and rebase before every PR, Task B merges in parallel.**
   **One flow at a time, one open PR at a time.** Write the flow's checklist into the ledger before building. Merge
   to `main` when `ts-fast` is green, then start the next flow. No piles of drafts.
3. **Red checks: find out whose fault first.** Last night 14 of 14 UI PRs were closed because existing timing
   budgets in the database core failed on the cloud CPU, not because of the change. Before you count a red check
   against your change, run the same check on the base commit. If it is red there too, it is a base problem: fix it
   once in its own small PR (never by raising a budget, see `.claude/CLAUDE.md` "Zeitmessungen"), merge, rebase, go on.
   Only failures your change causes count toward the stop rule.
4. **Stop rule.** If a flow fails a check caused by your change three times, or ninety minutes pass without a
   measurable step, return to the last green state, write why into the ledger, mark it "offen", go to the next flow.
5. **Your own review does not count.** Before every merge give a fresh subagent only the diff and the flow's
   checklist with "find what is broken or missing; do not confirm". Fix or record why not.
6. **Reports stay true.** The final report is written after the last merge, against `main` as it is then. If you
   change something a report describes, update the report in the same PR.

## 1. What the owner needs

**Main focus (owner, 17.12., 18:36 MEZ): "Hauptfokus soll die Fertigstellung der Automatisierung sein."**
His three daily jobs are databases, capturing ideas and agents. This run owns everything that happens without him:
the agents, the background, the model choice, mail, MCP, transcription and filing, and the data path from Notion.
A second session ("Task B", design for productivity, branch `design/productivity`) runs at the same time and owns
the screens; you never wait for each other and never edit the same files (section 4).

1. **Agents.** His agents run on the server with his **subscription** (Claude, ChatGPT CLIs on the server), work on
   tasks, routines, mails and ideas in the background, and he can see what ran, with which model, what it produced
   and where. Nothing may ask him to "Set up a model" or for an API key while a subscription is signed in.
2. **Capture ideas.** A thought (typed or spoken) is caught in one step from anywhere on the Mac, survives offline
   and restarts, is transcribed, worked out and lands in the right place without him filing it.
3. **Databases.** His Notion databases arrive in Based without loss, agents can work on rows, and he can leave
   Notion. How the database screens feel is Task B's job.

Standing rules from him: the app must work like a productivity tool (speed before beauty, count steps before and
after); visual changes only carefully and through the design system; his examples are symptoms, so fix the system
behind them once; outward or deleting actions only after approval (A/D).

"Endgültig" means: after this run (together with Task B) he can import his whole Notion workspace, keep it in sync
during a short transition, switch over, and never need to open Notion again for these three jobs.

## 2. Where `main` stands (audit of 17.12., verified in the repo)

On `main` and tested locally (server tests, browser E2E in Chromium and WebKit, full CI green on `5b60cbfa`):
background tasks with the app closed (G2), routines across restarts (G3), GitHub sync with fixture (G5), idea
worked out and filed (G6, text only, the server creates no transcripts), agent memory (G8), load and restart (G9),
backlinks and finished-work cursor; database entry (Enter at table end creates the next row, J1), properties under
the title and lookup (J2), one voice recording command ⌘⌥⇧M (J3), seven areas in the rail (J4), key bar and focus
(J5), one model status display (J6), mentions and backlinks (J7), Home (J8), pairing with QR and six digits (J9).
The Notion hybrid importer (ZIP + API, delta "Update from Notion") exists: `packages/core/src/interop/notion-hybrid/`.

**Not on `main`, or broken:**
- **G1 · one model resolver.** `apps/web/src/ai/model.ts` does not exist (PR 231 closed). "Set up a model" can
  still appear while the server runs tasks on his subscription (`ModelState.tsx`, `ChatView.tsx`,
  `controller.ts isReady`, `adoptServerPlan` once per device).
- **G4 · mail.** The same Message-ID delivered under two UIDs can trigger twice. No automatic sending.
- **G7 · MCP rights.** No inventory with per-command rights; `trash_page`/`delete_forever` approval missing.
- No transcription anywhere, so spoken ideas wait forever.
- Routine failure reason not shown in Home/Inbox; no button to confirm a GitHub close.
- Nothing has been proven on a real Mac (Tauri shell, native menu, global shortcut, microphone), against his real
  server, his real subscription or his real Notion export.
- PR 250 and PR 256 (night reports) are stale and still open. Close them with a one-line German comment pointing to
  your report; do not merge them.

## 3. Flows (acceptance), in order of importance

A flow counts only when it is on `main`, proven end to end by tests against a real local server and the production
web build (Chromium **and** WebKit, since the Mac app is WebKit), and the polish checklist
(`docs/quality/checklist.md`) is done for touched screens. Write each flow's steps "before → after" (keys, clicks).
**Fewer flows that are completely reliable beat more that mostly work.**

**Main focus (owner, 17.12., 18:36): finish the automation.** Do A1–A5 first, in this order, and only then
B1–B3. Do not start B before every A flow is either merged or honestly marked "offen" with its reason.

## Part A · Finish the automation

### A1 · One model answer everywhere (G1)
- One resolver in `apps/web/src/ai/` that asks the server which subscriptions/keys are ready and decides once.
  Chat, Calls, Team, Tasks, Home card, Home planning, Inbox and the idea flow all use it.
- With a signed-in subscription on the server and no local key, no surface shows "Set up a model". Offline it
  says "server not reachable", not "set up". Test both, plus subscription logged out on the server
  (`ready:false` → one clear German hint with the server command, not a key form).
- The existing claude-plan / chatgpt specs stay green with a simulated subscription.

### A2 · Mail handled once, reliably (G4)
- Fix G4 (dedupe by Message-ID across UIDs and reconnects; one run per mail). Keep automatic sending off unless a
  routine has an explicit rule; drafts are fine.
- Prove with the fake IMAP transport: same Message-ID under two UIDs, IMAP reconnect, server restart mid-run,
  IDLE plus polling at once. Exactly one run and one draft each time. Remove the inbox-window limit or make it explicit.
- A routine "mail arrives → summarise, create task, draft reply" runs with the app closed on his subscription.

### A3 · MCP rights and approvals (G7)
- Fix G7: MCP command inventory with rights per client; `trash_page` and `delete_forever` need approval; one approval
  triggers one action.
- Bring back from closed PR 245 what is still right (inventory test `mcp-inventory.test.ts`, account-bound mail
  references) without loosening `beta-requests.spec.ts`; fix that spec's setup instead if it relies on unapproved trash.

### A4 · Ideas: capture, transcribe, file without him (G6 finished)
- One global shortcut (works when Based is in the background; Tauri global-shortcut) opens a small capture window:
  type and Enter, or hold/press to record. Saved locally first, survives quit and offline, synced later exactly once.
- **Transcription.** Spoken ideas must become text without him doing anything. Choose and justify one path (for
  example on-device Apple speech recognition in the Tauri shell, or a local Whisper on the server); licence must be
  compatible with AGPL-3.0-or-later; no audio leaves his devices/server unless he turns that on. The transcript is
  attached to the same capture (no second recording), then G6 files it.
- Filing: the server agent works the idea out with his subscription and files it under the right page or database
  (a rule he can see and change: target per kind, for example "Ideas" database with properties). Original stays
  linked. Inbox shows the state: saved → synced → transcribed → filed, with a link to the result.
- Prove: offline text, offline voice with a WAV fixture, restart in between, server down and up, duplicate send.

### A5 · Agents he can rely on (the rest of the automation)
- Show routine and task failures with their reason in Home and Inbox, with "Retry" that checks for outside effects.
- Agents work on his databases: an agent assigned a database row (task) reads its properties and relations, writes
  its result into the row page and the properties it is allowed to, and the change has an author ("by agent X").
  Write scope per agent (which pages/databases it may change) with a safe default.
- A short "what ran" view already exists; make sure every run has model, trigger, duration, result link.
- No board is required for any background flow; state lives in records and MCP.
- GitHub (G5): button to confirm closing an issue from Based; verify sync against a disposable test repo only if you
  have one, else fixture plus the owner check in the report.
- Routines (G3): calendar and row triggers shown with next run and last result; missed slots visible.
- A 24 h soak on a local docker server with all triggers (time, calendar, row, page, mail, capture, GitHub) and
  scripted model: every input yields exactly one finished run reachable via MCP; report the numbers.

## Part B · Notion data and daily use

### B1 · Import his Notion workspace without loss
- Run the hybrid importer against a realistic fixture you build: ≥ 3 000 pages, ≥ 25 databases, every Notion property
  type he can have (title, text, number, select, multi-select, status, date with time and range, person, files,
  checkbox, URL, email, phone, formula, relation incl. self-relation and two-way, rollup, created/edited time/by,
  unique ID, button ignored with a note), linked database views, inline databases, synced blocks, toggles, callouts,
  columns, embeds, comments, page icons and covers, templates.
- Report per type what arrives, what is converted, and what is lost (`docs/notion-import.md`, section "Abdeckung").
  Every loss is either fixed or named in the import report the owner sees. Formulas: keep the value, import the
  expression where Based can evaluate it, else mark it.
- Relations and rollups must resolve across databases after import and after reload (this was broken once).
- Delta "Update from Notion" for the transition: run it twice against a changed fixture; Based-side edits win, both-
  side edits appear as conflicts. Nothing is deleted.
- An export back out (Markdown + CSV per database, `workspace-export.ts`) so he can leave Based too. Test round trip.
- Data format rules (BSD-569) apply: additive only, import IDs stay.

### B2 · Database speed
Owned by Task B. If B needs an engine change (a field, a command, a perf fix in `packages/core`), it writes it into
`docs/reviews/2026-12-18-design-handover.md`. Read that file after every fetch and deliver what it asks, as
small PRs, before your next flow.

### B3 · Install and update on his Mac and server
- `scripts/update.sh status|server|mac` works from his Mac against his Tailnet server; free-space check and
  rollback as in `deploy/README.md`. Do not run it against his systems yourself unless you are on his Mac and he
  told you to in this run; otherwise prepare and test it against a local docker server.
- A German checklist for him (section 5) with exact commands, in the order he should run them.

## 4. Boundaries

- Do not change `packages/sync/test/fixtures/beta/`, licence files, or copyright headers. New files get the SPDX
  header. Foreign code only with a compatible licence, source named in the commit.
- **Your files:** `apps/server/**`, `apps/cli/**`, `packages/brain/**`, `packages/core/**`, `packages/sync/**`,
  `deploy/**`, `scripts/**`; in the web app `apps/web/src/ai/**`, `chat/aiConfig.ts`, `chat/controller.ts`,
  `chat/serverRuntime.ts`, `connections/serverAgents.ts`, `tasks/runtime.ts`, `apps/web/src/worker/**`,
  `apps/web/src/brain/**`, `components/NotionHybrid.tsx`, a new `apps/web/src/capture/**` for the capture window,
  and in `apps/desktop/src-tauri/**` only the global shortcut, capture window and speech plugin.
  Server tests and new e2e specs you create are yours.
- **Task B owns everything else** in `apps/web/src/**`, `packages/ui/**`, `packages/editor/**`,
  `packages/database-ui/**`, `packages/design-tokens/**`, `apps/desktop/src/**`, `docs/design/**`. Where your flow
  needs something visible there (a state in the Inbox, a failure reason on Home, a "Retry" or "Confirm close"
  button), build the data and a minimal hook, then write the exact need into
  `docs/reviews/2026-12-18-automation-handover.md` (file, component, data shape). Task B places it in its design.
  Do not wait for it; prove your flow through server tests and MCP.
- **Shared, append only:** `docs/data-format.md`, `apps/web/src/shell/keymap.ts`, `docs/design/elements.md`.
- Phone: `apps/mobile/**`, `apps/web/src/phone/**`, `apps/web/src/mobile/**` belong to nobody in this run.
- No new board views, no new colours or fonts, no `@keyframes`; any UI you must touch comes from `@based/ui/astryx`
  and `docs/design/elements.md`.
- No access to his real Notion, mailbox, subscriptions or devices unless you are actually running on his Mac and he
  is present. Name every step that can only be proven there.
- Merge to `main` after green `ts-fast` (he allowed this). Do not touch the `deploy` branch (website).

## 5. Report (German), `docs/reviews/2026-12-18-notion-exit.md`

Start with one sentence: does the automation run on its own now, yes or no, and which parts still need him. Then a table
A1–A5 and B1–B3: state (geprüft läuft / gebaut, nur lokal geprüft / offen), proof (test files, PR), steps before → after, and
"nur an deinem Mac/Server prüfbar". Then **"So steigst du um"**, numbered, for him to do on his Mac:

1. Server and Mac app update (`scripts/update.sh status`, then `server`, then `mac`, with the expected outputs).
2. Subscription check on the server (`GET /agents/v1/providers` → `ready:true`; login commands if not).
3. Notion export (HTML, with subpages) and API token with access to the workspace; where to click in Based.
4. Read the import report; what to check by hand (three databases he names, relations, one rollup, one formula).
5. One week in parallel with "Update from Notion" daily; how conflicts look.
6. Switch day: last delta, Notion read-only, export from Based as a safety copy.
7. Capture and agents: shortcut, first voice idea, where it lands, how to change the filing rule.

Then "Nicht geschafft" honestly, and close PR 250 and 256 as stale with a link to this report.
