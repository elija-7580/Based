# Grace: Pixel 7, Android 15, 200 % font, light, high contrast text, en-US

1. Goal reached: the "Shopping" note with Milk, Bread and Apples was written, Milk ticked, and it came back after closing and reopening the app (09-13).
2. No crash and no blocker. Most screens wrap and scroll well at this text size.
3. The clearest layout fault: the Chat icon in the top bar is cut off and runs into the "..." button on Home and Tasks.
4. The rest is small: tight checkboxes, faint or small details, a few touch targets under 48 dp.
5. Seen: first start, note, Home, Inbox, Tasks, Chat, search, Calendar, new event, new task, settings, workspace menu.

## Issues

### 1. Chat icon in the top bar is cut off next to "..." (minor, visibly broken)
- Screenshots: 14, 16, 19, 26
- Steps: at 200 % font, open Home or the Tasks tab.
- Happened: only the left part of the speech bubble shows; its right side is hidden at the "..." button. On the Inbox tab the same icon is whole (15).
- Expected: the whole icon, with space between it and "...".
- How often: every Home and Tasks view (4 of 4 screenshots listed). Tapping the visible part still opened Chat (17).

### 2. Checkboxes touch the text (cosmetic)
- Screenshots: 06, 09, 10, 13
- Steps: make a checklist, or open "Welcome to Based".
- Happened: there is almost no gap between the circle and the first letter ("Milk", "Bread").
- Expected: a clear gap, as in the new-task row (26).
- How often: every checklist line.

### 3. Some details are hard to see for low vision (cosmetic)
- Screenshots: 08, 22, 23
- Happened: calendar hour lines are barely visible and the hour labels and day letters are small. The "All day" switch (off) is white on very light grey. The "Write something…" placeholder is as black as real text.
- Expected: stronger lines and switch outline with high contrast on, and a placeholder that looks different from typed text.
- How often: each time those screens were opened.

### 4. Touch targets under 48 dp (cosmetic, from the accessibility check)
- Screenshots: 06, 08, 16, 22, 23
- "Page comments" 44x48, "Search this list" 44x48, calendar "View" and "Search events" 44x48, "Add icon" 139x45, sheet "Close" 48x46, empty page text area 411x38.
- The check also reported controls without a name in the page editor (08, 09, 13). I could not match them to anything visible.

### 5. "Templates" has no icon in the workspace menu (cosmetic)
- Screenshot: 27
- Steps: Home, tap "M".
- Happened: "Templates" starts further left than all other entries.
- Expected: an icon, or the same indent. How often: 1 of 1.

## Seen, not counted as issues
- The Chat tab has no "..." button (17, 18), unlike Home and Tasks. It may be intended.
- The formatting bar above the keyboard holds more buttons than fit. It scrolls sideways (11), but nothing hints at that.

## Grace's opinion
"I could read nearly everything, and my list was still there when I came back. That is what I care about. The little speech bubble at the top looks broken, and the circles sit right against the words. The first screens are a lot of reading about agents before I can write 'milk'."

**Score: 8 / 10**
