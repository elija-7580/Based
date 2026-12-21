# Connected devices

A Based station is an optional companion process. Run one in a separate user account on each computer you want to offer. The Based server contacts the stations. Your phone needs a connection to the Based server only. The server and every client listed as a controller are trusted to act for the configured agents, including taking over their browser sessions. A normal sync pairing never adds a controller.

No station is installed or enabled by a workspace update. Keep configuration, logs and profiles outside synced directories and outside all folders, commands and applications accessible to agents. Use a private network for remote computers. Never publish a station to the public Internet.

## First computer

From a checkout with Node 22.13+ and pnpm 10.28, install dependencies and create a private configuration. Use an absolute path.

```sh
pnpm install --frozen-lockfile
pnpm --filter @based/server exec playwright-core install chromium
pnpm --filter @based/server station "$HOME/.based-station/mac.json" --init
```

The last command writes two files with the same random, device-specific key and refuses to replace files. Keep both private. On Unix the files must be owned by the service user with mode 0600. On Windows restrict the folder ACL to the service account and substitute absolute Windows paths. Never paste the files in chat, logs or a repository.

Edit the generated mac.json, keeping its token and directory. Add an optional absolute path `chromium` to use a local browser executable. Chromium must support sandboxing. Set `headless` to false to see the browser on the host. The following example replaces only the grants array.

```json
[
  {
    "id": "chat",
    "origins": ["https://example.org"],
    "vision": false,
    "folders": [{"id": "reports", "path": "/Users/me/Reports", "create": false}],
    "apps": [],
    "commands": [{"id": "version", "executable": "/usr/bin/uname", "args": ["-s"], "cwd": "/Users/me/Reports"}]
  }
]
```

Start the companion on the computer. The default listener is 127.0.0.1 port 9634.

```sh
pnpm --filter @based/server station "$HOME/.based-station/mac.json"
```

Set `BASED_STATIONS_FILE` in the environment of the Based server to the absolute path of mac.json.registry and restart that server. Use a user service manager to supervise the companion when needed. Keep desktop helpers in an interactive user session. The CLI has no automatic startup installer.

## Additional computers and controllers

1. Generate a separate config and registry on each computer. Give each registry entry a unique short id and human-readable name. The agent sees these values.
2. For remote stations, use a private HTTPS reverse proxy such as Tailscale Serve to forward to the loopback listener. Set the registry entry's url to its exact HTTPS origin without a trailing slash. Plain HTTP is limited to 127.0.0.1. Redirects fail closed.
3. Combine the registry entries in one JSON array on the Based server. Transfer secrets through a secure channel. To allow a paired phone, add its exact owner-device ID to the entry's optional `clients` array. The primary owner already has access.
4. For an individual agent, add its ID to the registry entry's `agents` and add a separate grant with that ID on the computer. Personal chat uses `chat`. The main agent uses `00000000-0000-4000-8000-0000000a6e17`. Restricted projects must also permit the device ID in their connections. Changes to the registry apply at the next request. Restart the station after local grant changes.
5. Use Chat → Devices, select the computer and identity, and inspect access and recent activity. Ask the chat to list devices and open https://example.org in a session named research. Use a tool-capable API model. Subscription CLI sessions use their own tools.

## Browser

Each agent and session name gets a persistent, separate Chromium profile. Cookies survive closing and reopening a profile. Use a fresh session for a different identity. Up to eight profiles run concurrently per station. Idle profiles close after about 15 minutes. Remove their on-disk directories while the station is stopped to forget logins.

Only exact approved HTTPS origins on port 443 work. Include required identity providers and asset hosts explicitly. The station resolves public destinations, restricts TLS tunnels to these addresses and blocks service workers, WebSockets, extra tabs and automatic downloads. Some sites require these features. The Playwright tools expose navigation, visible text, controls, CSS selection, coordinates, scrolling, keyboard, form entry, screenshots and handoff.

In Devices choose the session for a live preview. Take over pauses agent access. Wait for the current operation to finish. Click the preview and use Private input, Insert, Tab and Enter, or use the headed browser locally. Manual input stays out of the model transcript and activity log. The browser and the Based server still process your input. Other trusted controllers can see previews. Resume only after sensitive information has disappeared. If the agent's turn already ended, ask it to continue.

## Native apps, files and terminal

For attended computer use install Python 3.10+, Tk and the dependencies below in a dedicated virtual environment on the station. Set the absolute `python` path at the top level and add exact running app names to a grant's `apps` list. The helper uses isolated Python mode.

```sh
python3 -m venv "$HOME/.based-station/venv"
"$HOME/.based-station/venv/bin/python" -m pip install PyWinCtl==0.4.1 PyAutoGUI==0.9.54 Pillow
```

The desktop helper lists matching windows and asks locally before activation, capture, clicking, typing, scrolling or key presses. Use a dedicated desktop. On macOS allow Accessibility and Screen Recording for the host runtime when prompted. On Linux use an X11 desktop with screenshot support. Wayland, locked screens, secure desktops and secondary displays are outside the supported path. Text entry is printable ASCII. The helper checks focus again after approval. A visible window crop can include overlapping content. Avoid allowing terminals, password managers, admin tools or any app with access outside the intended task.

A grant with `vision: true` permits snapshots to go to a vision-capable OpenAI-compatible or Anthropic API model. Text from pages, file contents, tool arguments, window titles and job output can enter the transcript even with vision off. Keep secrets out of prompts. Browser previews remain available to trusted controllers independently of vision.

Folder access permits listing and reading small UTF-8 files. Set create on a specific folder to permit exclusive creation of new TXT, Markdown and CSV files. Existing files are never replaced. Terminal jobs execute only the configured absolute executable, arguments and working directory, with a filtered environment, 30-second timeout and bounded output. Configure trusted executables and directories only. Commands run as the service user. They can have effects outside approved folders.

The agent must obtain Based approval for browser, native, file and command tools. A run without an approval handler cannot execute those actions. Stop access cancels active requests for the selected agent, closes its browsers and blocks further work until the companion restarts. It cannot undo completed actions. For permanent revocation remove the grant and registry entry, stop the service, and rotate its device token. Activity records in station-data/activity.jsonl include agent, time, operation and outcome. Rotate this file locally.

## Verification

```sh
BASED_TEST_STATION_BROWSER=1 pnpm --filter @based/server exec vitest run test/stations.test.ts
pnpm --filter @based/brain exec vitest run test/stations.test.ts
python3 -B apps/server/test/station_desktop_test.py
pnpm --filter @based/web exec playwright test connected-devices
```

The browser fixture uses intercepted HTML and a test-only Chromium launch setting. UI tests simulate device responses. Python adapter tests simulate a window manager. Before granting real access, verify approval and denial on each target OS, then try a disposable test profile, a private remote connection and stopping a running action.
