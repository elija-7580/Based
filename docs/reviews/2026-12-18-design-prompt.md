> **Archived assignment.** This records a past review. Its deadlines, file ownership and merge instructions have expired. Follow [AGENTS.md](../../AGENTS.md) for current work.

# Task B of 2: Redesign Based for productivity. Mac app and web only

You are working on **Based** (`github.com/elija-7580/Based`, branch `main`, at or after `5b60cbfa`). The owner,
Elijá, wants the app to **work like a productivity tool, with a beautiful but calm design**. This run reshapes the
screens of the Mac app and the web app for working speed. The iPhone is finished later by someone else: do not
touch `apps/mobile/**`, `apps/web/src/phone/**`, `apps/web/src/mobile/**`, `apps/web/e2e/phone*.spec.ts`,
`docs/mobile.md`; keep the phone specs green and keep the narrow phone hooks that exist in your files.

A second session ("Task A", finish the automation, branches `automation/*`) starts at the same moment and owns the
server, the engine, the model resolver, mail, MCP, capture and transcription. You never wait for each other and
never edit the same files (section 4).

Read this whole prompt first. Then read, in this order: `AGENTS.md`, `.claude/CLAUDE.md`,
`.claude/skills/based-design/SKILL.md` (mandatory before any visible change), `docs/design/README.md`,
`docs/design/elements.md`, `docs/design/astryx.md`, `docs/quality/checklist.md`, `docs/keyboard.md`, and the night
reports `docs/reviews/2026-12-17-agents-ready.md` plus, from branch `astra/owner-report`,
`docs/reviews/2026-12-17-owner-ready.md` and `2026-12-17-owner-journeys.md` (their findings are useful; their
"0 of 9" is stale, PR 259 integrated those drafts). Everything addressed to the owner is in **German**.

## 0. Working discipline (binding)

1. **State on disk.** First action: save this prompt unchanged as `docs/reviews/2026-12-18-design-prompt.md` and
   start `docs/reviews/2026-12-18-design-ledger.md` (each journey: state, branch, PR, next step, decisions, failed
   attempts). Update and commit after every step; re-read both after every context compaction.
2. **Branches `design/<journey>` from fresh `main`; fetch and rebase before every PR, Task A merges in parallel.**
   One journey at a time, one open PR at a time. Merge to `main` after green `ts-fast` plus
   `ci/typecheck/run-ts.sh --e2e-area <pattern>` for the touched screens in both browsers.
3. **Red checks: find out whose fault first.** Last night 14 of 14 UI PRs were closed because existing timing
   budgets in the database core failed on the cloud CPU, not because of the change. Before you count a red check
   against your change, run it on the base commit. If it is red there too, write it into
   `docs/reviews/2026-12-18-design-handover.md` for Task A (core belongs to A) and continue; never raise a budget.
4. **Stop rule.** A check your change breaks three times, or ninety minutes without a measurable step: back to the
   last green state, reason into the ledger, mark "offen", next journey.
5. **Your own review does not count.** Before every merge a fresh subagent gets only the diff, the journey checklist
   and the before/after pictures, with "find what is broken, slower or inconsistent; do not confirm".
6. **The report is written after the last merge**, against `main` as it is then.

## 1. What the owner wants (his words, newest first)

- 17.12.: a separate prompt for "die Umgestaltung des Designs für Produktivität"; main focus of the other run is
  finishing the automation.
- 16.12., 00:11: "die app soll wie eine productivity app funktionieren und die ui soll auch darauf ausgelegt sein
  trotz schönem design". **Where beauty and working speed conflict, working speed wins.**
- 16.12., 23:49: "aussehen halt vorsichtig, aber es soll eben für den menschen funktional sein und im background
  für die agents effizient und ohne boards". No repaint, no new identity; function first; **no new boards** for
  agent work.
- 15.12.: the general structure and the operation are the problem, "a bit" the design.
- Earlier: generic, "wrapped" in cards, elements that do not fit together, too little you can do where you are.
  He likes fast, calm, clean. Keyboard with clear, visible assignments everywhere (like Multica, Linear,
  Superhuman). Databases must be beautiful and fast; they are his most used Notion feature.

His standing rule: his examples are symptoms. Find the system behind each (two look-alike components, a missing
building block, a missing rule), fix it once where it lives, and list every place the fix repairs.

## 2. The yardstick, measured per screen

For every screen you touch, measure before and after and write both into the ledger and the report:

1. **Steps to the goal** (keys and clicks, counted from a stated start).
2. **Today's work in front** on opening (what is visible without scrolling at 1280 × 820 and 900 × 600).
3. **Relevant content visible at once** (rows on screen, chrome height in px).
4. **Keyboard reach**: every action reachable by key, the key shown where the action is.
5. **Immediate response**: every action shows its effect within one frame or shows progress; no lost input.
6. **One look**: the same row, header, toolbar, empty state, detail view and dialog everywhere.

Reference products by job: Linear (lists, keyboard, detail panel, return position), Notion (databases, row page with
properties under the title, slash, page header), Superhuman (contextual keys, inbox triage), Things (quick entry),
Raycast (command menu). Name the reference for every change.

## 3. Journeys, in order of importance

Each journey counts when it is on `main`, the polish checklist is done for its screens (1280 × 820, 900 × 600,
1728 × 1000, light and dark, all states, screenshots into `docs/design/screens/archive/2026-12-18/`), every fixed violation
has a test, and the step counts are written down. **Fewer journeys that are completely right beat more that mostly
are.**

### D1 · The system pieces first
Before any screen: decide and document in `docs/design/README.md` and `docs/design/elements.md` the shared pieces
and build them in `@based/ui/astryx`: page header (title, path, one primary action, key hints), toolbar, list row
(dense, one line, state, owner, meta, hover actions with keys), table row and cell, detail panel (side peek and full
page, same fields), empty state with one action, dialog footer, key hint (keycap) and the key bar. Remove the
look-alikes they replace and list them. Tokens only; colours and fonts stay unless a named usability problem needs a
change; density setting (Comfortable/Compact) must work.

### D2 · Databases at Notion speed (his most used feature)
- Table: sticky header and first column, row height from density, inline editing without a mode switch, Enter at
  the end makes the next row (already on main, keep it), multi-select of cells and rows by key, fill down, add
  column by key. Board, calendar, list, gallery, timeline use the same row/card piece and the same toolbar.
- Toolbar: view switcher, filter, sort, group, search, "New" in one line, each with a key; filter and sort chips
  editable in place; saved views.
- Row page and side peek: properties directly under the title, same fields and editing as the cell; relation and
  rollup readable; back returns to the same scroll position and selection.
- Count: from a fresh database to 20 typed rows with a select, a date and a relation column, filtered and grouped,
  in keys and clicks; compare with Notion's documented steps. 10 000 rows stay within the existing perf budgets.

### D3 · Opening the app: today's work in front
Home as one dense list: due tasks, mail that needs him, agent results and approvals, ideas waiting, with Enter to
open, keys to approve (A) and decline (D), done, snooze. No cards for lists. Agent work appears as rows with state
and result; Task A delivers failure reasons, retry and "confirm close" data through its handover file: place them.

### D4 · Navigation and command menu
Sidebar and rail: the seven areas, pinned items, the page tree; collapse by key; window width 900 keeps names.
⌘K finds pages, rows (by property too), people, mails, files and actions, opens the full object, and shows each
result's key. "Go to" keys (G + letter) shown in the menu. Settings stay out of the way: one entry, one page.

### D5 · Pages and editor chrome
Page header, breadcrumbs, mentions and backlinks, comments and the slash menu use the D1 pieces. Do not rewrite block
content because of "No <div>". Focus never jumps on load; the first key goes into the title or body.

### D6 · Areas: Inbox/Mail, Tasks, Agents, Calendar, People, Drive
Walk each area with the D1 pieces and the yardstick. Mail triage like Superhuman (one key per action, next mail
opens). Tasks as rows with inline state and owner (agent or person). Agents as rows with last run, model and result
(no new board). Only fix what the yardstick shows; record the rest as backlog entries "Feinschliff · …".

## 4. Your files, and the files you must not touch

**Yours:** `apps/web/src/**` and `apps/web/e2e/**` except the files below, `packages/ui/**`, `packages/editor/**`,
`packages/database-ui/**`, `packages/design-tokens/**`, `apps/desktop/src/**`, `docs/design/**`, `docs/keyboard.md`,
`docs/quality/**`.

**Task A owns, do not edit:** `apps/server/**`, `apps/cli/**`, `packages/brain/**`, `packages/core/**`,
`packages/sync/**`, `deploy/**`, `scripts/**`, `apps/desktop/src-tauri/**`, and in the web app `apps/web/src/ai/**`,
`chat/aiConfig.ts`, `chat/controller.ts`, `chat/serverRuntime.ts`, `connections/serverAgents.ts`,
`tasks/runtime.ts`, `apps/web/src/worker/**`, `apps/web/src/brain/**`, `apps/web/src/capture/**`,
`components/NotionHybrid.tsx`. If a journey needs a change there (a field, a command, a perf fix in the database
core), write the exact file and need into `docs/reviews/2026-12-18-design-handover.md`, show what exists today and
continue. Read `docs/reviews/2026-12-18-automation-handover.md` after every fetch and place what Task A asks for.

**Shared, append only at the end:** `docs/data-format.md`, `apps/web/src/shell/keymap.ts`,
`docs/design/elements.md`. **Phone files:** nobody's in this run.

## 5. Instruments

Fetch these and use them as checklists before and after every journey. Where one contradicts this prompt,
`AGENTS.md` or the Based design rules, Based wins. If a skill is not found under the given name, use the closest one
in that repository and say so in the report.

- `web-design-guidelines` and `composition-patterns` from `github.com/vercel-labs/agent-skills` (operation and
  keyboard rules; one building block instead of look-alikes).
- `bencium-controlled-ux-designer` from `github.com/bencium/bencium-marketplace` (systematic UX). Ignore its
  instruction to ask before building.
- `accessibility-inspect` and `accessibility-scan` from `github.com/AccessLint/skills` (focus order, keyboard,
  contrast WCAG AA) as the final control of every journey.
- The repo skill `.claude/skills/based-design/SKILL.md` and its self-check, every time.

Walk every journey in the production web build with a headless browser, real key presses, Chromium and WebKit (the
Mac app is WebKit), and look at every screenshot yourself. What only the real Mac app can show (native menu, window
chrome, global shortcut, trackpad) is built testable and listed in the report.

## 6. Boundaries

- Element system v11: standard size `md` (32 px), `sm` only in `packages/database-ui`, clickable ≥ 14 px, one focus
  ring at a time, only the four existing transitions, no new `@keyframes`. UI from `@based/ui/astryx`; views do not
  import `@astryxdesign/core` directly; no `astryx theme add`, no Google Fonts, no raw hex or px.
- No new board or kanban views for agents, runs or squads; existing boards stay, unextended.
- Licence: SPDX header on new files, keep all copyright comments, foreign code only with compatible licence.
- Do not touch `packages/sync/test/fixtures/beta/` or the `deploy` branch (website).
- Screenshot references change deliberately per PR, never wholesale.

## 7. Report (German), `docs/reviews/2026-12-18-design.md`

Start with one sentence: how much faster his three daily jobs (databases, capturing ideas, agents) are now, in
steps. Then a table D1–D6: state (geprüft läuft / gebaut, nur lokal geprüft / offen), PR, steps before → after,
before/after picture (one click opens the pair), "nur in der Mac-App prüfbar". Then the system pieces with the
look-alikes they replaced, "Entscheidungen, die du umkehren kannst" (one bold word each), and "Nicht geschafft"
honestly. Add the line "Checkliste: geprüft …, behoben …, offen …".
