# Desktop access for agent runs

A running Based server can ask the person at that computer to share a list of configured buttons in the front window or press one of them. For example, you can let an agent operate a calculator while you watch. Each request requires approval in Based and a separate local confirmation. Deny is the default. A scheduled run cannot take over an unattended computer.

## Enable one app

Run the server in your signed-in graphical session. On the target machine, set **one** of these environment variables before starting the server. Use the exact, case-sensitive, localized accessibility labels exposed by your version of the app.

macOS example

```sh
export BASED_DESKTOP_APPS='{"com.apple.calculator":["7","+","="]}'
```

Linux example

```sh
export BASED_DESKTOP_APPS='{"/usr/bin/gnome-calculator":["7","+","="]}'
```

- **macOS** uses System Events and the bundle identifier of the frontmost application in `/Applications` or `/System/Applications`. Review macOS Automation and Accessibility prompts for the trusted process hosting Based. These system permissions can affect other apps. Do not grant them to an untrusted script or terminal.
- **Linux** requires a graphical session, GTK 3, AT-SPI 2, and PyGObject available to `/usr/bin/python3`. On Debian, the corresponding packages are `python3-gi`, `gir1.2-gtk-3.0` and `gir1.2-atspi-2.0`. The allowlist uses the resolved executable path from `/proc/<pid>/exe`. Supported locations are `/usr/bin`, `/usr/local/bin` and `/opt`.
- The tool stays off by default, on unsupported systems including Windows, on Linux without a display, or if any entry is invalid. Missing accessibility permissions, APIs or helper dependencies fail the call. There is no fallback to shell commands, global keystrokes or mouse clicks.
- Only configure dedicated trusted apps and harmless controls. Avoid interpreters, browsers, generic runners and buttons that can send, approve, pay or delete. An app controls what its buttons do, and labels can vary with language or window state. Local programs running as your account remain within the trust boundary.

The default agent is the main agent. Additional agent IDs can be explicitly included in `BASED_LOCAL_TOOL_AGENTS` (comma-separated). When restricting project or agent connections, include `local-desktop`. For control from another device, select the server on which the app is running as the run target. The local prompt still appears on that computer. The tool is attached to eligible server model runs. It is not an HTTP endpoint or a new MCP command.

## Try a run

1. Put the configured calculator in front. Ask the agent to inspect available buttons with `local_app_control`.
2. Review the request in Based. Keep the intended app in front when granting the local prompt. The prompt expires after about 45 seconds.
3. Ask the agent to press exactly one returned label. Review both approvals again and verify the result in the app.

Example tool inputs

```json
{"app":"com.apple.calculator","action":"inspect"}
```

```json
{"app":"com.apple.calculator","action":"press","button":"7"}
```

Inspection returns only allowed, unambiguous button names. The configured app identifiers are available to the model in the tool schema. Calls and responses can appear in the run transcript and reach the selected model. A helper receives the local request as a JSON argument. Do not put secrets in the configuration.

The helpers examine at most 512 elements and allow about 12 seconds for an interaction. A changed foreground app, modal dialog, unavailable control or ambiguous button can prevent a press. On macOS, the local approval also ends when the app opens, closes or replaces a window afterwards. Based compares window numbers only and reads no titles or contents for this. On Linux, the single active window is resolved when the helper acts, so a replaced window is not detected. There is no screen capture, text entry, window launch, clipboard access or undo. A successful response means the accessibility API accepted the action. Verify the app's state before repeating any uncertain operation.

To turn off access, stop the server, unset `BASED_DESKTOP_APPS` and restart. On macOS, remove unused system permissions as well.

## Verification

```sh
pnpm --filter @based/server exec vitest run test/desktop-control.test.ts test/desktop-control-native.test.ts
```

These tests exercise the Based permission engine, revocation, concurrent requests, cancellation, and the helper programs with simulated accessibility trees. They do not operate a physical desktop. On each target OS, repeat the calculator check above, deny one prompt, switch to a different foreground app and confirm no other app receives input.

### Linux integration test

On a Linux host with Unix-domain sockets, run the optional test below to exercise the native Python helpers against a disposable GTK counter. On Debian, install `dbus-x11`, `xvfb`, `xauth`, `openbox`, `at-spi2-core`, `python3-gi`, `gir1.2-gtk-3.0` and `gir1.2-atspi-2.0`. Run this as an ordinary user.

```sh
BASED_DESKTOP_SESSION_TEST=1 pnpm --filter @based/server exec vitest run test/desktop-control-session.test.ts
```

The test creates a fresh home directory, private D-Bus session and authenticated Xvfb display with TCP disabled. The GTK test callback operates only on its own confirmation dialog. The test checks denial, inspection of a single approved label and one AT-SPI press recorded by the counter. If the host cannot create the private session, the test fails before attempting any desktop interaction. It does not connect to an existing desktop or exercise macOS.

### macOS integration test

The [desktop-control workflow](../.github/workflows/desktop-control.yml) runs `test/desktop-control-mac.test.ts` on a disposable GitHub runner when the native helpers change. It builds a small counter app, answers the real Based prompt and checks denial, inspection, one press per approval and a window replaced after the approval. The test clicks in the signed-in session, so it stops before the first click on any machine that GitHub does not host, including self-hosted runners. It presses buttons only in the prompt process it started and only below the question of that run. Do not enable it on a Mac someone is using.
