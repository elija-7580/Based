# Project requests while Based is closed

The scheduler polls the workspace every 30 seconds. It needs a running Based server and a synced workspace.
Update all clients first. An older client may ignore the server assignment and start its own planner.

1. Select a server API model explicitly with `BASED_PROJECT_MODEL=provider/model`. Set up the matching
   server provider, for example `BASED_OPENAI_API_KEY` or `BASED_OLLAMA_URL`. The project planner never
   falls back to a CLI or another provider. Restart the server after changing its environment.
2. Check the authenticated `GET /agents/v1/background` endpoint. It reports readiness, the configured model
   and repository mappings. Readiness checks configuration only. No test prompt or charge is involved.
3. In the project settings enable server execution. Only requests created after enabling it belong to the
   server. The browser still handles your approvals over sync. Turning the setting off or pausing the
   project leaves queued work on hold. It cannot recall a request already sent.
4. Enable automatic review separately to get a short assessment when the linked steps finish. Without
   this option the main agent returns the results for manual review.

The planner sees the submitted request, answers, project name and goal. Its model has no tools. Cross-project
destinations, model overrides and explicit page parent IDs are refused. The server asks before delegating
work or scheduling a future action. Approved subagents use the existing server agent runtime and its settings.
Project and agent budgets use the same shared estimated costs as foreground planning. The permission
`deny based.background_tasks` blocks background planning. The general task lease and server-local
`server_effects` journal prevent the same planning turn from being dispatched twice after a restart.
An interrupted attempt needs manual retry. Use a single authoritative server for the workspace. Separate
replicas with independent journals do not share a lock.

## GitHub issues

Set `BASED_GITHUB_PROJECTS` to a JSON mapping such as `{"owner/repo":"project-record-id"}`. Repository names
are case-insensitive. Keep secrets in the server environment, outside workspace records.

- For live events, configure a unique high-entropy `BASED_GITHUB_WEBHOOK_SECRET` and the same secret on
  a GitHub repository webhook. Select JSON and the Issues event. Route HTTPS requests to
  `POST /github/v1/webhook`. The public gateway exposes this exact path only when configured. The route
  checks the SHA-256 signature on the body before parsing. Do not expose the private server port.
- For manual import, configure a fine-grained `BASED_GITHUB_TOKEN` with read access only to issues in
  the selected repositories. The owner can call `POST /github/v1/sync` with `{"repo":"owner/repo"}`.
  Each pull examines up to 500 recently updated entries, ignores pull requests and skips old closed
  issues that have no existing Based record. A full final page reports `truncated: true`.
- Status shows the number of local issue records and the last applied update in Unix milliseconds.
  It does not prove that GitHub can reach the webhook. No GitHub issue is modified.

Each issue appears as a project question. Based stores its title, number and state, without the description,
comments or credentials. The model receives the title and link only when you choose to plan a response.
Proposed changes require another confirmation. Older or duplicate deliveries do not reopen an issue.
Closing and reopening an unhandled issue updates the question. After a human decision, only the linked
issue metadata changes.
