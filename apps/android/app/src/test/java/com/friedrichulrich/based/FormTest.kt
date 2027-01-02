// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import com.friedrichulrich.based.model.AskModel
import com.friedrichulrich.based.model.Choice
import com.friedrichulrich.based.model.FormModel
import com.friedrichulrich.based.model.PropertyModel
import com.friedrichulrich.based.model.QrCode
import com.friedrichulrich.based.model.Reader
import com.friedrichulrich.based.ui.ChatLine
import com.friedrichulrich.based.ui.Scan
import com.friedrichulrich.based.ui.Spots
import com.friedrichulrich.based.ui.Told
import com.friedrichulrich.based.ui.dayTime
import com.friedrichulrich.based.ui.isLong
import com.friedrichulrich.based.ui.merged
import com.friedrichulrich.based.ui.minuteOf
import com.friedrichulrich.based.ui.sameNumber
import com.friedrichulrich.based.ui.shortLabel
import com.friedrichulrich.based.ui.suits
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FormTest {
    @Test fun aFormOnePageDeeperIsRead() {
        val form = Reader.decodeFromString<FormModel>("""{"id":"m1","seat":"m1","title":"Repeat","back":"e4","save":{"label":"Create automation","id":"e9"},"search":{"id":"s","placeholder":"Search","value":""},
            "tabs":{"id":"t","choices":[],"free":true},"sections":[{"id":"a","items":[{"kind":"time","id":"b","label":"At","value":"09:00"},{"kind":"pick","id":"c","label":"Who","value":"x","choices":[{"id":"x","label":"X","disabled":true}]},{"kind":"qr","id":"d","label":"Pairing","value":"based:pair"},{"kind":"later","id":"e","label":"Unknown"}]}]}""")
        assertEquals("e4", form.back); assertEquals("e9", form.save?.id); assertEquals(true, form.sections[0].items[1].choices?.get(0)?.disabled)
        assertEquals(listOf("time", "pick", "qr", "later"), form.sections[0].items.map { it.kind })
    }

    @Test fun aNoteSaysWhereOneMaySpeakAndScan() {
        val items = Reader.decodeFromString<FormModel>("""{"id":"quick-note","title":"New note","sections":[{"id":"a","items":[{"kind":"text","id":"text","long":true,"dictate":true},
            {"kind":"attach","id":"attach","label":"Add a photo or file","symbol":"paperclip","scan":"scan"},{"kind":"text","id":"name"},{"kind":"attach","id":"other","label":"Add a file"}]}]}""").sections[0].items
        assertEquals(listOf(true, null, null, null), items.map { it.dictate }); assertEquals(listOf(null, "scan", null, null), items.map { it.scan })
    }

    @Test fun aButtonSaysThatItWaits() {
        val items = Reader.decodeFromString<FormModel>("""{"id":"quick-note:a","title":"New note","sections":[{"id":"a","items":[
            {"kind":"button","id":"give","label":"Give to main agent…","symbol":"paperplane","waits":true},{"kind":"button","id":"queue","label":"Queue"}]}]}""").sections[0].items
        assertEquals(listOf(true, null), items.map { it.waits })
    }

    @Test fun aFormIsBusyUntilItsFilesAreThere() {
        val spots = Spots()
        assertFalse(spots.busy)
        val file = spots.carried("attach")
        assertFalse(spots.busy)
        file.arrived = 0.0; assertTrue(spots.busy)
        file.arrived = null; assertFalse(spots.busy)
        // Pages that aren't a PDF in the form yet.
        file.scan.begin(Scan.Work.Page); assertTrue(spots.busy)
        file.scan.drop(); assertFalse(spots.busy)
    }

    @Test fun twoQuickTapsAreOne() {
        val spots = Spots()
        assertTrue(spots.once(0)); assertFalse(spots.once(300)); assertTrue(spots.once(700))
        // Another opening of the form knows nothing about it.
        assertTrue(Spots(1).once(701))
    }

    @Test fun aTimeIsReadOrNot() {
        assertEquals(570, minuteOf("09:30")); assertEquals(0, minuteOf("00:00")); assertEquals(1439, minuteOf("23:59:10"))
        listOf(null, "", "9", "24:00", "10:75", "ab:cd").forEach { assertNull(it, minuteOf(it)) }
    }

    @Test fun aDayAndItsTimeAreOneAnswer() {
        assertEquals("2026-12-29 09:00", dayTime("2026-12-29", "09:00")); assertEquals("2026-12-29", dayTime("2026-12-29", null)); assertEquals("", dayTime("", "09:00"))
    }

    @Test fun aLateEchoIsNoNews() {
        val told = Told()
        val a = told.add("a"); val ab = told.add("ab")
        // However late: nobody has said yet that it arrived.
        assertTrue(told.hears("a")); assertTrue(told.hears("ab")); assertFalse(told.hears("ab"))
        // One that has arrived long ago is not on its way any more, a later one still is.
        val b = told.add("b"); told.add("bc"); told.forget(b)
        assertFalse(told.hears("b")); told.forget(a); told.forget(ab); assertTrue(told.hears("bc"))
    }

    @Test fun aLongButtonSaysWhatItDoes() {
        assertEquals("Create", shortLabel("Create database")); assertEquals("Save", shortLabel("Save")); assertEquals("Turn on sharing", shortLabel("Turn on sharing"))
    }

    @Test fun whatIsTypedIsToldOnce() {
        val spots = Spots(); val told = ArrayList<String>()
        listOf("a", "a@x.de", "a@x.de", "a@x.de,", "").forEach { text -> spots.type("to", text) { told += it } }
        assertEquals(listOf("a", "a@x.de", ""), told)
        assertEquals("", spots.typed["to"])
    }

    @Test fun onlyWhoFitsTheNewWordsStays() {
        val ann = Choice("ann@based.example", "Ann Lee", "Design")
        assertTrue(ann.suits("ann")); assertTrue(ann.suits("lee ann")); assertTrue(ann.suits("des lee"))
        assertFalse(ann.suits("ann bo")); assertFalse(ann.suits(" "))
    }

    @Test fun whatWasWrittenMeanwhileStays() {
        assertEquals("", merged("Hello", "", listOf("Hello")))
        assertEquals(" and more", merged("Hello and more", "", listOf("", "Hel", "Hello")))
        assertEquals("Other", merged("Other", "", listOf("Hello")))
        assertEquals("Other", merged("Other", "@Anna ", listOf("@An")))
        assertEquals("@Anna ", merged("@An", "@Anna ", listOf("@An")))
        val told = ArrayList<String>(); val line = ChatLine("Hello and")
        line.follow("", listOf("Hello")) { text, at -> told += "$text|$at" }
        assertEquals(" and", line.text); assertEquals(listOf(" and|4"), told)
        line.follow("", listOf(" and")) { text, _ -> told += text }
        assertEquals("", line.text); assertEquals("Only one's own words are told", 1, told.size)
    }

    @Test fun aRequestWithoutStateStandsThereToo() {
        val ask = """{"title":"T","placeholder":"P","ideas":[],"suggest":[],"draft":{"text":"","rev":0},"steps":[],"lines":[],"answer":[],"buttons":[],"sources":[],"writable":true,"sending":false,"working":false,"key":"%s"}"""
        assertTrue(Reader.decodeFromString<AskModel>(ask.format("c1:2")).asked); assertFalse(Reader.decodeFromString<AskModel>(ask.format("")).asked)
    }

    @Test fun onlyWhatIsReadAndLongUnfolds() {
        val short = PropertyModel("a", "Formula", "12", "function")
        assertFalse(isLong(short)); assertTrue(isLong(short.copy(text = "a\nb"))); assertTrue(isLong(short.copy(text = "x".repeat(41)))); assertFalse(isLong(short.copy(text = "x".repeat(41), state = "done")))
    }

    @Test fun onlyWhatArrivedLeavesTheDrafts() {
        val drafts = PageDoc("p").drafts
        drafts.keep("comment", "One"); drafts.end("comment", "On", null); assertEquals("One", drafts["comment"]?.text)
        drafts.end("comment", "One", null); assertTrue(drafts.isEmpty)
    }

    /** The numbers come from the encoder of the web app (qrcode-generator), with the mask it had chosen. */
    @Test fun aCodeIsTheOneOfTheWeb() {
        fun sum(code: QrCode) = (0 until code.size).joinToString("") { y -> (0 until code.size).joinToString("") { x -> if (code.dark(x, y)) "1" else "0" } }.hashCode()
        val short = QrCode.of("based:pair", 2)!!
        assertEquals(21, short.size); assertEquals(884525642, sum(short))
        val long = QrCode.of("based:pair?key=" + "ü7k".repeat(50), 2)!!
        assertEquals(61, long.size); assertEquals(-515198452, sum(long))
        assertNull(QrCode.of("")); assertNull(QrCode.of("a".repeat(2332))); assertEquals(177, QrCode.of("a".repeat(2331))?.size)
    }

    /** The workspace says "1,5" as "1.5", and "1," as "1". Neither may take the place of what the hand is writing. */
    @Test fun aNumberComesBackAsTheOneTyped() {
        val told = Told(::sameNumber)
        listOf("1", "1,", "1,5").forEach(told::add)
        assertTrue(told.hears("1")); assertTrue(told.hears("1")); assertTrue(told.hears("1.5"))
        assertFalse(told.hears("2"))
        assertTrue(sameNumber("1.", "1")); assertFalse(sameNumber("", "0")); assertFalse(sameNumber("1.5", "15"))
    }
}
