// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Laufende Sprachnotiz im Dialog „Voice note“ (VoiceNote.tsx).
import { useEffect, useState } from "react";
import { RecordingBlock, RecordingControls } from "@based/editor";
import { timecode } from "@based/core";
import type { AudioCapture } from "@based/brain";

function Elapsed({ capture }: { capture: AudioCapture }) {
  const [, update] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => update(n => n + 1), 500);
    return () => clearInterval(interval);
  }, []);
  return <span className="t-meta">{timecode(capture.elapsed())}</span>;
}

export function VoiceRecording({ capture, paused, stop, toggle }: { capture: AudioCapture; paused: boolean; stop: () => void; toggle: () => void }) {
  return <RecordingBlock recording compact status="recording">
    <span role="status" className="t-desc">{paused ? "Paused" : "Recording microphone"}</span>
    <Elapsed capture={capture} />
    <RecordingControls paused={paused} keys="Mod+Alt+Shift+M" stop={stop} toggle={toggle} />
  </RecordingBlock>;
}
