# Sven: iPhone SE (3rd generation), iOS 26.5, largest accessibility text, dark, increase contrast, reduce motion, sv-SE
Goal reached in part: a note "Verktyg: hammare, sticksåg, hyvel" survived closing and reopening the app, and search listed it under Recent.
The list is in the title. My typing tool could not put text in the page body, so writing a list in the body is **not tested** and not reported as a bug.
Main problem: at this text size, controls and words collide or are cut off, and the last tour step shows no button without scrolling.
No crash or hang of Based was seen.

## Issues (most severe first)

### 1. Tour step 4 shows no choice or button on the first screen (major, 1 of 1)
Screenshots 04, 05, 06. Steps: Start on this device > Skip.
Happened: "Skip" lands on "How do you want to start?", which fills the screen with heading, text and art. There is no button and no clear scroll cue. The choices are far below (the scroll bar reports 7 pages).
Expected: at least one choice, or a way to continue, visible without scrolling.

### 2. Search and view-options icons are drawn on top of each other (major, every time seen)
Screenshots 07, 09 (Notes), 21 (Tasks). Steps: open the Notes list or Tasks.
Happened: the two icons overlap into one shape that reaches the right edge. I did not tap them to see which one responds.
Expected: two separate buttons, wrapped or moved into a menu if they do not fit.

### 3. Start and welcome screens: text squeezed and sliced above the large buttons (minor, 2 of 2 screens)
Screenshots 01, 02, 03. The heading is cut through mid-line ("start?"), and the text scrolls in less than half of the screen.
Expected: the buttons scroll with the text, or take less height.

### 4. Words and labels cut off (minor)
- "Created 28 De…" on every note (10, 11, 18)
- "Write so…" placeholder (10, 12)
- "Add icon" shows only "…" (11, 13)
- "All tas…" in the Tasks view picker (21)
- "Draft a mess…" and "No…" (for "No model") in a new chat, next to an oversized "@" (24)
- "Calendar" runs off the right edge under Places on Home (19)
- "Overview" breaks mid-word as "Overvi-ew" in Settings (30)

Expected: text wraps to a new line in full.

### 5. Tag icon overlaps the word "Tags" (cosmetic, every note)
Screenshots 10, 12, 18.

### 6. To-do circle clipped at the left edge, cursor drawn inside it (cosmetic, 1 of 1)
Screenshot 16. Steps: in an empty page body, tap the To-do button in the toolbar.

### 7. Small touch targets (minor)
Back/Home and "…" are 36x36 pt, the top tabs are 36 to 39 pt wide or high, and search "Cancel" is 36 pt high (07, 19, 23). 44 pt is expected, especially for an older user.

### 8. Controls with no accessible name (minor)
View options, the "+" next to Connected, and "Add and options" in chat have an unnamed button (07, 10, 21, 24). VoiceOver itself was not run.

## Sven's opinion
"The letters are big, good. My note was still there when I came back. But things lie on top of each other, words stop halfway, and after I pressed Skip I saw only a question and no button. I thought it was stuck."

Score: 5/10
