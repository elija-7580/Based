// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Give to main agent“ für ein Foto oder ein PDF der schnellen Notiz (Issue #1026). Der Entwurf gehört nur diesem Blatt:
// Was in Home oder im Gespräch angefangen ist, bleibt, wie es ist. Gesendet wird erst mit dem Knopf, und nur an das Ziel,
// das dabeistand. Hat es sich geändert, geht ohne neue Zusage nichts hinaus, auch nicht beim nächsten Versuch. Modell und
// Konto reisen mit: Der Auftrag läuft mit genau diesen oder entsteht nicht. Von einem Foto geht nur eine neu gezeichnete Kopie mit.
import { useRef, useState, useSyncExternalStore } from "react";
import { derivedID } from "@based/core";
import { sendAgentPictures } from "../chat/agentPictures.js";
import { sendMainTurn } from "../chat/sendMainTurn.js";
import { DocumentDraft } from "../components/DocumentDraft.js";
import { PictureDraft } from "../components/PictureDraft.js";
import type { StoreClient } from "../worker/client.js";
import { isPhoto, photoForMessage } from "./handoverPhoto.js";
import { handoverTarget, useAccountName, useHandoverTarget, type HandoverTarget } from "./handoverTarget.js";

const CHANGED = "The destination changed. Check where it goes, then confirm it.";
const MOVED = "The workspace changed. Cancel, then start again from the note.";
const READ_ONLY = "This workspace is read-only right now. Nothing was sent.";
const FAILED = "Couldn’t send this. Try again.";
const NO_MODEL = "Based can’t tell which model would read this. Choose a model for the main agent first.";
const UNCLEAN = "Couldn’t make a copy of this photo without its location and other hidden details. Nothing was sent. Try a PNG or JPEG.";

/** Woraus der Entwurf kommt: `draft` ist die Notiz, die noch im Blatt steht, `saved` eine, die schon in der Inbox liegt. */
type Origin = "draft" | "saved";
interface Opening { message: string; /** Seiten, auf denen kein Text steht. */ note?: string | undefined; /** Kennung der Notiz. Sie überlebt einen Neustart, und mit ihr die Kennung der Nachricht. */ scope: string; origin: Origin }
interface Open extends Opening {
  turn: number; file: File; /** So stand die Nachricht beim Öffnen da. */ first: string; /** Das Ziel, dem zugestimmt ist. */ target: HandoverTarget;
  /** Nur bei einem Foto. Nie der Bildentwurf des Gesprächs. */ pictures?: PictureDraft; smaller?: boolean; /** Keine Kopie ohne verborgene Angaben. Dann geht auch das Original nicht mit. */ unclean?: boolean; sending?: boolean; failed?: string | undefined;
}
export interface Handover {
  name: string; size: number; photo?: boolean; /** Statt des Fotos geht eine kleinere Kopie mit. */ smaller?: boolean; note?: string; message: string; /** Genau der Text, der ankommt. */ text: string | undefined;
  model: string | undefined; account?: string; place?: string; /** Das Ziel ist ein anderes als das, dem zugestimmt wurde. Der Knopf trägt diese Kennung. */ confirm?: string;
  /** Die Hand hat die Nachricht geändert, und sonst steht sie nirgends: Wegwischen fragt erst nach. */ edited: boolean;
  reading: boolean; sending: boolean; /** Alles da und freigegeben. */ ready: boolean; error?: string;
}
interface ScanHandover {
  view: Handover | undefined; origin: Origin | undefined; open: (file: File, from: Opening) => void; drop: () => void; /** `false`: Sie wird gerade gesendet und ändert sich nicht mehr. */ edit: (message: string) => boolean;
  /** Dem gezeigten Ziel zustimmen. */ confirm: (stamp: string) => void; send: () => Promise<boolean>;
}

const nothing = new PictureDraft();

export function useScanHandover(client: StoreClient | null | undefined, writable: boolean): ScanHandover {
  const [documents] = useState(() => new DocumentDraft());
  const paper = useSyncExternalStore(documents.subscribe, documents.snapshot);
  const [now, set] = useState<Open>();
  const latest = useRef(now), turns = useRef(0);
  const change = (next: Open | undefined) => { latest.current = next; set(next); };
  const shots = now?.pictures ?? nothing;
  const shot = useSyncExternalStore(shots.subscribe, shots.snapshot);
  const to = useHandoverTarget(client, !!now);
  const account = useAccountName(to?.account);

  /** Hängt die Datei für genau dieses Ziel an. Was für ein früheres noch gelesen wird, kommt danach nirgends mehr an. */
  const attach = (is: Omit<Open, "turn" | "pictures" | "smaller" | "unclean">) => {
    const turn = ++turns.current;
    documents.clear();
    if (!isPhoto(is.file)) { change({ ...is, turn }); void documents.add(is.file, is.target.key); return; }
    const pictures = new PictureDraft();
    change({ ...is, turn, pictures });
    void photoForMessage(is.file).then((photo) => {
      const still = latest.current;
      if (still?.turn !== turn) return;
      if (!photo) { change({ ...still, unclean: true }); return; }
      if (photo.smaller) change({ ...still, smaller: true });
      void pictures.addFiles([photo.file], is.target.pictures.key);
    });
  };
  const open = (file: File, from: Opening) => {
    if (client) attach({ ...from, file, first: from.message, target: handoverTarget(client) });
  };
  const drop = () => { turns.current += 1; change(undefined); documents.clear(); };
  const edit = (message: string): boolean => {
    const is = latest.current;
    if (!is || is.sending) return false;
    change({ ...is, message, failed: undefined });
    return true;
  };
  const confirm = (stamp: string) => {
    const is = latest.current;
    if (!client || !is || is.sending || !writable || client !== is.target.workspace) return;
    const target = handoverTarget(client);
    // Zwischen Anzeige und Tipp kann es sich noch einmal geändert haben. Dann steht jetzt das neue da.
    if (target.stamp !== stamp) { change({ ...is }); return; }
    const { file, first, message, note, scope, origin } = is;
    attach({ file, first, message, note, scope, origin, target });
  };

  const give = async (is: Open, of: StoreClient, { selection }: HandoverTarget): Promise<boolean> => {
    if (is.pictures) {
      if (is.pictures.snapshot().images.length !== 1) return false;
      const id = derivedID("note-picture-turn-v1", is.scope, is.file.name, String(is.file.size), is.message.trim());
      await sendAgentPictures(is.pictures, is.message, is.target.pictures, undefined, { id, handOff: true });
      return true;
    }
    return await documents.send(is.message, is.target.key, async (body) => {
      await sendMainTurn(of, body, undefined, derivedID("note-main-turn-v1", is.scope, body), selection);
      return true;
    }) === true;
  };
  /** `true`: angekommen, dann schließt der Aufrufer mit `drop`. Nach einem Fehler bleibt alles stehen; derselbe Text behält beim nächsten Versuch seine Kennung. */
  const send = async (): Promise<boolean> => {
    const is = latest.current;
    if (!client || !is || is.sending) return false;
    // Nicht nach der Anzeige entscheiden: Sie kann einen Schritt hinterher sein.
    const live = handoverTarget(client);
    if (!writable || client !== is.target.workspace || live.key !== is.target.key || (is.pictures ? live.refused : !live.selection)) { change({ ...is }); return false; }
    change({ ...is, sending: true, failed: undefined });
    let sent = false, failed: string | undefined;
    try { sent = await give(is, client, live); }
    catch (e) { failed = e instanceof Error ? e.message : FAILED; }
    const still = latest.current;
    if (still?.turn === is.turn) change({ ...still, sending: false, failed });
    return sent;
  };

  if (!now) return { view: undefined, origin: undefined, open, drop, edit, confirm, send };
  const photo = !!now.pictures, sending = !!now.sending;
  const attached = photo ? undefined : paper.files[0];
  const moved = client !== now.target.workspace, other = !moved && !!to && to.key !== now.target.key;
  const reading = photo ? !now.unclean && (shot.busy || (!shot.images.length && !shot.problems?.length)) : paper.busy && !paper.sending;
  const blocked = !writable ? READ_ONLY : moved ? MOVED : other ? CHANGED : undefined;
  const shownTo = to ?? now.target;
  const unfit = photo ? (now.unclean ? UNCLEAN : to?.refused ?? shot.problems?.[0]?.reason) : paper.error ?? (shownTo.selection ? undefined : NO_MODEL);
  const error = sending ? undefined : blocked ?? now.failed ?? unfit;
  return {
    origin: now.origin, open, drop, edit, confirm, send,
    view: {
      name: now.file.name, size: now.file.size, message: now.message, edited: now.origin === "saved" && now.message !== now.first, text: attached?.text, model: shownTo.model, place: shownTo.place,
      reading, sending, ready: !blocked && !unfit && !reading && !sending && (photo ? shot.images.length === 1 : !!attached?.text),
      ...(photo ? { photo } : {}), ...(now.smaller ? { smaller: true } : {}), ...(account ? { account } : {}), ...(now.note ? { note: now.note } : {}),
      ...(other && writable && !sending ? { confirm: shownTo.stamp } : {}), ...(error ? { error } : {}),
    },
  };
}
