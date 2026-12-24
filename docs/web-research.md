# Web search and Deep Research

Since 14 December 2026 the chat can search the web and read pages (`web_search`, `web_fetch`), and `/research <question>`
runs a Deep Research: the parts of the question, web searches, reading the best new sources, an evidence sheet that also
says what is still missing, and a report with numbered sources. The first version followed Odysseus
(github.com/odysseus-dev/odysseus, AGPL-3.0-or-later, `src/deep_research.py`, `services/search/`). Since 24 December 2026
the flow and the instructions of the research are Based's own, see `packages/brain/src/research/`.

## Where it runs

Browsers may not read other websites, so the Based server does it (`apps/server/src/web-research.ts`):

| Route | What it does |
| --- | --- |
| `GET /web/v1/status` | Which search engine the server uses |
| `POST /web/v1/search` `{ query, limit? }` | Up to 10 results: title, URL, snippet |
| `POST /web/v1/fetch` `{ url }` | One page or PDF as text (title, text, final URL) |

All routes need the owner token, like every other server route. Agents that run on the server get the same two tools.
Without a server (web app alone) there is no web search, and `/research` says so.

## Search engine

Set one of these in the server's environment (`/opt/based-server/.env` or the Mac app's local server); the first one
set wins:

| Variable | Engine |
| --- | --- |
| `BASED_SEARXNG_URL` | Your own SearXNG instance (JSON output must be enabled) |
| `BASED_BRAVE_API_KEY` | Brave Search API |
| `BASED_TAVILY_API_KEY` | Tavily |
| none | DuckDuckGo's HTML page, no key. Works for light use; DuckDuckGo may throttle a server that searches a lot. |

## Safety

- Only `http` and `https`; no addresses with user names or passwords.
- No addresses in private networks: loopback, 10/8, 172.16/12, 192.168/16, link-local, the Tailscale/CGNAT range
  100.64/10, IPv6 ULA and link-local, `localhost`, `*.local`, `*.ts.net`. The server checks the address it resolved
  and connects to exactly that address, on every redirect (at most 5).
- At most 3 MB per page, 20 seconds, 200,000 characters of text.
- Both tools only read. Nothing is posted, no forms are sent, no cookies are kept.

## Model calls

A Deep Research makes 3 to 5 model calls without tools (plan with the first searches, evidence sheet per round, new
searches if something is missing, report). They go through the chat's model, also with a Claude or ChatGPT plan via the server.
