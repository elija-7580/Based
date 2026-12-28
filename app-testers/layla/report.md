# Layla: Based on Pixel 6, Android 15, ar-EG, dark, font x1.15
Goal reached: a table of five medicines with Amount and Expiry columns, one row filled (500, Dec 31), found again by search. The other four rows were left empty.
No crash and no blocker. Home, Inbox, Tasks, Chat, new menu, Settings and Calendar showed no cut text or off-screen buttons; search was checked too.
The weak spot is building the table: it opens as a list, adding columns is buried, and I could not name it.
The layout stays left-to-right in English (expected). Small layout and accessibility faults are listed below.

## Issues (most severe first)

1. **The table I made could not be renamed** (minor). Screens 11, 17, 32, 33, 34.
   Steps: page > type /table > Database > open the block > tap "Untitled".
   Happened: nothing opens; the page menu has no Rename. The table stays "Untitled", also on Home (35).
   Expected: tapping the title edits it. Tapped 2 of 2 times with no result. Long press and other routes were not tried.
2. **A block labelled "Table" opens as a "List" without columns** (minor). Screens 10, 11, 16.
   Steps: /table > Database > open the block.
   Happened: the block says "Table · 0 pages", the view is "List". I had to use View options > Show as table. Expected: a table. 1 of 1.
3. **Adding a column is hard to find** (minor). Screens 17-20.
   Happened: the table view has no "add column" control. The route I found is View options > View settings > Properties > New property.
   Expected: a + at the end of the header row. 1 of 1.
4. **Week starts on different days** (minor). Screens 29, 41.
   Happened: the date picker starts on Monday, the calendar strip on Saturday. Expected: the same first day in both. 1 of 1.
5. **Date picker days are labelled "not loaded yet" for screen readers** (minor). Screen 29 element list, e.g. "Tuesday, 1 December, not loaded yet", on every day of the month. Not checked with TalkBack. 1 of 1.
6. **Touch targets under 48 dp** (minor, accessibility check). Screens 06, 08, 17, 18, 27, 29, 41: Page comments, Add icon, the empty editor line (31 dp high), Search this list, sheet Close and Done, Tags and Amount property rows, Previous month, calendar View and Search events.
7. **Controls with no name** (minor, accessibility check). Screens 08, 09, 10, 15, 34: editor fields and one item at the bottom of the page menu.
8. **"New property" sheet runs into the status bar and cuts the clock** (cosmetic). Screen 22, keyboard open. 1 of 1.
9. **New columns are off-screen with no clear hint** (cosmetic). Screens 25, 26: only Name and Tags show; Amount and Expiry appear after a sideways swipe.
10. **"Save as template…" has no icon and is out of line** with the other menu items (cosmetic). Screen 34. 1 of 1.
11. **Status bar stays lilac after the tour header scrolls away** (cosmetic). Screen 05. 1 of 1.

## Layla's opinion
"Typing my five medicines was quick, and search found Paracetamol at once. But I expected a table and got a list, then had to hunt for where to add an amount and a date, and my table is still called Untitled. In dark mode everything was easy to read."

**Score: 7/10**
