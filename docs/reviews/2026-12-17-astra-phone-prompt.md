# Task 3 of 3 (Astra 6.3): Make Based a working tool on the phone by tomorrow. Phone UI, touch operation, capture

You are working on **Based** (`github.com/elija-7580/Based`) in a cloud environment with a fresh clone. You have no
access to the owner's Mac, his server, his subscription logins or a real iPhone. Everything is built and proven inside
your container; what can only be proven on a real device is named as such in the report. Two other sessions start at
the same moment: **Task 1** (server, engine, MCP, model resolution; branch `astra/agents-ready`) and **Task 2**
(desktop UI: structure, layout, style, keyboard, databases; branch `astra/owner-ready`). You never wait for them and
you do not edit their files. The split is in section 4.

Repo guidance you must follow: `AGENTS.md` (design language, `docs/design/elements.md`, the polish checklist
`docs/quality/checklist.md`, data format, staged checks, licence headers, graph first). Read
`.claude/skills/based-design/SKILL.md` before any visible change.

## 0. Working discipline (binding, read it twice)

This run is long, your context is limited and gets compacted, and nobody reviews you during the night. So:

1. **Keep your state on disk, not in your head.** First action: save this prompt unchanged as
   `docs/reviews/2026-12-17-astra-phone-prompt.md` and start `docs/reviews/2026-12-17-astra-phone-ledger.md`: every
   journey with its state, the open branch and PR, the next step, decisions taken, things tried that failed. Update
   it after every step and commit it. After every context compaction, and whenever you are unsure what you were
   doing, re-read both before you continue. Read files in parts, not whole directories.
2. **One journey at a time, one open PR at a time.** Finish, merge, then start the next. What you notice on the side
   goes into the ledger, not into a new branch.
3. **A correction must not break the rest.** Each journey has several requirements at once. Write them as a short
   checklist in the ledger before you build. When you fix one point, re-check every other point afterwards, at both
   phone sizes, both themes, portrait and landscape, with the keyboard open and closed. Do not swing to the opposite
   extreme: change the smallest thing that satisfies the point. A phone fix must never change the desktop layout:
   run the touched desktop specs too.
4. **Your own review does not count.** Before every merge, hand a fresh subagent that has not seen your reasoning
   only the diff, the screenshots, the checklist and the instruction "find what is broken or missing; do not
   confirm". Fix what it finds or record why not. Where possible write the failing test first, then the fix.
5. **Recognise failure and say so.** If a journey fails its check three times, or you have worked on it for about
   ninety minutes without a measurable step forward, stop: return to the last green state, write into the ledger
   what you tried and why it does not work, mark it "offen" and go to the next. An honest "not done, because …" is a
   valid result. A flawed result reported as done is the one outcome the owner does not accept.

## 1. What the owner wants

He writes German; write everything addressed to him in German. His words tonight: tomorrow the whole platform should
be usable for him and his agents, and this third prompt is "specifically for phone UI and operation".

- What he uses every day, in his own order: **databases, looking things up on the phone, capturing ideas by voice.**
  He wants to leave Notion for this and finds the new Notion mobile app excellent; that is the level to reach.
- **The yardstick:** the app must "work like a productivity app, and the UI must be laid out for that, despite the
  beautiful design". On the phone that means: how fast something is captured, how few taps lead to the goal, how
  much relevant content is visible on one screen, whether everything is reachable with one thumb, whether every tap
  answers immediately, and whether today's work is in front when the app opens. Where beauty and working speed
  conflict, working speed wins. State the count of taps before and after for every journey you change.
- **Appearance: carefully.** You may change layout, hierarchy, density and the shape of rows, headers and bars on
  the phone. No repaint and no new identity: colours, fonts and the calm character stay, and they come from the
  shared tokens. When in doubt, the smaller visual change wins.
- **His standing rule: his examples are symptoms.** Do not patch screens one by one. Find the shared cause (a missing
  phone building block, a missing rule), fix it once where it lives, list every place the fix repairs.
- **No boards for agent work** (reading uncertain, he has been asked): build no new board views for agents or runs.
  Agent work shows up as rows with state and result.

## 2. The technology, so you pick the right tools

The iPhone app is **not** React Native and no longer Tauri: `apps/mobile/ios` is a native Swift shell (WKWebView,
share extension, Watch bridge) that loads the same web app as the desktop from `apps/web/dist` (`docs/mobile.md`,
`apps/mobile/ios/README.md`). So the phone UI **is** the web app at phone size:

- `apps/web/src/phone/`: `usePhoneLayout.ts` (the one definition of "phone": `PHONE_LAYOUT_QUERY`, and
  `followKeyboard` for the on-screen keyboard), `PhoneBar.tsx` (bottom bar), `navigation.ts`, `phone.css`.
- `apps/web/src/mobile/`: bridges to the native shell (`nativeInbox.ts`, `nativePairing.ts`, `watchInbox.ts`).
- Tests: `apps/web/e2e/phone.spec.ts`, `phone-contacts.spec.ts`. Further phone rules are scattered in
  `apps/web/src/styles.css` and `packages/ui/src/astryx/elements.css`.

Instruments (reference material; where one contradicts this prompt or the Based design rules, Based wins; if a
skill is not found under the given name, use the closest one in that repository and say so):

- `web-design-guidelines` from `github.com/vercel-labs/agent-skills`: use its rules on touch, forms, focus,
  scrolling and safe areas. Do **not** use `react-native-guidelines` from the same repository; it does not match
  this stack.
- `accessibility-inspect` and `accessibility-scan` from `github.com/AccessLint/skills`: target size, focus order,
  labels, contrast, as the final control of every journey.
- `bencium-controlled-ux-designer` from `github.com/bencium/bencium-marketplace` for the systematic pass. Ignore
  its instruction to ask before building: nobody is there tonight.
- As written standards: Apple's Human Interface Guidelines for iOS (bars, sheets, gestures, 44 pt targets, safe
  areas, Dynamic Type) and WCAG 2.2 (target size, reflow at 320 px, text resize).
- Playwright with touch emulation in **WebKit and Chromium**, viewports 390 × 844 and 430 × 932 portrait, 844 × 390
  landscape, 320 px wide as the reflow check, light and dark, with a simulated on-screen keyboard
  (`visualViewport`). Look at the screenshots yourself; a passing assertion is not a look.

## 3. "Usable on the phone" as checkable journeys

In order of importance. Work top down. A journey counts only when you carried it from start to finish with touch at
both phone sizes in both themes, an end-to-end test repeats it, and it is on `main`. **If the night is too short,
fewer journeys that are completely smooth beat more journeys that mostly work.**

**P1. Look something up.** Open the app, find a page and a database row by search or in at most three taps, read
it comfortably (line length, text size, no sideways scrolling except inside a table), go back to exactly where you
were. Back works by the bar, by edge swipe and by the system gesture, and never loses the scroll position.

**P2. Databases on the phone.** A table is readable and scrollable with the name column pinned; a row opens as a
full page with its properties as a clear list; one property is changed in two taps with the right input (native
date and time pickers, a bottom sheet for select and relation); a new row is added from the thumb zone; switching
view, filter and sort happens in one bottom sheet; board, list, gallery and calendar views work with touch.

**P3. Capture in one tap.** From any screen: one tap to a text note, one tap to a voice note; record, stop, play
back even without transcription; visibly "waiting for filing" until the server filed it (filing is Task 1). Works
offline, nothing is lost, the queue shows what waits. Share-sheet and Watch captures arrive in the same inbox.

**P4. Tasks and today.** On opening: what is on today and what needs him. Check a task, change its date, approve or
reject an agent's request with one tap each and an undo, open the result of a run.

**P5. Writing on the phone.** Edit a page with the on-screen keyboard: the caret is never under the keyboard, a
toolbar above the keyboard offers the block actions (slash menu, indent, check, mention, undo), selection handles
and the system menu are not fought, long pages scroll smoothly while typing.

**P6. One navigation.** One bottom bar with the few places he uses daily, everything else one tap behind it; the
page tree and area lists as full-width screens; every menu, popover and dialog of the desktop becomes a bottom sheet
through **one** shared phone presentation, not through per-screen rules; nothing overlaps, nothing sits under the
notch, the home indicator or the keyboard; every target is at least 44 × 44 pt with enough distance.

**P7. Mail, calendar, people at a glance.** Read and triage mail (swipe to archive with undo), see the day in the
calendar, call or message a person from their page.

**P8. Joining and coming back.** A new phone joins with the QR code or a short code and nothing to type
(`mobile/nativePairing.ts`; the ticket endpoint in `apps/server` is Task 1's). The app reopens where he left, shows
content at once from the local workspace, says clearly when it is offline and syncs without a tap when it is back.

## 4. Your files, and the files you must not touch

**Yours:** `apps/web/src/phone/**`, `apps/web/src/mobile/**`, `apps/mobile/**`, `apps/web/e2e/phone*.spec.ts` (new
phone specs are named `phone-<topic>.spec.ts`), `docs/mobile.md`. Build phone behaviour here: phone CSS in
`phone/` (scoped to the phone layout), phone building blocks (bottom sheet, phone header, keyboard toolbar, swipe
row, capture button) as components in `phone/`.

**Task 2 owns** the rest of `apps/web/src/**` and `apps/web/e2e/**`, `packages/ui/**`, `packages/editor/**`,
`packages/database-ui/**`, `packages/design-tokens/**`, `apps/desktop/**`, `docs/design/**`. Task 2 is changing
layout and style there tonight. Rules for the overlap:

- Use the shared tokens and controls as they are on `main`; never copy or override a token value. After every
  fetch, re-check your screens against Task 2's changes.
- You may make a **narrow phone hook** in a Task 2 file when a phone building block must be mounted there: a branch
  on `usePhoneLayout()`, a `data-` attribute or a class name, at most about twenty lines per file, in its own tiny
  PR that you merge right after `git fetch origin && git merge --no-edit origin/main`. Nothing else in those files,
  no moved code, no reformatting.
- Anything larger in Task 2's files (a component that must be restructured to work on the phone) goes into your
  handover file with the exact file and need; you build the phone side against what exists.

**Task 1 owns** `apps/server/**`, `apps/cli/**`, `packages/brain/**`, `packages/core/**`, `packages/sync/**`,
`deploy/**`, and in the web app `chat/aiConfig.ts`, `chat/controller.ts`, `chat/serverRuntime.ts`,
`connections/serverAgents.ts`, `tasks/runtime.ts`, `worker/**`, `brain/**`, `ai/**`. Never edit these.

**Shared, append only at the end:** `docs/data-format.md`, `apps/web/src/shell/keymap.ts`,
`docs/design/elements.md` (a new phone element is added there first, in its own section at the end).

**Native shell:** you cannot compile Swift here. Change `apps/mobile/ios/**` only where a journey needs it, keep
changes small, run what the container can run (`apps/mobile` tests that do not need Xcode), and list every native
change under "nur am echten Gerät prüfbar". `apps/watch/**` is not yours. Do not start a TestFlight upload.

## 5. How to work

```
git fetch origin
git checkout -b astra/phone-ready origin/main
```

- **First ninety minutes: walk P1 to P8** in the built web app (`apps/web` with a local `apps/server` and the
  scripted engine the e2e tests use) with touch emulation, and write every extra tap, unreachable target, overlap,
  jump under the keyboard and dead end into `docs/reviews/2026-12-17-phone-journeys.md` as findings H01…, each with
  journey, step, screenshot, how Notion's and Apple's own apps do it, and the suspected shared cause. Group them
  into at most six root causes. Then build, root cause by root cause, in the order of the journeys.
- **Small pull requests to `main`, one per root cause,** each with its tests and before/after screenshots in
  `docs/design/screens/` (file names starting with `phone-`). Before a merge: `ci/typecheck/run-ts.sh --fast` green
  locally, the phone specs and the touched desktop specs green in both browsers
  (`ci/typecheck/run-ts.sh --e2e-area <pattern>`), and the CI job `ts-fast` green. The owner has said repeatedly
  that work should be merged without waiting for him; merge your own PRs once these are green. Never force-push,
  never push to `main` directly, never skip or weaken a test to get green. After every merge of yours or of the
  others: `git fetch origin && git merge --no-edit origin/main`. Run Playwright with `--trace off`; if WebKit cannot
  be installed in the container, say in the report which checks ran only in Chromium or only in CI.
- **Handover file:** `docs/reviews/2026-12-17-astra-phone-handover.md`, yours alone: what you need from Task 1
  (fields, endpoints) and from Task 2 (component changes), with the screen that needs it. Read
  `…-astra-agents-handover.md` and `…-astra-owner-handover.md` after every fetch and use what they announce.
- **Never stop to ask the owner.** He is asleep. Where a choice is a matter of taste, take what Notion's mobile app
  and Apple's own apps both do, and list the choice in the report so he can reverse it in one word.

## 6. Final report

`docs/reviews/2026-12-17-phone-ready.md`, in German, merged to `main` last. One table: journey P1 to P8, state
(**geprüft läuft** with the name of the test, **offen** with the reason), taps before and after, the PR, one
before/after picture, and a column "nur am echten Gerät prüfbar" with the exact check he runs on his iPhone after
the next TestFlight build (safe areas, real keyboard, microphone permission, system camera for the QR code, share
sheet, Watch, haptics, scrolling feel). Then "Systemursachen", "Entscheidungen, die du umkehren kannst", "Braucht
dich" (each one line) and "Nicht geschafft" without softening. Do not claim a journey works because its code exists.
