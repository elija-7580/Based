Addendum to Task 1 (owner, 16.12.): for the agents it must be "efficient in the background and without boards"\
(reading uncertain, he has been asked). Until he says otherwise: no background flow may require a board, a view or an\
open app to start, continue or finish; state lives in the run and task records and is reachable through MCP.\
Efficient means: no polling where an event exists, no model call where a rule decides, no full-workspace reads per\
event, and a budget per routine. Everything else in the prompt is unchanged.\
\
Working discipline (binding, applies from now on):\
\- Keep your state on disk: a ledger file \`docs/reviews/2026-12-17-astra-agents-ledger.md\` with every flow, its state, the\
&#x20; open PR, the next step, decisions, failed attempts. Save the original prompt and this addendum next to it. Re-read\
&#x20; both after every context compaction.\
\- One flow at a time, one open PR at a time. Side findings go into the ledger.\
\- A correction must not break the rest: write the requirements of each flow as a checklist first, re-check all of\
&#x20; them after every fix, change the smallest thing that satisfies the point, never swing to the opposite extreme.\
\- Your own review does not count: before every merge a fresh subagent gets only the diff and the checklist, with the\
&#x20; instruction to find what is broken, not to confirm.\
\- Recognise failure: after three failed checks or about ninety minutes without a measurable step, return to the last\
&#x20; green state, write down what you tried and why it fails, mark it "offen", move on. Never report a flawed result as\
&#x20; done.\
\
Environment correction (owner, 16.12.): you run in a cloud environment, not on the owner's Mac. Ignore every step of\
the prompt that assumes his Mac: no \`git worktree\` next to another checkout (work in your clone on your branch), no\
\`BASED_E2E_PORT\` coordination, no \`scripts/update.sh\`, no access to his server (Tailnet only), his subscription\
logins, a real mailbox, his GitHub webhooks, the Mac app or a real iPhone. Build and prove everything in your\
container with a local \`apps/server\` from the repo and the fixtures and scripted engine the tests already use.\
Keep the Docker build of \`deploy/\` working and the image small. Server and Mac app are updated tomorrow from his Mac; write into the report every\
new environment variable, migration or one-time step that update needs, and for each flow a column with the exact check\
that can only be run on the real system or device.
