// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was beim Einfügen gemeint ist (Prüfung 26.12.2026, C01-2). Excel, Word und Numbers legen neben den Text ein Bild davon;
// gemeint ist dann der Text. Eine kopierte Datei bringt als Text nur ihren Namen mit, ein Bildschirmfoto gar keinen.
export function pastedFile(data: Pick<DataTransfer, "files" | "getData">): File | undefined {
  const file = data.files[0];
  if (!file) return undefined;
  const text = data.getData("text/plain").trim();
  return !text || !file.type.startsWith("image/") || text.split(/\r?\n/).some((line) => line.trim().endsWith(file.name)) ? file : undefined;
}
