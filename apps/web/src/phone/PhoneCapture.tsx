// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { derivedID, isGeneratedVoiceTitle } from "@based/core";
import type { NotificationData, unreadCount } from "@based/brain/inbox";
import { BasedButton, BasedDialog, BasedIconButton, BasedNavRow, BasedRecordingBar, BasedTextArea, BasedToast } from "@based/ui/astryx";
import { feel } from "@based/ui/native";
import { editorClient } from "../editorSlot.js";
import { Icon } from "../icons.js";
import { toggleVoiceNote } from "../inbox/VoiceNote.js";
import { saveCapture } from "../inbox/capture.js";
import { FilePieces } from "../mobile/filePieces.js";
import { useNativeForm } from "../mobile/nativeForm.js";
import { useNativeDictation } from "../mobile/nativeDictation.js";
import { mirrorRecording } from "../mobile/nativeRecording.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { forgetVoice, recoverVoice, stageVoice } from "./recovery.js";
import { setFilingQueue } from "./filingQueue.js";
import { filing, waiting } from "./filing.js";
import { dropFile, keepFile, keptFile, noteDraft } from "./noteDraft.js";
import { copied, noteForm, SAVED, SCAN } from "./noteForm.js";
import { useNotePlayer } from "./notePlayer.js";
import { emptyNoteBack } from "./noteBack.js";
import { QUICK_NOTE } from "./phoneEvents.js";
import { isPhoto } from "./handoverPhoto.js";
import { checkLine, hasText, isPdf } from "./scanCheck.js";
import { useScanHandover } from "./scanHandover.js";
import { pdfName } from "./scanName.js";
import { usePdfNote } from "./usePdfNote.js";
import { recordNote } from "./voiceNote.js";
import type { StoreClient } from "../worker/client.js";

type Recording = NonNullable<Awaited<ReturnType<typeof recordNote>>>;
type Notes = Parameters<typeof unreadCount>[0];
type Note = Parameters<typeof saveCapture>[1];
type Panel = "text" | "saving" | "discard" | "retry" | "error" | "saved" | "queue" | "handover";
// A voice note never opens a dialog while it works (Elija, 24.12.2026: „das Recording blockt alles“). It lives in a
// capsule above the bar; Based stays usable. Only a note that could not be saved asks for attention.
type Voice = "starting" | "recording" | "saving" | "failed";
const TALKING = "Finish dictating first. Your words are still being added.";
/** So lange hat die Hülle, um erkannte Worte ins Feld zu schreiben. */
const ARRIVES = 1_500;

function textDraft(text: string) {
  return { id: crypto.randomUUID(), source: "inbox" as const, at: Date.now(), text };
}

/** Wie der Entwurf auf dem Gerät liegt. `mark` nennt die Datei, die dazugehört (noteDraft.ts). */
const stored = (note: ReturnType<typeof restoredDraft>, mark: string | undefined) => JSON.stringify(mark ? { ...note, mark } : note);
function markOf(raw: string): string | undefined {
  try { const { mark } = JSON.parse(raw) as { mark?: unknown }; return typeof mark === "string" ? mark : undefined; } catch { return undefined; }
}

function restoredDraft(raw: string) {
  try {
    const item = JSON.parse(raw);
    if (typeof item.text === "string" && typeof item.id === "string" && item.id.length === 36 && Number.isFinite(item.at)) {
      return { id: item.id as string, source: "inbox" as const, at: item.at as number, text: item.text as string };
    }
  } catch { /* An empty tab has no draft. */ }
  return textDraft("");
}

function Playback({ client, file }: { client: StoreClient; file: File | NonNullable<NotificationData["captureFile"]> }) {
  const player = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const audio = player.current!;
    return () => {
      audio.pause();
      if (audio.src) URL.revokeObjectURL(audio.src);
    };
  }, []);
  async function toggle() {
    const audio = player.current!;
    if (!audio.paused) { audio.pause(); return; }
    setFailed(false);
    setLoading(true);
    try {
      if (!audio.src) {
        if (file instanceof File) audio.src = URL.createObjectURL(file);
        else {
          const result = await client.assetGet(file.id);
          if (!result.ok) throw new Error(result.message);
          if (!audio.isConnected) return;
          audio.src = URL.createObjectURL(new Blob([result.bytes], { type: file.mime ?? "" }));
        }
      }
      await audio.play();
    } catch { setFailed(true); }
    finally { setLoading(false); }
  }
  return <>
    <audio ref={player} onPlaying={({ currentTarget }) => {
      for (const audio of currentTarget.closest("dialog")?.querySelectorAll("audio") ?? []) {
        if (audio !== currentTarget) audio.pause();
      }
      setPlaying(true);
    }} onPause={() => setPlaying(false)} />
    <BasedButton variant="secondary" label={playing ? "Pause" : "Play"} busy={loading} onClick={toggle} />
    {failed ? <span role="alert">Can’t play this file here. Try again when it’s available.</span> : null}
  </>;
}

function RecordingBar({ session, onStop }: { session: Recording; onStop: () => void }) {
  const [now, setNow] = useState({ seconds: 0, paused: false, unkept: false });
  useEffect(() => {
    const timer = setInterval(() => setNow({ seconds: Math.floor(session.elapsed()), paused: session.paused(), unkept: session.unkept() }), 250);
    return () => clearInterval(timer);
  }, [session]);
  // On the iPhone the same three parts stand on the Lock Screen while Based is hidden; its Stop ends up here.
  const stopFromPhone = useEffectEvent(onStop);
  useEffect(() => mirrorRecording(session, () => stopFromPhone()), [session]);
  return <BasedRecordingBar testID="phone-recording" label={now.unkept ? "Only in memory. Stop to save" : now.paused ? "Paused" : "Recording"} tone={now.paused ? "quiet" : "live"}
    time={Math.floor(now.seconds / 60) + ":" + String(now.seconds % 60).padStart(2, "0")}
    action={<BasedButton variant="primary" label="Stop" icon={<Icon name="stop" />} onClick={onStop} />} />;
}

export function PhoneCapture({ inbox, openRecording, writable, notifications = [], openPage, openInbox, slot, onHeld }: {
  inbox: boolean; openRecording: boolean; writable: boolean; notifications: Notes | undefined; openPage: (id: string) => void; openInbox: () => void;
  /** Der Platz in der Telefon-Leiste; ohne ihn (aufgeklappt) steht die Aufnahme für sich unten in der Mitte. */
  slot?: HTMLElement | null; /** Etwas ist angefangen: Die Notiz muss bleiben, auch wenn die Leiste geht. */ onHeld?: (held: boolean) => void;
}) {
  const client = editorClient();
  const [panel, show] = useState<Panel>();
  const [voice, setVoice] = useState<Voice>();
  const [filed, setFiled] = useState<"Note" | "Voice note">();
  const held = !!panel || !!voice || !!filed;
  useEffect(() => onHeld?.(held), [held, onHeld]);
  const shown = useRef<Panel | undefined>(undefined);
  shown.current = panel;
  // Jedes Öffnen ist ein eigenes Blatt (noteForm.ts). Ein Scan oder ein Diktat, das erst danach fertig wird, kommt nicht im nächsten an.
  const [session, setSession] = useState(() => crypto.randomUUID());
  /** Im Blatt wird gerade diktiert, oder die letzten Worte sind noch auf dem Weg ins Feld: Der Text ist nicht ganz. */
  const talking = useRef<{ arriving: boolean } | undefined>(undefined);
  const [notice, setNotice] = useState<string>();
  // A recording that could not be saved while another sheet was open waits here until it is looked at.
  const kept = useRef<{ item: Note; reason: string } | undefined>(undefined);
  /** Why there is no recording, while another sheet was open. */
  const missed = useRef<string>(undefined);
  // In den Apps zeichnen SwiftUI und Compose das Blatt (noteForm.ts), und zur Notiz kann ein Foto oder eine Datei gehören.
  const native = nativeScreens();
  const [unsent] = useState(() => noteDraft(native));
  const [first] = useState(unsent.read);
  const [note, setNote] = useState(() => restoredDraft(first));
  const { text } = note, now = useRef(note);
  now.current = note;
  const [unkept, setUnkept] = useState({ text: false, file: false });
  const keepText = (value: string) => {
    unsent.write(value);
    void unsent.kept().then((kept) => setUnkept((is) => (is.text === !kept ? is : { ...is, text: !kept })));
  };
  const [picked, setPicked] = useState<File>();
  const mark = useRef(markOf(first));
  // Die Datei von vorhin kommt später als der Text. Bis dahin wartet „Save“, sonst ginge die Notiz ohne sie hinaus.
  const [fetching, setFetching] = useState(() => native && !!mark.current);
  /** Ab hier ist es eine andere Notiz: Was noch vom Gerät kommt, gehört nicht mehr dazu. */
  const passed = useRef(false);
  // Auch ohne Text liegt der Entwurf auf dem Gerät, solange eine Datei dazugehört: Seine Kennung verhindert, dass ein zweiter Versuch eine zweite Seite anlegt.
  const write = (next: ReturnType<typeof textDraft>, file: boolean) => {
    now.current = next;
    setNote(next);
    keepText(next.text || file ? stored(next, mark.current) : "");
  };
  const edit = (value: string) => write(textDraft(value), !!picked || !!mark.current);
  const player = useNotePlayer(client ?? undefined);
  const [pieces] = useState(() => new FilePieces(64 * 1024 * 1024, () => "Choose a file up to 64 MB."));
  // A photo or file chosen before the app was closed is still part of the note.
  useEffect(() => {
    if (!native || !writable) return;
    let live = true;
    void keptFile().catch(() => undefined).then((kept) => {
      if (!live || passed.current) return;
      if (kept && (!first || kept.mark === mark.current)) {
        mark.current = kept.mark;
        setPicked((is) => is ?? kept.file);
        // Eine frühere Version merkte sich zu einer Datei ohne Text keine Kennung.
        if (!first) unsent.write(stored(now.current, kept.mark));
      }
      setFetching(false);
    });
    return () => { live = false; };
  }, [native, writable, first, unsent]);
  const attach = async (file: File | undefined, said = text) => {
    passed.current = true;
    mark.current = file ? crypto.randomUUID() : undefined;
    setFetching(false);
    setPicked(file);
    // Another file is another note: a retry must not land in the page of the first.
    write(textDraft(said), !!file);
    const lost = file ? !await keepFile(file, mark.current) : (await dropFile(), false);
    setUnkept((is) => (is.file === lost ? is : { ...is, file: lost }));
  };
  const [error, setError] = useState("");
  const recording = useRef<Recording | undefined>(undefined);
  const draft = useRef<Note | undefined>(undefined);
  const saving = useRef(false);
  /** Die gewählte Datei der Notiz, die gerade gesichert wurde: Sie ist keine Aufnahme, auch wenn das Feld schon leer ist. */
  const own = useRef<File | undefined>(undefined), ownMark = useRef<string | undefined>(undefined);
  // Ein neuer Name ist wie ein neuer Text: Die Notiz bekommt eine eigene Kennung, die Datei behält ihre Marke.
  const rename = (typed: string) => {
    const name = pdfName(typed);
    if (!picked || !name || name === picked.name) return undefined;
    const file = new File([picked], name, { type: picked.type, lastModified: picked.lastModified });
    setPicked(file);
    write(textDraft(text), true);
    return file;
  };
  const keepNamed = (file: File) => {
    if (saving.current) return;
    void keepFile(file, mark.current).catch(() => false).then((kept) => setUnkept((is) => (is.file === !kept ? is : { ...is, file: !kept })));
  };
  /** Beim Sichern wird das Feld leer. Was im PDF steht, gilt für das Blatt „gespeichert“ weiter. */
  const ours = !picked && draft.current?.file && draft.current.file === own.current ? own.current : undefined;
  const pdf = usePdfNote({ file: picked ?? ours, mark: picked ? mark.current : ownMark.current, open: panel === "text", at: note.at, rename, keep: keepNamed });
  const handover = useScanHandover(client, writable);
  const [given, setGiven] = useState<string>();
  const permission = useRef<AbortController | undefined>(undefined);
  // A manual dismissal cancels filing on the server too. Keep failed and pending transfers.
  const notes = notifications.filter(n => n.data.kind === "capture" && n.data.captureID && n.data.state !== "done");

  const pending = notes.filter(n => waiting(n.data));
  const truncated = notifications.length >= 300;
  const queueTitle = pending.length ? "Waiting for filing" : truncated ? "Recent captures" : "Filed notes";
  const queued = inbox && (notes.length > 0 || truncated);
  useEffect(() => { if (native) setFilingQueue(queued ? { title: queueTitle, count: pending.length, open: () => show("queue") } : undefined); }, [native, queued, queueTitle, pending.length]);
  useEffect(() => () => setFilingQueue(undefined), []);
  const open = (page: string) => { close(); openPage(page); };
  const receipt = (data: NotificationData) => {
    const { page, label } = filing(data);
    return page ? <BasedButton variant="secondary" label={label} onClick={() => open(page)} /> : <small>{label}</small>;
  };

  useEffect(() => {
    if (!client?.getState().ready || !writable || panel || voice) return;
    let cancelled = false;
    void recoverVoice().then(note => {
      if (cancelled || !note) return;
      draft.current = note;
      setError("An unsent recording was recovered. Retry to save it to Inbox.");
      show("retry");
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [client, writable, panel, voice, client?.getState().ready]);

  /** `true`: Sie steht in der Inbox. */
  const save = useCallback(async (item: Note): Promise<boolean> => {
    if (!client || saving.current) return false;
    draft.current = item;
    // Das Blatt kann schon offen gewesen sein. Was geschrieben ist, bleibt auf dem Gerät.
    if (!writable) { setError("This workspace is read-only right now. Your note stays on this device."); show("retry"); return false; }
    saving.current = true;
    pdf.settle();
    show("saving");
    // Only recordings go into the slot of recovery.ts. A chosen file lies on the device already (noteDraft.ts).
    const chosen = item.file && item.file === picked;
    if (chosen) { own.current = item.file; ownMark.current = mark.current; }
    // Whatever goes wrong here must end in "retry": while "saving" stands, the sheet can't be closed.
    const staged = item.file && await (chosen ? keepFile(item.file, mark.current) : stageVoice(item)).catch(() => false);
    try {
      const { persistent, storageWarnings } = client.getState().status;
      if (!persistent || (item.file && storageWarnings?.some(w => w.includes("assets:")))) {
        throw new Error("Storage unavailable. Keep a copy before leaving.");
      }
      const page = await saveCapture(client, item);
      // The Inbox snapshot is bounded. An older draft can commit outside the preview.
      if (page !== derivedID("capture-page-v1", item.source, item.id)) {
        throw new Error("Inbox hasn’t confirmed the note yet.");
      }
      const { file: _, ...typed } = item;
      // The file goes first. If the app ends in between, the draft still has its id, and saving it again makes no second page.
      if (chosen) { setPicked(undefined); await dropFile(); }
      else if (item.file) await forgetVoice(item).catch(() => {});
      if (item.text || chosen) { passed.current = true; unsent.acknowledge(stored(typed as typeof note, mark.current)); mark.current = undefined; setNote(textDraft("")); setUnkept({ text: false, file: false }); }
      // Eine getippte Notiz ist fertig: kurzer Hinweis statt eines Blatts. Eine gerettete Aufnahme will man noch hören.
      if (native || item.file) show("saved");
      else { close(); setFiled("Note"); }
      feel("success");
      return true;
    } catch (e) {
      const reason = e instanceof Error ? e.message : "Couldn’t save this note.";
      setError(item.file && !staged ? reason + " Only in memory. Download before leaving." : reason);
      show("retry");
      feel("error");
      return false;
    } finally { saving.current = false; }
  }, [client, unsent, picked, writable]);

  const review = () => {
    const waiting = kept.current;
    if (!waiting) return;
    kept.current = undefined;
    draft.current = waiting.item;
    setError(waiting.reason);
    setVoice(undefined);
    show("retry");
  };
  // After Stop the note saves itself and goes to Inbox, where it is transcribed and filed. No sheet, no "Done".
  const keep = useCallback(async (item: Note) => {
    if (!client) return;
    setVoice("saving");
    const staged = await stageVoice(item).catch(() => false);
    try {
      const { persistent, storageWarnings } = client.getState().status;
      if (!persistent || storageWarnings?.some(w => w.includes("assets:"))) {
        throw new Error("Storage unavailable. Keep a copy before leaving.");
      }
      const page = await saveCapture(client, item);
      if (page !== derivedID("capture-page-v1", item.source, item.id)) {
        throw new Error("Inbox hasn’t confirmed the note yet.");
      }
      // The note is in Inbox. A failed cleanup of the device copy must not read as "not saved".
      await forgetVoice(item).catch(() => {});
      setVoice(undefined);
      setFiled("Voice note");
      // Während der Aufnahme schaltet iOS die Haptik stumm; erst hier kommt sie wieder an.
      feel("success");
    } catch (e) {
      const reason = e instanceof Error ? e.message : "Couldn’t save this note.";
      kept.current = { item, reason: staged ? reason : reason + " Only in memory. Download before leaving." };
      setVoice("failed");
      feel("error");
      if (!shown.current) review();
    }
  }, [client]);

  const stop = () => {
    setVoice("saving");
    recording.current?.stop();
  };
  const cancel = () => {
    permission.current?.abort();
    setVoice(undefined);
  };
  // Hiding the app, locking the phone or opening another tab no longer ends the recording. It ends with Stop.
  useEffect(() => () => {
    permission.current?.abort();
    recording.current?.stop();
  }, []);

  const fail = (reason: string) => {
    setVoice(undefined);
    feel("error");
    // Ein offenes Blatt wird nicht weggenommen. Die Meldung kommt, sobald es zu ist.
    if (shown.current) { missed.current = reason; return; }
    setError(reason);
    show("error");
  };
  useEffect(() => {
    if (panel || voice || !missed.current) return;
    setError(missed.current);
    missed.current = undefined;
    show("error");
  }, [panel, voice]);
  const start = async () => {
    missed.current = undefined;
    const request = new AbortController();
    permission.current = request;
    setFiled(undefined);
    setVoice("starting");
    feel("medium");
    try {
      const session = await recordNote(request.signal, (file, duration, id) => {
        recording.current = undefined;
        if (!file.size) { fail("No audio recorded. Check your microphone."); return; }
        void keep({ id, source: "inbox", at: Date.now(), duration, file });
      });
      if (request.signal.aborted) return;
      if (!session) { setVoice(undefined); return; }
      recording.current = session;
      setVoice("recording");
    } catch {
      if (request.signal.aborted) return;
      fail("Microphone unavailable. Check permission or write a note instead.");
    }
  };
  const capture = useEffectEvent((event: Event) => {
    if (!client || !writable || panel || !client.getState().ready || !(event instanceof CustomEvent)) return;
    if (event.detail === "text") show("text");
    // The microphone starts a note and, while one runs, ends it.
    if (event.detail === "voice" && voice === "recording") stop();
    else if (event.detail === "voice" && !voice) void start();
  });
  useEffect(() => {
    const listener = (event: Event) => capture(event);
    window.addEventListener(QUICK_NOTE, listener);
    return () => window.removeEventListener(QUICK_NOTE, listener);
  }, []);
  /** `words`: der Text zu einer Datei. Er steht in keiner Kopie der Datei und geht deshalb für sich hinaus. */
  const exportDraft = (words = false) => {
    const item = draft.current!;
    const file = !words && item.file ? item.file : new File([item.text ?? ""], "Note.txt", { type: "text/plain" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  };
  /** Worte, die noch kommen, gehören dazu: Bis dahin geht nichts hinaus. */
  const unfinished = () => {
    if (!talking.current) return false;
    setNotice(TALKING);
    feel("warning");
    return true;
  };
  /** Zeigt Datei und Text als einen Entwurf. Gesichert und gesendet wird hier noch nichts. */
  const give = () => {
    const typed = panel === "text", item = typed ? { ...now.current, file: picked } : draft.current;
    if (!item?.file || fetching || unfinished()) return;
    if (!isPhoto(item.file) && !hasText(pdf.check)) return;
    pdf.done();
    pdf.settle();
    handover.open(item.file, {
      message: item.text?.trim() ?? "", origin: typed ? "draft" : "saved", scope: (typed ? mark.current : ownMark.current) ?? item.id,
      note: !isPhoto(item.file) && hasText(pdf.check) && pdf.check.empty.length ? checkLine(pdf.check).label : undefined,
    });
    show("handover");
  };
  /** Erst senden, dann sichern: Scheitert das Sichern, steht die Notiz unter „Retry“, und ein zweites Senden gibt es nicht. */
  const send = async () => {
    if (unfinished()) return;
    const typed = handover.origin === "draft", item = typed ? { ...now.current, file: picked } : draft.current;
    if (!item || !await handover.send()) { feel("error"); return; }
    setGiven(item.id);
    handover.drop();
    feel("success");
    if (typed) await save(item);
    else show("saved");
  };
  const submit = () => {
    if (panel === "handover") { void send(); return; }
    if (panel !== "text" || fetching || unfinished()) return;
    const typed = now.current;
    if (typed.text.trim() || picked) void save(picked ? { ...typed, file: picked } : typed);
  };
  const close = () => {
    // A file still on its way belongs to the note that closes here, not to the next one.
    pieces.drop();
    pdf.done();
    draft.current = undefined;
    talked();
    setSession(crypto.randomUUID());
    show(undefined);
  };
  const discard = async () => {
    if (draft.current?.file && draft.current.file === picked) { await attach(undefined, ""); close(); return; }
    if (draft.current?.text) edit("");
    try { if (draft.current?.file) await forgetVoice(draft.current); }
    catch { setError("Couldn’t remove the recovered file."); show("retry"); return; }
    close();
  };
  const busy = panel === "saving" || panel === "retry" || panel === "discard";
  const saved = panel === "saved" && draft.current
    ? notes.find(n => n.id === derivedID("capture-inbox-v1", "inbox", draft.current!.id))?.data : undefined;
  const status = client?.getState().status;
  const temporary = !status?.persistent || !!status.storageWarnings?.some(w => w.includes("assets:"));
  /** The sheet of iOS was pulled down or closed. What is not saved stays, and stays in reach. */
  const leave = () => {
    if (panel === "saving") return;
    if (panel === "discard") { show("retry"); return; }
    // Zurück zur Notiz. Aus ihr bleibt auch die Nachricht, denn sie ist ihr Text.
    if (panel === "handover") { if (!handover.view?.sending) { const back = handover.origin === "draft" ? "text" : "saved"; handover.drop(); talked(); show(back); } return; }
    player.stop();
    const item = draft.current;
    if (panel === "retry" && item?.file && item.file !== picked) { kept.current = { item, reason: error }; setVoice("failed"); }
    close();
  };
  const press = async (id: string) => {
    const of = id.slice(id.indexOf(":") + 1);
    switch (id.split(":")[0]) {
      case "remove": pdf.settle(); await attach(undefined); return;
      case "give": give(); return;
      case "confirm": handover.confirm(of); return;
      // What is typed stays as a draft and is there again after the recording.
      case "record": close(); void start(); return;
      case "retry": if (draft.current) void save(draft.current); return;
      case "copy": if (draft.current) exportDraft(); return;
      case "copy-text": if (draft.current) exportDraft(true); return;
      case "keep": show("retry"); return;
      case "discard": if (panel === "discard") await discard(); else show("discard"); return;
      case "page": player.stop(); open(of); return;
      case "open": { const target = notes.find(n => n.id === of)?.data.target; if (target?.type === "page") { player.stop(); open(target.id); } return; }
      case "play": { const sound = of === SAVED ? draft.current?.file ?? saved?.captureFile : notes.find(n => n.id === of)?.data.captureFile; if (sound) void player.toggle(of, sound); return; }
    }
  };
  const spoken = !!draft.current?.file && draft.current.file !== picked && draft.current.file !== own.current;
  const spell = useNativeDictation(session + ":" + (panel ?? ""), native && writable && !voice && (panel === "text" || panel === "handover"));
  const talked = () => { talking.current = undefined; setNotice(undefined); };
  /** Vom Anfang, bis das letzte Wort im Feld steht. Was nach einem Wechsel des Blatts noch käme, verwirft nativeDictation.ts. */
  const dictate: typeof spell = (action, id) => {
    const words = spell(action, id);
    if (action !== "start" || !words) return words;
    const turn = talking.current = { arriving: false };
    return words.finally(() => {
      if (talking.current !== turn) return;
      // Die Hülle schreibt den Text erst jetzt ins Feld und meldet ihn mit `set` zurück. Kommt nichts, war nichts zu hören.
      talking.current = { arriving: true };
      const last = talking.current;
      setTimeout(() => { if (talking.current === last) talked(); }, ARRIVES);
    });
  };
  const noteID = panel === "text" || handover.origin === "draft" ? note.id : draft.current?.id;
  useNativeForm(native && client && panel ? noteForm({
    session, notice, photo: isPhoto(picked ?? ours), panel, text, file: picked, fetching, unkept: unkept.text || unkept.file, busyVoice: !!voice, voice: spoken, persistent: !!status?.persistent, temporary, error, both: !!draft.current?.file && !!draft.current.text?.trim(), queueTitle, truncated, saved, sound: !!draft.current?.file?.type.startsWith("audio/"),
    queue: panel === "queue" ? [...pending, ...notes.filter(n => !waiting(n.data))] : [], playing: player.now,
    check: pdf.check, typedName: pdf.typed, suggested: pdf.suggested, gives: writable && !!client.getState().agents, given: !!given && given === noteID, handover: handover.view,
  }) : undefined, {
    keeps: true, save: submit, close: leave, press, dictate,
    set: (id, value) => {
      if (talking.current?.arriving && (id === "text" || id === "message")) talked();
      if (id === "text") { if (panel === "text" && !saving.current) edit(String(value)); }
      else if (id === "name") pdf.type(String(value));
      // Datei und Nachricht sind ein Entwurf: Auch hier Getipptes überlebt das Schließen der App.
      else if (id === "message" && handover.edit(String(value)) && handover.origin === "draft") edit(String(value));
    },
    leave: (id) => { if (id === "name") pdf.done(); },
    take: async (id, name, type, size, at, data) => {
      // Was gerade gesichert oder gesendet wird, ist fertig. Die Datei gehört in die nächste Notiz.
      if (panel !== "text" || saving.current) { pieces.drop(); return { say: "This note is already on its way. Add the file to your next one." }; }
      const file = pieces.take("note:" + session, name, type, size, at, data);
      if (!(file instanceof File)) return file;
      pdf.settle();
      const ready = attach(file);
      // `attach` hat die Marke schon gesetzt. Nur ein Scan bekommt seinen Namen aus dem Text.
      if (id === SCAN && isPdf(file)) pdf.scanned(mark.current);
      await ready;
      return { done: true };
    },
  });
  if (!client) return null;
  const play = (data?: NotificationData) => data?.captureFile?.mime?.startsWith("audio/")
    ? <Playback key={data.captureFile.id} client={client} file={data.captureFile} /> : null;
  const line = <>
    {inbox && pending.length && !native ? <section className="phone-pending">
      <BasedNavRow label={queueTitle} count={pending.length} testID="phone-pending" onClick={() => show("queue")} />
    </section> : null}
    {writable && openRecording ? <section className="phone-capture">
      <BasedIconButton label="Record a voice note" testID="voice-note" icon={<Icon name="mic" size={22} />} onClick={toggleVoiceNote} />
    </section> : null}
    {voice === "recording" && recording.current ? <RecordingBar session={recording.current} onStop={stop} />
      : voice === "starting" ? <BasedRecordingBar testID="phone-recording" tone="quiet" label="Starting…"
          action={<BasedButton variant="secondary" label="Cancel" onClick={cancel} />} />
      : voice === "saving" ? <BasedRecordingBar testID="phone-recording" tone="quiet" label="Saving voice note…" />
      : voice === "failed" ? <BasedRecordingBar testID="phone-recording" tone="failed" label="Voice note not saved"
          action={<BasedButton variant="secondary" label="Review" onClick={review} />} />
      : null}
  </>;
  return <>
    {slot ? createPortal(line, slot) : voice ? <div className="phone-capture-free">{line}</div> : null}
    <BasedToast open={!!filed && !voice} onClose={() => setFiled(undefined)} testID="phone-voice-saved"
      action={<BasedButton variant="ghost" label="Open" onClick={() => { setFiled(undefined); openInbox(); }} />}>{`${filed} saved to Inbox`}</BasedToast>
    {panel && !native ? <BasedDialog open testID="phone-note" busy={busy} form title={panel === "text" ? (status?.persistent ? "Quick note" : "Temporary note") : panel === "queue" ? queueTitle : panel === "error" ? "No recording" : panel === "retry" ? "Not saved yet" : panel === "discard" ? "Discard note" : "Inbox"}
      onClose={close} {...(panel === "text" ? { onSubmit: submit } : {})}
      actions={panel === "text" ? <BasedButton variant="primary" label="Save" disabled={!text.trim()} onClick={submit} />
        : panel === "discard" ? <>
            <BasedButton variant="secondary" label="Keep" onClick={() => show("retry")} />
            <BasedButton variant="danger" label="Discard" onClick={discard} />
          </>
        : panel === "retry" ? <>
            <BasedButton variant="ghost" label="Discard…" onClick={() => show("discard")} />
            <BasedButton variant="primary" label="Retry" onClick={() => void save(draft.current!)} />
          </>
        : panel === "error" ? <BasedButton variant="secondary" label="Write a note" onClick={() => show("text")} />
        : !busy && panel !== "queue" ? <BasedButton variant="primary" label="Done" onClick={close} /> : null}>
      {temporary && panel !== "text" ? <span role="alert">Temporary storage. Notes may disappear on reload.</span> : null}
      {panel === "text" && !text && !picked && !fetching ? <span hidden ref={emptyNoteBack(close)} /> : null}
      {panel === "text" ? <BasedTextArea label="Note" labelHidden value={text} onChange={edit} autoFocus /> : null}
      {panel === "saving" ? <span role="status">Saving…</span> : null}
      {panel === "error" || panel === "retry" ? <span role="alert">{error}</span> : null}
      {panel === "discard" ? <span>This removes the unsaved draft from this screen.</span> : null}
      {panel === "retry" ? <BasedButton variant="secondary" label="Download a copy" onClick={() => exportDraft()} /> : null}
      {panel === "saved" ? <>
        <span role="status">Saved on this device</span>
        {/* Sobald der Text da ist, heißt die Notiz nach dem Gesagten: das zeigt, dass die Aufnahme verstanden wurde. */}
        {saved && draft.current?.file && !isGeneratedVoiceTitle(saved.title) ? <strong data-testid="phone-heard">{saved.title}</strong> : null}
        {saved ? receipt(saved) : <small>Waiting for filing · Outside the recent Inbox preview</small>}
        {draft.current?.file ? <Playback client={client} file={draft.current.file} /> : play(saved)}
      </> : null}
      {panel === "queue" && truncated ? <small>Only the latest Inbox entries are shown.</small> : null}
      {panel === "queue" ? [...pending, ...notes.filter(n => !waiting(n.data))].map(({ id, data }) => (
        <section key={id} className="phone-note-row" aria-label={data.title}>
          <BasedNavRow label={data.title} onClick={() => { if (data.target?.type === "page") { close(); openPage(data.target.id); } }} />
          {play(data)}
          {filing(data).label === queueTitle ? null : receipt(data)}
          {data.captureFiling && (data.captureIdea || data.captureFile?.mime?.startsWith("audio/")) ? <small>{copied(data.captureFiling)}</small> : null}
        </section>
      )) : null}
    </BasedDialog> : null}
  </>;
}
