// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorSpace
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.graphics.Paint
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.ScanCorners
import com.friedrichulrich.based.ScanPage
import com.friedrichulrich.based.ScanPdf
import com.friedrichulrich.based.ScanWhole
import com.friedrichulrich.based.Shell
import java.io.File
import java.io.IOException
import java.time.LocalDate
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The pages of a scan until they go into the form as one PDF. They lie in the cache of the app and nowhere else, and go with the
 *  form they were taken for. Main thread only. */
@Stable
class Scan {
    enum class Work { Page, Pdf }

    var pages by mutableStateOf<List<ScanPage>>(emptyList())
        private set
    var open by mutableStateOf(false)
        private set
    /** A page is being read, or all of them become a PDF and go into the form. */
    var work by mutableStateOf<Work?>(null)
        private set
    var fault by mutableStateOf<String?>(null)
        private set
    /** Only the settings of Android help. */
    var locked by mutableStateOf(false)
        private set
    /** What can be read on the pages. */
    val texts = ScanTexts()
    /** Every piece of work has a number. What an earlier one still brings does not count. */
    private var turn = 0
    /** The page that is taken once more, otherwise the next one is a new one. */
    private var again: Int? = null
    internal var job: Job? = null

    /** The camera opens: for a new page, or for one that is there already. */
    fun aim(at: Int?) { again = at?.takeIf { it in pages.indices } }

    /** The number of the work that begins, `null` while another one is on. */
    fun begin(next: Work): Int? {
        if (work != null) return null
        open = true
        work = next
        say(null)
        return ++turn
    }

    /** False for a page nobody waits for any more. Its picture is gone then. */
    fun add(mine: Int, page: ScanPage): Boolean {
        if (mine != turn) { clear(page); return false }
        val at = again
        val old = at?.let(pages::getOrNull)
        pages = if (old == null) pages + page else pages.mapIndexed { index, one -> if (index == at) page else one }
        old?.let(::clear)
        again = null
        work = null
        return true
    }

    /** A page that is not among the others any more. Its whole picture stays as long as another cut of it is there. */
    private fun clear(page: ScanPage) {
        page.file.delete()
        val whole = page.whole?.file ?: return
        if (pages.none { it.whole?.file == whole }) whole.delete()
    }

    /** The work ended without a result. The pages stay. */
    fun fail(mine: Int, why: String?): Boolean {
        if (mine != turn) return false
        work = null
        say(why)
        return true
    }

    fun say(why: String?, locked: Boolean = false) { fault = why; this.locked = locked; texts.tell(null) }

    /** Which page a picture is for, as it is called on the screen. */
    val next: Int get() = (again ?: pages.size) + 1

    /** Without a page there is no scan. */
    fun remove(at: Int) {
        val page = pages.getOrNull(at)
        if (work != null || page == null) return
        pages = pages - page
        clear(page)
        say(null)
        if (pages.isEmpty()) drop()
    }

    /** The PDF is in its place. */
    fun done(mine: Int) { if (mine == turn) { job = null; drop() } }

    /** Gives up everything: also what is still being read, or on its way into the form. */
    fun drop() {
        turn++
        job?.cancel()
        job = null
        texts.drop()
        val gone = pages
        pages = emptyList()
        gone.forEach(::clear)
        again = null
        work = null
        open = false
        say(null)
    }
}

/** What is scanned waits here. MainActivity empties it at the start, when no form is open yet. */
internal fun scanFolder(context: Context) = File(context.cacheDir, "scan")
private fun fresh(shell: Shell, kind: String) = File(scanFolder(shell.context), UUID.randomUUID().toString() + kind)

/** A picture of the camera becomes a page. The picture itself goes in any case, and with it what the camera wrote about the place. */
internal fun Scan.read(shell: Shell, shot: File) {
    val mine = begin(Scan.Work.Page) ?: run { shot.delete(); return }
    job = shell.scope.launch {
        val file = fresh(shell, ".jpg")
        val whole = fresh(shell, ".jpg")
        var kept = false
        try {
            kept = add(mine, withContext(Dispatchers.IO) { page(shot, whole, file) })
            if (kept) shell.haptics.play(Haptics.Kind.Success)
        } catch (stop: CancellationException) { throw stop }
        catch (_: Exception) { if (fail(mine, "Page $next could not be read. Scan again.")) shell.haptics.play(Haptics.Kind.Error) }
        finally { shot.delete(); if (!kept) { file.delete(); whole.delete() } }
    }
}

/** Cuts a page out of its whole picture once more, where the corners are now. If that fails, the page stays as it was. */
internal fun Scan.adjust(shell: Shell, page: ScanPage, corners: ScanCorners) {
    val whole = page.whole ?: return
    val at = pages.indexOf(page)
    if (at < 0 || work != null || corners == page.corners) return
    aim(at)
    val mine = begin(Scan.Work.Page) ?: return
    job = shell.scope.launch {
        val file = fresh(shell, ".jpg")
        var kept = false
        try {
            val (width, height) = withContext(Dispatchers.IO) { val image = upright(whole.file); try { cut(image, corners, file) } finally { image.recycle() } }
            kept = add(mine, ScanPage(file, width, height, whole, corners))
            if (kept) shell.haptics.play(Haptics.Kind.Success)
        } catch (stop: CancellationException) { throw stop }
        catch (_: Exception) { if (fail(mine, "Page ${at + 1} could not be adjusted. Try again.")) shell.haptics.play(Haptics.Kind.Error) }
        finally { if (!kept) file.delete() }
    }
}

/** The pages become a PDF on the phone, and it goes the way of a chosen file. If that fails, they are still there. Their text is read
 *  before, also on the phone. Pages without any are named once, and the PDF never depends on it: the next tap adds it as it is, and
 *  whoever skips the text gets the pictures alone. */
internal fun Scan.send(shell: Shell, way: Upload) {
    val all = pages
    val mine = (if (all.isEmpty()) null else begin(Scan.Work.Pdf)) ?: return
    job = shell.scope.launch {
        val file = fresh(shell, ".pdf")
        try {
            val read = texts.read(shell.reader, all)
            val missing = if (read) texts.missing(all) else null
            if (missing != null) {
                if (fail(mine, null)) { texts.tell(missing); shell.haptics.play(Haptics.Kind.Warning) }
                return@launch
            }
            val lines = if (read) texts.lines(all) else emptyList()
            try { withContext(Dispatchers.IO) { file.outputStream().buffered().use { ScanPdf.write(all, it, lines) } } }
            catch (_: IOException) { throw Fault("The scan could not be saved as a PDF. Try again.") }
            way.hand(ScanPdf.name(LocalDate.now()), "application/pdf", file)
            done(mine)
            shell.haptics.play(Haptics.Kind.Success)
        } catch (stop: CancellationException) { fail(mine, null); throw stop }
        catch (wrong: Exception) { if (fail(mine, (wrong as? Fault)?.message ?: "The scan couldn’t be added. Try again.")) shell.haptics.play(Haptics.Kind.Error) }
        finally { file.delete() }
    }
}

/** The whole picture of the camera and the page in it, which is all of it at first. */
private fun page(shot: File, whole: File, to: File): ScanPage {
    val image = upright(shot)
    try {
        keep(image, whole, 90)
        val (width, height) = cut(image, ScanCorners.Full, to)
        return ScanPage(to, width, height, ScanWhole(whole, image.width, image.height))
    } finally { image.recycle() }
}

/** A picture as one holds it, no larger than it needs to be. */
private fun upright(from: File): Bitmap = try {
    ImageDecoder.decodeBitmap(ImageDecoder.createSource(from)) { decoder, info, _ ->
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        // The PDF doesn't know the colours of a single camera.
        decoder.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB))
        val (width, height) = ScanWhole.fit(info.size.width, info.size.height)
        decoder.setTargetSize(width, height)
    }
} catch (_: OutOfMemoryError) { throw IOException("No memory for this page.") }

/** The page between four corners, drawn flat, and its size. */
internal fun cut(image: Bitmap, corners: ScanCorners, to: File): Pair<Int, Int> {
    val (width, height) = corners.size(image.width, image.height)
    val (wide, high) = width.toFloat() to height.toFloat()
    val flat = Matrix()
    if (!flat.setPolyToPoly(corners.points(image.width, image.height), 0, floatArrayOf(0f, 0f, wide, 0f, wide, high, 0f, high), 0, 4)) throw IOException("These corners are no page.")
    val page = try { Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888) } catch (_: OutOfMemoryError) { throw IOException("No memory for this page.") }
    try {
        Canvas(page).apply { drawColor(Color.WHITE); drawBitmap(image, flat, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)) }
        keep(page, to, 65)
        return width to height
    } finally { page.recycle() }
}

private fun keep(image: Bitmap, to: File, quality: Int) {
    to.parentFile?.mkdirs()
    if (!to.outputStream().use { image.compress(Bitmap.CompressFormat.JPEG, quality, it) }) throw IOException("No room for this page.")
}

/** The pages as they will be in the PDF, large enough to see whether they can be read. Only corners set by hand cut anything off, and nothing is
 *  sent from here: "Add PDF" puts it into the form. `take` opens the camera, for one of the pages or for a new one. */
@Composable
internal fun ScanSheet(shell: Shell, scan: Scan, take: (Int?) -> Unit, add: () -> Unit) {
    var leaves by remember { mutableStateOf(false) }
    /** The page whose corners are being moved. */
    var trims by remember { mutableStateOf<ScanPage?>(null) }
    val pages = scan.pages
    val idle = scan.work == null
    val list = rememberLazyListState()
    val before = remember { intArrayOf(pages.size) }
    // The page just taken is the one to look at.
    LaunchedEffect(pages.size) { if (pages.size > before[0]) list.animateScrollToItem(pages.lastIndex); before[0] = pages.size }
    Choose("Scan", scan::drop, { if (scan.pages.isEmpty()) scan.drop() else leaves = true }) {
        LazyColumn(Modifier.weight(1f, false).fillMaxWidth().semantics { testTag = "scan" }, list, PaddingValues(horizontal = Margin, vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            itemsIndexed(pages, { _, page -> page.file.name }) { index, page -> PageView(page, index, pages.size, idle, { take(index) }, { trims = page }) { shell.haptics.play(Haptics.Kind.Light); scan.remove(index) } }
            if (pages.isNotEmpty()) item("note") { Words("German and English text is read on this phone when you add the PDF, so it can be searched and copied. Words can be missing or wrong.", Modifier.padding(horizontal = 4.dp), Type.foot, palette.quiet) }
        }
        Column(Modifier.padding(horizontal = Margin).padding(top = 10.dp, bottom = 16.dp), Arrangement.spacedBy(10.dp)) {
            if (scan.work == Scan.Work.Page) Row(Modifier.padding(horizontal = 4.dp).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { Ring(); Words("Reading the page…", style = Type.sub, color = palette.quiet) }
            scan.texts.at?.let { Words("Reading the text of page ${it + 1} of ${pages.size}…", Modifier.padding(horizontal = 4.dp).semantics { liveRegion = LiveRegionMode.Polite }, Type.sub, palette.quiet) }
            scan.texts.gap?.let { Words(it, Modifier.padding(horizontal = 4.dp).semantics { testTag = "scan-gap"; liveRegion = LiveRegionMode.Polite }, Type.sub) }
            scan.fault?.let { Refusal(shell, it, scan.locked, Modifier.padding(horizontal = 4.dp).semantics { testTag = "scan-fault" }) }
            if (pages.isEmpty()) { if (idle) MainButton("Scan again", Modifier.fillMaxWidth()) { take(null) } }
            else Buttons {
                if (scan.texts.at != null) SoftButton("Skip text", it.semantics { testTag = "scan-skip" }, act = scan.texts::skip)
                else SoftButton("Add page", it.semantics { testTag = "scan-page" }, idle) { take(null) }
                MainButton("Add PDF", it.semantics { testTag = "scan-add" }, idle, scan.work == Scan.Work.Pdf, add)
            }
        }
    }
    trims?.let { page -> page.whole?.let { whole -> ScanCornerSheet(page, whole, { trims = null }) { corners -> trims = null; scan.adjust(shell, page, corners) } } }
    if (leaves) Question("Discard scan?", "The pages you scanned will be deleted.", "Discard", true, "Keep") { leaves = false; if (it) scan.drop() }
}

/** Two buttons next to each other, with large text one above the other. */
@Composable
internal fun Buttons(content: @Composable (Modifier) -> Unit) =
    if (largeText()) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { content(Modifier.fillMaxWidth()) }
    else Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { content(Modifier.weight(1f)) }

@Composable
private fun PageView(page: ScanPage, index: Int, count: Int, enabled: Boolean, again: () -> Unit, adjust: () -> Unit, remove: () -> Unit) {
    val picture by produceState<ImageBitmap?>(null, page.file) { value = withContext(Dispatchers.IO) { runCatching { page.file.readBytes() }.getOrNull()?.let { small(it, 2400) } } }
    Column {
        Row(Modifier.fillMaxWidth().padding(start = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Words("Page ${index + 1} of $count", Modifier.weight(1f).semantics { heading() }, Type.sub.semi())
            MenuBox({ listOfNotNull(Entry("Scan again", "camera", pick = again), if (page.whole != null) Entry("Adjust corners", "crop", pick = adjust) else null, Entry("Remove page", "trash", danger = true, pick = remove)) }) { open -> SignButton("ellipsis", "Options for page ${index + 1}", color = palette.quiet, enabled = enabled, act = open) }
        }
        // What is on it has no words, and its name stands above.
        Box(Modifier.fillMaxWidth().aspectRatio(page.width.toFloat() / page.height).clip(RoundedCornerShape(14.dp)).background(palette.well), Alignment.Center) {
            picture?.let { Image(it, null, Modifier.fillMaxSize()) } ?: Ring()
        }
    }
}
