// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import com.friedrichulrich.based.MainActivity
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.model.FormModel
import com.friedrichulrich.based.text
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// What a sheet of Mail has beyond other forms: a formatted text, and a look at the HTML that comes of it.

/** A formatted text in a form, for a signature. */
@Composable
fun FormRich(shell: Shell, part: Part, item: FormModel.Item, pen: MailPen, enabled: Boolean, modifier: Modifier = Modifier, seat: String? = shell.store.seat(part)) {
    val store = shell.store
    val rev = item.rev ?: 0
    // A row that comes back into sight still holds what was written.
    remember(pen, rev, seat) {
        pen.changed = { lines ->
            val now = pen.lines
            shell.scope.launch {
                // Every message holds all lines, so only the last ones are worth another try.
                var tries = 0
                while (store.ask(part, "lines", item.id, lines, seat = seat).text != "true" && tries++ < 5) { delay(1000); if (pen.lines !== now) break }
            }
        }
        pen.address = { store.ask(part, "link", it, seat = seat).text }
        if (pen.rev == null) pen.load(item.lines.orEmpty(), rev)
        rev
    }
    LaunchedEffect(rev) { if (pen.rev != rev) pen.load(item.lines.orEmpty(), rev) }
    Column(modifier.padding(vertical = 6.dp), Arrangement.spacedBy(4.dp)) {
        MailTools(shell, pen, Modifier.offset(x = (-12).dp), enabled)
        MailField(shell, pen, item.label, "form-" + item.id, enabled = enabled, least = 110.dp, hint = item.placeholder)
    }
}

/** The HTML of a signature as others see it. Nothing in it runs, and a link opens outside. */
@Composable
fun FormFrame(shell: Shell, part: Part, item: FormModel.Item) =
    CompositionLocalProvider(LocalOpen provides { url -> if (leaves(url)) MainActivity.visit(shell.context, url.toUri()) }) {
        Box(Modifier.semantics { contentDescription = item.label }) { MailWeb(shell, item.id, (item.rev ?: 0).toString(), false, part) }
    }

/** What Android may put into a field by itself. */
fun Modifier.fills(kind: String?): Modifier {
    val type = when (kind) {
        "username" -> ContentType.Username
        "password" -> ContentType.Password
        "new-password" -> ContentType.NewPassword
        "one-time-code" -> ContentType.SmsOtpCode
        "name" -> ContentType.PersonFullName
        else -> return this
    }
    return semantics { contentType = type }
}
