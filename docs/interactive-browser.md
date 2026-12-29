# Interactive browser for server agent runs

A Based agent can open an approved public site in a temporary Chromium browser, read text, fill supported fields, choose options and follow links. Existing web search and Deep Research remain independent. The browser never attaches to a signed-in browser, reads a desktop profile or takes a machine-wide screenshot.

For a browser that works with every agent and keeps sign-ins, see [Agent browser](agent-browser.md).

## Set up one trusted device

Use the Node server checkout with its locked dependencies, a sandbox-capable Chromium installation and an agent using an API model. The CLI subscription adapters do not take tools from the server process. The desktop sidecar includes `playwright-core`. Install Chromium separately and configure the path before starting the app.

1. Install the matching Chromium as the service user with `pnpm --filter @based/server exec playwright-core install chromium`. A system installation can instead be selected with `BASED_BROWSER_EXECUTABLE` set to its absolute executable path. Chromium must be able to run with its sandbox enabled.
2. Set `BASED_BROWSER_ORIGINS=https://docs.example.org,https://demo.example.org` on the executing server. Replace both examples with public sites you trust. Use lowercase HTTPS origins on port 443, without wildcards, credentials, query strings or paths. One invalid entry disables the whole list. Each new page may use just one origin.
3. Restart the server. By default only the main agent gets the local tools. If additional agents are approved in `BASED_LOCAL_TOOL_AGENTS`, their applicable agent and project connection lists must also allow `local-browser`. The local allowlist is independent of device announcements.
4. Assign a run to this device. For example, ask the agent to open a documentation page, follow a particular link, summarize it and close the browser. Review each permission request. Check the page address, control label, destination and any input before approving. Declining stops the deferred server action.
5. To turn off the browser, remove `BASED_BROWSER_ORIGINS` and restart the server.

## Tools and approvals

| Tool | Input and effect |
| --- | --- |
| `browser_open` | `url` starts a fresh isolated page. |
| `browser_snapshot` | No arguments. Read visible text and replace the current control references. |
| `browser_fill` | Current `url`, `ref`, `label` and `value`. Supports text, search, date, number, URL and multiline fields. |
| `browser_select` | Current `url`, `ref`, `label` and an option `value` from the snapshot. |
| `browser_click` | Current `url`, `ref` and `label`. Copy the link href or GET form URL into `destination`. A POST form requires `postURL` instead. |
| `browser_close` | No arguments. Discard this run's browser. |

Every tool except closing requires a separate approval, even in free mode. Each successful action returns a new snapshot. A reference from another snapshot or another run cannot be used. The registry keeps up to four sessions per server, across deferred approvals. It discards a session after three minutes of inactivity, on a browser error or when an active call is cancelled. A server restart loses all sessions. Reopen the page and obtain fresh approval when needed.

## Boundaries

- Treat all page text and labels as untrusted. The site can run JavaScript, see entered text and trigger same-origin GET requests during approved actions. Even a GET may change the site's state. Only approve sites you trust. A form may also contain hidden values set by the site.
- URLs, entered text, page excerpts and tool results may appear in transcripts and be sent to the model provider. Never enter passwords, personal information or payment details. Avoid signed URLs. Password and file fields are excluded.
- Chromium runs offline with service workers blocked. The server fulfils the active page's same-origin HTTPS requests through dedicated TLS connections to checked public IPv4 addresses. It discards browser cookies, authorization and response cookies. It blocks redirects, third-party resources, attachments, WebSockets and background requests outside the active action. Only an explicitly approved form can send one URL-encoded navigation POST up to 8 KiB to the exact URL. A rejected response, including a redirect after submission, does not prove the site ignored a request. Check the outcome before retrying.
- A session allows 200 requests, up to 10 simultaneous, 3 MiB per response and 20 MiB total. Snapshots show up to 8,000 text characters and a bounded selection of visible native controls. Multi-origin apps, scripts needing continuous networking, sign-in, file transfers and arbitrary JavaScript commands are unsupported.

## Verification

Run `pnpm --filter @based/server exec vitest run test/interactive-browser` for policy and transport tests. Set `BASED_BROWSER_TEST_EXECUTABLE` to the Chromium executable for the additional browser test. It uses a real isolated page and fixture responses, with no live submissions.
