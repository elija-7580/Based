Addendum to Task 2 (owner decision, 16.12.): the rule "Keep the look exactly" and the bullet "No new look" are withdrawn.\
\
You may redesign layout, visual hierarchy, density, spacing, typography scale, colour use, surfaces and the shape of\
controls wherever that makes Based more usable. Conditions:\
\
1\. One system, not screen by screen: change tokens (\`packages/design-tokens\`, \`apps/web/src/astryxTheme.ts\`), shared\
&#x20;  building blocks (\`packages/ui\`, \`@based/ui/astryx\`) and the design documents; update \`docs/design/README.md\` and\
&#x20;  \`docs/design/elements.md\` first, then build. \`AGENTS.md\` still applies (element system, tokens only, no raw hex or\
&#x20;  px, no Google Fonts, no \`astryx theme add\`, no new component library, no local overrides on single screens).\
2\. Every change names the usability problem it solves in a journey and the reference product that solves it that\
&#x20;  way. His complaints: generic, "wrapped" in cards, elements that do not fit together, too little you can do where\
&#x20;  you are. He likes: fast, calm, clean. Aim for a dense, quiet working tool like Linear, Notion, Superhuman: content\
&#x20;  first, one clear hierarchy per screen, rows instead of cards for data, the same row, header, toolbar, empty state\
&#x20;  and detail view everywhere.\
3\. Light and dark, three desktop sizes and the phone together; contrast WCAG AA; the font choice setting keeps\
&#x20;  working.\
4\. The order of the journeys stays. Start with the system pieces J1 to J3 need (database table and row, list row,\
&#x20;  page header, sidebar and rail, toolbar, dialog, phone layout), ship them, then widen. Update screenshot references\
&#x20;  deliberately per PR.\
5\. Before/after pictures of every system piece go into \`docs/design/screens/\` and into the final report.\
\
6\. Carefully: his clarification is "appearance cautiously, but functional for the human". No repaint, no new\
&#x20;  identity. Keep colours, fonts and the calm character unless a concrete usability problem requires a change;\
&#x20;  prefer layout, hierarchy, density and the shape of rows, headers and toolbars. When in doubt, the smaller visual\
&#x20;  change wins.\
7\. No boards for agent work ("efficient in the background and without boards"; reading uncertain, he has been\
&#x20;  asked): build no new board or kanban views for agents, runs or squads and make no journey depend on one. Agent\
&#x20;  work shows up at the object, in the Inbox and on Home, as rows with state and result. Existing boards stay as\
&#x20;  they are; do not extend them.\
\
File ownership and everything else in the prompt are unchanged.\
\
Working discipline (binding, applies from now on):\
- Keep your state on disk: a ledger file \`docs/reviews/2026-12-17-astra-owner-ledger.md\` with every journey, its state, the\
&#x20; open PR, the next step, decisions, failed attempts. Save the original prompt and this addendum next to it. Re-read\
&#x20; both after every context compaction.\
- One journey at a time, one open PR at a time. Side findings go into the ledger.\
- A correction must not break the rest: write the requirements of each journey as a checklist first, re-check all of\
&#x20; them after every fix, change the smallest thing that satisfies the point, never swing to the opposite extreme.\
- Your own review does not count: before every merge a fresh subagent gets only the diff and the checklist, with the\
&#x20; instruction to find what is broken, not to confirm.\
- Recognise failure: after three failed checks or about ninety minutes without a measurable step, return to the last\
&#x20; green state, write down what you tried and why it fails, mark it "offen", move on. Never report a flawed result as\
&#x20; done.\
\
Environment correction (owner, 16.12.): you run in a cloud environment, not on the owner's Mac. Ignore every step of\
the prompt that assumes his Mac: no \`git worktree\` next to another checkout (work in your clone on your branch), no\
\`BASED_E2E_PORT\` coordination, no \`scripts/update.sh\`, no access to his server (Tailnet only), his subscription\
logins, a real mailbox, his GitHub webhooks, the Mac app or a real iPhone. Build and prove everything in your\
container with a local \`apps/server\` from the repo and the fixtures and scripted engine the tests already use.\
Walk the journeys in the built web app with a headless browser (real key presses, touch emulation, screenshots you look at); Mac-only and iPhone-only behaviour is built testable and listed in the report. Server and Mac app are updated tomorrow from his Mac; write into the report every\
new environment variable, migration or one-time step that update needs, and for each journey a column with the exact check\
that can only be run on the real system or device.
