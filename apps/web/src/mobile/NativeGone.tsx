// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Seite, von der es nichts zu zeigen gibt (alter Link, inzwischen gelöscht, nicht zu laden, nichts geteilt), als
// leerer Schirm der iPhone-App (PanelScreen.swift).
import { useNativePart } from "./nativeScreens.js";

export function NativeGone({ pageID, title, text, symbol = "doc.text", action }: { pageID: string; title: string; text: string; symbol?: string; /** Der Weg weiter. */ action?: { label: string; run: () => void } | undefined }) {
  const page = "gone/" + pageID;
  useNativePart("panel", { page, title: "", sections: [], empty: { title, text, symbol, ...(action ? { button: action.label, press: "go" } : {}) } }, { press: (id: string) => { if (id === "go") action?.run(); } });
  return <span hidden data-native-page={"panel:" + page} />;
}
