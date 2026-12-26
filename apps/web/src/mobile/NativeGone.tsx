// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Seite, die es nicht mehr gibt (alter Link, inzwischen gelöscht), als leerer Schirm der iPhone-App (PanelScreen.swift).
import { useNativePart } from "./nativeScreens.js";

export function NativeGone({ pageID, title, text }: { pageID: string; title: string; text: string }) {
  const page = "gone/" + pageID;
  useNativePart("panel", { page, title: "", sections: [], empty: { title, text, symbol: "doc.text" } }, {});
  return <span hidden data-native-page={"panel:" + page} />;
}
