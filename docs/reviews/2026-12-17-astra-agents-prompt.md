> **Archived assignment.** This records a past review. Its deadlines, file ownership and merge instructions have expired. Follow [AGENTS.md](../../AGENTS.md) for current work.

# Task 1 of 2 (Astra 6.3 Pro): Make Based usable for the owner's agents by tomorrow. Server, engine, MCP, one model answer

You are working on **Based** (`github.com/elija-7580/Based`) in a local checkout on the owner's Mac. Read this whole
prompt first. A second session (Astra 6.3 extra high, "Task 2") starts at the same moment and makes the app usable
for the owner himself (screens, keyboard, databases, phone). You two never wait for each other and never edit the
same files. The split is in section 3.

Repo guidance you must follow: `AGENTS.md` (design rules, data format, staged checks, licence headers, graph first).

## 0. Working discipline (binding, read it twice)

This run is long, your context is limited and gets compacted, and nobody reviews you during the night. So:

1. **Keep your state on disk, not in your head.** First action: save this prompt unchanged as
   `docs/reviews/2026-12-17-astra-agents-prompt.md` and start `docs/reviews/2026-12-17-astra-agents-ledger.md`: every
   flow with its state, the open branch and PR, the next step, decisions taken, things tried that failed. Update it
   after every step and commit it. After every context compaction, and whenever you are unsure what you were doing,
   re-read the prompt file and the ledger before you continue. Read files in parts, not whole directories.
2. **One flow at a time, one open PR at a time.** Finish, merge, then start the next. What you notice on the side
   goes into the ledger, not into a new branch.
3. **A correction must not break the rest.** Each flow has several requirements at once. Write them as a short
   checklist in the ledger before you build. When you fix one point, re-check every other point of that list
   afterwards. Do not swing to the opposite extreme: change the smallest thing that satisfies the point.
4. **Your own review does not count.** Before every merge, hand a fresh subagent that has not seen your reasoning
   only the diff, the checklist of the flow and the instruction "find what is broken or missing; do not confirm".
   Fix what it finds or record why not. Where possible write the failing test first, then the fix.
5. **Recognise failure and say so.** If a flow fails its check three times, or you have worked on it for about
   ninety minutes without a measurable step forward, stop: return to the last green state, write into the ledger
   what you tried and why it does not work, mark it "offen" and go to the next. An honest "not done, because …" is a
   valid result. A flawed result reported as done is the one outcome the owner does not accept.

## 1. What the owner wants

His words tonight: with these two prompts **"everything should be settled; tomorrow the whole platform should be
usable for me and my agents."** He writes German; write everything addressed to him in German.

His standing brief (earlier messages, unchanged): background automation he can rely on matters more than a perfect
chat. A mail arrives and is handled. Tasks and GitHub issues stay in sync and get worked on. A quick idea is worked
out and filed in the right place. AI memory works. MCP is properly integrated. He is signed in with a subscription,
so nothing may ask him to "Set up a model" or for an API key. And he can see what ran, why, with which model, what it
produced and where the result is.

His clarification tonight: for the agents it must be **"efficient in the background and without boards"**
(reading uncertain, he has been asked). Until he says otherwise: no background flow may require a board, a view or
an open app to start, continue or finish; state lives in the run and task records and is reachable through MCP.
Efficient means: no polling where an event exists, no model call where a rule decides, no full-workspace reads per
event (see the measurements in `docs/architecture/automation-reliability.md`), and a budget per routine.

His standing rule: **his examples are symptoms.** Find the system behind each (two sources of truth, a missing
building block, a missing rule), fix it once where it lives, and list every place the fix repairs.

## 2. "Usable for my agents" as checkable flows

These are your acceptance flows, in order of importance. Work top down. A flow counts only when an end-to-end test
against a real local server (fixtures, controllable clock, scripted model) proves it, and it is on `main`.
**If the night is too short, fewer flows that are completely reliable beat more flows that mostly work.**

**G1. One answer to "which model can I use right now".**
Verified on `origin/main` at `99e8b31` (16.12., 22:55 CET), confirm yourself: chat readiness is still local only.
`apps/web/src/chat/controller.ts` `isReady()` is true only if `config.activeModel()` is set on this device. The
server's subscription is adopted once per device (`chat/aiConfig.ts` `adoptServerPlan`, flag
`based.ai.serverPlanAdopted`, also called from `connections/serverAgents.ts`). A new device, a late server answer or
a plan once switched off all end in "No model set up". The same message is repeated in `calls/CallScreen.tsx`,
`team/TeamScreen.tsx`, `tasks/TasksScreen.tsx`, `home/TaskCard.tsx`, `home/PlannerControls.tsx`,
`inbox/ForYouScreen.tsx`, `chat/ChatView.tsx`.
Target: one resolver, owned by the server when one is connected (subscription first, then keys stored on the server,
then local models), exposed as one small client module with one hook. A connected subscription means every AI surface
works with no further step, on every device, including a freshly paired phone. Where nothing is available, the
resolver returns the one step that fixes it. You build the resolver, the server endpoint and the client module, and
you switch the chat controller to it. The seven screens above belong to Task 2: publish the module early (see
section 4, "handover") so Task 2 can replace their messages.

**G2. An agent takes a task and finishes it with the app closed.** Assign a task to an agent or squad, close every
app, the server runs it on the subscription, the result is attached to the task, the run shows model, trigger,
duration, output and the place of the result. Covers server restart in the middle, expired subscription login (named
as such, with the fixing step), rate limit, time limit, manual retry. Exactly once: the same assignment never creates
two runs, two devices never execute the same run.

**G3. Routines fire reliably.** Clock, mail arrival, calendar event, database change, capture. Read
`docs/architecture/automation-reliability.md` first: its section "Für Codex / Server" lists four steps
(`scheduler.ts` should call `agents.fireDueSchedule`, the worker backend, the time zone in the dialog and in
`create_schedule`, the data-format entry) and its "Offene Risiken" lists four open risks (rights via
`create_schedule`, events lost in the quiet period, tombstone versus fixed run id, old routines without zone). Check
each against current `main`, finish what is not done. A missed due run is caught up or reported, never skipped
silently. Failures are loud: Inbox and Home show the failed or stuck run with reason and retry.

**G4. Mail is handled.** A new mail triggers the routine once (idempotency by Message-ID), the agent drafts or files,
anything that leaves the system waits for approval unless he allowed that routine to act alone. Test with the IMAP
fixtures in `apps/server/test/mail-*.test.ts`. Never tested against a real mailbox so far: say so in the report unless
you did it.

**G5. GitHub issues and tasks stay in sync.** `apps/server/src/github.ts` exists since 16.12. and is configured only
by environment (`BASED_GITHUB_PROJECTS`, `BASED_GITHUB_WEBHOOK_SECRET`, `BASED_GITHUB_TOKEN`). Verify both directions
(issue opened, edited, closed, reopened; task done in Based), duplicates, a webhook delivered twice, a missed webhook
caught up by polling, and that an agent can be assigned to a synced issue. If the owner cannot switch it on without
editing an env file on the server, that is a finding: make the status visible through an endpoint Task 2 can show,
and write the exact one-time setup into the report.

**G6. A quick idea is worked out and filed.** `apps/server/src/capture-filing.ts` and `capture-triage.ts` are new
(16.12.). Verify the path from a capture (phone, Watch, share sheet, MCP) to a page in the right place with the
agent's elaboration, offline queueing and replay without duplicates, and what happens when no model is available
(the capture is kept and visibly waiting, never lost).

**G7. MCP is complete and safe.** Every domain command the app has is reachable for an external agent through
`/mcp`, with the same rules: read `docs/mcp.md`, `docs/mcp-capabilities.md`, `docs/agent-parity-matrix.md`,
`docs/architecture/domain-commands.md`, find commands without an MCP tool and tools without tests, close the gaps.
Writes that leave the system or delete go through approval (`effect-ledger.ts`). The inventory test
(`apps/server/test/mcp-inventory.test.ts`) must fail when a command is added without a tool.

**G8. Memory works.** What an agent learned is stored, recalled in the next run, visible and deletable per agent.
Verify with a two-run test; fix what breaks.

**G9. A soak test.** Many events of every trigger through a real local server with restarts in between; assert that
none is lost and none doubled. This is the proof for "I can stop checking on it".

## 3. Your files, and the files you must not touch

**Yours:** `apps/server/**`, `apps/cli/**`, `packages/brain/**`, `packages/core/**`, `packages/sync/**`, `deploy/**`,
`scripts/update.sh`, and in the web app only: `apps/web/src/chat/aiConfig.ts`, `chat/controller.ts`,
`chat/serverRuntime.ts`, `connections/serverAgents.ts`, `tasks/runtime.ts`, `apps/web/src/worker/**`,
`apps/web/src/brain/**`, plus new files under `apps/web/src/ai/` for the resolver client. Docs: `docs/server.md`,
`docs/mcp*.md`, `docs/agent-parity*.md`, `docs/architecture/**`.

**Task 2 owns everything else:** all other files in `apps/web/src/**` and `apps/web/e2e/**`, `packages/ui/**`,
`packages/editor/**`, `packages/database-ui/**`, `packages/design-tokens/**`, `apps/mobile/**`, `apps/desktop/**`,
`apps/watch/**`, `docs/design/**`, `docs/keyboard.md`, `docs/mobile.md`. Do not edit them, even for a one-line fix.
If a flow needs a change there, write it into your handover file (section 4) with the exact file, the exact
field or function you provide, and continue.

**Shared, append only at the end:** `docs/data-format.md`, `apps/web/src/shell/keymap.ts`,
`docs/design/elements.md`. Data format rules in `AGENTS.md` are strict: additive only, never rewrite a workspace,
never touch `packages/sync/test/fixtures/beta/`.

**Others:** PR #229 (`codex/testflight-watch-signing-20261216`) and branch `codex/chat-loading-focus-20261216` are
someone else's open work: do not merge, rebase or duplicate them. `codex/automation-reliability` is 175 commits
behind `main` with six commits of its own (server ownership during outages, pausing runs for one-time approvals):
read those six commits, bring over what `main` does not already have, with tests, and credit the commits.

## 4. How to work

```
git fetch origin
git worktree add ../Based-astra-agents -b astra/agents-ready origin/main
```

- Work in that worktree only, so Task 2 can run in its own on the same Mac. Use `BASED_E2E_PORT=4710` and run
  Playwright with `--trace off`.
- Start with `scripts/agent-graph.sh` and a review of the automation loop of at most one hour. Then build. Do not
  write a long report before building.
- **Small pull requests to `main`, one per flow,** each with its tests. Before a merge: `ci/typecheck/run-ts.sh
  --fast` green locally, and the CI job `ts-fast` green. The owner has said repeatedly that work should be merged
  without waiting for him; merge your own PRs once those two are green. Never force-push, never push to `main`
  directly, never skip or weaken a test to get green. After every merge of yours or of Task 2:
  `git fetch origin && git merge --no-edit origin/main`.
- **Handover file:** `docs/reviews/2026-12-17-astra-agents-handover.md`, yours alone. Put in it, as soon as it exists:
  the resolver module and hook for G1 with a usage example, every endpoint or field Task 2 can show (run output,
  GitHub sync status, capture state), and every change you need in Task 2's files. Push it early and keep it current.
  Read Task 2's file `docs/reviews/2026-12-17-astra-owner-handover.md` after every fetch and provide what it asks for
  from your side. Neither of you waits: what is not there yet is built against what exists today.
- **Never stop to ask the owner.** He is asleep. What only he can do (subscription login on the server, a GitHub
  token, an app password, a 2FA code) goes into the report under "Braucht dich" as one exact step each, and the
  affected flow is built so it works the moment he has done it and says clearly until then what is missing.
- **Secrets stay where they are.** Never print, copy or commit tokens, `.env` contents or key files.
- **The live server and the installed Mac app:** do not change them during the night. At the very end, only if every
  merged flow is green on `main`, update the server with the documented path (`scripts/update.sh server`, read its header and
  `deploy/README.md` first; the server has little free disk space, check with `scripts/update.sh status` and on the
  host before building) and verify health, sync and one scripted run afterwards. If anything fails,
  `scripts/update.sh rollback-server` and report it. Task 2 runs `scripts/update.sh mac`; do not run that part. If you have no
  access to the server from this Mac, write the exact update commands into the report instead.

## 5. Final report

`docs/reviews/2026-12-17-agents-ready.md`, in German, merged to `main` last. One table: flow G1 to G9, state
(**geprüft läuft** with the name of the test, **gebaut, nicht gegen echte Dienste geprüft**, **offen** with the
reason), the PR. Then "Braucht dich" (his steps, in order, each one line), "Systemursachen" (what was wrong at the
root and every place the fix repaired), and "Nicht geschafft" without softening. Do not claim a flow works because
its code exists.
