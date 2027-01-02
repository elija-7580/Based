# Based Web Clipper (#563)

Saves a web page, its article or the selected text to the Inbox, below a page, or as a database row.
No build step, no server change: the extension calls the same tools as any connected app (`POST /mcp`, `docs/mcp.md`).

## Install

- **Chrome:** `chrome://extensions` → Developer mode → “Load unpacked” → this folder.
- **Safari (macOS with Xcode):** `xcrun safari-web-extension-converter apps/clipper`. The converter accepts the
  extension. Running it in Safari has not been tested.

## Connect

Click the toolbar button, then enter the server address and an MCP token (`bdm_…`). Create the token in Based under
Settings → Based MCP → Connect… → Server and allow only these commands:

| Destination | Commands |
|---|---|
| Inbox | `capture_idea`, `append_markdown` |
| Page | `list_pages`, `search`, `create_page` |
| Database | `list_databases`, `database_schema`, `add_row`, `append_markdown` |

The popup offers the destinations the token covers. It refuses owner tokens (`bdo_…`). `http://` works for `localhost`
and `127.0.0.1` only. A token belongs to the address it was entered for. Changing the address asks for a new one, and the
old connection stays until the new one works. Revoke the entry in Based to end access.

## Use

- Toolbar button: title, content (selected text, article or whole page), destination, Save.
- Context menu “Save to Based” or Alt+Shift+S: saves to the last destination without opening anything. The icon shows
  ✓ saved, ✂ saved but shortened, ? waiting for your approval, ! not saved.
- A clip that could not be saved stays under “Not saved yet” until you try again or discard it. It belongs to the
  server it was saved for. If you connect to another one, the popup names both, and only “Save to Inbox” sends it there.

## Privacy and security

- The extension reads a page only after you click it, use the context menu or press the shortcut (`activeTab`). It asks
  for access to your server alone.
- Token and unsent clips, including their page text, are stored unencrypted in the extension's local storage. Scripts in
  web pages can't read it. A clip is removed once Based has answered. A token you enter is kept in memory until the
  connection works and is forgotten if you don't allow access to the server.
- Page content is untrusted: text is escaped, text that is clearly hidden is left out, links are limited to http,
  https and mailto, and HTML or Mermaid code is saved as plain code.

## Limits

- Needs a Based server (Cloud or own). “This Mac” (stdio) has no token to enter.
- Images stay links to the original site. Frames, canvas and PDF pages can't be clipped.
- Leaving out hidden text is not a guarantee. Only clear cases are left out, so that no visible text is lost. Text that is
  almost transparent, tiny, cut off, covered by something else or in the colour of its background can end up in a clip.
  So can text that fades in. Collapsed sections are left out.
- Clips are cut at 200,000 characters. The popup says so before and after saving, and the clip ends with a note.
- If the connection breaks after Based created a page or row but before its answer arrived, trying again can add a
  second one. The Inbox is not affected.

## Test

- `pnpm exec vitest run --config vitest.all.config.ts apps/server/test/clipper.test.ts`
- `pnpm exec vitest run --config vitest.all.config.ts apps/server/test/clipper-popup.test.ts`
- `pnpm --filter @based/web exec playwright test clipper.spec --project=chromium` (real Chromium with the unpacked extension)
- `pnpm --filter @based/web exec playwright test clipper-hidden` (hidden and visible text, Chromium and WebKit)
