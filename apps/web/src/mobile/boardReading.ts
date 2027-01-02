// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: „Read handwriting“ in den Apps. Dieselben Schritte wie am Board im Web (ReadingPanel), als Dialoge: erst wer
// das Bild bekommt, dann der gelesene Text, dann erst der Tausch.
import { InkReading, serverSays, type HandwritingReader, type InkPicture } from "@based/editor";
import { copyWithNote } from "../components/CopyNote.js";
import { askUser, prompts, showMessage } from "../shell/prompts.js";

const TITLE = "Read handwriting";

export async function readOnBoard(reader: HandwritingReader, picture: () => InkPicture | undefined, convert: (text: string) => boolean): Promise<void> {
  const run = new InkReading(reader, picture);
  try {
    await run.prepare();
    const first = run.state;
    if (first.step === "blocked") return void (await showMessage(first.reason, { title: TITLE }));
    if (first.step !== "ready") return;
    const where = first.local ? `${first.model} reads the selected strokes on this device.` : first.server ? `Based sends a picture of the selected strokes to your Based server. ${serverSays(first.model)}` : `Based sends a picture of the selected strokes to ${first.model}.`;
    if (!(await askUser(where, { title: TITLE, okLabel: "Read" }))) return;
    await whileOpen(`${first.model} is reading…`, () => run.start(), () => run.close());
    const read = run.state;
    if (read.step === "done") {
      const note = read.unclear ? `\n\n[?] marks what ${read.model} could not read.` : "";
      if (!(await askUser(read.text + note, { title: "Reads as", okLabel: "Convert to text", cancelLabel: "Keep drawing" }))) return;
      if (convert(read.text)) return;
      // Der gelesene Text geht nicht verloren, nur getauscht wird nichts.
      if (await askUser(`The drawing has changed since it was read, so the text cannot replace it.\n\n${read.text}`, { title: TITLE, okLabel: "Copy text", cancelLabel: "Close" })) await copyWithNote(read.text, "Text copied.");
    } else if (read.step === "empty") await showMessage(`${read.model} found no handwriting in this selection.`, { title: TITLE });
    else if (read.step === "failed") await showMessage(read.message, { title: TITLE });
  } finally {
    run.close();
  }
}

/** Hinweis mit „Stop“, solange `work` läuft; er geht von selbst zu. */
async function whileOpen(text: string, work: () => Promise<void>, stop: () => void): Promise<void> {
  const before = prompts.current()?.id;
  const shown = showMessage(text, { title: TITLE, okLabel: "Stop" }), mine = prompts.current();
  const stopped = shown.then(stop);
  await Promise.race([work(), stopped]);
  if (mine && mine.id !== before) prompts.settle(mine.id, true);
}
