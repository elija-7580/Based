// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import android.content.Intent
import android.graphics.Point
import android.graphics.Rect
import android.os.Build
import android.os.SystemClock
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.StaleObjectException
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import java.io.ByteArrayOutputStream
import java.util.regex.Pattern
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TestName
import org.junit.runner.RunWith

/**
 * Taps through the installed app like a person: the same walks as on the iPhone (apps/mobile/ios/UITests), over the same
 * examples. Every step leaves a picture in /data/local/tmp/photos. ui-test.sh starts each test in an empty app, in light
 * and in dark. A miss is noted and the walk goes on, so that one run shows everything that is wrong.
 */
@RunWith(AndroidJUnit4::class)
class BasedUITest {
    private val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val look = InstrumentationRegistry.getArguments().getString("look") ?: "light"
    private val misses = mutableListOf<String>()
    @get:Rule val test = TestName()

    private fun launch(seed: Boolean = true, mail: Boolean = false, asks: Boolean = false) {
        context.startActivity(Intent(context, MainActivity::class.java).putExtra("seed", seed).putExtra("mail", mail).putExtra("asks", asks).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        if (!seed) return
        // The workspace lies behind the screens and is hidden from the test, so it says in its log that it is filled.
        val end = SystemClock.uptimeMillis() + 180_000
        while (!device.executeShellCommand("logcat -d -s chromium").contains("Examples ready")) {
            if (SystemClock.uptimeMillis() > end) { photo("stuck"); throw AssertionError("The examples did not load") }
            pause(1.0)
        }
        check(wait(id("tab-home"), 10) != null, "No places at the top")
        pause(1.5)
    }

    private fun pause(seconds: Double) = SystemClock.sleep((seconds * 1000).toLong())
    private fun photo(name: String) { device.executeShellCommand("screencap -p /data/local/tmp/photos/$look-$name.png") }
    private fun miss(what: String) {
        Log.e("BasedUITest", what)
        photo("miss-${test.methodName}-${misses.size + 1}")
        misses += what
    }
    private fun check(fine: Boolean, what: String) { if (!fine) miss(what) }

    // Tags of Compose arrive as plain ids, without the name of the app in front.
    private fun id(name: String): BySelector = By.res(Pattern.compile("(.*:id/)?" + Pattern.quote(name)))
    private fun ids(start: String): BySelector = By.res(Pattern.compile("(.*:id/)?" + Pattern.quote(start) + ".+"))
    /**
     * What is on the screen now. Android keeps what a screen of Compose said for a while and doesn't always notice that it is
     * another one: then the test looked for the places of Home while it still read the title of the agents.
     */
    private fun seen(what: BySelector): UiObject2? { fresh(); return device.findObject(what) }
    private fun fresh() { if (Build.VERSION.SDK_INT >= 34) InstrumentationRegistry.getInstrumentation().uiAutomation.clearCache() }
    private fun <T : Any> until(seconds: Int, look: () -> T?): T? {
        val end = SystemClock.uptimeMillis() + seconds * 1000
        while (true) {
            look()?.let { return it }
            if (SystemClock.uptimeMillis() > end) return null
            pause(0.25)
        }
    }
    private fun wait(what: BySelector, seconds: Int = 8): UiObject2? = until(seconds) { seen(what) }
    private fun gone(what: BySelector, seconds: Int = 8): Boolean = until(seconds) { if (seen(what) == null) true else null } == true

    /** First what is called so, then what mentions it. */
    private fun find(words: String, seconds: Int = 6): UiObject2? {
        val ways = listOf(By.text(words), By.desc(words), By.textStartsWith(words), By.descStartsWith(words), By.textContains(words), By.descContains(words))
        return until(seconds) { fresh(); ways.firstNotNullOfOrNull(device::findObject) }
    }
    private fun tap(it: UiObject2?, what: String): Boolean {
        val at = try { it?.visibleCenter } catch (_: StaleObjectException) { null }
        if (at == null) { miss("Missing: $what"); return false }
        device.click(at.x, at.y)
        pause(1.2)
        return true
    }
    private fun press(name: String, what: String = name) = tap(wait(id(name)), what)
    private fun row(words: String) = tap(find(words), words)
    private fun below(words: String): UiObject2? {
        repeat(8) { find(words, 1)?.let { found -> if (runCatching { found.visibleBounds.height() > 20 && found.visibleCenter.y < device.displayHeight * 0.85 }.getOrDefault(false)) return found }; up() }
        return find(words, 1)
    }
    private fun tab(name: String) {
        repeat(5) { if (seen(id("tab-$name")) == null) press("native-back", "back") }
        press("tab-$name", "capsule $name")
    }
    /** Home keeps where it was. The capsule leads to its top. */
    private fun home(words: String) { tab("home"); press("tab-home"); tap(below(words), words) }
    /** Swipes a row aside and taps its outer action, which a screen reader finds among the actions of the row instead. */
    private fun aside(words: String, picture: String) {
        val y = find(words)?.visibleCenter?.y ?: return miss("Missing: $words")
        drag(at(0.85, 0.0).apply { this.y = y }, at(0.45, 0.0).apply { this.y = y }, 40)
        photo(picture)
        at(0.95, 0.0).let { device.click(it.x, y) }
        pause(1.2)
    }
    private fun create() = press("native-create", "the button for something new")
    private fun search(words: String, name: String = words) {
        press("native-search", "the search")
        type(words)
        pause(1.0)
        // The field says the same words and stands above what it found.
        val field = wait(id("search-field"))?.visibleBounds?.bottom ?: 0
        var hit: UiObject2? = null
        for (i in 0..20) { fresh(); hit = device.findObjects(By.textStartsWith(name)).firstOrNull { runCatching { it.visibleCenter.y > field }.getOrDefault(false) }; if (hit != null) break; pause(0.3) }
        tap(hit, name)
    }

    private fun drag(from: Point, to: Point, steps: Int = 25) { device.swipe(from.x, from.y, to.x, to.y, steps); pause(0.8) }
    private fun at(x: Double, y: Double) = Point((device.displayWidth * x).toInt(), (device.displayHeight * y).toInt())
    /** With the keyboard open a swipe further down would write a word. */
    private fun up() = if (keyboard()) drag(at(0.5, 0.5), at(0.5, 0.2), 40) else drag(at(0.5, 0.7), at(0.5, 0.35), 40)
    private fun down() = drag(at(0.5, 0.35), at(0.5, 0.75), 12)
    private fun hold(what: UiObject2?, name: String) {
        val at = what?.visibleCenter ?: return miss("Missing: $name")
        device.swipe(at.x, at.y, at.x, at.y, 180)
        pause(0.8)
    }

    /** Key by key, as the keyboard does it. */
    private fun type(words: String) {
        words.split("\n").forEachIndexed { i, line ->
            if (i > 0) { device.pressEnter(); pause(0.5) }
            if (line.isNotEmpty()) device.executeShellCommand("input text ${line.replace(" ", "%s")}")
        }
        pause(0.5)
    }
    private fun keyboard() = device.executeShellCommand("dumpsys input_method").contains("mInputShown=true")
    /** The back gesture closes a menu, a sheet or the keyboard, and leaves the app only on Home. */
    private fun back() { device.pressBack(); pause(1.0) }

    @After fun verdict() {
        val all = misses.toList()
        if (all.isNotEmpty()) {
            val seen = ByteArrayOutputStream().also { runCatching { device.dumpWindowHierarchy(it) } }.toString().replace(Regex(" (index|package|checkable|focusable|scrollable|long-clickable|password|NAF|drawing-order|hint|display-id|selected|checked|focused)=\"[^\"]*\""), "")
            seen.chunked(3500).take(20).forEach { Log.e("BasedUITest", it) }
        }
        assertTrue(all.joinToString("\n", "\n"), all.isEmpty())
    }

    @Test fun firstStart() {
        launch(seed = false)
        val begin = wait(id("start-begin"), 90)
        pause(1.5)
        photo("00-start")
        check(seen(id("native-create")) == null, "There are bars before the workspace exists")
        tap(begin, "Start on this device")
        for (step in 1..6) {
            val next = wait(id("start-next")) ?: break
            photo("00-tour-$step")
            runCatching { next.visibleCenter }.getOrNull()?.let { device.click(it.x, it.y) }
            pause(1.5)
        }
        photo("00-tour-end")
    }

    /** The first start beyond its straight way: a workspace that exists already, the finger in the tour, the choice at its end. */
    @Test fun start() {
        launch(seed = false)
        photo("90-start-launch")
        check(wait(id("start-begin"), 90) != null, "The first question is not drawn by Compose")
        pause(2.0)
        photo("90-start-question")

        press("start-join", "Open an existing workspace")
        check(wait(id("start-field-url")) != null, "No field for the address")
        photo("91-start-join")
        check(seen(id("start-send"))?.isEnabled == false, "Connect without an address")
        press("start-field-url", "the address")
        type("https://sync.example.invalid\n")
        pause(0.8)
        type("bdo_test")
        // The field stays open under the finger and is covered once it is left.
        check(find("bdo_test", 3) != null, "What was typed is gone, or covered while it is written")
        check(keyboard(), "The keyboard went while typing")
        check((seen(id("start-send"))?.visibleCenter?.y ?: device.displayHeight) < device.displayHeight * 0.75, "The button lies below the keyboard")
        photo("91b-start-join-keyboard")
        press("start-field-url", "the address")
        check(gone(By.text("bdo_test"), 5), "The token stays in the open")
        photo("91d-start-join-covered")
        press("start-field-token", "the token again")
        check(keyboard(), "The keyboard went with the covered field")
        photo("91e-start-join-again")
        if (keyboard()) back()
        tap(below("Sign in with email"), "Sign in with email")
        check(wait(id("start-field-email")) != null, "No field for the email")
        photo("91c-start-account")
        if (keyboard()) back()
        back()
        check(wait(id("start-begin")) != null, "The way back of Android does not lead back")
        pause(1.0)

        press("start-begin", "Start on this device")
        check(wait(id("start-next"), 30) != null, "The tour is not drawn by Compose")
        pause(1.0)
        photo("92-start-tour")
        drag(at(0.85, 0.55), at(0.12, 0.55))
        check(find("Your data stays on this device") != null, "The finger does not lead on")
        pause(1.0)
        photo("92b-start-tour-data")
        press("start-back", "Back")
        check(gone(id("start-back")), "Back did not lead to the first step")
        press("start-skip", "Skip")
        check(wait(id("start-tasks")) != null, "No templates")
        photo("93-start-choice")
        up()
        photo("93b-start-choice-below")
        press("start-tasks", "the template")
        check(gone(id("start-tasks"), 15), "The start stays after the choice")
        pause(1.0)
        photo("94-start-done")
    }

    @Test fun walk() {
        launch()
        check(wait(id("home-date")) != null, "Home does not begin with the day")
        photo("01-home")
        up()
        photo("02-home-scrolled")
        press("tab-home")
        check(seen(id("home-date")) != null, "The capsule did not lead to the top")
        press("native-places")
        check(find("Settings") != null, "The other places are missing")
        photo("02b-places")
        back()
        create()
        check(find("New project") != null, "The menu for something new did not open")
        photo("03-new-menu")
        back()

        tab("notifications")
        photo("04-inbox")
        aside("Book the studio for 14 January", "04b-inbox-swipe")
        check(gone(By.textStartsWith("Book the studio for 14 January")), "The hidden request stays")
        row("Send the issue to 240 readers")
        photo("05-request")
        // Without a mail account nobody can check who gets it, so the mail must not be allowed.
        check(find("Deny") != null, "The decision is cut off")
        row("Close")
        check(gone(id("native-approval")), "The sheet stays open")

        tab("tasks")
        photo("06-tasks")
        create()
        check(wait(id("list-entry")) != null, "No field for a new task")
        type("Order the paper samples\n")
        photo("06b-task-entry")
        check(seen(id("list-entry")) != null, "Return closed the field")
        type("Pick a cover for January\n\n")
        check(gone(id("list-entry")), "An empty Return did not close the field")
        check(find("Pick a cover for January") != null, "The second task is missing")
        row("Complete Order the paper samples")
        check(find("Undo") != null, "No way back after ticking off")
        photo("06c-task-done")
        row("Undo")
        check(find("Complete Order the paper samples") != null, "Undo did nothing")
        hold(find("Pick a cover for January"), "the task")
        check(find("Priority") != null, "The menu of the row has no Priority")
        photo("06e-task-menu")
        back()
        press("list-view", "the views")
        row("Board")
        pause(1.0)
        photo("06f-task-board")

        tab("home")
        search("Content plan")
        check(wait(id("list-view"), 10) != null, "The database is not drawn by Compose")
        photo("07-database")
        back()
        check(wait(id("tab-home")) != null, "The back gesture did not lead home")
        home("Library")
        check(wait(id("list-options"), 10) != null, "The library is not drawn by Compose")
        photo("07c-library")
        press("list-options", "the options")
        photo("07d-library-options")
        back()
        home("Launch plan")
        check(wait(By.desc("Page comments"), 15) != null, "The page did not open")
        photo("08-page")
        tap(wait(By.desc("Page menu")), "the page menu")
        check(find("Version history") != null, "The page menu did not open")
        photo("11-page-menu")
        back()
        press("native-back", "back")

        press("native-ask", "Ask Based")
        photo("09-ask")
        check(wait(id("native-ask-field")) != null, "No field to ask")
        type("What about @Lau")
        pause(1.2)
        photo("09b-ask-mention")
        row("Close")
        home("When does the lease")
        photo("12-answer")
        row("Close")

        press("native-search", "the search")
        check(keyboard(), "Search opened without the keyboard")
        photo("10-search")
        type("lease")
        pause(1.2)
        photo("10b-search-results")
        row("Cancel")
        check(wait(id("tab-home")) != null, "The search did not lead back to Home")
        photo("14-home-again")
    }

    @Test fun views() {
        launch()
        search("Content plan")
        check(wait(id("list-view"), 10) != null, "The database is not drawn by Compose")
        for ((name, file) in listOf("Month" to "40-month", "Cards" to "41-cards", "Plan" to "42-plan")) {
            press("list-view", "the view")
            row(name)
            pause(1.0)
            photo(file)
            up()
            photo(file + "-below")
            down()
        }
        row("January issue")
        pause(1.5)
        photo("43-row")
    }

    /** What the text of a page says, its lines apart by "|". */
    private fun said() = runCatching { seen(id("page_text"))?.text }.getOrNull().orEmpty().replace("\n", "|")
    private fun says(words: String) { for (i in 0..20) { if (said() == words) return; pause(0.25) }; miss("The page says “${said()}” instead of “$words”") }

    @Test fun page() {
        launch()
        search("Studio move")
        check(wait(id("page_text"), 15) != null, "The page is not drawn by Android")
        pause(1.5)
        photo("20-page")
        up()
        photo("20b-page-below")
        press("native-back", "back")

        search("Interview questions")
        val text = wait(id("page_text"), 15)
        check(text != null, "The empty page is not drawn by Android")
        photo("21-page-empty")
        tap(text, "the text")
        check(keyboard(), "No keyboard for the page")
        type("Ask about the studio\n- Light\nHeating\n\n## Costs\nRent and van")
        photo("21b-page-written")
        says("Ask about the studio|Light|Heating|Costs|Rent and van|")
        type("\n/to-do")
        photo("21c-page-slash")
        press("page-suggestion", "the first block offered")
        type("Call the owner")
        press("page-Bold", "Bold")
        type(" today")
        type("\nSee @Launch")
        pause(1.2)
        photo("21d-page-mention")
        press("page-suggestion", "the page to mention")
        says("Ask about the studio|Light|Heating|Costs|Rent and van|Call the owner today|See Launch plan |")
        press("page-Turn into", "Turn into")
        photo("21f-page-turn")
        row("Quote")
        photo("21h-page-turned")
        // The bar slides. Colour stands behind its edge.
        seen(id("page-bar"))?.visibleBounds?.let { drag(Point(it.left + it.width() * 3 / 5, it.centerY()), Point(it.left + 40, it.centerY())) }
        press("page-Color", "Color")
        photo("21i-page-color")
        press("page-Color", "Color")
        row("Hide keyboard")
        check(!keyboard(), "The keyboard stays")
        photo("21g-page-read")
        val written = said()
        press("native-back", "back")
        search("Interview questions")
        check(wait(id("page_text"), 15) != null, "The page did not open again")
        pause(1.0)
        check(said() == written, "What was written is not what came back: “${said()}”")
        press("native-back", "back")
    }

    @Test fun row() {
        launch()
        search("Schmid Removals")
        check(wait(id("field-Status"), 15) != null, "The properties are not drawn by Compose")
        pause(1.0)
        photo("30-row")
        press("field-Status", "Status")
        photo("30b-row-status")
        row("Booked")
        check(find("Booked") != null || wait(id("field-Status"))?.contentDescription != null, "The status did not change")
        press("field-Date", "Date")
        photo("30c-row-date")
        row("Done")
        press("field-Price", "Price")
        check(wait(id("row-write")) != null, "No field for the price")
        photo("30d-row-price")
        row("Close")
        press("field-Offers", "Offers")
        check(find("Storage") != null, "The offers are missing")
        photo("30e-row-find")
        row("Done")
        up()
        photo("30f-row-below")
        press("native-back", "back")

        tab("tasks")
        create()
        check(wait(id("list-entry")) != null, "No field for a new task")
        type("Plan the moving day\n\n")
        row("Plan the moving day")
        check(wait(id("page_text"), 15) != null, "The task is not a page of Android")
        photo("31-task")
        repeat(4) { if (seen(id("row-add-subtask")) == null) up() }
        press("row-add-subtask", "Add a sub-task")
        type("Label the boxes\nWrap the glasses\n")
        row("Close")
        for (name in listOf("Label the boxes", "Wrap the glasses")) check(find(name) != null, "The sub-task “$name” is missing")
        check(!keyboard(), "The page below the sheet took the keyboard")
        repeat(4) { if (seen(id("row-comment")) == null) up() }
        press("row-comment", "Write a comment")
        type("The van comes at nine.")
        photo("31b-task-comment")
        row("Send")
        check(find("The van comes at nine.", 8) != null, "The comment is missing")
        photo("31c-task-below")
    }

    @Test fun calendar() {
        launch()
        search("Calendar")
        fun show(name: String) { press("calendar-view", "the view"); row(name); pause(1.0) }
        check(wait(id("calendar-view"), 15) != null, "The calendar is not drawn by Compose")
        show("Day")
        photo("50-day")
        row("Layout review")
        check(find("Bring the printed pages") != null, "The event does not show its notes")
        photo("51-event")
        press("form-save", "Edit")
        check(wait(id("form-title")) != null, "No form")
        photo("52-event-form")
        press("form-title")
        device.pressKeyCode(android.view.KeyEvent.KEYCODE_MOVE_END)
        type(" with Ana")
        photo("52b-event-writing")
        press("form-save", "Save")
        check(find("Layout review with Ana", 10) != null, "The new title did not arrive")
        photo("53-changed")
        drag(at(0.85, 0.6), at(0.15, 0.6), 10)
        check(find("Site visit") != null, "The next day did not come")
        photo("54-tomorrow")
        press("calendar-today", "Today")
        create()
        check(wait(id("form-title")) != null, "No form for a new event")
        photo("55-new-event")
        type("Pick up the proofs")
        press("form-save", "Add")
        check(gone(id("form-save")), "The form stayed")
        for ((name, file) in listOf("3 days" to "56-days", "Month" to "57-month", "List" to "58-list")) { show(name); photo(file) }
    }

    @Test fun mail() {
        launch(mail = true)
        search("Mail")
        check(wait(id("list-view"), 15) != null, "Mail is not drawn by Compose")
        check(find("Quarterly numbers are in", 10) != null, "The mails are missing")
        photo("60-mail")
        aside("Contract draft v3", "60b-mail-swipe")
        check(gone(By.textContains("Contract draft v3")), "The archived mail stays")
        press("list-view", "the mailboxes")
        photo("60c-mailboxes")
        back()
        row("Floor plan and room list")
        check(wait(id("message-head"), 10) != null, "The conversation is not drawn by Compose")
        photo("61-thread")
        press("message-details", "Details")
        photo("61b-thread-details")
        press("message-details", "Details")
        up()
        photo("61c-thread-files")
        row("More")
        row("Print…")
        check(wait(By.pkg("com.android.printspooler"), 15) != null, "The print window of Android does not open")
        pause(2.0)
        photo("61d-print")
        back()
        check(wait(id("native-back")) != null, "No way back from printing")
        press("native-back", "back")
        tap(below("The Weekly Brief"), "the newsletter")
        pause(2.0)
        photo("63-newsletter")
        up()
        photo("63b-newsletter-below")
        press("native-back", "back")
        tap(below("Offsite planning"), "the long conversation")
        photo("64-conversation")
        press("thread-reply", "Reply")
        check(wait(id("compose-text")) != null, "No sheet to write in")
        pause(1.0)
        photo("65-reply")
        press("compose-text")
        type("I bring the markers.")
        press("compose-send", "Send")
        check(gone(id("compose-text"), 10), "The answer was not sent")
        photo("65b-sent")
        press("native-back", "back")

        create()
        check(wait(id("people-to")) != null, "No field for the addresses")
        pause(0.8)
        type("lena")
        pause(1.0)
        photo("66-people")
        press("people-suggestion", "the person offered")
        type("nobody\n")
        check(find("Not an email address") != null, "A word was taken for an address")
        photo("66b-wrong-address")
        repeat(6) { device.pressDelete() }
        check(find("Lena Hoffmann") != null, "Deleting the word took the address before it")
        press("compose-subject", "Subject")
        type("Room list")
        press("compose-text", "the text")
        type("Hi Lena,\nthe list is in the folder.")
        photo("66c-written")
        row("Close")
        check(find("Save draft") != null, "What was written goes without a question")
        photo("66e-keep")
        row("Save draft")
        check(gone(id("compose-text")), "The sheet stays after saving")

        press("list-options", "the options of the list")
        row("Select")
        check(wait(id("pick-title")) != null, "Nothing can be chosen")
        for (at in 0..1) { fresh(); tap(device.findObjects(id("pick-row")).getOrNull(at), "mail ${at + 1}") }
        check(find("2 selected") != null, "The choice does not count")
        photo("69-select")
        press("pick-read", "Mark read")
        check(gone(id("pick-title")), "The choice stays after it is done")
        check(wait(id("native-search")) != null, "The row at the bottom stays away")
    }

    /** What only a formatted mail has, and the account behind a mailbox. */
    @Test fun mailWriting() {
        launch(mail = true)
        search("Mail")
        check(find("Quarterly numbers are in", 15) != null, "The mails are missing")
        create()
        check(wait(id("compose-text")) != null, "No sheet to write in")
        press("compose-subject", "Subject")
        type("Packing list")
        press("compose-text", "the text")
        press("compose-format", "Format")
        press("mail-format-bold", "Bold")
        check(seen(id("mail-format-bold"))?.isSelected == true, "Bold is not on")
        type("For Friday")
        press("mail-format-bold", "Bold")
        type("\n")
        press("mail-format-bulleted-list", "Bulleted list")
        type("Two tents\nOne lamp\n\n")
        check(seen(id("mail-format-bulleted-list"))?.isSelected == false, "Return in an empty point does not end the list")
        photo("68-format")
        press("mail-format-link", "Link")
        check(wait(id("mail-link")) != null, "No question for the address")
        type("northwind.example")
        photo("68b-link")
        row("Done")
        check(find("northwind.example") != null, "The address is not in the text")
        type(" is the shop.")
        photo("68c-written")
        row("Close")
        row("Save draft")
        check(gone(id("compose-text")), "The sheet stays after saving")

        press("list-options", "the options of the list")
        row("Work settings")
        check(wait(id("form-password")) != null, "The account is not drawn by Compose")
        pause(0.6)
        photo("69b-account")
        tap(below("Signature"), "Signature")
        pause(1.0)
        check(gone(id("form-password")), "No sheet for the signature")
        photo("69c-signature")
    }

    /** An agent asks under its answer: several pages for the Trash together, what can't be taken back alone. */
    @Test fun requests() {
        launch(asks = true)
        tab("chat")
        row("Clearing out old notes")
        check(wait(id("chat-requests"), 15) != null, "The requests are not under the answer")
        photo("74-requests")
        fun reach(words: String): UiObject2? {
            repeat(8) { find(words, 1)?.let { found -> if (runCatching { found.visibleCenter.y in (device.displayHeight * 0.15).toInt()..(device.displayHeight * 0.78).toInt() }.getOrDefault(false)) return found }; drag(at(0.5, 0.35), at(0.5, 0.55), 40) }
            repeat(12) { find(words, 1)?.let { found -> if (runCatching { found.visibleCenter.y in (device.displayHeight * 0.15).toInt()..(device.displayHeight * 0.78).toInt() }.getOrDefault(false)) return found }; drag(at(0.5, 0.55), at(0.5, 0.35), 40) }
            return find(words, 1)
        }
        val all = reach("Show all 8 to decide")
        check(seen(By.text("Allow all 8")) == null, "Pages out of sight could be allowed")
        photo("74b-requests-pages")
        tap(all, "Show all 8 to decide")
        tap(reach("Garden sketch"), "the tick of one page")
        val allow = reach("Allow 7")
        photo("74c-requests-ticks")
        tap(allow, "Allow 7")
        check(find("Move 7 pages to the Trash", 20) != null, "No line for what was allowed")
        photo("74d-requests-allowed")
        // The page left open and the one to delete forever, one card each. Nothing may stay for the other tests.
        repeat(2) { tap(reach("Deny"), "Deny"); pause(1.5) }
        check(gone(By.text("Deny")), "A request is still open")
        photo("74e-requests-done")
    }

    @Test fun chat() {
        launch()
        tab("chat")
        check(find("Moving the studio", 15) != null, "The chats are not drawn by Compose")
        photo("70-chats")
        row("Moving the studio")
        check(wait(id("chat-field"), 10) != null, "The conversation is not drawn by Compose")
        photo("71-chat")
        press("chat-activity", "the steps")
        photo("71b-chat-steps")
        down()
        photo("71c-chat-top")
        if (seen(id("chat-latest")) != null) press("chat-latest")
        press("chat-menu", "the menu of the field")
        photo("71e-chat-menu")
        row("Commands")
        check(wait(id("chat-suggestions")) != null, "No commands to choose")
        photo("71f-chat-commands")
        press("native-back", "back")
        if (seen(id("chat-field")) != null) press("native-back", "back")
        create()
        check(wait(id("chat-field"), 10) != null, "No field in a new chat")
        photo("72-new-chat")
        press("chat-field")
        type("Make a packing list")
        photo("72b-typed")
        press("chat-send", "Send")
        check(find("Allow", 10) != null, "No request for the page")
        photo("72c-request")
        row("Allow")
        check(find("The list is ready", 10) != null, "No answer")
        photo("72d-answer")
        press("chat-field")
        type("How many boxes?")
        press("chat-send", "Send")
        pause(1.0)
        photo("72e-running")
        press("chat-send", "Stop")
        check(find("Stopped.") != null, "The answer did not stop")
        photo("72f-stopped")
        press("chat-model", "the model")
        photo("73-model")
    }

    @Test fun panel() {
        launch()
        fun open(name: String) {
            if (seen(id("native-places")) == null) tab("home")
            press("native-places", "the sign of the workspace")
            row(name)
        }
        for ((name, file) in listOf("Agents" to "team", "Projects" to "projects", "Connections" to "connections", "People" to "customers", "Settings" to "settings")) {
            open(name)
            check(wait(id("screen-panel"), 12) != null, "$name is not drawn by Compose")
            pause(1.0)
            photo("80-$file")
            up()
            photo("80b-$file-below")
        }
        down()
        row("Appearance")
        photo("81-appearance")
        press("native-back", "back")
        check(find("Appearance") != null, "Back does not lead to the settings")
        open("Trash")
        photo("82-trash")
        open("Projects")
        row("Newsletter")
        check(find("Status", 12) != null, "The project does not say its state")
        photo("83-project")
    }

    /** The quick note as a sheet of ours, with a file that belongs to it. What is typed stays when it is closed. */
    @Test fun note() {
        launch()
        fun open() { hold(wait(id("native-speak")), "the microphone"); row("Type an idea"); check(wait(id("form-text")) != null, "No sheet for the note"); pause(0.8) }
        open()
        photo("90-note")
        type("Buy lemons")
        press("form-attach", "Add a photo or file")
        photo("90b-note-attach")
        // The picture just taken is a file like any other.
        device.executeShellCommand("cp /data/local/tmp/photos/$look-90-note.png /sdcard/Download/Lemons.png")
        row("Files")
        pause(2.0)
        photo("90c-note-files")
        tap(find("Lemons.png", 12), "the file")
        check(find("Remove file", 15) != null, "The file did not arrive")
        photo("90d-note-file")
        tap(wait(By.desc("Close")), "Close")
        check(gone(id("form-text")), "The sheet stays")
        open()
        check(find("Buy lemons") != null && find("Lemons.png") != null, "The note was lost")
        press("form-save", "Save")
        check(find("Saved on this device", 15) != null, "The note was not saved")
        photo("90e-note-saved")
    }

    /** Large text, and lying on its side: the places stay in reach. */
    @Test fun looks() {
        launch()
        try {
            device.executeShellCommand("settings put system font_scale 1.6")
            pause(3.0)
            photo("90-home-large-text")
            check(seen(id("tab-chat")) != null, "Large text pushes the last place out of the bar")
            device.executeShellCommand("settings put system font_scale 1.0")
            device.setOrientationLeft()
            pause(3.0)
            photo("91-home-landscape")
            check(seen(id("tab-chat")) != null && seen(id("native-create")) != null, "A bar is missing in landscape")
            val whole = Rect(0, 0, device.displayWidth, device.displayHeight)
            check(seen(id("native-create"))?.visibleBounds?.let(whole::contains) == true, "The bottom row is cut off in landscape")
        } finally {
            device.executeShellCommand("settings put system font_scale 1.0")
            device.setOrientationNatural()
            device.unfreezeRotation()
        }
    }
}
