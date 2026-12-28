# Grace: Based on Pixel 7, Android 15, 200 % font (x2.0), light, high contrast text, en-US

- Goal reached: I wrote "Shopping list" with three tick boxes, ticked Milk, force-stopped the app and reopened it. The note and the tick were still there (10, 12, 13).
- No crashes and no blockers. All main buttons I used could be reached, and the screens I scrolled (tour, start options, Settings) did scroll.
- Worst fit problems: the tab names are cut to "Ho…", "In…" and "Ta…", and the More menu rows run into each other.
- Checked: first start, note, Home, Inbox, Tasks, Chat, search, New menu, event form, Calendar, Settings, Appearance, Ask Based.
- Not checked: the Mail, Library and Agents screens, and saving an event or task.

## Issues

### 1. Tab names at the top are cut off (major)
- Screens: 14, 15, 16, 20
- Steps: open Home, then Inbox, then Tasks.
- Happened: the selected tab reads "Ho…", "In…" or "Ta…". "Chat" fits (17).
- Expected: the whole word, or an icon alone.
- How often: every visit to these three tabs (Home 2 of 2, Inbox 1 of 1, Tasks 1 of 1).

### 2. More menu is crammed, rows run into each other (minor)
- Screen: 21
- Steps: Home, then "..." at the top right.
- Happened: each description ends directly against the next item's title, with no gap or divider. The icons sit between the title and description, so it is hard to see which text belongs together.
- Expected: space or a line between Agenda, Print briefing, Customize Home and Settings.
- How often: 1 of 1.

### 3. Bottom bar floats on top of text and rows (minor)
- Screens: 06, 22, 26
- Steps: open "Welcome to Based", Settings or Appearance, and look at the bottom.
- Happened: the search button, "No model yet" box and pencil cover lines of text and rows ("Appearance" in 22, "Calm mode" in 26). Text shows between the buttons and under the home bar. I tapped where "Appearance" was and "Ask Based" opened instead (22, 23). Scrolling brought the row into view (25).
- Expected: a solid or faded background behind the bar, so covered content does not look tappable.
- How often: 3 of 3 screens with long content.

### 4. Ask Based leaves very little room for suggestions (minor)
- Screens: 23, 24
- Steps: tap "No model yet". The keyboard opens by itself.
- Happened: the picture fills the space and "What is on today?" is sliced in half behind the input box. After scrolling, the third suggestion is sliced instead. At most two are fully readable.
- Expected: a smaller or hidden picture at large text sizes, so the suggestions show first.
- How often: 1 of 1.

### 5. Calendar hour numbers and weekday letters stay small (minor)
- Screen: 29
- Steps: open the Calendar.
- Happened: the hours and weekday letters are tiny compared with all other text at 200 %, and the grid lines are very faint despite high contrast text.
- Expected: labels that follow the font size.
- How often: 1 of 1.

### 6. 24-hour times on an en-US phone (cosmetic)
- Screens: 28, 29
- Happened: the event form and Calendar show "05:00" and "17:00", while the phone's status bar shows "4:14".
- Expected: the same clock style as the phone.
- How often: 2 of 2 screens.

### 7. Formatting toolbar hides buttons with no hint (cosmetic)
- Screens: 09, 11
- Happened: Code, Link, Color, Outdent and Indent are off screen. A sideways swipe shows them, but nothing suggests that.
- Expected: a half-visible button or a fade at the edge.
- How often: 1 of 1.

### 8. Small blue fragment on the Tasks "View options" icon (cosmetic)
- Screen: 16
- Happened: a tiny blue arc sits at the top right of the icon and looks like a clipped dot.
- Expected: a whole dot, or nothing.
- How often: 1 of 1.

## Accessibility check
- Touch targets under 48 dp: "Page comments" (44x48), "Search this list", "View" and "Search events" (44x48), "Close" on sheets (48x46), "Add icon" (45 high) and the empty writing line (38 high).
- Controls with no name: unnamed fields in the page editor (08, 09, 10).

## Grace's opinion
"The big letters mostly work, and I could make my shopping list and find it again. I did not like 'Ho…' at the top, because I had to guess. The little menu was one jumble of words. The buttons at the bottom sit on top of things, and I once got a question box when I wanted something else."

**Score: 8 / 10**
