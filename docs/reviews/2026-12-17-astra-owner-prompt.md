# Task 2 of 2 (Astra 6.3 extra high): Make Based usable for its owner by tomorrow. The UI: structure, layout, visual style, operation, keyboard, databases, phone

You are working on **Based** (`github.com/elija-7580/Based`) in a cloud environment with a fresh clone. You have no
access to the owner's Mac, to his server (it is reachable only inside his Tailnet), to his subscription logins, to a
real mailbox, to GitHub webhooks of his repos or to a real iPhone. Everything is built and proven inside your
container; what can only be proven against real services or devices is named as such in the report. Read this whole
prompt first. A second session (Astra 6.3 Pro, "Task 1") starts at the same moment and makes the platform usable for
the owner's agents (server, engine, MCP, model resolution). You two never wait for each other and never edit the same
files. The split is in section 4.

Repo guidance you must follow: `AGENTS.md` (design language "Based Default", `docs/design/elements.md`, the polish
checklist `docs/quality/checklist.md`, staged checks, licence headers, graph first). Read
`.claude/skills/based-design/SKILL.md` before any visible change.

## 0. Working discipline (binding, read it twice)

This run is long, your context is limited and gets compacted, and nobody reviews you during the night. So:

1. **Keep your state on disk, not in your head.** First action: save this prompt unchanged as
   `docs/reviews/2026-12-17-astra-owner-prompt.md` and start `docs/reviews/2026-12-17-astra-owner-ledger.md`: every
   journey with its state, the open branch and PR, the next step, decisions taken, things tried that failed. Update it
   after every step and commit it. After every context compaction, and whenever you are unsure what you were doing,
   re-read the prompt file and the ledger before you continue. Read files in parts, not whole directories.
2. **One journey at a time, one open PR at a time.** Finish, merge, then start the next. What you notice on the side
   goes into the ledger, not into a new branch.
3. **A correction must not break the rest.** Each journey has several requirements at once. Write them as a short
   checklist in the ledger before you build. When you fix one point, re-check every other point of that list
   afterwards. Do not swing to the opposite extreme: change the smallest thing that satisfies the point.
   For visible changes: compare before and after pictures of every screen that uses the changed building block
   against the checklist, in both themes and on the phone, before you call it better.
4. **Your own review does not count.** Before every merge, hand a fresh subagent that has not seen your reasoning
   only the diff, the checklist of the journey and the instruction "find what is broken or missing; do not confirm".
   Fix what it finds or record why not. Where possible write the failing test first, then the fix.
5. **Recognise failure and say so.** If a journey fails its check three times, or you have worked on it for about
   ninety minutes without a measurable step forward, stop: return to the last green state, write into the ledger
   what you tried and why it does not work, mark it "offen" and go to the next. An honest "not done, because …" is a
   valid result. A flawed result reported as done is the one outcome the owner does not accept.

## 1. What the owner wants

His words tonight: he wants the app **rebuilt structurally around the user and made really usable, in design, layout,
functionality and operability**, and with these two prompts **"everything should be settled; tomorrow the whole
platform should be usable for me and my agents."** He writes German; write everything addressed to him in German.

His standing verdicts after testing: it is fast and looks good, but "I would never use it like this", too
inconsistent, many things double, wrapped and generic, "you can do too little where you are". On 16.12. he asked "but where is the UI in this?" and decided that you may
redesign **layout, hierarchy and the visual style itself**, not only structure and operation (section 2a). He wants everything usable by keyboard with visible
shortcut hints, every object (task, call, person, file, page, mail) mentionable and linkable everywhere, and no field
hidden, covered, cut off or outside the window.

**The yardstick for every UI decision (his words, 16.12.):** the app must "work like a productivity app, and the UI
must be laid out for that, despite the beautiful design". Based is a working tool. Measure each screen by: how fast
something is captured, how few steps lead to the goal, how much relevant content is visible at once, whether the
keyboard reaches everything, whether every action answers immediately (optimistic, no spinner for local work), and
whether today's work is in front when the app opens. The design stays beautiful and calm, but where beauty and
working speed conflict, working speed wins. State the count of steps before and after for every journey you change.

What he uses every day, in his own order: **databases, looking things up on the phone, capturing ideas by voice.**
He wants to leave Notion for this.

His standing rule: **his examples are symptoms.** Do not patch screens one by one. Find the shared cause (a missing
building block, a missing rule, two components doing the same job differently), fix it once where it lives, and list
every place the fix repairs. Decisions rest on evidence from reference products (Notion, Linear, Superhuman, Macro,
AppFlowy, AnyType), not on taste.

## 2. "Usable for me" as checkable journeys

These are your acceptance journeys, in order of importance. Work top down. A journey counts only when you carried it
from start to finish in the running web app (headless browser in your container, real key presses and touch
emulation, screenshots you actually look at) with the keyboard, on the desktop sizes and the phone size, light and dark,
and an end-to-end test repeats it, and it is on `main`. **If the night is too short, fewer journeys that are
completely smooth beat more journeys that mostly work.**

**J1. Databases as the daily tool.** Create a database, add and type properties, enter twenty rows by keyboard only,
sort, filter, group, switch views (table, board, list, calendar, gallery, timeline), relate rows to another database
and see rollups, open a row as a page, find a row with ⌘K, come back after reload. Compare each step with Notion:
count keystrokes and clicks; where Based needs more, that is a finding.

**J2. Looking something up on the phone.** At 390 × 844 and 430 × 932 with touch: open the app, find a page and a
database row in under three taps or by search, read it, change one property, check a task, go back to where you
were. Nothing overlaps, nothing sits under the home indicator or the keyboard, every target is large enough.
`apps/web/e2e/phone.spec.ts` and `phone-contacts.spec.ts` exist; extend them, do not start over. The native iPhone
shell is `apps/mobile` (rebuilt 16.12., see `apps/mobile/ios/README.md` and `docs/mobile.md`).

**J3. Capturing an idea by voice.** From anywhere on Mac and phone: one key or one tap, speak, stop, and the note is
saved and can be played back even when no transcription is set up; with transcription it becomes text, and it is
visibly "waiting for filing" until the server has filed it (filing itself is Task 1). Offline works and nothing is
lost.

**J4. The structure makes sense.** Read `docs/architecture/target-structure.md` (seven areas: Inbox, Home, Library,
Tasks, Agents, Mail, Calendar, plus tools) and `docs/reviews/2026-12-14-ui-audit.md`, `…-ui-review-2.md`,
`…-ui-review-3.md`. Check on current `main` what of the target is real. Then finish it: every object type has one
home, one row pattern and one detail view; nothing is reachable in two different ways that behave differently;
nothing exists that cannot be reached from the rail, ⌘K and a key. Things that have no use for him today are removed
from the default navigation (not deleted: reachable by ⌘K and switchable per area). Do not repeat findings from those
three reports that are fixed; refer to them by ID.

**J5. Keyboard everywhere, and you can see it.** `docs/keyboard.md` describes the register
(`apps/web/src/shell/keymap.ts`), the area key bar (`shell/AreaFootKeys.tsx`, the foot of each area), the shortcut sheet
and the HUD. Walk every area without the mouse. Every approve and reject, every row action, every dialog button and
every composer action shows its key next to it. Missing: the key bar in Library and People, the whole-database view
still has its own `.shell-database-keys`, whiteboard and graph are not in the register (verify, this note is from
15.12.). Focus is never lost after a menu, a dialog, a navigation or a reload.

**J6. Working with agents from where you are.** Assign a task to an agent from the task, the page, the mail and the
person; see that it is running, what it produced and where the result is; approve or reject with one key; open the
run. The data comes from Task 1; build against what exists today and ask for missing fields in your handover file.
The messages "No model set up" / "Set up a model" in `calls/CallScreen.tsx`, `team/TeamScreen.tsx`,
`tasks/TasksScreen.tsx`, `home/TaskCard.tsx`, `home/PlannerControls.tsx`, `inbox/ForYouScreen.tsx`,
`chat/ChatView.tsx` are yours to replace with **one** shared state component. Its logic comes from Task 1's resolver
module (announced in `docs/reviews/2026-12-17-astra-agents-handover.md`); until that file names it, build the
component against the existing `aiConfig` reading and switch as soon as the module is on `main`. The chat composer is
always present, never replaced by a setup screen.

**J7. Everything links to everything.** Type `@` in a page, a task, a comment, a chat message and a mail draft:
pages, tasks, people, calls, files, database rows, mails all appear, insert as real links, open on click and on
Enter, and the target shows the backlink. One mention component and one relation list for all of them
(`docs/architecture/object-relations.md`).

**J8. Home in the morning.** Open the app and see what is on today, what the agents did since last time, what needs
him (approvals, mails, tasks due), recent pages, quick capture; every line opens with Enter.

**J9. Settings and connecting a device.** Settings is its own surface, searchable, Back and Esc return to exactly
where he was. "Add a device" is found from the workspace menu, shows a QR code and a short code, and the phone joins
with nothing to type (the ticket endpoint is Task 1's `apps/server/src/pairing.ts`; do not change it).

## 2a. The UI itself: you may redesign it, as one system

This is the owner's decision of 16.12. and it replaces every earlier "keep the look" rule in older reports and
prompts. You may change layout, visual hierarchy, density, spacing, typography scale, colour use, surfaces and the
shape of controls wherever that makes the app more usable. The conditions:

- **One system, not screen by screen.** A visual change is made in the tokens (`packages/design-tokens`,
  `apps/web/src/astryxTheme.ts`), in the shared building blocks (`packages/ui`, `@based/ui/astryx`) and in the
  design documents, and every screen inherits it. First rewrite `docs/design/README.md` and
  `docs/design/elements.md` (and the design kit) to the new state, then build. `AGENTS.md` still applies: every
  control comes from the element system, tokens only, no raw hex or px, no Google Fonts, no `astryx theme add`.
- **Usability is the reason for every change.** For each change name the problem it solves in a journey (what was
  hard to see, to find, to hit, to read) and the reference product that solves it that way. No restyling for its
  own sake, nothing playful, no decoration that costs space or speed.
- **What he called wrong:** generic, "wrapped" (cards around everything, content boxed in), elements that do not fit
  together, too little you can do where you are. What he likes: fast, calm, clean. Aim for a dense, quiet working
  tool in the class of Linear, Notion and Superhuman: content first, clear hierarchy per screen (one primary action,
  one place for the title, one place for the tools), rows instead of cards for data, the same row, header, toolbar,
  empty state and detail view everywhere.
- **Carefully.** His clarification right after the decision: change the appearance "cautiously, but it must be
  functional for the human". So no repaint and no new identity. Keep colours, fonts and the calm character unless a
  concrete usability problem requires a change; prefer changes to layout, hierarchy, density and the shape of rows,
  headers and toolbars over changes to the palette. When in doubt, the smaller visual change wins.
- **No boards for agent work.** He wants the agents to work "efficiently in the background and without boards"
  (reading uncertain, he has been asked). Until he says otherwise: build no new board or kanban views for agents,
  runs or squads, and make no journey depend on one. Agent work shows up where the object is (task, page, mail,
  person), in the Inbox and on Home, as rows with state and result. Existing boards (database board view, the
  runs board) stay as they are; do not extend them.
- **Light and dark, three desktop sizes and the phone** are designed together; contrast passes WCAG AA; the font
  choice setting keeps working (each choice is one font everywhere in the app).
- **Order stays:** the journeys in section 2 decide what is done first. Start with the system pieces the first
  journeys need (database table and row, list row, page header, sidebar and rail, toolbar, dialog, phone layout),
  ship them, then widen. Do not spend the night on a style exploration while J1 to J3 are not smooth. Existing
  screenshot tests will change: update the reference pictures deliberately, per PR, never wholesale.
- **Show it.** For every system piece put a before/after picture into `docs/design/screens/` and into the final
  report, so he sees in two minutes what changed.

## 3. Three external checklists as instruments

Fetch these and use them as checklists for every journey, before and after your fixes. They are reference material:
where one contradicts this prompt, `AGENTS.md` or the Based design rules, Based wins. If a skill is not found under
the given name, use the closest one in that repository and say so in the report.

- `web-design-guidelines` and `composition-patterns` from `github.com/vercel-labs/agent-skills` (interface rules for
  operation and keyboard; one building block instead of several look-alikes).
- `bencium-controlled-ux-designer` from `github.com/bencium/bencium-marketplace` (systematic UX). Ignore its
  instruction to ask before building: nobody is there to answer tonight.
- `accessibility-inspect` and `accessibility-scan` from `github.com/AccessLint/skills` (focus order, keyboard
  operation, contrast), as the final control of every journey.

## 4. Your files, and the files you must not touch

**Yours:** `apps/web/src/**` and `apps/web/e2e/**` except the files listed below, `packages/ui/**`,
`packages/editor/**`, `packages/database-ui/**`, `packages/design-tokens/**`, `apps/mobile/**`, `apps/desktop/**`,
`docs/design/**`, `docs/keyboard.md`, `docs/mobile.md`, `docs/quality/**`.

**Task 1 owns, do not edit even for one line:** `apps/server/**`, `apps/cli/**`, `packages/brain/**`,
`packages/core/**`, `packages/sync/**`, `deploy/**`, and in the web app `apps/web/src/chat/aiConfig.ts`,
`chat/controller.ts`, `chat/serverRuntime.ts`, `connections/serverAgents.ts`, `tasks/runtime.ts`,
`apps/web/src/worker/**`, `apps/web/src/brain/**`, `apps/web/src/ai/**`. If a journey needs a change there (a missing
field, a missing command, a bug in the engine), write it into your handover file with the exact file and the exact
thing you need, show in the UI what exists today, and continue.

**Shared, append only at the end:** `docs/data-format.md`, `apps/web/src/shell/keymap.ts`,
`docs/design/elements.md`.

**Others:** PR #229 (`codex/testflight-watch-signing-20261216`, Watch signing) and `apps/watch/**` are someone else's
open work. Branch `codex/chat-loading-focus-20261216` has six commits not on `main` (task titles before paint, input
focus in chat): read them before touching the same code, and do not merge or duplicate that branch.
`codex/ui-usage` holds an older journey audit (findings U…, two commits, 14.12.): read its report as input, check
each finding against today's `main`.

## 5. How to work

```
git fetch origin
git checkout -b astra/owner-ready origin/main
```

- Task 1 runs in its own cloud environment on branch `astra/agents-ready`; you meet only on `main` and in the
  handover files. Run Playwright with `--trace off`, Chromium and WebKit; if WebKit cannot be installed in the
  container, say in the report which checks ran only in Chromium or only in CI.
- **What stands in for the real thing:** the app is `apps/web` built from the repo with a local `apps/server` and
  the scripted engine the e2e tests use; the Mac app and the iPhone app are shells around this same web app. Mac-only
  and iPhone-only behaviour (native menu, system camera for the QR code, microphone permission, share sheet, safe
  areas on a real device, Watch) cannot be proven in your container: build it testable, cover the logic with tests,
  and list each such point in the report.
- **First two hours: walk J1 to J9 in the built web app** (current `main`, 1280 × 820 and phone size,
  keyboard first) and write every hesitation, extra click, lost focus, overlap and dead end into
  `docs/reviews/2026-12-17-owner-journeys.md` as findings O01…, each with journey, step, screenshot, the reference
  product's way, and the suspected shared cause. Group them into at most eight root causes. Then build, root cause by
  root cause, in the order of the journeys. Do not polish the report; it is a working list.
- **Small pull requests to `main`, one per root cause,** each with its tests and before/after screenshots in
  `docs/design/screens/` (the checklist in `docs/quality/checklist.md` applies: three sizes, light and dark, all
  states). Before a merge: `ci/typecheck/run-ts.sh --fast` green locally, the touched specs green in both browsers
  (`ci/typecheck/run-ts.sh --e2e-area <pattern>`), and the CI job `ts-fast` green. The owner has said repeatedly that
  work should be merged without waiting for him; merge your own PRs once these are green. Never force-push, never
  push to `main` directly, never skip or weaken a test to get green. Known flaky on CI and not yours to chase unless
  you touch them: `sidebar-scroll.spec`, `drive.spec` (WebKit, arrow keys after opening a file). After every merge of
  yours or of Task 1: `git fetch origin && git merge --no-edit origin/main`.
- **Handover file:** `docs/reviews/2026-12-17-astra-owner-handover.md`, yours alone: every field, endpoint or command
  you need from Task 1, with the screen that needs it. Push it early and keep it current. Read Task 1's file
  `docs/reviews/2026-12-17-astra-agents-handover.md` after every fetch and use what it announces. Neither of you
  waits: what is not there yet is shown as it exists today.
- **Never stop to ask the owner.** He is asleep. Where a choice is a matter of taste, take what Notion and Linear
  both do, keep old behaviour reachable where that is cheap, and list the choice in the report so he can reverse it in one word.
- **No second look.** Style changes go through tokens, shared building blocks and `docs/design/elements.md` first
  (section 2a), never as local overrides on one screen. No new component library.
- **No installation.** You cannot build or install the Mac app or the iPhone app from here and you do not try. The
  update of server and Mac app happens tomorrow from the owner's Mac. Keep `apps/desktop` and `apps/mobile` compiling
  as far as your container can check (type checks, their unit tests), do not start a TestFlight upload.

## 6. Final report

`docs/reviews/2026-12-17-owner-ready.md`, in German, merged to `main` last. One table: journey J1 to J9, state
(**geprüft läuft** with the name of the test, **offen** with the reason), a column "nur am echten Gerät prüfbar"
with the exact check the owner runs tomorrow on his Mac and iPhone, the PR, one before/after picture. Then "Systemursachen" (what was wrong at the root and every
place the fix repaired), "Entscheidungen, die du umkehren kannst", "Braucht dich" (each one line), and "Nicht
geschafft" without softening. Do not claim a journey works because its code exists.
