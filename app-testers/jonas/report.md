# Based, persona jonas (engineer, 45)

- Device: iPad Air 11-inch (M3) simulator, iOS 26.5, text size accessibility-medium, light theme, de-DE.
- Done: started on this device, built a five-tool table with German prices and a date, sorted it by name and by price.
- Not done: the page about one tool. I could not get text into any page body or new page title (cause unconfirmed, see the end).
- Worst problems: the chat opens with its header and close button off screen; the row side panel runs under the status bar; a sort dropdown opens twice.
- Good: "12,50", "1.299,00", "24.12.2026", umlauts, emoji and very long words in titles and cells were all accepted; the table was still there after relaunch.

## Issues (most severe first)

### 1. Chat opens with its header above the screen (major, 2 of 2)
Screenshots 51, 52, 53, 54.
Steps: open Inbox, tap "Ask your main agent" at the bottom.
Happened: "Main agent", the expand button and the close button are pushed off the top, behind the status bar. Only slivers show. It stays that way.
Expected: header below the status bar, close button reachable.
Workaround: tapping the status bar area scrolled the header back (53). A user is unlikely to guess this.

### 2. Row side panel ignores the status bar (major, 1 of 1 opening, stayed in 3 screenshots)
Screenshots 33, 34, 35.
Steps: open the table, tap the open icon on the row "Säge".
Happened: the panel's title starts at the very top, level with the clock line. The expand and close buttons sit against the Wi-Fi and battery icons.
Expected: the panel header starts below the status bar.

### 3. Sort property dropdown opens twice, overlapping (minor, 2 of 2)
Screenshots 26, 27, 31.
Steps: sort the table by Name, then in the sort panel tap the property dropdown.
Happened: two copies of the menu (Name, Tags, Preis, Date) lie on top of each other, offset sideways. The "Ascending" dropdown opened only once (29).
Expected: one menu.

### 4. Search for "Säge" also highlights "page" and "Pages" (minor, 1 of 1)
Screenshot 44.
Happened: below the correct row, four help pages are listed as "Best matches" with "page" highlighted.
Expected: only results containing Säge.

### 5. Column header cut: "Preis (..." (cosmetic, every time)
Screenshots 14 to 32. A nine-character column name does not fit at this text size, although the table has spare width.

### 6. Inbox title cut to "Notifica..." (cosmetic, 1 of 1)
Screenshot 50. The header is crowded by "No notifications", "For you" and "New idea".

### 7. Keyboard shortcut in onboarding text on a touch iPad (cosmetic, 1 of 1)
Screenshot 05: "You can import more later with ⌘N."

## Not confirmed (possibly the test tool, not Based)
Screenshots 34 to 46. Typing into the row's page body (side panel and full page) and into a new page's title and body left them empty, also after a relaunch and with a visible body cursor (45). The same tool worked in the database title, table cells and search. The tool selects all, deletes and pastes, which may not suit the page editor. Please try by hand on an iPad before treating it as a bug. It was not counted in the score.

## Looked at
Home (47), Tasks (48; the "Due" column runs off the right edge, probably scrollable), Settings (49), Inbox (50), Chat (51 to 54), search (44), create menu (07 to 09; it scrolls). Calendar, Mail and Trash were not opened. I went over the budget of about 45 actions.

The accessibility check flagged small targets and one unnamed key only in the iOS keyboard and its toolbar, not in Based.

## Jonas says
"The table is solid. It understood my German numbers and dates and swallowed my absurdly long words. But the chat opening with its close button somewhere above the screen, and a panel drawn into the clock, tell me nobody checked it on an iPad. And I never got my page about the saw written."

**Score: 6/10**
