// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useRef, useState } from "react";
import { meetingInfo, meetingTranscript, type WorkspaceStore } from "@based/core";
import { BasedButton, BasedDialog, BasedPicker } from "@based/ui/astryx";
import { fileName } from "./model.js";
import { exportTranscript, importTranscript, MAX_TRANSCRIPT_BYTES, parseTranscript, TRANSCRIPT_FORMATS, type Cue, type TranscriptFormat } from "./transcriptFiles.js";

interface Props {
  store: WorkspaceStore;
  id: string;
  title: string;
  action: "import" | "export";
  close: () => void;
  imported: () => void;
}

export function TranscriptDialog({ store, id, title, action, close, imported }: Props) {
  const [initial] = useState(() => meetingTranscript(store, id));
  const [format, setFormat] = useState<TranscriptFormat>("txt");
  const [draft, setDraft] = useState<{ name: string; cues: Cue[] }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const importing = action === "import";

  async function choose(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setBusy(true);
    setDraft(undefined);
    setError("");
    try {
      if (file.size > MAX_TRANSCRIPT_BYTES) throw new Error("Choose a file up to 4 MB.");
      const content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      setDraft({ name: file.name, cues: parseTranscript(file.name, content) });
    } catch (cause) {
      setError(cause instanceof SyntaxError ? "Check the JSON syntax and try again." :
        cause instanceof Error ? cause.message : "Couldn’t read the file. Choose a UTF-8 transcript.");
    } finally { setBusy(false); }
  }

  function submit() {
    try {
      if (importing) {
        if (!draft) return;
        importTranscript(store, id, draft.cues, initial);
        imported();
      } else {
        const content = exportTranscript(format, initial, meetingInfo(store, id));
        const type = TRANSCRIPT_FORMATS.find(item => item.id === format)!.mime + ";charset=utf-8";
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([content], { type }));
        link.download = fileName(title, format);
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
      }
      close();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn’t save the transcript."); }
  }

  return <BasedDialog open onClose={close} title={importing ? "Import transcript" : "Export transcript"} testID="transcript-file"
    actions={<>
      <BasedButton label="Cancel" variant="ghost" onClick={close} />
      <BasedButton label={importing ? initial.length ? "Replace transcript" : "Import" : "Download"} variant="primary"
        disabled={busy || (importing && !draft)} onClick={submit} />
    </>}>
    {importing ? <>
      <p className="t-desc">Choose a UTF-8 TXT, SRT, VTT or JSON file up to 4 MB. Based reads it on this device.</p>
      <input type="file" hidden ref={picker} accept=".txt,.srt,.vtt,.json" onChange={e => void choose(e.currentTarget)} />
      <BasedButton label={draft ? "Choose another file" : "Choose file"} busy={busy} onClick={() => picker.current?.click()} />
      {draft ? <>
        <strong className="t-body">{draft.name}</strong>
        <span className="t-desc">{draft.cues.length} {draft.cues.length === 1 ? "segment" : "segments"} · {new Set(draft.cues.flatMap(c => c.speaker ? [c.speaker] : [])).size} named speakers</span>
        <p className="t-desc">{draft.cues[0]?.text.slice(0, 180)}</p>
        {draft.cues.some(c => c.start === c.end) ? <p className="t-desc">Untimed lines stay untimed. Subtitle export needs start and end times.</p> : null}
      </> : null}
      {initial.length ? <p className="t-desc">Replacing the existing transcript cannot be undone. The recording and notes stay intact. Review any earlier summary and linked passages afterward.</p> : null}
    </> : <>
      <BasedPicker label="File format" value={format} options={TRANSCRIPT_FORMATS.map(({ id, label }) => ({ id, label }))}
        onChange={value => { setFormat(value as TranscriptFormat); setError(""); }} />
      <p className="t-desc">{format === "json" ? "Version 1 JSON keeps every segment’s text, speaker and start and end times in seconds."
        : format === "txt" ? "Readable text with speaker names and available timestamps."
        : "Timed captions with speaker names. Recording and summary are excluded."}</p>
    </>}
    {error ? <p role="alert" className="t-desc">{error}</p> : null}
  </BasedDialog>;
}
