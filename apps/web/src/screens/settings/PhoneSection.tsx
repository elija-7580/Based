// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useSyncExternalStore } from "react";
import { BasedPicker, BasedSwitcher } from "@based/ui/astryx";
import { nativePort } from "../../mobile/nativeInbox.js";
import { nativeScreens } from "../../mobile/nativeScreens.js";
import { phoneGestures, phoneHaptics, phoneShortcut } from "../../phone/phonePrefs.js";
import { capsuleNavigation, phoneNavigation, PLACE_LABEL } from "../../phone/navigation.js";
import { aiSetting } from "../../shell/ai.js";
import { Group, Note, Row } from "./parts.js";
import type { SettingsSectionProps } from "./registry.js";

const GUIDE: readonly [string, string][] = [
  ["Ideas", "Tap the microphone to record. Touch and hold it to type instead."],
  ["Look something up", "Swipe up from the bar, or pull down at the top of a page."],
  ["Switch places", "Slide along the bar and lift on the one you want."],
  ["Agenda", "Swipe left on Home for the week, right to come back."],
  ["Back and forward", "Swipe in from the left or right edge."],
  ["Rows", "Swipe left to finish or clear a row, right for its date, for unread mail, or to open it."],
  ["Touch and hold", "Opens the menu of a row, card or link. Keep holding and drag to move it."],
  ["Writing", "Swipe down on the toolbar to hide the keyboard."],
];

/** In den Apps zeichnet das Handy selbst: Dort gelten die Gesten der Hülle (ScreenStage.swift, Shell.kt), nicht die der Leiste im Web. */
const NATIVE_GUIDE: readonly [string, string][] = [
  ["Ideas", "Tap the microphone to record. Touch and hold it to type instead."],
  ["Switch places", "Swipe left or right on Home, Inbox or another place at the top."],
  ["Back", "Swipe in from the edge."],
  ["Rows", "Swipe a row in Mail, the library or a database for its quick actions. In the places at the top they are in its menu."],
  ["Touch and hold", "Opens the menu of a row, card or link."],
];

export const phoneGuide = (native: boolean) => (native ? NATIVE_GUIDE : GUIDE);

/** Alles, was früher unter „More“ in der Leiste stand und kein Ort ist. */
export function PhoneSection({ appearance }: SettingsSectionProps) {
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const choice = useSyncExternalStore(phoneShortcut.subscribe, phoneShortcut.get);
  const swipe = useSyncExternalStore(phoneGestures.subscribe, phoneGestures.get) !== "off";
  const haptics = useSyncExternalStore(phoneHaptics.subscribe, phoneHaptics.get) !== "off";
  const { shortcut, options } = (nativeScreens() ? capsuleNavigation : phoneNavigation)({ ai, advanced: appearance.agentDetails }, choice);
  return <Group>
    {shortcut ? <Row label="Place in the bar" hint={nativeScreens() ? "Between Inbox and Chat" : "Next to Home, Inbox and Search"}>
      <BasedPicker label="Place in the bar" value={shortcut} testID="phone-shortcut" options={options.map((id) => ({ id, label: PLACE_LABEL[id] }))} onChange={phoneShortcut.set} />
    </Row> : null}
    <Row label="Swipe gestures" hint="Tapping and holding always work">
      <BasedSwitcher label="Swipe gestures" value={swipe ? "on" : "off"} items={[{ id: "on", label: "On" }, { id: "off", label: "Off" }]} onChange={phoneGestures.set} />
    </Row>
    {nativePort() ? <Row label="Haptics" hint="A light tap you feel when you press, finish or approve">
      <BasedSwitcher label="Haptics" value={haptics ? "on" : "off"} items={[{ id: "on", label: "On" }, { id: "off", label: "Off" }]} onChange={phoneHaptics.set} />
    </Row> : null}
    <dl className="phone-guide">{phoneGuide(nativeScreens()).map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
    <Note>Slide back to where you started to cancel a gesture.</Note>
  </Group>;
}
