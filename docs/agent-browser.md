# Agent browser

Every agent can use a real browser on your Based server: open a site, read it, click, scroll and fill in forms. It works the same in Chat, with the main agent, in background runs on an API model and in runs on a Claude or ChatGPT plan (through `/mcp?run=`). Connected apps such as ChatGPT or claude.ai do not get it.

It is off until you turn it on.

## Turn it on

1. Give the server a browser.
   - **Docker:** add `COMPOSE_PROFILES=browser` to `.env`, then run `docker compose up -d --build`. This starts a second container that holds nothing but Chromium. If you copied `docker-compose.yml` earlier, take over the service `browser`, its two volumes, its network and the two new lines on the service `based`. The ready-made server package of a release does not include this container yet; build from source for it.
   - **Node or the Mac app:** Based uses Chrome, Chromium or Edge if one is installed. `BASED_BROWSER_EXECUTABLE` names another one by its absolute path.
2. Open Settings → Agents and turn on “Browser for agents”. Only the owner of the server can do this.

The container needs up to 1 GB of memory while pages are open. Chromium starts with the first page and stops after ten minutes without work. Without the profile nothing is installed and nothing runs.

## What an agent can do

| Tool | Effect |
| --- | --- |
| `browser_go` | Open a web address. |
| `browser_page` | Read, click, scroll, go back, take a picture or close. |
| `browser_type` | Fill in one field. |
| `browser_send` | Do the step the page is holding. Always asks. |
| `browser_handoff` | Give you the page, for a sign-in, a code or a payment. Always asks. |

Agents, projects, rules and company rules apply as with every other tool. The group “Use the web” covers all five.

## What waits for you

Nothing is sent, bought, booked or deleted without your yes, not even with “Work freely”, an “allow” rule or a standing approval.

- **Before the click:** buttons that say things like Send, Buy, Book, Publish or Delete, and every form that posts, are not pressed. The agent gets told that the page is waiting.
- **On the wire:** after an agent’s click or key press, the browser holds every request that is not a plain read. A button with a harmless name does not get around this.
- **The request shows the page’s own data:** website, button and what is being sent come from the page, not from the agent’s description. If the page changes before you answer, nothing goes out and the agent has to ask again. A yes counts once.

Some sites change things on a plain read (GET) or while a page loads. The browser cannot tell those apart, so they are not held.

## Watch and take over

A request has “Show page”, or “Open browser” when the agent hands over to you. Settings → Agents lists open pages with “Show”. You see the page live. “Take over” gives you mouse and keyboard, and the agent stops until you press “Hand back”. What you type goes to the page and is not kept, neither in the run nor in the log.

Agents never fill in passwords, one-time codes or card numbers. Those fields only work while you are in control.

Each agent has its own browser, with its own sign-ins. They are stored on your server, readable only by the server’s user, and are not part of your workspace or its sync. “Sign out everywhere” deletes them all.

## Boundaries

- Everything on a page is foreign text. After reading it, an agent on a plan asks before it opens a new address or types something, because an address can carry data out. A page you are signed in to is marked as private content.
- Only public addresses on port 443 can be reached. Your home network, the server itself and cloud metadata are blocked, also after a redirect or a changed DNS answer. WebSockets, downloads and uploads are off.
- Up to three agents can have a page open at once. A page closes after ten minutes without work, or after two hours while it waits for you.
- With Docker, Chromium runs in its own container without the server’s data, without a route to it, with a read-only system and without extra rights. Docker does not let Chromium build its own sandbox, so the container is the wall there. Everywhere else Chromium’s sandbox is on.
- Some sites block automated browsers. Agents are told not to work around that and to hand over to you.

## Compared with the other browser tools

[Interactive browser](interactive-browser.md) is the older tool for a fixed list of sites, with a fresh page for each run and a question before every step. It stays as it is. Web search and Deep Research do not need a browser.

## Verification

`pnpm --filter @based/server exec vitest run test/agent-browser` runs the real Chromium against a local HTTPS site, and the access rules against a stand-in. `apps/web/e2e/agent-browser.spec.ts` covers the switch, the live view, taking over and the request. The Docker service has not been run yet: the compose file is checked, the image is not.
