# Grace: test NOT RUN (blocked by the test tooling)

Device requested: Pixel 7, Android 15, font scale 2.0, light theme, high contrast text, en-US.
Based was never seen or operated: no screenshots, no taps, 0 app actions.
Cause: every shell command failed before starting with "Sandbox is required but failed to initialize: Sandbox dependencies not available: socat not installed".
Running outside the sandbox is not allowed, so it was not attempted. The screen capture was tried 2 of 2 times with the same error.
This says nothing about Based, good or bad. Layout at 200 % font is untested.

## Issues in the app

None recorded, because nothing was tested.

## Blocker in the test environment

Install `socat` on the runner (or fix its sandbox setup), restart the session and run Grace again.

## Not covered

First start, the shopping note with three checkboxes, close and reopen, Home, Inbox, Tasks, Chat, search, the new button, settings and the accessibility check.

## Persona opinion and score

No opinion and no score: Grace never used the app.
