# Agent programs · work log

Base 2c57fcfc, separate worktree. Only invented accounts and documents. The design work, shared rules (#454), chat (#455), search (#461) and import (#442) have other owners. Review the current paths before each slice.

| Slice | State | Evidence still needed |
| --- | --- | --- |
| A · Accounts | Draft | Two fake sessions, filesystem separation and 16 server tests passed. Real sign-ins and Linux remain open. |
| B · Switching | Draft | 70 ACP and plan tests, three fake account and restart checks. Timed continuation currently covers Coding with explicit reset timestamps. |
| C · Programs | Draft | 46 registry entries. Fake discovery, approval, writing and cancellation passed. No vendor handshake or real MCP client. |
| D · Herdr | Draft | Protocol 22 fake socket, reconnect and a simulated human answer passed. Real machine still needed. |
| E · Git | Draft | Temporary Git repository, staged, unstaged, untracked and ignored files. Safe removal of a clean worktree. |
| F · Interface | Draft | 14/14 Chromium, 4/14 WebKit. Sync in WebKit prevents verification of the full flow. Keep Advanced until resolved and validated on a real host. |
| G · Live Notion | Draft #465 | Fake MCP and Chromium approval flow passed. WebKit failed at login. |
