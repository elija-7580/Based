# Layla: run blocked, app not tested

Device (as assigned): Pixel 6, Android 15, ar-EG, font scale 1.15, dark theme.
Result: no screen was seen and no action reached the phone.
Cause: the test tool's command sandbox failed to start: "Sandbox dependencies not available: socat not installed".
Running outside the sandbox is not allowed, so I did not try it.
No score, and no findings about the app. This is not a pass.

## Issues in the app
None recorded, because nothing was tested.

## Blocker in the test setup (not an app bug)
- Step: `python3 scripts/android/screen.py results/layla 01` (the first command).
- Happened: the command did not run (1 of 1).
- Fix: install `socat` on the runner and restart the run.

## Not covered
First start, the five-medicine table and lookup, Home, Inbox, Tasks, Chat, search, the new button, settings, layout and accessibility checks.
