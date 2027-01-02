// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Point
import android.graphics.Rect
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.provider.MediaStore
import android.util.Log
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.webkit.WebView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.StaleObjectException
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import com.friedrichulrich.based.model.Reader
import com.friedrichulrich.based.ui.ScanTexts
import com.friedrichulrich.based.ui.cut
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.regex.Pattern
import kotlinx.coroutines.launch
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TestName
import org.junit.runner.RunWith

/** A sheet of paper in the pictures of the camera that stands in for a real one. */
private const val WIDE = 900
private const val HIGH = 1273
/** So many points at the edge of a page don't count: they are half paper and half table. */
private const val RIM = 8
/** In seconds. So long the text of a few pages may take in an emulator. */
private const val READS = 90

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

    private fun launch(seed: Boolean = true, mail: Boolean = false, asks: Boolean = false, peers: Boolean = false, speech: String? = null) {
        context.startActivity(Intent(context, MainActivity::class.java).putExtra("seed", seed).putExtra("mail", mail).putExtra("asks", asks).putExtra("peers", peers).putExtra("speech", speech).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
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
        // The field and the filters, one of them "Mail", may say the same words. Both stand above what it found.
        val field = (wait(id("search-chips"), 3) ?: wait(id("search-field")))?.visibleBounds?.bottom ?: 0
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
    /** As fast as the device takes it, without waiting for an answer in between: words and Return in one go. */
    private fun quick(words: String) {
        val keys = KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD)
        val hands = InstrumentationRegistry.getInstrumentation().uiAutomation
        for (event in keys.getEvents(words.toCharArray()) ?: throw AssertionError("No keys for “$words”")) hands.injectInputEvent(KeyEvent.changeTimeRepeat(event, SystemClock.uptimeMillis(), 0), false)
        pause(1.5)
    }
    private fun keyboard() = device.executeShellCommand("dumpsys input_method").contains("mInputShown=true")
    /** The back gesture closes a menu, a sheet or the keyboard, and leaves the app only on Home. */
    private fun back() { device.pressBack(); pause(1.0) }

    /** How much of a blue dot can be seen at a sign, in dp². */
    private fun dot(name: String): Int {
        val box = wait(id(name))?.visibleBounds ?: return 0
        val shot = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()?.copy(Bitmap.Config.ARGB_8888, false) ?: return 0
        val blue = (box.left until minOf(box.right + 24, shot.width)).sumOf { x -> (maxOf(box.top - 24, 0) until box.bottom).count { y -> shot.getPixel(x, y).let { Color.blue(it) > 190 && Color.red(it) < 110 } } }
        val dp = context.resources.displayMetrics.density
        return (blue / dp / dp).toInt()
    }

    /** What takes a finger and is smaller than one. What a list or the edge of the screen cuts off is left out. */
    private fun fingers(where: String) {
        fresh()
        val dp = context.resources.displayMetrics.density
        val least = (48 * dp).toInt() - 1
        val (wide, high) = device.displayWidth to device.displayHeight
        val small = device.findObjects(By.clickable(true).pkg(context.packageName)).mapNotNull { one -> runCatching { one.visibleBounds to (one.contentDescription ?: one.text ?: one.resourceName ?: one.className) }.getOrNull() }
            .filter { (box, _) -> box.left > 0 && box.right < wide && box.top > high * 0.16 || box.bottom < high * 0.16 && box.right < wide }
            .filter { (box, _) -> box.bottom < high * 0.84 || box.top > high * 0.88 }
            .filter { (box, _) -> box.height() > 0 && (box.width() < least || box.height() < least) }
        if (small.isNotEmpty()) miss("Smaller than a finger on $where: " + small.joinToString { (box, name) -> "$name ${(box.width() / dp).toInt()} x ${(box.height() / dp).toInt()}" })
    }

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

    /** Android 12 to 14 may still have a web view that is too old. Then the app says so instead of showing nothing. */
    @Test fun webView() {
        launch(seed = false)
        val version = webViewAgent(context)
        val asks = By.textStartsWith("Based needs a newer Android System WebView")
        if (drawsWorkspace(version)) {
            check(wait(id("start-begin"), 90) != null, "The workspace does not appear with web view $version")
            check(seen(asks) == null, "A web view that is new enough ($version) is turned away")
        } else check(wait(asks, 30) != null, "Nobody says that web view $version is too old")
        photo("00-web-view")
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
        // A code is typed in the open. As soon as it turns out to be a token it is covered, and no letter is lost on the way.
        check(find("••••••••", 3) != null && seen(By.text("bdo_test")) == null, "What was typed is gone, or a token stands in the open")
        check(keyboard(), "The keyboard went while typing")
        check((seen(id("start-send"))?.visibleCenter?.y ?: device.displayHeight) < device.displayHeight * 0.75, "The button lies below the keyboard")
        photo("91b-start-join-keyboard")
        press("start-field-url", "the address")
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

    /** Sideways from tab to tab: to one that was never open, back again, and not far enough. */
    private fun turn() {
        val y = seen(id("home-date"))?.visibleCenter?.y ?: return miss("No day on Home")
        fun push(from: Double, to: Double, steps: Int = 20) { drag(at(from, 0.0).apply { this.y = y }, at(to, 0.0).apply { this.y = y }, steps); pause(1.0) }
        fun open(name: String) = until(6) { if (seen(id("tab-$name"))?.isSelected == true) true else null } == true
        push(0.85, 0.2)
        check(open("notifications") && wait(id("screen-inbox")) != null, "Pushed sideways, Home does not lead to the inbox")
        // On a row too: here its actions stand in its menu.
        val line = find("Book the studio for 14 January")?.visibleCenter?.y
        if (line == null) miss("No request to push on") else drag(at(0.85, 0.0).apply { this.y = line }, at(0.2, 0.0).apply { this.y = line }, 20)
        check(open("tasks") && wait(id("screen-list")) != null, "Pushed on a row, the inbox does not lead to the tasks")
        push(0.2, 0.85)
        check(open("notifications") && find("Book the studio for 14 January") != null, "Pushed back, the tasks do not lead to the inbox")
        push(0.2, 0.85)
        check(open("home") && wait(id("home-date")) != null, "Pushed back, the inbox does not lead to Home")
        push(0.6, 0.4, 60)
        check(open("home") && seen(id("home-date")) != null, "A short push already leaves Home")
        push(0.2, 0.85)
        check(open("home"), "There is a tab beside the first one")
    }

    @Test fun walk() {
        launch()
        check(wait(id("home-date")) != null, "Home does not begin with the day")
        photo("01-home")
        up()
        photo("02-home-scrolled")
        press("tab-home")
        check(seen(id("home-date")) != null, "The capsule did not lead to the top")
        turn()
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
        hold(find("Book the studio for 14 January"), "the request")
        photo("04b-inbox-menu")
        row("Hide")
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
        val again = find("Complete Order the paper samples")
        check(again != null, "Undo did nothing")
        // Whoever leaves at once has ticked it all the same.
        again?.visibleCenter?.let { device.click(it.x, it.y); device.pressBack(); pause(1.0) }
        tab("tasks")
        check(find("Pick a cover for January") != null && find("Complete Order the paper samples", 1) == null, "A tick is lost when one leaves at once")
        // What was typed and not sent waits for whoever comes back.
        create()
        check(wait(id("list-entry")) != null, "No second field for a new task")
        type("Water the plants")
        press("tab-notifications", "capsule inbox")
        tab("tasks")
        check(find("Water the plants") != null, "A task typed without Return is lost when one leaves")
        if (seen(id("list-entry")) != null) { if (!keyboard()) press("list-entry"); type("\n\n") }
        check(gone(id("list-entry")), "The field with the waiting task did not close")
        hold(find("Pick a cover for January"), "the task")
        check(find("Priority") != null, "The menu of the row has no Priority")
        photo("06e-task-menu")
        back()
        press("list-view", "the views")
        row("Board")
        pause(1.0)
        photo("06f-task-board")
        // The button of Android tells nothing on its way. It must lead back all the same, also from a screen just opened.
        press("list-view", "the views")
        row("All tasks")
        for (soon in listOf(false, true)) {
            val task = find("Pick a cover for January")?.visibleCenter
            if (task == null) { miss("The list is not there to open a task"); break }
            device.click(task.x, task.y)
            if (soon) pause(0.35) else check(wait(id("page_text"), 15) != null, "The task does not open")
            device.pressBack()
            pause(1.5)
            if (soon && seen(id("page_text")) != null) back()
            check(wait(id("list-view"), 8) != null && find("Pick a cover for January") != null, "The back button does not lead from a page to its list")
        }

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
        // After the task and database visits the page can be outside the visible recent cards.
        // The answer also mentions the page. Select its exact source row, never the mention in the text.
        home("When does the lease")
        check(wait(By.text("Sources")) != null, "The answer has no sources")
        tap(wait(By.text("Launch plan")), "the Launch plan source")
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
        fingers("a database")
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

    /** #682: the name of a database, and the one "/table" makes. */
    @Test fun database() {
        launch()
        search("Content plan")
        check(wait(id("list-view"), 10) != null, "The database is not drawn by Compose")
        press("screen-title", "the title of the database")
        check(wait(id("form-name")) != null, "A tap on the title does not rename")
        photo("43b-rename")
        press("form-name")
        device.pressKeyCode(android.view.KeyEvent.KEYCODE_MOVE_END)
        type(" 2027")
        press("form-save", "Save")
        check(gone(id("form-name"), 12), "The sheet stays open")
        check(until(8) { if (seen(id("screen-title"))?.text == "Content plan 2027" || seen(By.text("Content plan 2027")) != null) true else null } == true, "The new name did not arrive")
        photo("43c-renamed")
        tap(wait(By.desc("Page menu")), "the menu of the database")
        photo("43d-database-menu")
        row("Rename…")
        check(wait(id("form-name")) != null, "The menu does not rename")
        if (keyboard()) back()
        back()
        press("native-back", "back")

        search("Interview questions")
        tap(wait(id("page_text"), 15), "the text")
        type("/table")
        photo("43e-table-slash")
        tap(wait(By.text("Database")), "Database")
        pause(1.0)
        if (keyboard()) row("Hide keyboard")
        photo("43f-table-made")
        tap(until(8) { fresh(); device.findObject(By.descContains("Table")) ?: device.findObject(By.textContains("Table")) }, "the new database")
        // Without rows there is no table to draw yet: the view says what it is.
        check(wait(By.text("Table"), 10) != null, "“/table” opens as a list")
        photo("43g-table")
    }

    private fun show(name: String) { press("list-view", "the view"); row(name); pause(1.0) }
    /** Pushes a list sideways until something stands there. */
    private fun beside(what: BySelector): UiObject2? { repeat(5) { wait(what, 1)?.let { return it }; drag(at(0.85, 0.6), at(0.25, 0.6), 40) }; return wait(what, 1) }

    /** A board with lanes, one whose property is gone, and a table: fold, write, tick a box. */
    @Test fun lanes() {
        launch()
        search("Release b", "Release board")
        check(wait(id("list-view"), 15) != null, "The database is not drawn by Compose")
        show("Lanes")
        check(find("Design", 8) != null, "The board has no lanes")
        photo("80-lanes")
        row("Design")
        check(gone(By.textStartsWith("Draw the new icons"), 5), "The lane did not fold")
        photo("80b-lane-folded")
        row("Design")
        tap(beside(By.desc("New page in Drafting, Design")), "New in a column of a lane")
        check(wait(id("list-entry"), 5) != null, "No field for a new card")
        type("Choose the colours\n")
        photo("80c-lane-entry")
        type("\n")
        check(gone(id("list-entry"), 5), "An empty Return did not close the field")
        check(find("Choose the colours", 5) != null, "The new card is missing")
        drag(at(0.85, 0.6), at(0.25, 0.6), 40)
        photo("80d-lanes-beside")

        show("Unsorted")
        photo("81-board-ungrouped")
        row("Status")
        check(wait(By.desc("New page in Drafting"), 8) != null, "The board has no columns")
        photo("81b-board-grouped")

        show("Sheet")
        press("list-options", "the options")
        row("Show as table")
        check(find("Draw the new icons", 8) != null, "The table has no names")
        photo("82-table")
        val paid = By.desc("Paid, Draw the new icons")
        tap(beside(paid), "the box")
        check(until(5) { if (seen(paid)?.isChecked == true) true else null } == true, "The box is not ticked")
        // The name stays there to tap.
        check(find("Draw the new icons", 3)?.visibleCenter?.x?.let { it < device.displayWidth / 2 } == true, "The names went away with the columns")
        photo("82b-table-beside")
        row("#131")
        check(gone(id("list-table")), "The name in a table does not open its row")
        press("native-back", "back")
    }

    /** Chart, dashboard, map and form of a database. */
    @Test fun drawnViews() {
        launch()
        search("Shops")
        check(wait(id("list-view"), 15) != null, "The database is not drawn by Compose")
        show("Kinds")
        val plot = wait(id("chart-plot"))?.visibleBounds
        check(plot != null, "No chart of Compose")
        photo("80-chart")
        if (plot != null) device.click(plot.left + (plot.width() * 0.17).toInt(), plot.top + (plot.height() * 0.7).toInt())
        check(wait(id("chart-close"), 5) != null, "A bar does not show its rows")
        check(find("Walther König", 5) != null, "The rows of the bar are missing")
        photo("80b-chart-rows")
        press("chart-close", "Close")
        check(gone(id("chart-close"), 5), "The rows of the bar stay")

        show("Overview")
        check(wait(id("widget-Copies by kind")) != null, "The dashboard has no cards")
        photo("81-dashboard")
        up()
        photo("81b-dashboard-below")
        down()
        press("widget-Copies by kind", "a widget")
        check(wait(id("chart-plot")) != null && gone(id("widget-Copies by kind")), "The widget has no screen of its own")
        photo("81c-widget")
        press("native-back", "back")
        check(wait(id("widget-Copies by kind")) != null, "Back did not lead to the dashboard")

        show("Places")
        val pin = wait(By.desc("Louisiana"), 12)
        pause(1.0)
        photo("82-map")
        tap(pin, "a pin")
        check(wait(id("map-row"), 5) != null, "The pin does not show its row")
        photo("82b-map-row")
        tap(wait(By.desc("Close")), "Close")
        press("map-placeless", "No location")
        check(find("Kiosk at the station", 5) != null, "The row without a place is not listed")
        photo("82c-map-placeless")
        back()

        show("Sign up")
        press("form-title", "Name")
        photo("83-form")
        type("Yvon Lambert")
        photo("83b-form-typing")
        back()
        repeat(4) { if (seen(id("form-submit")) == null) up() }
        press("form-submit", "Submit")
        check(find("This question is required", 5) != null, "A missing answer is not named")
        photo("83c-form-wrong")
        press("form-ml", "Email")
        type("post@example.invalid")
        back()
        repeat(4) { if (seen(id("form-submit")) == null) up() }
        press("form-submit", "Submit")
        check(find("Submit another response", 8) != null, "The response was not sent")
        photo("83d-form-sent")
    }

    /** What the text of a page says, its lines apart by "|". */
    private fun said() = runCatching { seen(id("page_text"))?.text }.getOrNull().orEmpty().replace("\n", "|")
    private fun says(words: String) { for (i in 0..20) { if (said() == words) return; pause(0.25) }; miss("The page says “${said()}” instead of “$words”") }

    /** Others on the page: their carets and names stay at their lines, and one can write among them. */
    @Test fun peers() {
        launch(peers = true)
        search("Studio move")
        check(wait(id("page_text"), 15) != null, "The page is not drawn by Android")
        fun named(name: String) = wait(By.desc("$name is here"), 10)
        val before = try { named("Grace Hopper")?.visibleBounds?.top } catch (_: StaleObjectException) { null }
        check(before != null, "Nobody else is on the page")
        check(named("Mac") != null, "Only one of the others is on the page")
        photo("23-peers")
        up()
        photo("23b-peers-rolled")
        down(); down()
        pause(0.5)
        val after = try { named("Grace Hopper")?.visibleBounds?.top } catch (_: StaleObjectException) { null }
        check(before != null && after != null && kotlin.math.abs(after - before) < 8, "The name does not stay at its line: $before, $after")
        // Nobody's caret is in the way of one's own.
        named("Mac")?.let { tap(it, "the name of another") }
        check(until(8) { if (keyboard()) true else null } == true, "No keyboard after a tap on the name of another")
        photo("23c-peers-writing")
    }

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

        // A version is one page deeper in the sheet. The way back of Android leads up there, and only then out of it.
        tap(wait(By.desc("Page menu")), "the menu of the page")
        photo("22-page-menu")
        row("Version history")
        if (tap(wait(By.text("Latest"), 15), "the latest version")) {
            photo("22b-page-version")
            check(seen(id("form-save")) != null, "The version does not open")
            back()
            check(wait(By.text("Version history")) != null && seen(id("form-save")) == null, "The way back does not lead to the versions")
            back()
        }
        check(gone(id("form")), "The versions stay open")
        check(said() == written, "The page is another one after a look at its versions")
        press("native-back", "back")
    }

    /** What stands between the lines of a page: a table, cards, a meeting, and why a page can only be read. */
    @Test fun things() {
        launch()
        fun cell(row: Int, col: Int) = id("table-cell-$row-$col")
        fun holds(words: String, what: String) = check(until(6) { if (words in said()) true else null } == true, "$what: “${said()}”")
        search("Room plan")
        check(wait(id("page_text"), 15) != null, "A page with columns and a table is not drawn by Android")
        pause(1.5)
        photo("85-table")
        holds("Ground floor|Measure the door|First floor|Desks by the window|", "The columns do not stand one below the other")
        press("table-cell-1-1", "a cell")
        check(wait(id("table-field")) != null, "A tap does not write in the cell")
        check(keyboard(), "No keyboard for the cell")
        type(" and lamp")
        press("table-next", "Next cell")
        type("Mia")
        photo("85b-table-writing")
        press("table-row", "Add row")
        // The new row stands below the one just written in, so the kitchen moves down.
        check(until(6) { if (seen(cell(3, 0))?.text == "Kitchen") true else null } == true, "No new row")
        type("Lift")
        press("table-more", "Table options")
        photo("85c-table-options")
        // Above the keyboard the menu is short, and this stands at its end.
        if (find("Header column", 1) == null) drag(at(0.5, 0.54), at(0.5, 0.36), 40)
        row("Header column")
        press("table-close", "Hide keyboard")
        check(gone(id("table-field"), 5), "The cell is still being written")
        check(!keyboard(), "The keyboard stays and writes in the page")
        check(wait(cell(1, 1))?.text == "Desk and lamp", "The cell says “${seen(cell(1, 1))?.text}”")
        check(wait(cell(1, 2))?.text == "Mia", "The next cell says “${seen(cell(1, 2))?.text}”")
        photo("85d-table-changed")
        hold(wait(cell(1, 1)), "a cell")
        row("Color")
        check(find("Whole row") != null, "No colours for a cell")
        pause(0.5)
        photo("85h-table-colors")
        row("Green")
        pause(1.0)
        photo("85i-table-colored")
        hold(wait(cell(2, 1)), "a cell")
        check(find("Delete row") != null, "A long press has no menu")
        photo("85e-table-menu")
        row("Delete row")
        check(until(6) { if (seen(cell(2, 0))?.text == "Kitchen") true else null } == true, "The row is still there")
        wait(cell(1, 1))?.visibleCenter?.y?.let { y -> drag(Point(device.displayWidth * 4 / 5, y), Point(device.displayWidth / 5, y), 30) }
        photo("85f-table-sideways")
        check(seen(cell(1, 4)) != null, "The table does not roll sideways")
        press("native-back", "back")

        search("Interview questions")
        tap(wait(id("page_text"), 15), "the text")
        type("/simple")
        pause(1.0)
        press("page-suggestion", "the table offered")
        check(wait(id("table-field")) != null, "The new table cannot be written in at once")
        type("Question")
        press("table-next", "Next cell")
        type("Answer")
        photo("85g-table-new")
        check(wait(cell(0, 0))?.text == "Question", "The first cell says “${seen(cell(0, 0))?.text}”")
        press("table-close", "Hide keyboard")
        press("native-back", "back")

        search("Moving kit")
        check(wait(id("page_text"), 15) != null, "A page with cards is not drawn by Android")
        pause(2.0)
        photo("110-things")
        check(find("Numbers") != null, "No table of contents")
        tap(below("Note from the landlord"), "the recording")
        press("thing-play", "Play")
        check(wait(By.descStartsWith("Position")) != null, "Nothing plays")
        pause(1.5)
        photo("110c-things-playing")
        press("thing-play", "Pause")
        check(find("Pause", 1) == null, "It does not stop")
        tap(below("Add an image"), "the empty image")
        check(find("Photo Library") != null, "Nothing asks where the image comes from")
        photo("110d-things-add-image")
        back()
        for (i in 0..3) { if (seen(id("thing-list")) != null) break; down() }
        row("Numbers")
        pause(1.0)
        photo("111-things-drawn")
        press("thing-picture", "the formula")
        check(find("Equation") != null, "The formula can't be written")
        photo("111b-things-equation")
        tap(wait(By.desc("Close")), "Close")
        tap(below("Label for the boxes"), "the HTML page")
        check(find("Fragile", 10) != null, "The HTML page is empty")
        photo("111d-things-html")
        press("thing-close", "Close")
        tap(below("Add a box"), "the button")
        holds("One more box", "The button did nothing")
        photo("112-things-database")
        hold(below("Add a box"), "the button")
        check(find("Duplicate") != null, "A block has no menu")
        photo("112b-things-menu")
        back()
        press("native-back", "back")

        search("Printer call")
        check(wait(id("meeting-title"), 15) != null, "The meeting has no head")
        pause(1.0)
        photo("120-meeting")
        row("Notes")
        holds("Paper is the open question.", "The notes are not in the text")
        photo("120b-meeting-notes")
        row("Transcript")
        check(find("Good morning") != null, "No transcript")
        photo("120c-meeting-transcript")
        row("Speaker 2")
        check(wait(id("form-text")) != null, "No sheet for the name")
        photo("120d-meeting-speaker")
        tap(wait(By.desc("Close")), "Close")
        press("meeting-title", "the title")
        check(wait(id("form-text")) != null, "No sheet for the title")
        photo("120e-meeting-title")
        tap(wait(By.desc("Close")), "Close")
        press("native-back", "back")
        search("Weekly sync")
        check(wait(id("meeting-start"), 15) != null, "Nothing starts the meeting")
        photo("121-meeting-ready")
        press("meeting-write", "the empty notes")
        check(keyboard(), "No keyboard for the notes")
        type("Agenda\nBudget")
        holds("Agenda|Budget", "The notes were not written")
        photo("121b-meeting-written")
        back()
        press("native-back", "back")

        search("House rules")
        check(wait(id("page-notes"), 15) != null, "Nothing says that the page is locked")
        pause(1.0)
        photo("125-still-locked")
        tap(wait(id("page_text")), "the locked text")
        check(!keyboard(), "A locked page takes the keyboard")
        row("Unlock")
        check(gone(id("page-notes"), 5), "The note stays after unlocking")
        photo("125b-still-unlocked")
        row("Page menu")
        photo("125c-still-menu")
        repeat(4) { if (find("Move to Trash", 1) == null) drag(at(0.7, 0.44), at(0.7, 0.14)) }
        row("Move to Trash")
        tab("home")
        press("native-places", "the sign of the workspace")
        row("Trash")
        row("House rules")
        check(wait(id("page-notes"), 10) != null, "Nothing says that the page is in the Trash")
        holds("Shoes stay at the door.", "The page in the Trash is empty")
        photo("121-still-trash")
        row("Delete forever")
        photo("121b-still-forever")
        row("Cancel")
        check(wait(id("page-notes")) != null, "Cancel did not keep the page")
        row("Restore")
        check(gone(id("page-notes")), "The page did not come back")
        photo("121c-still-restored")
    }

    /** A fast hand: Return comes before the workspace has answered the line before. Nothing of it may be lost or run together. */
    @Test fun quickHand() {
        launch()
        fun listed(name: String) { repeat(4) { if (find(name, 2) != null) return; up() }; miss("“$name” is missing") }
        tab("tasks")
        create()
        check(wait(id("list-entry")) != null, "No field for a new task")
        quick("Ash table\nBirch shelf\nCedar box\nDune print\n")
        photo("32-quick-tasks")
        type("\n")
        check(gone(id("list-entry")), "An empty Return did not close the field")
        for (name in listOf("Dune print", "Cedar box", "Birch shelf", "Ash table")) listed(name)
        row("Ash table")
        check(wait(id("page_text"), 15) != null, "The task is not a page of Android")
        repeat(4) { if (seen(id("row-add-subtask")) == null) up() }
        press("row-add-subtask", "Add a sub-task")
        check(wait(id("row-write")) != null, "No field for a sub-task")
        quick("Sand it\nOil it\nMove it\n")
        photo("32b-quick-subtasks")
        row("Close")
        for (name in listOf("Sand it", "Oil it", "Move it")) listed(name)
        press("native-back", "back")
        search("Interview questions")
        tap(wait(id("page_text"), 15), "the text")
        check(until(5) { if (keyboard()) true else null } == true, "No keyboard for the page")
        quick("First line one.\nSecond line two.\nThird line three.\nFourth line four.")
        photo("32c-quick-page")
        // An empty line always waits below the last one.
        says("First line one.|Second line two.|Third line three.|Fourth line four.|")
        press("native-back", "back")
        search("Interview questions")
        check(wait(id("page_text"), 15) != null, "The page does not open again")
        says("First line one.|Second line two.|Third line three.|Fourth line four.|")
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
        check(wait(id("list-month")) != null, "No month to choose from")
        check(seen(By.descContains("not loaded yet")) == null, "A day to choose claims that something is not loaded")
        fingers("the sheet of a date")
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
        val more = wait(By.desc("Comment actions"))?.visibleBounds
        val finger = (48 * context.resources.displayMetrics.density).toInt() - 1
        check(more != null && more.width() >= finger && more.height() >= finger, "The menu of a comment is smaller than a finger: $more")
        photo("31c-task-below")
    }

    @Test fun calendar() {
        launch()
        search("Calendar")
        fun show(name: String) { press("calendar-view", "the view"); row(name); pause(1.0) }
        // The day opens at the hour it is. Whatever lies outside of it is looked for above, then below.
        fun hour(words: String): UiObject2? {
            for (step in 0..11) { find(words, 1)?.let { return it }; if (step < 4) drag(at(0.5, 0.5), at(0.5, 0.78)) else drag(at(0.5, 0.78), at(0.5, 0.5)) }
            return find(words, 1)
        }
        check(wait(id("calendar-view"), 15) != null, "The calendar is not drawn by Compose")
        show("Day")
        photo("50-day")
        tap(hour("Layout review"), "Layout review")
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
        // The form shows the new title too, until it has been saved.
        check(gone(id("form-title"), 12), "The form stays open")
        check(find("Layout review with Ana", 10) != null || hour("Layout review with Ana") != null, "The new title did not arrive")
        photo("53-changed")
        drag(at(0.85, 0.6), at(0.15, 0.6), 10)
        check(hour("Site visit") != null, "The next day did not come")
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
        type("mia@example.com,jonas@example.com,")
        check(find("mia@example.com") != null && find("jonas@example.com") != null, "Two addresses typed in one go are not both there")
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

        // The list went on below the sheet. Its options stand beside its title.
        repeat(2) { down() }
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

    /** Two addresses without a breath between them, again and again: the first is still being checked when the second begins. */
    @Test fun addresses() {
        launch(mail = true)
        search("Mail")
        check(find("Quarterly numbers are in", 15) != null, "The mails are missing")
        create()
        check(wait(id("people-to")) != null, "No field for the addresses")
        pause(0.8)
        for (round in 1..8) {
            val pair = listOf("mia$round@example.com", "jonas$round@example.com")
            quick(pair.joinToString("") { "$it," })
            for (one in pair) check(wait(By.text(one), 5) != null, "Round $round: $one is not there")
            if (round == 8) photo("66f-addresses")
            for (one in pair.reversed()) { device.pressDelete(); check(gone(By.text(one), 5), "Round $round: $one stays") }
        }
    }

    /** Undo on a keyboard takes the address out of the field, and then "Send" must not know of it any more. */
    @Test fun addressUndo() {
        launch(mail = true)
        search("Mail")
        check(find("Quarterly numbers are in", 15) != null, "The mails are missing")
        create()
        check(wait(id("people-to")) != null, "No field for the addresses")
        pause(0.8)
        val control = KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON
        fun words() = seen(id("people-to"))?.text.orEmpty().replace("\u200B", "")
        // One press takes back a letter or the word, as the keyboard has handed them over.
        fun undone(): Boolean { repeat(20) { if (words().isNotEmpty()) { device.pressKeyCode(KeyEvent.KEYCODE_Z, control); pause(0.1) } }; return words().isEmpty() }
        fun shows() = until(4) { fresh(); if (device.findObject(By.textContains("anna@x.example")) != null) true else null } == true
        quick("anna@x.example")
        check(shows(), "The address is not in the field")
        check(undone(), "Undo does not empty the field: “${words()}”")
        photo("66g-address-undone")
        press("compose-send", "Send")
        check(!gone(id("compose-text"), 4), "The mail went to an address that nobody sees")
        check(seen(By.textContains("anna@x.example")) == null, "The address that was taken back is there again")
        photo("66h-nobody-to-send-to")
        // Written once more it counts, also without a comma behind it.
        press("people-to", "To")
        quick("anna@x.example")
        press("compose-send", "Send")
        check(gone(id("compose-text"), 10), "The mail was not sent")
        // The same field stands in a form.
        row("Floor plan and room list")
        row("More")
        row("Redirect…")
        check(wait(id("people-to")) != null, "No field for the addresses in the form")
        pause(0.8)
        press("people-to", "To")
        quick("mia@example.com,")
        check(wait(By.text("mia@example.com"), 5) != null, "The form lost an address")
        quick("anna@x.example")
        check(shows(), "The second address is not in the form")
        check(undone() && seen(By.text("mia@example.com")) != null, "Undo does not take out just what is not finished")
        photo("66i-form-undone")
        press("form-save", "Redirect")
        check(gone(id("people-to"), 10), "The form stays after it is done")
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
        check(seen(id("mail-format-bold"))?.isChecked == true, "Bold is not on")
        type("For Friday")
        press("mail-format-bold", "Bold")
        type("\n")
        press("mail-format-bulleted-list", "Bulleted list")
        type("Two tents\nOne lamp\n\n")
        check(seen(id("mail-format-bulleted-list"))?.isChecked == false, "Return in an empty point does not end the list")
        photo("68-format")
        wait(id("mail-format-bold"))?.visibleCenter?.y?.let { y -> drag(Point(device.displayWidth * 3 / 4, y), Point(device.displayWidth / 5, y), 30) }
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
        // The title of the card begins with the same words. Only the button itself says nothing more.
        fun reachForever(): UiObject2? {
            fun button() = seen(By.text("Delete forever"))?.takeIf { found -> runCatching { found.visibleCenter.y in (device.displayHeight * 0.15).toInt()..(device.displayHeight * 0.78).toInt() }.getOrDefault(false) }
            repeat(12) { until(1) { button() }?.let { return it }; drag(at(0.5, 0.55), at(0.5, 0.35), 40) }
            return seen(By.text("Delete forever"))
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
        // What cannot be taken back is called so, as on the iPhone.
        check(reachForever() != null && until(4) { fresh(); device.findObject(By.text("Delete forever").clickable(true)) ?: device.findObject(By.clickable(true).hasDescendant(By.text("Delete forever"))) } != null, "The button does not say that it is forever")
        photo("74f-requests-forever")
        // With large letters the two stand one above the other, the harmless one first, as on the iPhone.
        try {
            device.executeShellCommand("settings put system font_scale 1.6")
            pause(3.0)
            val forever = reachForever()?.visibleBounds
            val deny = device.findObjects(By.text("Deny")).map { it.visibleBounds }.filter { forever != null && it.left < forever.right && it.right > forever.left }.minByOrNull { kotlin.math.abs(it.centerY() - forever!!.centerY()) }
            photo("74g-requests-forever-large-text")
            check(forever != null && deny != null && deny.bottom <= forever.top, "Deny does not stand above Delete forever: $deny, $forever")
        } finally { device.executeShellCommand("settings put system font_scale 1.0"); pause(3.0) }
        // The page left open and the one to delete forever, one card each. Nothing may stay for the other tests.
        // A card doesn't take a finger until the workspace has seen the one before.
        repeat(6) { if (seen(By.text("Deny")) != null) { tap(reach("Deny"), "Deny"); pause(1.5) } }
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
        check(wait(id("answer-picture"), 10) != null, "The answer does not show its picture")
        press("answer-picture", "the picture")
        check(wait(id("thing-image")) != null, "The picture does not open large")
        photo("71g-chat-picture")
        press("thing-close", "Close")
        for (i in 0..2) { if (seen(id("chat-activity")) != null) break; down() }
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
        // For half a second a new request takes no finger.
        pause(1.0)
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
        // Two quick taps send once, and the second one doesn't stop the answer.
        press("chat-field")
        type("And which tape?")
        wait(id("chat-send"))?.visibleCenter?.let { device.click(it.x, it.y); device.click(it.x, it.y) }
        pause(1.0)
        fresh()
        check(device.findObjects(By.text("And which tape?")).size == 1, "Two taps on Send did not send exactly once")
        check(device.findObjects(By.textStartsWith("Stopped.")).size <= 1, "The second tap stopped the answer")
        photo("72g-sent-twice")
        press("chat-model", "the model")
        photo("73-model")
    }

    /** Speaking into both fields, and what "+" offers in Ask Based. The emulator hears nothing, so the app is told what was said. */
    @Test fun dictation() {
        launch(speech = "and tell me what is still open")
        press("native-ask", "Ask Based")
        check(wait(id("native-ask-field")) != null, "No field to ask")
        type("Look at the launch plan")
        press("dictate", "the microphone")
        photo("09c-ask-listening")
        check(find("Look at the launch plan and tell me what is still open", 10) != null, "The words are not in the field")
        press("dictate", "the microphone")
        check(wait(By.desc("Dictate")) != null, "It goes on listening")
        press("ask-menu", "the menu of Ask Based")
        photo("09d-ask-menu")
        row("Project")
        photo("09e-ask-projects")
        back()
        row("Close")

        tab("chat")
        row("Moving the studio")
        check(wait(id("chat-field"), 10) != null, "The conversation is not drawn by Compose")
        press("dictate", "the microphone")
        check(find("and tell me what is still open", 10) != null, "The words are not in the field of the chat")
        photo("71h-chat-listening")
        // Sending ends it, and nothing comes after.
        press("chat-send", "Send")
        check(wait(By.desc("Dictate")) != null, "It goes on listening after Send")
        photo("71i-chat-sent")
    }

    /**
     * Speaking into a note and scanning two pages for it. The form comes from here and not from the workspace, which therefore
     * doesn't take the PDF: nothing may be lost then. The camera is replaced, so this says nothing about a real one.
     */
    @Test fun noteScan() {
        // Clearing the app took this away. What happens without it has to be looked at by hand.
        device.executeShellCommand("pm grant ${context.packageName} android.permission.CAMERA")
        launch(speech = "and file it under Atlas")
        check(context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY), "This device has no camera, so it offers no scan")
        inside { it.note() }
        press("dictate", "the microphone")
        check(find("Check the invoice and file it under Atlas", 10) != null, "The words are not in the note")
        check(enabled("form-save") == false && enabled("form-give") == false, "The note can be saved or given away while it is listening")
        photo("126a-note-listening")
        press("dictate", "the microphone")
        check(wait(By.desc("Dictate")) != null, "It goes on listening")
        check(enabled("form-save") == true && enabled("form-give") == true, "The note stays locked after the last word")

        val hands = InstrumentationRegistry.getInstrumentation()
        val camera = Camera("Invoice 7319", "Delivery 4817", "Too late", "Too late", "Too late")
        hands.addMonitor(camera)
        try {
            press("form-attach", "Add a photo or file")
            photo("126b-note-attach")
            check(find("Take photo") != null && find("Files") != null, "The ways there were before are gone")
            row("Scan document")
            check(find("Page 1 of 1", 10) != null, "The first page is missing")
            press("scan-page", "Add page")
            check(find("Page 2 of 2", 10) != null, "The second page is missing")
            pause(1.0)
            photo("126c-note-scan")

            // One corner is moved by hand. The page is cut anew, and the whole picture is there to do it again.
            tap(find("Options for page 2"), "the menu of the second page")
            row("Adjust corners")
            check(wait(id("corner-0")) != null, "No corners to move")
            check(enabled("corners-reset") == false, "There is something to reset before anything was moved")
            wait(id("corner-0"))?.visibleCenter?.let { device.drag(it.x, it.y, it.x + 160, it.y + 160, 40) }
            pause(1.0)
            check(enabled("corners-reset") == true, "The corner did not move")
            photo("126g-note-scan-corners")
            press("corners-done", "Done")
            check(gone(id("corner-0")) && find("Page 2 of 2", 10) != null, "The page is gone with its corners")
            pause(1.0)
            photo("126h-note-scan-cut")
            tap(find("Options for page 2"), "the menu of the second page")
            row("Adjust corners")
            check(wait(id("corners-reset")) != null && enabled("corners-reset") == true, "The corners are forgotten")
            press("corners-reset", "Reset")
            press("corners-done", "Done")
            check(find("Page 2 of 2", 10) != null, "The page does not come back whole")
            pause(1.0)

            press("scan-add", "Add PDF")
            check(find("couldn’t be added", READS) != null, "Nobody says that the PDF did not arrive")
            check(find("Page 2 of 2") != null, "The pages are gone with the failure")
            photo("126d-note-scan-failed")
            back()
            check(find("Discard scan?") != null, "The pages go without a question")
            photo("126e-note-scan-discard")
            row("Keep")
            check(wait(id("scan-add")) != null, "The scan is gone although it was kept")
            back()
            row("Discard")
            check(gone(id("scan-add")), "The scan stays open")
            check(find("Check the invoice and file it under Atlas") != null, "The note is gone with the scan")

            // While the camera is still open the same note is closed and opened once more, or another session or sheet takes its place.
            for (next in listOf("quick-note:a", "quick-note:b", "quick-note-handover:a")) {
                inside { it.store.take("form", null); it.note() }
                pause(1.0)
                camera.meanwhile = { shell().let { if (next == "quick-note:a") it.store.take("form", null); it.note(next) } }
                press("form-attach", "Add a photo or file")
                row("Scan document")
                pause(3.0)
                check(seen(id("scan-page")) == null, "A page reached $next, which it was not taken for")
                check(wait(id("form-text")) != null && seen(By.textContains("Atlas")) == null, "$next still has the old words")
                check(enabled("form-save") == true, "$next waits for a page of another sheet")
            }
            photo("126f-note-again")
        } finally { hands.removeMonitor(camera) }

        // The sheet changes while one still speaks. The rest is not for the new one.
        inside { it.store.take("form", null); it.note() }
        pause(1.0)
        wait(id("dictate"))?.visibleCenter?.let { device.click(it.x, it.y) }
        inside { it.note("quick-note-handover:a") }
        pause(2.0)
        check(wait(id("form-text")) != null && seen(By.textContains("Atlas")) == null, "Words reached a sheet they were not spoken for")
        check(wait(By.desc("Dictate")) != null && enabled("form-save") == true, "The new sheet waits for words of the old one")
    }

    /**
     * A photo that never arrived is offered where it may belong, and put nowhere by itself. The workspace doesn't know this note, so
     * no photo arrives here. That Android ends Based while the camera is open is not tried: ShotsTest reads the folder anew instead.
     */
    @Test fun notePhoto() {
        device.executeShellCommand("pm grant ${context.packageName} android.permission.CAMERA")
        launch()
        check(shell().bars?.room != null, "The workspace has no sign, so no photo can wait for it")
        val folder = File(context.cacheDir, "shots")
        fun left() = folder.list().orEmpty().size
        fun offered() = wait(id("form-shot-add")) != null
        fun hidden(): Boolean { pause(1.5); return seen(id("form-shot-add")) == null }
        // One of another workspace.
        inside { it.shots.begin("another", "quick-note:a", "attach").outputStream().use { to -> paper("Not yours").compress(Bitmap.CompressFormat.JPEG, 80, to) } }
        inside { it.note() }
        check(wait(id("form-attach")) != null && hidden(), "A photo of another workspace is offered")

        val hands = InstrumentationRegistry.getInstrumentation()
        val camera = Camera("Whiteboard 2201", "Receipt 5530")
        hands.addMonitor(camera)
        try {
            press("form-attach", "Add a photo or file")
            row("Take photo")
            check(find("couldn’t be added", 10) != null, "Nobody says that the photo did not arrive")
            check(offered(), "The photo is gone with the failure")
            check(enabled("form-save") == true && enabled("form-give") == true, "The note stays locked after the failure")
            photo("126i-note-photo-left")

            inside { it.note("quick-note-handover:a") }
            check(hidden(), "The handover offers a photo of the note")

            // Another note opens while the camera is still open. It gets the question and not the photo.
            inside { it.note("quick-note:b") }
            check(offered(), "The next note does not offer the photo")
            camera.meanwhile = { shell().note("quick-note:c") }
            press("form-attach", "Add a photo or file")
            row("Take photo")
            check(offered(), "The photo is lost with the note it was taken for")
            check(seen(By.textContains("couldn’t be added")) == null, "The photo was put into another note by itself")
            check(left() == 3, "${left()} photos are kept instead of 3")
            press("form-shot-add", "Add photo")
            check(find("couldn’t be added", 10) != null && offered(), "The photo is gone with the second failure")
            photo("126j-note-photo-again")
        } finally { hands.removeMonitor(camera) }

        press("form-shot-delete", "Delete photo")
        check(offered(), "The older photo went with the newer one")
        press("form-shot-delete", "Delete photo")
        check(hidden(), "A deleted photo is still offered")
        check(left() == 1, "${left()} photos are kept instead of the one of the other workspace")
        inside { it.shots.only(it.bars?.room.orEmpty()) }
        check(left() == 0, "The photo of the other workspace stays on the phone")
    }

    /** What lies crooked on a dark table is a white page when it is cut out at its corners. */
    @Test fun scanCut() {
        val table = Bitmap.createBitmap(WIDE, HIGH, Bitmap.Config.ARGB_8888)
        val corners = ScanCorners(listOf(ScanSpot(0.2f, 0.1f), ScanSpot(0.8f, 0.2f), ScanSpot(0.9f, 0.9f), ScanSpot(0.1f, 0.8f)))
        Canvas(table).run {
            drawColor(Color.BLACK)
            val sheet = Path().apply { corners.at.forEachIndexed { at, spot -> if (at == 0) moveTo(spot.x * WIDE, spot.y * HIGH) else lineTo(spot.x * WIDE, spot.y * HIGH) }; close() }
            drawPath(sheet, Paint().apply { color = Color.WHITE })
        }
        val file = File(context.cacheDir, "cut.jpg")
        /** How many of the points are dark, without the outermost ones. */
        fun dark(at: ScanCorners): Double {
            val (width, height) = cut(table, at, file)
            val page = BitmapFactory.decodeFile(file.path)
            check(page.width == width && page.height == height, "The page is ${page.width} x ${page.height} and not $width x $height")
            val points = (RIM until width - RIM).sumOf { x -> (RIM until height - RIM).count { y -> Color.red(page.getPixel(x, y)) < 128 } }
            return points.toDouble() / ((width - 2 * RIM) * (height - 2 * RIM))
        }
        val (whole, page) = dark(ScanCorners.Full) to dark(corners)
        check(whole > 0.3, "The whole picture shows no table: $whole")
        check(page < 0.001, "The table is still on the page: $page")
        file.delete()
    }

    /** Android itself reads the PDF of a scan, every page with what was on it. */
    @Test fun scanPdf() {
        val folder = File(context.cacheDir, "scan-test").apply { mkdirs() }
        val pages = listOf("Invoice 7319", "Delivery 4817").mapIndexed { at, words ->
            val file = File(folder, "$at.jpg")
            file.outputStream().use { paper(words).compress(Bitmap.CompressFormat.JPEG, 80, it) }
            ScanPage(file, WIDE, HIGH)
        }
        val pdf = File(folder, "scan.pdf")
        pdf.outputStream().use { ScanPdf.write(pages, it) }
        PdfRenderer(ParcelFileDescriptor.open(pdf, ParcelFileDescriptor.MODE_READ_ONLY)).use { reader ->
            check(reader.pageCount == 2, "The PDF has ${reader.pageCount} pages instead of 2")
            for (at in 0 until reader.pageCount) reader.openPage(at).use { page ->
                val shown = Bitmap.createBitmap(page.width, page.height, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
                page.render(shown, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                val dark = (0 until shown.width).sumOf { x -> (0 until shown.height).count { y -> Color.red(shown.getPixel(x, y)) < 100 } }
                check(page.width < page.height && dark > 200, "Page ${at + 1} is ${page.width} x ${page.height} with $dark dark points")
            }
        }
    }

    /**
     * The engine in the app reads tilted pages, and their text gets into the PDF without being seen. What stands in this PDF, and on
     * which page, is then checked from outside (ui-test.sh, scan-text.test.mjs).
     */
    @Test fun scanText() {
        launch()
        val folder = File(context.cacheDir, "scan-test").apply { mkdirs() }
        val pages = listOf(paper("Invoice 7319\nGröße für Äpfel\n12,50 €", 3f), paper("Delivery 4817", -3f), paper("")).mapIndexed { at, sheet ->
            val file = File(folder, "$at.jpg")
            file.outputStream().use { sheet.compress(Bitmap.CompressFormat.JPEG, 80, it) }
            ScanPage(file, WIDE, HIGH)
        }
        val texts = ScanTexts()
        val end = CountDownLatch(1)
        inside { shell -> shell.scope.launch { try { texts.read(shell.reader, pages) } finally { end.countDown() } } }
        check(end.await(READS.toLong(), TimeUnit.SECONDS), "The pages are still being read after $READS seconds")
        val missing = texts.missing(pages)
        check(missing == "No text found on page 3 of 3. You can scan again, or add the PDF as it is.", "The empty page is not the one that is named: $missing")

        fun pdf(name: String, lines: List<List<ScanLine>>) = File(folder, name).also { file -> file.outputStream().buffered().use { ScanPdf.write(pages, it, lines) } }
        fun drawn(file: File): List<Bitmap> = PdfRenderer(ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)).use { reader ->
            (0 until reader.pageCount).map { at ->
                reader.openPage(at).use { page ->
                    Bitmap.createBitmap(page.width, page.height, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE); page.render(this, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY) }
                }
            }
        }
        val readable = pdf("text.pdf", texts.lines(pages))
        val same = drawn(readable).zip(drawn(pdf("pictures.pdf", emptyList()))).map { (one, other) -> one.sameAs(other) }
        check(same == listOf(true, true, true), "The text can be seen on the pages: $same")
        val out = File(context.getExternalFilesDir(null), "scan.pdf")
        readable.copyTo(out, overwrite = true)
        device.executeShellCommand("cp ${out.path} /data/local/tmp/photos/$look-scan.pdf")
    }

    /**
     * A page without text is named once, and nobody has to wait for the text. The workspace doesn't know this form, so that the PDF was
     * made and given away shows in the refusal.
     */
    @Test fun scanGap() {
        device.executeShellCommand("pm grant ${context.packageName} android.permission.CAMERA")
        launch()
        inside { it.note() }
        val hands = InstrumentationRegistry.getInstrumentation()
        val camera = Camera("Invoice 7319", "", "Delivery 4817")
        hands.addMonitor(camera)
        try {
            press("form-attach", "Add a photo or file")
            row("Scan document")
            check(find("Page 1 of 1", 10) != null, "The first page is missing")
            press("scan-page", "Add page")
            check(find("Page 2 of 2", 10) != null, "The second page is missing")
            press("scan-add", "Add PDF")
            check(find("No text found on page 2 of 2", READS) != null, "Nobody says that the second page has no text")
            check(find("Page 2 of 2") != null && enabled("scan-add") == true, "The pages are gone or locked because one has no text")
            photo("126k-note-scan-gap")
            press("scan-add", "Add PDF")
            check(find("couldn’t be added", READS) != null, "The PDF does not go without the text of every page")
            check(seen(id("scan-gap")) == null, "The page without text is named once more")

            tap(find("Options for page 2"), "the menu of the second page")
            row("Scan again")
            // The old refusal goes as soon as the new picture is there, and the buttons come back with the page.
            check(gone(id("scan-fault"), 10), "Nothing happens after the second page was taken again")
            check(until(10) { if (enabled("scan-add") == true) true else null } == true && find("Page 2 of 2") != null, "The second page does not come back")
            hang()
            press("scan-add", "Add PDF")
            check(find("Reading the text of page 2 of 2") != null, "Nobody says what takes so long")
            photo("126l-note-scan-reading")
            press("scan-skip", "Skip text")
            check(find("couldn’t be added", 10) != null, "The PDF does not go without the text")
            check(wait(id("scan-page")) != null, "The scan still waits for the text")
            // What was skipped is read the next time. The refusal from before is gone with the tap.
            press("scan-add", "Add PDF")
            pause(1.0)
            check(find("couldn’t be added", READS) != null, "After a skip the PDF does not go any more")
            check(seen(id("scan-gap")) == null, "The text that was skipped is not read any more")
        } finally { hands.removeMonitor(camera) }
    }

    /** The next worker of the workspace never answers. When it is ended the real ones are back. */
    private fun hang() {
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            (part("browser") as WebView).evaluateJavascript("{ const real = window.Worker; window.Worker = class { postMessage() {} terminate() { window.Worker = real; } }; }", null)
        }
        pause(0.5)
    }

    /** What no finger reaches, on the thread it belongs to. */
    private fun inside(act: (Shell) -> Unit) = InstrumentationRegistry.getInstrumentation().runOnMainSync { act(shell()) }
    private fun shell(): Shell = part("shell") as Shell
    private fun part(name: String): Any? {
        val app = ActivityLifecycleMonitorRegistry.getInstance().run { getActivitiesInStage(Stage.RESUMED) + getActivitiesInStage(Stage.PAUSED) }.filterIsInstance<MainActivity>().first()
        return MainActivity::class.java.getDeclaredField(name).apply { isAccessible = true }.get(app)
    }
    /** Whether a button takes a finger, `null` when there is none. */
    private fun enabled(name: String): Boolean? = try { wait(id(name))?.isEnabled } catch (_: StaleObjectException) { null }
    /** The quick note as the workspace describes it, with a microphone, a scan and a button that waits for both. */
    private fun Shell.note(id: String = "quick-note:a") {
        store.take("form", Reader.parseToJsonElement("""
            {"id":"$id","title":"New note","seat":"test","save":{"label":"Save"},"sections":[{"id":"note","items":[
              {"id":"text","kind":"text","label":"Note","placeholder":"Type an idea","long":true,"value":"Check the invoice","dictate":true},
              {"id":"attach","kind":"attach","label":"Add a photo or file","symbol":"paperclip","scan":"scan"},
              {"id":"give","kind":"button","label":"Give to main agent…","symbol":"paperplane","waits":true}]}]}
        """))
    }
    /** White paper, turned clockwise around its middle by so many degrees. */
    private fun paper(words: String, turned: Float = 0f): Bitmap = Bitmap.createBitmap(WIDE, HIGH, Bitmap.Config.ARGB_8888).apply {
        val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK; textSize = 96f }
        Canvas(this).run {
            drawColor(Color.WHITE)
            rotate(turned, WIDE / 2f, HIGH / 2f)
            words.split("\n").forEachIndexed { at, line -> drawText(line, 90f, 220f + 150f * at, pen) }
        }
    }
    /** Stands in for the camera app: one sheet of paper after the other. `meanwhile` happens while it is open. */
    private inner class Camera(private vararg val sheets: String) : Instrumentation.ActivityMonitor() {
        var meanwhile: () -> Unit = {}
        private var at = 0
        override fun onStartActivity(intent: Intent): Instrumentation.ActivityResult? {
            if (intent.action != MediaStore.ACTION_IMAGE_CAPTURE) return null
            @Suppress("DEPRECATION") val to = intent.getParcelableExtra<Uri>(MediaStore.EXTRA_OUTPUT) ?: return null
            context.contentResolver.openOutputStream(to)?.use { paper(sheets[at++]).compress(Bitmap.CompressFormat.JPEG, 80, it) }
            meanwhile()
            return Instrumentation.ActivityResult(Activity.RESULT_OK, Intent())
        }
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
        up()
        photo("81c-appearance-below")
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
        device.executeShellCommand("content call --uri content://media --method scan_volume --arg external_primary")
        row("Files")
        // "Recent" does not list what the shell has copied; the folder does.
        tap(wait(By.desc("Show roots"), 12), "the places of the files")
        row("Downloads")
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

        tap(wait(By.text("Done")), "Done")
        // An emulator may have no microphone: then the app has to say so. Nothing at all is a fault.
        press("native-speak", "the microphone")
        // Android asks once whether the app may listen, and whether it may show the sign of a recording.
        val allow = By.res(Pattern.compile(".*:id/permission_allow_foreground_only_button"))
        tap(wait(allow, 12), "the permission to record")
        // Android may ignore a tap on a question that has only just opened.
        repeat(3) { if (!gone(allow, 2)) seen(allow)?.let { tap(it, "the permission to record") } }
        wait(By.res(Pattern.compile(".*:id/permission_allow_button")), 6)?.let { tap(it, "the permission to notify") }
        val stop = By.text("Stop")
        val fault = By.text(Pattern.compile("(?s).*(Microphone unavailable|No audio recorded).*"))
        check(until(15) { fresh(); device.findObject(stop) ?: device.findObject(fault) } != null, "The voice note neither records nor says why not")
        photo("90f-voice-note")
        pause(1.5)
        seen(stop)?.let {
            tap(it, "Stop")
            check(gone(stop, 15), "The recording does not end, or was not saved")
            photo("90g-voice-note-kept")
        }
    }

    /** The graph: it moves, says what is linked, finds and filters pages, and leads to them. */
    @Test fun graph() {
        launch()
        fun page(name: String) = wait(id("graph-page").desc(name), 10)
        press("native-places", "the sign of the workspace")
        row("Library")
        press("list-view", "what the library shows")
        tap(find("Graph"), "Graph")
        check(wait(id("graph-field"), 20) != null, "The graph is not drawn by Compose")
        check(page("Launch plan") != null, "The graph has no pages")
        pause(1.5)
        photo("95-graph")

        // Pushed, brought closer and shown as a whole again.
        drag(at(0.7, 0.3), at(0.4, 0.35), 40)
        seen(id("graph-field"))?.pinchOpen(0.5f)
        pause(1.0)
        photo("95b-graph-closer")
        press("graph-fit", "Fit")
        photo("95c-graph-whole")

        // One tap says what a page is linked to, the button leads to its neighbours only.
        tap(page("Launch plan"), "a page of the graph")
        check(wait(id("graph-open")) != null, "No card for the page")
        check(wait(id("graph-title"))?.text == "Launch plan", "The card does not say which page it is")
        photo("96-graph-card")
        press("graph-close", "Close")
        check(gone(id("graph-open")), "The card stays")

        hold(page("Launch plan"), "a page of the graph")
        check(find("Show neighbourhood") != null, "No menu at a page")
        photo("96b-graph-menu")
        row("Show neighbourhood")
        check(wait(id("graph-around")) != null, "The neighbourhood is not shown")
        pause(1.0)
        photo("96c-graph-around")
        press("graph-around", "the whole graph")

        press("graph-options", "the filters")
        check(find("Only connected pages") != null, "No filters")
        photo("97-graph-filters")
        back()

        press("graph-search", "Find a page")
        check(wait(id("graph-words")) != null, "No field to search in")
        type("interview")
        check(wait(id("graph-found")) != null, "The search finds nothing")
        pause(0.8)
        photo("97b-graph-search")
        press("graph-found", "the page that was found")
        check(wait(id("graph-open")) != null, "The found page is not chosen")
        pause(1.0)
        photo("97c-graph-found")
        press("graph-open", "Open")
        check(gone(id("graph-field"), 10), "The page does not open")
        photo("98-graph-opened")
        press("native-back", "back")
        check(wait(id("graph-field"), 10) != null, "Back does not lead to the graph")
    }

    @Test fun board() {
        launch()
        search("Studio sketch")
        val field = wait(id("board-field"), 15)?.visibleBounds
        check(field != null && wait(id("board-tool-pen")) != null, "The board is not drawn by Compose")
        if (field == null) return
        fun at(x: Double, y: Double) = Point(field.left + (field.width() * x).toInt(), field.top + (field.height() * y).toInt())
        fun counts(count: Int) = until(5) { fresh(); if (device.findObjects(id("board-object")).size == count) true else null } == true
        fun note() = wait(id("board-object").descContains("Van at 8"), 5)
        check(counts(7), "Not every object of the board is there")
        photo("A0-board")

        press("board-tool-pen", "the pen")
        photo("A1-board-pen")
        press("board-ink-red", "Red")
        drag(at(0.2, 0.1), at(0.75, 0.16))
        check(counts(8), "The stroke did not reach the board")
        photo("A2-board-stroke")
        press("board-undo", "Undo")
        check(counts(7), "Undo left the stroke")
        press("board-redo", "Redo")
        check(counts(8), "Redo did not bring it back")
        seen(id("board-field"))?.pinchOpen(0.5f)
        pause(1.0)
        photo("A3-board-close")
        check(counts(8), "Two fingers drew something")
        press("board-fit", "Fit")

        press("board-tool-select", "Select")
        tap(note(), "the note")
        check(wait(id("board-selection")) != null, "A tap does not choose")
        photo("A4-board-chosen")
        press("board-fill-blue", "Blue")
        val before = note()?.visibleCenter
        if (before != null) {
            drag(before, at(0.5, 0.45), 40)
            pause(0.8)
            check((note()?.visibleCenter?.y ?: 0) > before.y + 20, "The note did not follow the finger")
        } else miss("The note has no name")
        photo("A5-board-moved")
        // On a narrow screen it stands in the menu.
        if (seen(id("board-do-text")) != null) press("board-do-text", "Edit text") else { press("board-actions", "the menu"); row("Edit text") }
        check(wait(id("board_writer")) != null, "No field for the text")
        photo("A6-board-writing")
        // The last letters are still on their way when the finger is at "Done".
        quick(" today")
        press("board-done", "Done")
        check(wait(By.descContains("Mia today")) != null, "The text was lost")
        photo("A7-board-written")

        fresh()
        val whole = device.findObjects(id("board-object")).size
        press("board-more", "Board options")
        row("Present frames")
        check(wait(id("board-present-end")) != null, "No way out of the slides")
        pause(1.0)
        photo("A8-board-present")
        // The line drawn above lies beside the frame: a screen reader hears what the frame shows, not what the cover hides.
        check(until(5) { fresh(); if (device.findObjects(id("board-object")).size in 1 until whole) true else null } == true, "What lies beside the frame is still there to be read")
        press("board-present-end", "Stop presenting")
        press("native-back", "back")
        check(gone(id("board-field")), "Back does not lead away from the board")
    }

    /** Without the head of a table, "View settings" is where the phone makes a new property. */
    @Test fun newProperty() {
        launch()
        search("Content plan")
        check(wait(id("list-options"), 15) != null, "The database is not drawn by Compose")
        press("list-options", "the options")
        row("View settings")
        row("Properties")
        photo("33-properties")
        tap(below("New property"), "New property")
        photo("33b-property-kinds")
        row("Number")
        val name = wait(By.clazz("android.widget.EditText"))
        check(name?.text == "Number", "No field for the name of the new property")
        name?.text = "Amount"
        pause(1.0)
        photo("33c-property-name")
        row("Close")
        check(below("Amount") != null, "The new property is missing among the others")
        photo("33d-properties-after")
    }

    /** A narrow phone: 360 dp, where a month has the least room. */
    @Test fun narrow() {
        launch()
        try {
            device.executeShellCommand("wm density ${device.displayWidth * 160 / 360}")
            pause(4.0)
            search("Schmid Removals")
            press("field-Date", "Date")
            val month = wait(id("list-month"))
            check(month != null, "No month to choose from")
            photo("99-narrow-date")
            val days = month?.findObjects(By.clickable(true)).orEmpty().map { it.visibleBounds }
            val finger = device.displayWidth * 48 / 360 - 1
            check(days.size > 27, "The days are missing: ${days.size}")
            check(days.all { it.width() >= finger && it.height() >= finger }, "A day is smaller than a finger: ${days.minOfOrNull { it.width() }} of $finger")
        } finally { device.executeShellCommand("wm density reset") }
    }

    /** Large text, and lying on its side: the places stay in reach. */
    @Test fun looks() {
        launch()
        try {
            device.executeShellCommand("settings put system font_scale 1.6")
            pause(3.0)
            photo("90-home-large-text")
            check(seen(id("tab-chat")) != null, "Large text pushes the last place out of the bar")
            // As large as Android goes, and a phone that speaks Arabic. Both only show in the pictures.
            device.executeShellCommand("settings put system font_scale 2.0")
            pause(3.0)
            photo("90g-home-largest-text")
            val last = { seen(id("tab-chat"))?.visibleBounds }
            val finger = (48 * context.resources.displayMetrics.density).toInt() - 1
            fun whole(where: String) { val box = last(); check(box != null && box.width() >= finger && box.right < device.displayWidth, "The sign of the chat is cut off on $where: $box") }
            whole("Home")
            fingers("Home with the largest text")
            tab("tasks")
            photo("90h-tasks-largest-text")
            whole("the tasks")
            val dot = dot("list-options")
            check(dot > 40, "The blue dot beside the filter is cut off: $dot dp² of 50")
            home("Launch plan")
            tap(wait(By.desc("Page menu"), 15), "the page menu")
            photo("90b-menu-largest-text")
            back()
            press("native-back", "back")
            press("native-ask", "Ask Based")
            pause(1.0)
            photo("90c-ask-largest-text")
            row("Close")
            home("Calendar")
            pause(2.0)
            photo("90d-calendar-largest-text")
            // Half an hour is the shortest a name still has to fit in.
            press("calendar-view", "the view"); row("Day"); pause(1.0)
            check(until(20) { find("Standup", 1) ?: run { drag(at(0.5, 0.5), at(0.5, 0.7)); null } } != null, "No event of half an hour")
            photo("90i-calendar-day-largest-text")
            press("native-back", "back")
            device.executeShellCommand("settings put system font_scale 1.0")
            device.executeShellCommand("cmd locale set-app-locales ${context.packageName} --user 0 --locales ar")
            pause(4.0)
            home("Launch plan")
            tap(wait(By.desc("Page menu"), 15), "the page menu")
            photo("90e-menu-arabic")
            back()
            press("native-back", "back")
            device.executeShellCommand("cmd locale set-app-locales ${context.packageName} --user 0")
            pause(4.0)
            device.setOrientationLeft()
            pause(3.0)
            photo("91-home-landscape")
            check(seen(id("tab-chat")) != null && seen(id("native-create")) != null, "A bar is missing in landscape")
            val whole = Rect(0, 0, device.displayWidth, device.displayHeight)
            check(seen(id("native-create"))?.visibleBounds?.let(whole::contains) == true, "The bottom row is cut off in landscape")
            // As wide as a tablet the workspace draws everything itself. What it asks still needs an answer from here.
            device.setOrientationNatural()
            device.executeShellCommand("wm size 2200x2400")
            pause(5.0)
            photo("92-home-wide")
            check(seen(id("tab-chat")) == null, "The bars of the phone stay on a wide window")
            check(seen(id("home-date")) == null, "The screen of the phone lies behind the wide one")
            // The names of the workspace don't arrive here as ids. Home has one field.
            tap(wait(By.clazz("android.widget.EditText")), "the field to ask")
            check(keyboard(), "No keyboard for the field on a wide window")
            photo("92a-ask-wide")
            if (keyboard()) back()
            row("Library")
            photo("92b-library-wide")
            back()
            check(seen(By.pkg(context.packageName)) != null, "On a wide window the way back leaves the app")
            photo("92c-back-wide")
            device.executeShellCommand("wm size reset")
            pause(5.0)
            photo("93-home-narrow-again")
            check(wait(id("tab-chat")) != null, "The bars do not come back on a narrow window")
        } finally {
            device.executeShellCommand("settings put system font_scale 1.0")
            device.executeShellCommand("cmd locale set-app-locales ${context.packageName} --user 0")
            device.executeShellCommand("wm size reset")
            device.setOrientationNatural()
            device.unfreezeRotation()
        }
    }
}
