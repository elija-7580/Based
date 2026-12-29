// ADR 0016 (E7): Echtzeit im neuen Editor – Y.Text je Block über `/collab` (TextSession, Rolle Gerät) und Präsenz:
// wo die anderen gerade schreiben (farbige Schreibmarke mit Namen). Ohne `collab` (aus, kein Server, offline) läuft
// der Editor wie bisher nur über Records und Sync v2.
import type { WorkspaceStore } from "@based/core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CollabSource, PresenceChannel } from "../yjs/collab.js";
import { TextSession } from "../yjs/text-session.js";
import type { EditorController } from "./controller.js";
import { pointAt, selectionIn } from "./dom.js";
import "./peers.css";

/** Was ein Gerät über sich verrät (Awareness): Knoten, Name, Schreibmarke. */
interface PeerState {
  node?: string;
  /** Fertiger Name für ältere Versionen, die `person` und `device` nicht kennen. */
  name?: string;
  person?: string;
  device?: string;
  cursor?: { block: string; from: number; to: number } | null;
}

/** Person und Gerät. Ohne Konto am Server ist nur das Gerät bekannt. */
export interface PresenceMe { person?: string | undefined; device: string }

/** Jemand anderes auf der Seite (Kopf der Seite). `show` rollt zu seiner Schreibmarke; fehlt, solange er keine setzt. */
export interface PagePeer { id: string; name: string; tone: PeerTone; show?: () => void }

/** Andere heißen wie die Person, die eigenen Geräte wie das Gerät: „Mac“ sagt mehr als der eigene Name. */
export const peerName = (st: { name?: string; person?: string; device?: string }, me: PresenceMe | undefined): string =>
  (st.person && st.person !== me?.person ? st.person : st.device) ?? st.name ?? "Someone";

/** Nach so viel Ruhe verschwindet der Name an der Schreibmarke, sonst verdeckt er die Zeile darüber. */
export const NAME_MS = 3000;

/** Die Tischfarben von Based (`desk-*`), in fester Reihenfolge. */
const TONES = ["sky", "sun", "mint", "peach", "lilac"] as const;
export type PeerTone = (typeof TONES)[number];
/**
 * Farbe je Gerät, auf allen Bildschirmen dieselbe: aus der Kennung, und wenn sie schon jemand hat, die nächste freie.
 * Doppelt wird eine erst ab dem sechsten Gerät.
 */
export function peerTones(states: ReadonlyMap<number, unknown>): Map<string, PeerTone> {
  const nodes = [...new Set([...states.values()].flatMap((s) => { const n = (s as PeerState).node; return typeof n === "string" ? [n] : []; }))].sort();
  const out = new Map<string, PeerTone>(), taken = new Set<number>();
  for (const node of nodes) {
    let h = 0;
    for (let i = 0; i < node.length; i++) h = (h * 31 + node.charCodeAt(i)) >>> 0;
    let t = h % TONES.length;
    if (taken.size === TONES.length) taken.clear();
    while (taken.has(t)) t = (t + 1) % TONES.length;
    taken.add(t);
    out.set(node, TONES[t]!);
  }
  return out;
}

/**
 * Verbindet den Editor mit dem Echtzeit-Dokument der Seite. Liefert den Präsenz-Kanal (oder `undefined`).
 * Änderungen anderer verschieben die eigene Schreibmarke mit (Delta von Y.Text), statt sie springen zu lassen.
 */
export function useRealtime(store: WorkspaceStore, pageID: string, collab: CollabSource | undefined, ctrl: Pick<EditorController, "shiftCaret" | "root">, me: PresenceMe | undefined): PresenceChannel | undefined {
  const [presence, setPresence] = useState<PresenceChannel | undefined>();
  useEffect(() => {
    if (!collab) return;
    let closed = false;
    let release: (() => void) | undefined;
    let session: TextSession | undefined;
    let channel: PresenceChannel | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // Getippt, während die Verbindung aufging? Dann ist der Stand vom Server älter und würde es überschreiben.
    let edits = 0;
    const unobserve = store.observe((ch) => { if (ch.origin === "local" || ch.origin === "undo" || ch.origin === "redo") edits++; });
    const again = (n: number) => { if (!closed) retry = setTimeout(() => open(n + 1), Math.min(1000 * 2 ** n, 30_000)); };
    // `n` > 0: erneuter Versuch, nachdem es nicht ging, jemand gerade tippte oder das Dokument verworfen wurde (CollabBinder.settle).
    const open = (n: number) => void (async () => {
      const before = edits;
      const h = await collab.open(pageID);
      if (!h) {
        // Offline oder zu langsam: Bis es geht, läuft die Seite über Records
        again(n);
        return;
      }
      if (closed) {
        h.release();
        return;
      }
      if (edits !== before) {
        h.release();
        again(0);
        return;
      }
      release = () => h.release();
      session = new TextSession(store, pageID, {
        doc: h.doc,
        role: "device",
        // `stay` wie in `textArrived`: Schreiben beide am selben Ende, wechselten sich sonst die Buchstaben ab
        onRemoteEdit: (id, delta) => ctrl.shiftCaret(id, delta, true),
        ...(h.sent ? { onSent: (texts, confirmed) => h.sent!(texts, confirmed) } : {}),
      });
      channel = h.presence;
      channel?.setLocalStateField("node", store.clock.node);
      setPresence(channel);
      h.onAcked?.(() => session?.confirmed());
      h.onDropped(() => {
        session?.close();
        session = undefined;
        channel = undefined;
        release = undefined;
        setPresence(undefined);
        again(0);
      });
    })().catch(() => undefined);
    open(0);
    return () => {
      closed = true;
      clearTimeout(retry);
      unobserve();
      channel?.setLocalStateField("cursor", null);
      session?.close();
      release?.();
      setPresence(undefined);
    };
  }, [collab, store, pageID, ctrl]);

  // Der Name kann später kommen als die Verbindung (Konto vom Server) und baut sie deshalb nicht neu auf.
  const person = me?.person, device = me?.device;
  useEffect(() => {
    if (!presence) return;
    presence.setLocalStateField("person", person ?? null);
    presence.setLocalStateField("device", device ?? null);
    presence.setLocalStateField("name", person ?? device ?? "Someone");
  }, [presence, person, device]);

  // Eigene Schreibmarke veröffentlichen (höchstens einmal pro Frame).
  useEffect(() => {
    if (!presence || !ctrl.root) return;
    const doc = ctrl.root.ownerDocument;
    let frame = 0;
    const publish = () => {
      frame = 0;
      const field = doc.activeElement instanceof HTMLElement ? doc.activeElement.closest<HTMLElement>("[data-editable-id]") : null;
      const id = field?.dataset.editableId;
      const sel = field ? selectionIn(field) : undefined;
      presence.setLocalStateField("cursor", id && sel && ctrl.root?.contains(field) ? { block: id, from: sel.from, to: sel.to } : null);
    };
    const onSel = () => {
      if (!frame) frame = requestAnimationFrame(publish);
    };
    doc.addEventListener("selectionchange", onSel);
    return () => {
      doc.removeEventListener("selectionchange", onSel);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [presence, ctrl]);
  return presence;
}

const NOWHERE = { root: null, shiftCaret: () => undefined };
/** Dasselbe ohne gezeichneten Editor (iPhone-App): Der Text der Seite läuft mit, die Schreibmarke führt iOS. */
export const useLiveText = (store: WorkspaceStore, pageID: string, collab: CollabSource | undefined, me: PresenceMe | undefined): PresenceChannel | undefined => useRealtime(store, pageID, collab, NOWHERE, me);

/** Schreibmarke eines anderen, für Hüllen, die sie selbst zeichnen. Stellen zählen in UTF-16 im Text des Blocks. */
export interface PeerCaret { id: string; name: string; tone: PeerTone; block: string; from: number; to: number }
/** Die Schreibmarken der anderen auf dieser Seite. Was ein anderes Gerät schickt, wird hier geprüft. */
export function peerCarets(presence: PresenceChannel, me: PresenceMe | undefined): PeerCaret[] {
  const states = presence.getStates(), tones = peerTones(states);
  const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
  return [...states].flatMap(([client, raw]) => {
    const st = raw as PeerState, c = st.cursor;
    if (client === presence.clientID || typeof st.node !== "string" || typeof c?.block !== "string" || !whole(c.from) || !whole(c.to)) return [];
    return [{ id: String(client), name: String(peerName(st, me)), tone: tones.get(st.node)!, block: c.block, from: c.from, to: Math.max(c.from, c.to) }];
  });
}

/** Wer die Seite sonst noch offen hat: je Gerät einmal, wer gerade schreibt zuerst. */
export function usePeers(presence: PresenceChannel | undefined, me: PresenceMe | undefined, show: (client: number, block: string) => void, onPeers: ((peers: PagePeer[]) => void) | undefined) {
  const person = me?.person, device = me?.device;
  const showRef = useRef(show);
  useLayoutEffect(() => { showRef.current = show; });
  useEffect(() => {
    if (!presence || !onPeers) return;
    let last = "";
    const report = () => {
      const mine = (presence.getStates().get(presence.clientID) as PeerState | undefined)?.node;
      const tones = peerTones(presence.getStates());
      const found = new Map<string, { peer: PagePeer; block: string | undefined }>();
      for (const [client, raw] of presence.getStates()) {
        const st = raw as PeerState;
        if (client === presence.clientID || typeof st.node !== "string" || st.node === mine) continue;
        const block = st.cursor?.block;
        if (found.has(st.node) && !block) continue;
        found.set(st.node, { block, peer: { id: st.node, name: peerName(st, { person, device: device ?? "" }), tone: tones.get(st.node)!, ...(block ? { show: () => showRef.current(client, block) } : {}) } });
      }
      const list = [...found.values()].sort((a, b) => Number(!a.block) - Number(!b.block) || a.peer.name.localeCompare(b.peer.name) || a.peer.id.localeCompare(b.peer.id));
      const sig = JSON.stringify(list);
      if (sig === last) return;
      last = sig;
      onPeers(list.map((x) => x.peer));
    };
    report();
    presence.on("change", report);
    return () => { presence.off("change", report); onPeers([]); };
  }, [presence, person, device, onPeers]);
}

interface Mark { key: number; tone: PeerTone; name: string; left: number; top: number; height: number; boxes: { left: number; top: number; width: number; height: number }[] }

/** Schreibmarken der anderen über dem Editor (Koordinaten relativ zum Editor). */
export function PresenceLayer({ presence, ctrl, store, root, me, shown }: { presence: PresenceChannel; ctrl: EditorController; store: WorkspaceStore; root: HTMLElement | null; me?: PresenceMe | undefined;
  /** Aus dem Kopf der Seite angesprungen: Name noch einmal zeigen. */
  shown?: { client: number } | undefined }) {
  const version = useSyncExternalStore(
    (fn) => {
      presence.on("change", fn);
      const off = store.observe(() => fn());
      return () => { presence.off("change", fn); off(); };
    },
    () => presenceVersion(presence, store),
  );
  const [marks, setMarks] = useState<Mark[]>([]);
  const last = useRef("");
  // Bewegt sich eine Schreibmarke, steht ihr Name kurz daran.
  const [named, setNamed] = useState<ReadonlySet<number>>(() => new Set());
  const seen = useRef(new Map<number, { cursor: string; timer: ReturnType<typeof setTimeout> }>());
  const name = useCallback((client: number, cursor: string) => {
    clearTimeout(seen.current.get(client)?.timer);
    const timer = setTimeout(() => setNamed((s) => { const next = new Set(s); next.delete(client); return next; }), NAME_MS);
    seen.current.set(client, { cursor, timer });
    setNamed((s) => (s.has(client) ? s : new Set(s).add(client)));
  }, []);
  useEffect(() => {
    const states = presence.getStates();
    for (const [client, raw] of states) {
      if (client === presence.clientID) continue;
      const cursor = JSON.stringify((raw as PeerState).cursor ?? null);
      if (seen.current.get(client)?.cursor !== cursor) name(client, cursor);
    }
    for (const [client, { timer }] of seen.current) if (!states.has(client)) { clearTimeout(timer); seen.current.delete(client); }
  }, [version, presence, name]);
  useEffect(() => { if (shown) name(shown.client, seen.current.get(shown.client)?.cursor ?? ""); }, [shown, name]);
  useEffect(() => { const all = seen.current; return () => { for (const { timer } of all.values()) clearTimeout(timer); all.clear(); }; }, []);
  // Schmaler oder breiter bricht der Text anders um: Die Marken folgen ihm.
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!root) return;
    const ro = new ResizeObserver(() => setWidth(root.clientWidth));
    ro.observe(root);
    return () => ro.disconnect();
  }, [root]);
  const person = me?.person, device = me?.device;
  useLayoutEffect(() => {
    if (!root) return;
    const box = root.getBoundingClientRect();
    const out: Mark[] = [], tones = peerTones(presence.getStates());
    for (const [client, raw] of presence.getStates()) {
      if (client === presence.clientID) continue;
      const st = raw as PeerState;
      const c = st.cursor;
      if (!c || !st.node) continue;
      const el = ctrl.editable(c.block);
      if (!el || !el.isConnected) continue;
      const range = el.ownerDocument.createRange();
      try {
        const a = pointAt(el, c.from), b = pointAt(el, Math.max(c.from, c.to));
        range.setStart(a.node, a.offset);
        range.setEnd(b.node, b.offset);
      } catch {
        continue;
      }
      const rects = Array.from(range.getClientRects()).filter((r) => r.height > 0);
      const caret = (() => {
        const r2 = range.cloneRange();
        r2.collapse(false);
        return r2.getClientRects()[0] ?? rects[rects.length - 1] ?? el.getBoundingClientRect();
      })();
      out.push({
        key: client,
        tone: tones.get(st.node)!,
        name: peerName(st, { person, device: device ?? "" }),
        left: caret.right - box.left,
        top: caret.top - box.top,
        height: caret.height || 20,
        boxes: c.to > c.from ? rects.map((r) => ({ left: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height })) : [],
      });
    }
    const sig = JSON.stringify(out);
    if (sig !== last.current) {
      last.current = sig;
      setMarks(out);
    }
  }, [version, width, root, presence, ctrl, person, device]);
  return (
    <>
      {/* Eigene Ebene: die Auswahl färbt den Grund wie ein Textmarker, ohne die Schrift zu verdecken. */}
      <div className="bx2-presence bx2-presence-sel" aria-hidden="true">
        {marks.flatMap((m) => m.boxes.map((b, i) => <div key={m.key + ":" + i} className="bx2-peer-sel" data-tone={m.tone} style={{ left: b.left, top: b.top, width: b.width, height: b.height }} />))}
      </div>
      <div className="bx2-presence" aria-hidden="true" data-testid="presence">
        {marks.map((m) => (
          <div key={m.key} className="bx2-peer" data-tone={m.tone} data-peer={m.name} data-named={named.has(m.key) ? "" : undefined}>
            <div className="bx2-peer-caret" style={{ left: m.left, top: m.top, height: m.height }}>
              <div className="bx2-peer-name" data-tone={m.tone} data-theme="light">{m.name}</div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

let counter = 0;
const versions = new WeakMap<object, { sig: string; v: number }>();
/** Ändert sich, wenn sich Präsenz oder Store ändern (für useSyncExternalStore ohne neue Objekte pro Abfrage). */
function presenceVersion(presence: PresenceChannel, store: WorkspaceStore): number {
  const sig = JSON.stringify([...presence.getStates()].map(([k, v]) => { const p = v as PeerState; return [k, p.cursor ?? null, p.person, p.device, p.name]; })) + ":" + storeTick(store);
  const cur = versions.get(presence);
  if (cur && cur.sig === sig) return cur.v;
  const next = { sig, v: ++counter };
  versions.set(presence, next);
  return next.v;
}

const ticks = new WeakMap<WorkspaceStore, { n: number }>();
function storeTick(store: WorkspaceStore): number {
  let t = ticks.get(store);
  if (!t) {
    const tick = { n: 0 };
    ticks.set(store, (t = tick));
    store.observe(() => { tick.n++; });
  }
  return t.n;
}
