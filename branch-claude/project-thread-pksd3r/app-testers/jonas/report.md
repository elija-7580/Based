# Based, persona jonas (engineer, German iPad, large text, odd input)

1. Device: iPad Air 11-inch (M3), iOS 26.5, text size accessibility-medium, light, de-DE, portrait.
2. Done: start, a table of five tools with names and two visible prices, sorted by name, one page, then Home, Inbox, Tasks, New, search and settings.
3. Not done: the date column, sorting by price, Calendar and Chat (action budget). One name was emptied by my typing tool, so four named rows remain.
4. Good: no crash, the data survived a relaunch, umlauts and long words were handled, Ö sorts correctly.
5. Main problems: the large text setting is ignored, and cells and fields often need two taps.

## Issues (most severe first)

### 1. The large text setting is ignored (major)
- Screenshots: 02, 03, 04, 38, 41; compare the system menus in 24 and 34.
- Steps: set the text size to accessibility-medium, then open Based.
- Happened: text in Based stays small (grey descriptions are tiny), while iOS menus on the same screen are much larger.
- Expected: Based's text grows with the system setting.
- How often: every screen.

### 2. One tap often does not open a cell or field (major)
- Screenshots: 14-20 (price cell), 27-28 (page title), 30-31 (page body), 10-11 (add column).
- Steps: in a table with a Number column, tap an empty price cell once. On a new page, tap the title or body once.
- Happened: a price cell only highlighted its row. Before a relaunch, the name editor of row 1 also stayed open after taps on other cells and on blank space. A double tap opened the price cell (20). The title and body showed a cursor only after a second tap. The first tap on "+" showed only a tooltip.
- Expected: one tap starts editing.
- How often: price cell failed on every single tap (4 of 4); title 1 of 1; body 1 of 1.

### 3. Prices show a decimal point on a German iPad (minor)
- Screenshots: 21, 22.
- Steps: type 12,50 into a Number column.
- Happened: it shows as 12.5 (3,99 shows as 3.99).
- Expected: 12,5 or 12,50.
- How often: 2 of 2.

### 4. Choosing a sort field also opens the Ascending/Descending picker (minor)
- Screenshots: 23, 24.
- Steps: tap the sort icon, then "Name".
- Happened: the sort panel appeared with the direction picker already open over it, apparently because the tap passed through.
- Expected: the sort is applied and the picker stays closed.
- How often: 1 of 1 (not repeated).

### 5. The keyboard covers the bottom of the New menu (minor)
- Screenshots: 05 (covered), 25 (full list without keyboard).
- Steps: tap "+" while the full on-screen keyboard shows.
- Happened: the entries below "New project" are hidden behind the keyboard. I did not test whether the list scrolls.
- Expected: the menu ends above the keyboard.
- How often: 1 of 1.

### 6. The add-column "+" is cut off at the right edge (minor)
- Screenshots: 12, 13, 21; Tasks header "Proje" in 39.
- Steps: add one Number column to a new table.
- Happened: only half of the "+" is visible, so a date column is hard to add. I did not test horizontal scrolling.
- Expected: the "+" is fully visible, or there is a clear sign that the table scrolls.
- How often: on every screenshot of the table after adding the column.

### 7. Search results cut titles badly (cosmetic)
- Screenshot: 42.
- Steps: create titles with a very long word and a family emoji, then open search.
- Happened: the shortened title shows only part of the family emoji, and the database title has an odd gap after the "...".
- Expected: one clean ellipsis that keeps emoji whole.
- How often: 1 of 1.

### 8. Desktop and phone wording on an iPad (cosmetic)
- Screenshots: 03, 04, 05, 10.
- Happened: "import more later with ⌘N", "Add property (⌥C)", shortcut badges, and help text that covers only "a phone" or "a computer".
- Expected: touch wording that fits a tablet.
- How often: every time these screens were shown.

## Notes, not counted as issues
- My typing tool could not write into an empty page (29, 30, 32, 33). The on-screen keyboard worked (36), so this is the tool.
- The same tool replaces the whole field, so my page text ended up in the title (37).
- The accessibility check flagged only iOS keyboard controls. Based's own controls did not appear in the element list, so VoiceOver support is worth a separate check.

## Jonas says
"Mein Werkzeugkasten passt rein: Umlaute, Emoji und mein Bandwurmwort haben nichts zerbrochen, und nach dem Neustart war alles noch da. Aber ich habe die Schrift groß gestellt, und die App ignoriert das. In der Tabelle tippe ich auf eine Zelle und nichts passiert, und meine Preise bekommen einen Punkt statt Komma."

**Score: 6 / 10**
