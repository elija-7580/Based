// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Hält eine angefangene Notiz und eine laufende Aufnahme fest, auch wenn sich das Layout darunter ändert (wie
// PhoneAskSheet.tsx): Klappt man ein Falt-Telefon auf, geht die Leiste. Hinge die Notiz an ihr, wäre das Getippte weg und
// die Aufnahme zu Ende.
import { useState, useSyncExternalStore, type ComponentProps } from "react";
import { PhoneCapture } from "../components/viewParts.js";
import { captureSlot } from "./captureSlot.js";

export function PhoneCaptureHost(props: Omit<ComponentProps<typeof PhoneCapture>, "slot" | "onHeld">) {
  const slot = useSyncExternalStore(captureSlot.subscribe, captureSlot.get, () => null);
  const [held, setHeld] = useState(false);
  return slot || held ? <PhoneCapture {...props} slot={slot} onHeld={setHeld} /> : null;
}
