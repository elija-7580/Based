# Layla: Pixel 6, Android 15, Arabic (ar-EG), font x1.15, dark
Setup was quick, and search found a medicine at once.
The database table only offered Name and Tags: I found no way to add an Amount or Date column on the phone.
A "Simple table" does allow a third column, but I filled only a few cells of it and did not finish five rows with amount and date there.
Because the phone is right-to-left, menu text is scrambled: "…Share", "words · Edited just now 0".
No cut-off or unreachable buttons seen on Home, Inbox, Tasks, Chat, Search, Calendar or Settings (first screen of each only).

## Issues

### 1. No way to add Amount or Date columns to a database table (major)
- Screenshots: 10, 14, 17, 18, 19, 20, 25, 26, 27
- Steps: New page, type `/table`, choose Database, open it, View options > Show as table, add rows. Then look in View options > View settings > Properties, at the right of the table header, in a row's page and in the page menu.
- Happened: only Name and Tags exist. Properties offers Show all, Hide all and toggles, with no "Add property". Swiping the table sideways and tapping the Tags header showed nothing new.
- Expected: an "Add column / property" control with a date and a number type.
- Frequency: every place I checked; one database. I may have missed a hidden gesture.

### 2. Right-to-left direction scrambles English text in the page menu (minor)
- Screenshots: 23, 24, 27
- Steps: with the phone in Arabic, open the "…" menu of a page or a database.
- Happened: the ellipsis is in front of the words ("…Share", "…Move to", "…Export", "…Add to Dev Log", "…Assign to agent", "…Find related passages"). The footer reads "words · Edited just now 0" instead of "0 words · Edited just now".
- Expected: "Share…" and "0 words · Edited just now".
- Frequency: 2 of 2 menus opened (ellipsis); footer count seen 1 of 1.

### 3. Screen reader label in Arabic among English labels (cosmetic)
- Screenshots: 18, 19 (element list, not visible on screen)
- Steps: open View options > View settings.
- Happened: the sheet's close area is labelled "إغلاق الورقة", while "Close", "Done" and the rest are English.
- Expected: one language.
- Frequency: 2 of 2 sheet screens.

### 4. Touch targets under 48 dp (cosmetic)
- Screenshots: 06, 08, 12, 18, 19, 44 (accessibility check)
- "Page comments" 44x48, "Search this list" 44x48, "Add icon" 93x41, sheet "Close"/"Back" 48x46 and "Done" 58x46, calendar "View" and "Search events" 44x48.
- Also flagged: unnamed controls, e.g. the empty body field on a new page (08, 21).

## Not judged
- In a simple table, the Enter key sent by the test tool left the table and wrote the values as plain lines (33). That is not the on-screen key, which moved to the cell below (34), so I do not report it.

## Layla's opinion
"Writing the names was fast and search found Metformin straight away. But I need an amount and a date next to each medicine, and the table gave me 'Tags'. The dots at the wrong end of the menu words look careless on an Arabic phone."

Score: 6/10
