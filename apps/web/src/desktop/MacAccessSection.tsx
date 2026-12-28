// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einstellungen → Mac permissions (nur Mac-App): was macOS Based erlaubt. Geben kann es nur macOS selbst; hier steht
// der Stand, und je Zeile der eine Schritt, der jetzt weiterhilft.
import { useEffect, useState } from "react";
import { BasedButton } from "@based/ui/astryx";
import { Group, LinkRows, Lines, Note, Row, Value } from "../screens/settings/parts.js";
import { accessibilityAllowed, askMacAccess, macAccess, openMacSettings, type MacAccessKind, type MacAccessState } from "./macAccess.js";

const ROWS: readonly { kind: MacAccessKind; label: string; hint: string }[] = [
  { kind: "microphone", label: "Microphone", hint: "For dictating, voice notes and meeting notes." },
  { kind: "speech", label: "Speech recognition", hint: "Turns what you say into text when you dictate in chat." },
  { kind: "system-audio", label: "System audio", hint: "Records the other people in a call. macOS asks at your first recording and doesn't tell Based what you chose." },
  { kind: "accessibility", label: "Accessibility", hint: "Lets Write anywhere read and fill the text field you are in." },
];

type States = Partial<Record<MacAccessKind, MacAccessState>>;

export function MacAccessSection() {
  const [states, setStates] = useState<States>({});
  const [asking, setAsking] = useState<MacAccessKind>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    const look = () => void Promise.all([macAccess(), accessibilityAllowed()]).then(([access, accessibility]) => {
      if (live) setStates({ ...access, accessibility });
    });
    look();
    // Zurück aus den Systemeinstellungen: der Stand kann ein anderer sein.
    window.addEventListener("focus", look);
    return () => { live = false; window.removeEventListener("focus", look); };
  }, []);

  const open = (kind?: MacAccessKind) => void openMacSettings(kind).then((ok) => setFailed(!ok));
  const ask = (kind: "microphone" | "speech") => {
    setAsking(kind);
    void askMacAccess(kind).then((access) => {
      setStates((old) => ({ ...old, ...access }));
      setAsking(undefined);
    });
  };

  return (
    <Lines gap={4}>
      <Group>
        {ROWS.map(({ kind, label, hint }) => {
          const state = states[kind];
          return (
            <Row key={kind} label={label} hint={hint}>
              {state === "allowed" ? <Value testID={"mac-access-" + kind}>Allowed</Value>
                : state === "restricted" ? <Value testID={"mac-access-" + kind}>Blocked by this Mac's administrator</Value>
                : state === "ask" && (kind === "microphone" || kind === "speech")
                  ? <BasedButton label="Allow" testID={"mac-access-" + kind} disabled={asking !== undefined} onClick={() => ask(kind)} />
                : state !== undefined || kind === "system-audio"
                  ? <BasedButton label="Open System Settings" testID={"mac-access-" + kind} onClick={() => open(kind)} />
                : null}
            </Row>
          );
        })}
      </Group>
      {failed ? <Note testID="mac-access-failed">System Settings didn't open. Open it yourself and choose Privacy &amp; Security.</Note> : null}
      <LinkRows label="System Settings" links={[
        { id: "mac-privacy", label: "Privacy & Security", hint: "Change or take back any of this in System Settings.", icon: "lock", onOpen: () => open() },
      ]} />
    </Lines>
  );
}
