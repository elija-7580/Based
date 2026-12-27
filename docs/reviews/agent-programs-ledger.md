# Agent programs · work log

Started on 26 December 2026 at `2c57fcfc` in isolated worktrees. Tests use synthetic data, temporary homes and private ports. The Notion series is independent of the agent series. No installed app, real subscription, workspace or Herdr session was used.

| Slice | Review | Evidence and limits |
| --- | --- | --- |
| A · Accounts | #462 | Original sign-ins adopted. Concurrent fake conversations, separate homes and permissions on macOS. Invalid account index moved aside and reconnect required. Real sign-ins and Linux remain open. |
| B · Switching | #466 | Approved optional `account` next to the unchanged model. Fake Claude → Codex → second Claude, idle reuse and handover. Restart, independent reset timers and explicit retry after a refused launch. |
| C · Programs | #469 | 46 registry entries. Fake discovery, approval, writing and cancellation. The Mac default uses each installed adapter or its previous npx command. No vendor handshake or real MCP client. |
| D · Herdr | #471 | Fake protocol 22 socket, disconnect, restart and a simulated human answer. Opening Herdr and verifying a task result need a real machine. |
| E · Git | #472 | Temporary repository with staged, unstaged, untracked and ignored files. Browser check of diff and safe removal. |
| F · Interface | #473 and local validation | Coding, account status, models and team. Coding remains under Advanced by a reversible coordination decision. |
| G · Live Notion | #465, #475 and local database check | Fake OAuth and MCP. Deliberate searches, mentions, live preview, approval and refusal. Unit tests cover proposals, conflicts, lost access, rate limits, offline and uncertain delivery. |

## Review of 26 December

1. #469 tests each adapter both installed and missing.
2. #466 keeps the model and thinking level readable without account support. The approved field is optional. No migration.
3. #466 keeps other reservations active after a failed start. A failed reservation remains visible.
4. #462, #466 and #469 move unreadable local indexes aside and report the problem without their contents.
5. #465 keeps a refused write editable. Only an uncertain outcome can block another attempt.
6. #465 converts numeric proposals using the current property type. A local Chromium test on #475 also checks correcting a refused number in a database row.
7. #465 sends ordinary Quick Find queries only to local search. Use the Notion prefix or paste a Notion link for a remote lookup.

## Second review of the agent branches

- #466 starts a new session for every explicit client handoff. Same-account transfers and chained transcripts were tested with both current and older clients.
- #471 and #472 protect the local worktree folder before creation. Tests used real temporary Git repositories, concurrent linked checkouts and a simulated Herdr socket. Existing local exclusions and unrelated files were preserved.
- #473 shows the full argument even if the title matches. A failed scheduled continuation offers Try again and Stop. Tests also cover a successful retry and the refreshed session list.
- The Mac server starts without a configured coding folder. Tests cover private permissions, name collisions, explicit settings, restart and manual folder edits. Run `node scripts/build-sidecar.mjs --preview` and `node scripts/verify-coding-root.mjs` from `apps/desktop` to check the bundled server with a temporary home.
- 93 server, 146 brain, 47 web, 33 desktop and 17 headless Chromium checks passed. Two more browser checks exercised Try again and the Mac folder with simulated responses. In light and dark mode at 900, 1280 and 1728 pixels, the default path fits in full. TypeScript and lint passed. The same 13 baseline checks still fail. Existing tests were left unchanged.

## Integration with main at ec3ebc727

- #473 includes the fixes for #466, #471, #472 and #473. Both direct assignments and squads keep the source flag from the current rules when a task uses a different account. The targeted checks passed on the server (106), in brain (212) and on the web (54). One simulated CLI version check initially returned no version. Its six-test file and then the full targeted set passed unchanged. The Mac preview server and all 33 desktop tests passed. All 41 headless Chromium checks passed, including run results and assigning a task.
- #475 includes the #465 work without updating the lower branch. All 72 focused tests and 31 Chromium tests passed against simulated services. Both branches retain the current sync documentation.
- With property records enabled, 45 assignment and result tests and 33 Notion and relation tests passed. Both branches passed typechecking and lint. The same 14 local checks failed on a clean copy of main and both branches, including the screenshot path in `run-written.spec.ts`, the chat CSS check and 12 backup, restore and update checks. No assertions or limits were relaxed.

## Local verification before the second review

- The local follow-up to #473 covers sign-in renewal, CLI plan reports, model availability, a per-task choice, a separate Mac project folder and competition between manual and timed resumption. A simulated desktop launch with the locally built server verified the private configuration file.
- 88 server, 146 brain and 42 web checks passed on the agent branch. Chromium passed 17 Coding, picker and plan checks, four additional capture checks and 12 team checks.
- Notion passed 40 focused MCP checks plus 13 Chromium connection checks and 18 search and mention checks.
- The v13 review used fresh headless Chromium captures at 900 × 600, 1280 × 820 and 1728 × 1000 in both themes, plus 390 × 844 for approval. The 44 captures come from `fad006710`. The start action, session list, composer, approval order and repeated tool path were checked again. All six Coding measurements fit within the available width.
- Both branches passed TypeScript and lint. The local fast run stopped at the same 13 checks as the unchanged baseline, one chat CSS rule and twelve backup, recovery and update checks. No threshold or test was relaxed.
- WebKit verification is reserved for GitHub Actions. Canceled or pending runs are inconclusive. The follow-ups are grouped in #473 and #475 to limit CI load. See the [German report](agent-programs-report.md).
