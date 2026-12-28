// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.model.Block

/** What a tapped link does. Each screen says it itself: a thing of Based goes back to the workspace. */
val LocalOpen = staticCompositionLocalOf<(String) -> Unit> { {} }

private val pieces = Regex("""`([^`]+)`|\[((?:[^\[\]]|\[[^\]]*])*)]\(<?((?:[^()\s>]++|\([^()\s>]*+\))+|[^)\s>]+)>?(?:\s+"[^"]*")?\)|\*\*(.+?)\*\*|__(.+?)__|~~(.+?)~~|\*([^*\s](?:[^*]*[^*\s])?)\*|(?<![\w])_([^_\s](?:[^_]*[^_\s])?)_(?![\w])|\\([\\`*_{}\[\]()#+\-.!~|>])""")

/** Bold, italics, code and links inside a line. Everything larger arrives as its own block. */
fun marked(text: String, link: Color, open: (String) -> Unit): AnnotatedString = buildAnnotatedString { mark(text, link, open) }

private fun AnnotatedString.Builder.mark(text: String, link: Color, open: (String) -> Unit) {
    var at = 0
    for (found in pieces.findAll(text)) {
        append(text.substring(at, found.range.first))
        at = found.range.last + 1
        val (code, name, address, bold, strong, gone, slant, thin) = found.destructured
        when {
            code.isNotEmpty() -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace)) { append(code) }
            address.isNotEmpty() -> withLink(LinkAnnotation.Clickable(address, TextLinkStyles(SpanStyle(link))) { open(address) }) { mark(name, link, open) }
            bold.isNotEmpty() || strong.isNotEmpty() -> withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { mark(bold + strong, link, open) }
            gone.isNotEmpty() -> withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough)) { mark(gone, link, open) }
            slant.isNotEmpty() || thin.isNotEmpty() -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { mark(slant + thin, link, open) }
            else -> append(found.groupValues[9])
        }
    }
    append(text.substring(at))
}

@Composable
fun Marked(text: String, modifier: Modifier = Modifier, style: TextStyle = LocalTextStyle.current, color: Color = LocalContentColor.current) {
    val open = LocalOpen.current
    val link = palette.accent
    Text(remember(text, link, open) { marked(text, link, open) }, modifier, color, style = style)
}

/** An answer in its pieces. `store` and `part` say who fetches the pictures. Without them they are only named. */
@Composable
fun AnswerView(blocks: List<Block>, modifier: Modifier = Modifier, store: Store? = null, part: Part = Part.chat) {
    // Rows of a table belong together, everything else stands alone.
    val groups = remember(blocks) {
        val all = ArrayList<ArrayList<Block>>()
        for (block in blocks) if (block.kind == "row" && block.head != true && all.lastOrNull()?.last()?.kind == "row") all.last().add(block) else all.add(arrayListOf(block))
        all
    }
    SelectionContainer(modifier.fillMaxWidth().semantics { testTag = "native-answer" }) { Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { groups.forEach { Piece(it, store, part) } } }
}

@Composable
private fun Piece(group: List<Block>, store: Store?, part: Part) {
    val block = group[0]
    val text = block.text ?: ""
    val well = Modifier.background(palette.well, RoundedCornerShape(14.dp)).horizontalScroll(rememberScrollState()).padding(14.dp)
    when (block.kind) {
        "heading" -> Marked(text, Modifier.padding(top = 6.dp).semantics { heading() }, if ((block.level ?: 1) <= 2) Type.strong else Type.body.semi())
        "quote" -> Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(3.dp).fillMaxHeight().background(palette.raised, CircleShape))
            Marked(text, Modifier.padding(start = 12.dp), color = palette.quiet)
        }
        "code" -> Text(text, well, style = Type.sub.copy(fontFamily = FontFamily.Monospace), softWrap = false)
        "item" -> Row(Modifier.padding(start = (18 * (block.depth ?: 0)).dp), Arrangement.spacedBy(8.dp)) {
            // It goes on after a picture: as far in as before, without a second mark.
            Words(block.mark ?: "•", if (block.rest == true) Modifier.alpha(0f).clearAndSetSemantics {} else Modifier, color = palette.quiet)
            Marked(text)
        }
        "image" -> if (store != null && block.src != null) key(block.src) { AnswerPicture(block.src, text, block.host, store, part) } else Marked(text.ifEmpty { "Image" })
        "row" -> Grid(group, well)
        else -> Marked(text)
    }
}

/** A table whose columns are as wide as their widest cell, but never wider than a hand can read. */
@Composable
private fun Grid(rows: List<Block>, modifier: Modifier) {
    val columns = rows.maxOf { it.cells?.size ?: 0 }.coerceAtLeast(1)
    val line = palette.line
    Layout({
        rows.forEach { row -> repeat(columns) { Marked(row.cells?.getOrNull(it) ?: "", style = if (row.head == true) Type.sub.semi() else Type.sub) } }
        repeat(rows.size - 1) { Box(Modifier.background(line)) }
    }, modifier) { all, _ ->
        val most = 220.dp.roundToPx()
        val cells = all.take(rows.size * columns).map { it.measure(Constraints(maxWidth = most)) }
        val widths = List(columns) { column -> rows.indices.maxOf { cells[it * columns + column].width } }
        val heights = rows.indices.map { row -> (0 until columns).maxOf { cells[row * columns + it].height } }
        val (side, over) = 18.dp.roundToPx() to 8.dp.roundToPx()
        val width = widths.sum() + side * (columns - 1)
        val lines = all.drop(cells.size).map { it.measure(Constraints.fixed(width, 1.dp.roundToPx())) }
        layout(width, heights.sum() + over * 2 * (rows.size - 1)) {
            var y = 0
            rows.indices.forEach { row ->
                var x = 0
                repeat(columns) { cells[row * columns + it].place(x, y); x += widths[it] + side }
                y += heights[row] + over
                lines.getOrNull(row)?.place(0, y)
                y += over
            }
        }
    }
}
