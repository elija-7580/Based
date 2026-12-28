# Sven: Based on iPhone SE (3rd gen), iOS 26.5

Device: 375x667 pt, largest accessibility text, dark, increase contrast, reduced motion, sv-SE.
The tool list could be saved and was still there after a relaunch, but only in the page **title**.
Body text could not be tested: the typing tool deletes before it pastes, and that sent the text to the title (probably the tool, not the app).
No Based crash was seen. A `searchd` crash report appeared (17), which is an iOS system process.
Main problems: the calendar month is cut off, the floating bottom bar sits over text, and controls are hidden with no cue.

## Issues, most severe first

1. **Calendar month is cut to "Decem..."** (29). Severity: minor. 1 of 1.
   Steps: Home, "M" menu, Calendar.
   Happened: the three header icons leave too little room for the month.
   Expected: the full month name, or a short form such as "Dec", or the icons on their own row.

2. **Floating bottom bar sits on top of text** (07, 11, 18, 19, 22, 24). Severity: minor. Seen on every screen with long content.
   Steps: open Welcome, Home, Inbox or Chat.
   Happened: large text runs behind Search, "No model yet" and the pencil and shows through them, so both are hard to read, even with increase contrast on. Tasks could be scrolled clear (21); the other screens were not scrolled to the end.
   Expected: a solid background behind the bar, or content that stops above it.

3. **The New menu opens scrolled to the bottom** (08). Severity: minor. 1 of 1.
   Steps: open a page, tap the pencil.
   Happened: only New project, event, task and page show. "Quick note" is above the top edge and nothing hints at it.
   Expected: the menu opens at the top, or shows that there is more.

4. **Start and tour screens hide text and choices below the fold** (01, 03, 04, 05). Severity: minor. 3 of 3 screens.
   Steps: first launch.
   Happened: paragraphs are cut behind the buttons. On "How do you want to start?" the headline fills the screen, and "Start empty" needs several swipes.
   Expected: a smaller headline at the largest sizes and a visible scroll cue.

5. **The title keeps pasted line breaks** (11, 14, 16, 17). Severity: minor. 3 of 3 pastes, using the tool's paste.
   Steps: paste a five-line list into a page title.
   Happened: the title becomes five huge lines that fill the screen and push the body out of view. Search and Home shorten it to "Hammare Såg Stä...".
   Expected: line breaks become spaces, or the extra lines move to the body.

6. **A new page leaves almost no room to write** (09). Severity: minor. 1 of 1.
   Happened: "Add icon", the title and "Created 28 Dec 2026" on two lines push "Write something..." to the keyboard's edge.
   Expected: the date is smaller, or the page scrolls up to the cursor.

7. **Small touch targets** (07, 18, 27). Severity: minor. Seen on most screens.
   Back, Home, comments, menu and the top tabs are 36 to 38 pt, under Apple's 44 pt. They also stay small at the largest text size.

8. **Formatting toolbar** (10, 13, 15). Severity: cosmetic. 3 of 3.
   Parts of the bottom bar peek out behind it. Strikethrough and Code are off screen with no scroll cue.

9. **The to-do circle sits outside the page margin** (15). Severity: cosmetic. 1 of 1.
   It starts about 10 pt from the edge, while the title and date start about 21 pt in.

10. **Light strip behind the status bar over dark content** (05, 06). Severity: cosmetic. 2 of 2.
    On the last tour step, the lavender strip stays after the lavender header has scrolled away.

Accessibility check: the filter button on Inbox, Tasks, Chat and Calendar was listed with no name (19, 20, 22, 29). A "View options" text sits beside it in the list, so check this with VoiceOver.

Not tested: body text and ticking off items, mail, voice notes, and calendar events.

## Sven's opinion

"I found my tools again after closing it, good. The big letters work in most places. But the buttons at the bottom lie on top of the words, the month says 'Decem', and I had to push and push to find 'Start empty'."

**Score: 6/10**
