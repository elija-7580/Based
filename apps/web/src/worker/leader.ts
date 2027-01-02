// Mehrere Browser-Tabs auf einem Workspace. Die SQLite-Datei liegt in der OPFS-SAH-Pool-VFS, und die erlaubt genau
// einen Zugriff: Nur ein Tab („Store-Tab“) startet den Store-Worker, alle anderen reden über einen BroadcastChannel
// mit ihm. Wer der Store-Tab ist, entscheidet ein Web Lock: Der Browser gibt es frei, sobald der Tab geschlossen oder
// neu geladen wird, und der nächste wartende Tab bekommt es und startet seinen eigenen Worker.
//
// Warum nicht ein SharedWorker? Der wäre der natürliche Ort für den Store, aber
//  – `createSyncAccessHandle` (OPFS, von der SAH-Pool-VFS gebraucht) gibt es nur in Dedicated Workern, nicht in
//    SharedWorkern; ein SharedWorker müsste also selbst wieder einen Dedicated Worker starten, und verschachtelte
//    Worker in SharedWorkern kann Chromium nicht;
//  – Chrome auf Android kennt gar keine SharedWorker.
// Web Locks und BroadcastChannel gibt es dagegen in Chromium und WebKit (Safari 15.4+) gleichermaßen.
//
// Ohne Datenverlust bei der Übernahme: Jeder Tab merkt sich seine unbeantworteten Anfragen und schickt sie dem neuen
// Store-Tab noch einmal. `applyLocal` (Editor-Änderungen) ist dabei idempotent: Jede Eingabe an einen anderen Tab trägt
// eine Kennung (`edit`), und der Worker speichert mit ihr zusammen, dass er sie hat (storedEdits.ts). Ein zweites Mal
// ändert dann nichts, auch wenn andere inzwischen weitergeschrieben haben. Befehle wie „Seite anlegen“ können im seltenen Fall „ausgeführt, aber die
// Antwort ging mit dem Tab unter“ doppelt laufen; das ist sichtbar und rückgängig zu machen, verliert aber nichts.
// Danach holt sich jede offene Seiten-Replik ihren Stand neu (StoreClient.resync).
import type { Outline } from "@based/core";
import { answerWithin, bootSteps, NoAnswer, type BootWait } from "./bootSteps.js";
import type { Endpoint, Event, InitResult, Request, RequestMessage, StatusInfo, SyncConfig } from "./protocol.js";

/** Teil der Web Locks API, den wir brauchen (Tests: simuliert). */
export interface LockManagerLike {
  request(name: string, callback: (lock: unknown) => Promise<unknown>): Promise<unknown>;
  /** Wer hält das Lock, wer wartet noch (jeder andere Tab)? Fehlt in alten Browsern und Tests: dann gelten andere Tabs als vorhanden. */
  query?(): Promise<{ held?: { name?: string | undefined }[] | undefined; pending?: { name?: string | undefined }[] | undefined }>;
}

/** Teil von BroadcastChannel, den wir brauchen (Tests: simuliert). */
export interface ChannelLike {
  postMessage(msg: unknown): void;
  addEventListener(type: "message", fn: (e: { data: unknown }) => void): void;
  removeEventListener(type: "message", fn: (e: { data: unknown }) => void): void;
  close(): void;
}

export interface StartedStore {
  endpoint: Endpoint<Event, RequestMessage>;
  terminate(): void;
  /** Ruft `fn`, wenn der Worker nicht startet (sein Skript lädt nicht: `unloaded`, oder wirft beim Auswerten). */
  onFailed?(fn: (reason: string, unloaded?: boolean) => void): void;
}

export interface InitParams {
  device?: string;
  sync?: SyncConfig;
  opfs?: string;
  /** BSD-30: Workspace auf Properties als eigene Records umstellen bzw. so öffnen. */
  propertyRecords?: boolean;
  /** ADR 0017 Stufe B: nur das Gerüst laden, Inhalt nach Bedarf. */
  lazy?: boolean;
  userID?: string;
  /** Es ist ein Sync-Server gespeichert, er ließ sich aber nicht lesen: nie mit leerem Workspace beginnen. */
  syncUnread?: boolean;
}

export interface StoreLinkOptions {
  /** Fehlt (alter Browser), ist jeder Tab sein eigener Store-Tab (wie früher: der zweite läuft nur im Speicher). */
  locks?: LockManagerLike | undefined;
  channel?: (() => ChannelLike) | undefined;
  /** Den Store-Worker starten (nur im Store-Tab). `attempt` > 1: der vorige kam nicht hoch und ist beendet. */
  startStore: (attempt: number) => StartedStore;
  /** Startwerte für den Store; im Store-Tab bei jeder Übernahme frisch gelesen (Sync-Server kann sich geändert haben). */
  initParams: () => Promise<InitParams>;
  id?: string;
  lockName?: string;
  /** Ein Schritt des Starts wartet ungewöhnlich lange, kam doch noch oder wurde neu begonnen (Diagnose-Log). */
  onWait?: (w: BootWait) => void;
  /**
   * Das Skript des Workers ließ sich nach allen Versuchen nicht laden (Netz weg): die App versucht es weiter, sobald es
   * geht, und der Fehler sagt es. Fehlt in Hüllen, die ihr Skript selbst mitbringen.
   */
  onUnloaded?: (() => void) | undefined;
  /** Tests: kürzere Fristen. */
  timing?: Partial<typeof LINK_TIMING>;
}

export const LINK_TIMING = {
  /** Ab hier steht ein wartender Schritt im Log. */
  noteMs: 3000,
  /**
   * So lange darf der Worker ganz ohne Lebenszeichen bleiben (Skript laden und auswerten), bevor er neu startet, mal Zahl
   * der Versuche: Auf einer sehr langsamen Leitung beginnt das Laden sonst jedes Mal von vorn und wird nie fertig.
   */
  aliveMs: 20_000,
  /** Pause vor dem nächsten Worker, wenn sein Skript nicht lud (mal Zahl der Versuche). */
  retryMs: 700,
  /** Abstand, in dem ein Tab ohne Store-Tab noch einmal nachfragt. */
  askMs: 4000,
  /** So lange dürfen die Einstellungen (Server, Schlüssel) brauchen; am Mac kann dabei eine Rückfrage des Systems offen sein. */
  paramsMs: 90_000,
};
/** So oft startet der Worker höchstens, bevor die App den Fehler zeigt. */
const WORKER_ATTEMPTS = 3;

export type LinkRole = "connecting" | "follower" | "leader";

/** Nachrichten auf dem BroadcastChannel. */
type Wire =
  | { k: "hello"; from: string }
  | { k: "bye"; from: string }
  | { k: "leader"; leader: string }
  | { k: "welcome"; to: string; leader: string }
  /** Ein Tab, der schon verbunden war, holt nach einem Wechsel den ganzen Stand (Struktur, Titel, Status). */
  | { k: "state"; from: string; to: string }
  | { k: "req"; from: string; to: string; msg: RequestMessage }
  | { k: "evt"; leader: string; to?: string; ev: Event };

const LOCAL = "local";
const RELAY = "#relay";

/**
 * Im Store-Tab: verteilt Anfragen aller Tabs an den einen Worker (eigene IDs, damit sich die Zähler der Tabs nicht in
 * die Quere kommen) und Ereignisse an alle Tabs. Merkt sich Struktur, Titel und Status für Tabs, die später kommen.
 */
export class Relay {
  private outline: Outline | undefined;
  /** Voller Stand der Titel, wie er kam, und die Änderungen seither: zusammengelegt erst, wenn ein zweiter Tab fragt. */
  private titles: Record<string, string> = {};
  private titleChanges = new Map<string, string>();
  private status: StatusInfo | undefined;
  private ids = new Map<number, { client: string; id: number }>();
  private pages = new Map<string, Set<string>>();
  private nextID = 1;
  private init: Promise<InitResult> | undefined;
  private initResolve: ((r: InitResult) => void) | undefined;
  private initReject: ((e: Error) => void) | undefined;
  private createdAnswered = false;

  constructor(
    private readonly worker: Endpoint<Event, RequestMessage>,
    /** An einen Tab (LOCAL = dieser) oder an alle (`undefined`). */
    private readonly deliver: (client: string | undefined, ev: Event) => void,
    /** Fortschritt und Hänger des Worker-Starts: nur für diesen Tab. */
    private readonly onBoot: (ev: Event & { type: "boot" }) => void = () => undefined,
  ) {
    worker.addEventListener("message", this.onWorker);
  }

  start(params: InitParams): Promise<InitResult> {
    if (!this.init) {
      this.init = new Promise<InitResult>((resolve, reject) => {
        this.initResolve = resolve;
        this.initReject = reject;
      });
      const req: Request = { type: "init" };
      if (params.device) req.device = params.device;
      if (params.sync) req.sync = params.sync;
      if (params.opfs) req.opfs = params.opfs;
      if (params.propertyRecords !== undefined) req.propertyRecords = params.propertyRecords;
      if (params.lazy) req.lazy = true;
      if (params.userID) req.userID = params.userID;
      if (params.syncUnread) req.syncUnread = true;
      this.forward(RELAY, { ...req, id: 0 } as RequestMessage);
    }
    return this.init;
  }

  /** Der Store kommt nicht hoch: jedes `init` bekommt diesen Fehler (statt nie eine Antwort). */
  fail(error: Error) {
    this.init = Promise.reject(error);
    this.init.catch(() => undefined);
  }

  dispose() {
    this.worker.removeEventListener("message", this.onWorker);
  }

  /** Was ein neu verbundener Tab braucht, bevor er loslegt. */
  snapshot(client: string) {
    if (this.outline) this.deliver(client, { type: "outline", outline: this.outline });
    if (this.titleChanges.size) {
      const all = { ...this.titles };
      for (const [id, t] of this.titleChanges) {
        if (t) all[id] = t;
        else delete all[id];
      }
      this.titles = all;
      this.titleChanges.clear();
    }
    this.deliver(client, { type: "titles", titles: this.titles, full: true });
    if (this.status) this.deliver(client, { type: "status", status: this.status });
  }

  async handle(client: string, msg: RequestMessage): Promise<void> {
    switch (msg.type) {
      case "init": {
        // Der Store ist schon offen (der Relay hat ihn gestartet): nur Stand und Ergebnis an diesen Tab.
        try {
          const r = await this.start({});
          if (client !== LOCAL) this.snapshot(client);
          const { newFile, ...rest } = r;
          const created = r.created && !this.createdAnswered;
          // Später geöffnete Tabs treffen auf einen Workspace, in dem inzwischen etwas steht: für sie ist nichts neu.
          const fresh = newFile && !this.createdAnswered;
          this.createdAnswered = true;
          this.deliver(client, { type: "reply", id: msg.id, ok: true, result: { ...rest, created, ...(fresh ? { newFile: true } : {}) } });
        } catch (e) {
          this.deliver(client, { type: "reply", id: msg.id, ok: false, error: e instanceof Error ? e.message : String(e) });
        }
        return;
      }
      case "openPage": {
        let set = this.pages.get(msg.pageID);
        if (!set) this.pages.set(msg.pageID, (set = new Set()));
        set.add(client);
        break;
      }
      case "closePage": {
        const set = this.pages.get(msg.pageID);
        set?.delete(client);
        if (set && set.size > 0) {
          // ein anderer Tab hat die Seite noch offen: der Host soll sie weiter verfolgen
          this.deliver(client, { type: "reply", id: msg.id, ok: true, result: true });
          return;
        }
        this.pages.delete(msg.pageID);
        break;
      }
      case "search":
        this.forward(client, { ...msg, tab: client });
        return;
    }
    this.forward(client, msg);
  }

  /** Ein Tab ist weg: seine offenen Seiten freigeben. */
  drop(client: string) {
    for (const [pageID, set] of this.pages) {
      if (!set.delete(client) || set.size > 0) continue;
      this.pages.delete(pageID);
      this.forward(RELAY, { type: "closePage", pageID, id: 0 });
    }
  }

  private forward(client: string, msg: RequestMessage) {
    const id = this.nextID++;
    this.ids.set(id, { client, id: msg.id });
    this.worker.postMessage({ ...msg, id });
  }

  private onWorker = (e: { data: Event }) => {
    const ev = e.data;
    if (ev.type === "boot") { this.onBoot(ev); return; }
    if (ev.type === "reply") {
      const to = this.ids.get(ev.id);
      if (!to) return;
      this.ids.delete(ev.id);
      if (to.client === RELAY) {
        if (to.id === 0 && this.initResolve) {
          if (ev.ok) this.initResolve(ev.result as InitResult);
          else this.initReject?.(new Error(ev.error));
          this.initResolve = this.initReject = undefined;
        }
        return;
      }
      this.deliver(to.client, { ...ev, id: to.id });
      return;
    }
    if (ev.type === "outline") this.outline = ev.outline;
    else if (ev.type === "status") this.status = ev.status;
    else if (ev.type === "titles") {
      if (ev.full) {
        this.titles = ev.titles;
        this.titleChanges.clear();
      } else for (const [id, t] of Object.entries(ev.titles)) this.titleChanges.set(id, t);
    }
    // Änderungen einer Seite braucht nur, wer sie offen hat (die Repliken der anderen Tabs verwerfen sie ohnehin).
    const only = ev.type === "pageChanges" && ![...(this.pages.get(ev.pageID) ?? [])].some((c) => c !== LOCAL);
    this.deliver(only ? LOCAL : undefined, ev);
  };
}

/**
 * Verbindung des StoreClient zum Store – egal, ob dieser Tab der Store-Tab ist oder nicht. Für den Client sieht das
 * aus wie der Worker selbst (Endpoint); wechselt der Store-Tab, ruft er `onReconnect` (→ StoreClient.resync).
 */
export class StoreLink implements Endpoint<Event, RequestMessage> {
  readonly id: string;
  role: LinkRole = "connecting";
  /** Anderer Store-Tab als vorher (oder dieser hat übernommen): offene Seiten neu holen. */
  onReconnect: (() => void) | undefined;
  onRole: ((role: LinkRole) => void) | undefined;

  private listeners = new Set<(e: { data: Event }) => void>();
  private unacked = new Map<number, RequestMessage>();
  private leader: string | undefined;
  /** War schon einmal mit einem Store verbunden: der nächste ist ein Wechsel. */
  private connected = false;
  private bc: ChannelLike | undefined;
  private relay: Relay | undefined;
  private store: StartedStore | undefined;
  private relayReady = false;
  /** Warum der Store hier nicht aufging. */
  private lost: string | undefined;
  private closed = false;
  private release: (() => void) | undefined;
  private readonly timing: typeof LINK_TIMING;
  private askTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Andere Tabs. Ohne sie geht nichts auf den Kanal: `postMessage` klont dort auch ohne Zuhörer, bei jeder Änderung
   * (25.12.2026). `strangers`: es kann Tabs geben, die sich hier nie gemeldet haben (nach einer Übernahme).
   */
  private readonly tabs = new Set<string>();
  private strangers = true;
  private recount: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly opts: StoreLinkOptions) {
    this.id = opts.id ?? crypto.randomUUID();
    this.timing = { ...LINK_TIMING, ...opts.timing };
    if (!opts.locks || !opts.channel) {
      void this.becomeLeader();
      return;
    }
    this.bc = opts.channel();
    this.bc.addEventListener("message", this.onWire);
    this.wire({ k: "hello", from: this.id });
    const held = new Promise<void>((resolve) => (this.release = resolve));
    this.claim(opts.locks, held);
    this.askAgain(opts.locks, held);
  }

  /** Um das Lock bewerben: wer es bekommt, ist der Store-Tab. */
  private claim(locks: LockManagerLike, held: Promise<void>, attempt = 1) {
    void locks.request(this.lockName, async () => {
      // Schon Store-Tab: eine zweite Anfrage (askAgain) kam nach der ersten doch noch durch.
      if (this.closed || this.role === "leader") return;
      if (!(await this.becomeLeader())) return; // Store kommt hier nicht hoch: das nächste Fenster ist dran
      await held; // bis der Tab geht (im Browser: nie – das Schließen gibt das Lock frei)
    }).catch((e: unknown) => {
      if (this.closed || this.role !== "connecting") return;
      this.opts.onWait?.({ step: "window lock", state: "failed", ms: 0, detail: e instanceof Error ? e.message : String(e) });
      // Ohne Lock wie ein Browser ohne Web Locks: die OPFS-Datei selbst lässt nur einen Zugriff zu.
      if (attempt < 3) setTimeout(() => { if (!this.closed && this.role === "connecting") this.claim(locks, held, attempt + 1); }, this.timing.retryMs * attempt);
      else void this.becomeLeader();
    });
  }

  private get lockName() { return this.opts.lockName ?? "based-store"; }

  /**
   * Solange kein Store-Tab da ist: noch einmal grüßen (eine Nachricht kann vor dem Zuhörer angekommen sein) und
   * nachsehen, ob unsere Bewerbung noch steht. WebKit führt die Locks in einem eigenen Prozess; startet der neu, sind
   * wartende Anfragen weg, und niemand bekäme das Lock je. Hält es ein anderes Fenster, wird nur gewartet: es ihm
   * wegzunehmen hieße zwei Worker an einer Datei.
   */
  private askAgain(locks: LockManagerLike, held: Promise<void>, waited = 0) {
    // `relay`: dieser Tab hat es versucht, sein Store kam nicht hoch. Dann nur noch auf einen anderen Tab warten.
    const done = () => this.closed || this.role !== "connecting" || this.relay !== undefined;
    this.askTimer = setTimeout(() => {
      if (done()) return;
      const ms = waited + this.timing.askMs;
      this.wire({ k: "hello", from: this.id });
      if (waited === 0) this.opts.onWait?.({ step: "window lock", state: "waiting", ms });
      void locks.query?.().then((q) => {
        if (done()) return;
        const mine = (l: { name?: string | undefined }) => l.name === this.lockName;
        if (q.held?.some(mine) || q.pending?.some(mine)) return;
        this.opts.onWait?.({ step: "window lock", state: "failed", ms, detail: "request was lost, asking again" });
        this.claim(locks, held);
      }).catch(() => undefined);
      this.askAgain(locks, held, ms);
    }, this.timing.askMs);
  }

  // MARK: Endpoint (für StoreClient)

  postMessage(msg: RequestMessage): void {
    // Den eigenen Worker nimmt ein Tab beim Schließen mit: Nur was an einen anderen geht, kann ein zweites Mal ankommen.
    const named = msg.type === "applyLocal" && this.role !== "leader" ? { ...msg, edit: `${this.id.slice(0, 13)}:${msg.id}` } : msg;
    this.unacked.set(msg.id, named);
    this.send(named);
  }

  addEventListener(_type: "message", fn: (e: { data: Event }) => void): void {
    this.listeners.add(fn);
  }

  removeEventListener(_type: "message", fn: (e: { data: Event }) => void): void {
    this.listeners.delete(fn);
  }

  /**
   * Tab geht (pagehide): der Store-Tab soll seine offenen Seiten freigeben. Als Store-Tab nichts tun – der Browser
   * beendet den Worker und gibt das Lock frei, sobald er die Seite abbaut; früher abzubrechen könnte Nachrichten
   * verlieren, die der Worker noch abarbeitet.
   */
  leave() {
    if (this.role !== "leader") this.wire({ k: "bye", from: this.id });
  }

  /** Tests (Tab geschlossen): Lock und Worker freigeben. */
  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.askTimer);
    if (this.role !== "leader") this.wire({ k: "bye", from: this.id });
    if (this.recount !== undefined) clearTimeout(this.recount);
    this.relay?.dispose();
    this.store?.terminate();
    this.bc?.removeEventListener("message", this.onWire);
    this.bc?.close();
    this.release?.();
  }

  // MARK: intern

  private emit(ev: Event) {
    if (ev.type === "reply") this.unacked.delete(ev.id);
    // wie postMessage: nie synchron im Aufruf
    queueMicrotask(() => {
      for (const fn of this.listeners) fn({ data: ev });
    });
  }

  private wire(w: Wire) {
    if (!this.closed || w.k === "bye") this.bc?.postMessage(w);
  }

  private send(msg: RequestMessage) {
    if (this.closed) return;
    if (this.role === "leader") {
      if (this.relayReady) void this.relay!.handle(LOCAL, msg);
    } else if (this.leader) {
      this.wire({ k: "req", from: this.id, to: this.leader, msg });
    } else if (this.relay && msg.type === "init") {
      void this.relay.handle(LOCAL, msg); // der eigene Store kam nicht hoch: `init` bekommt den Fehler
    }
  }

  private setRole(role: LinkRole) {
    this.role = role;
    this.onRole?.(role);
  }

  /** Ein (neuer) Store-Tab ist da. */
  private connect(leader: string) {
    if (leader === this.leader || this.role === "leader") return;
    this.leader = leader;
    this.setRole("follower");
    this.resend();
  }

  /** Offene Anfragen an den (neuen) Store; war dieser Tab schon verbunden, danach die offenen Seiten neu holen. */
  private resend() {
    const had = this.connected;
    this.connected = true;
    for (const msg of [...this.unacked.values()].sort((a, b) => a.id - b.id)) this.send(msg);
    if (!had) return;
    if (this.role === "follower" && this.leader) this.wire({ k: "state", from: this.id, to: this.leader });
    this.onReconnect?.();
  }

  /**
   * `false`: Der Store kommt in diesem Tab nicht hoch. Er meldet sich dann nicht als Store-Tab und gibt das Lock ab,
   * damit ein anderer es versucht; dem schickt er wie jeder Tab seine offenen Anfragen.
   */
  private async becomeLeader(): Promise<boolean> {
    if (this.closed) return false;
    this.setRole("leader");
    const opened = await this.openStore();
    if (this.closed) return false;
    if (!opened) {
      this.leader = undefined;
      this.setRole("connecting");
      for (const msg of [...this.unacked.values()]) if (msg.type === "init") this.send(msg);
      // Die Seiten stehen noch da, gespeichert wird hier aber erst wieder, wenn ein anderes Fenster den Store öffnet.
      if (this.connected) this.emit({ type: "notice", message: `Based couldn’t reopen your workspace in this window. Keep it open and copy anything you just typed, then reload. ${this.lost ?? ""}`.trim() });
      return false;
    }
    this.leader = this.id;
    this.relayReady = true;
    this.wire({ k: "leader", leader: this.id });
    this.resend();
    void this.countStrangers();
    return true;
  }

  /**
   * Wartet niemand auf das Lock, gibt es keine anderen Tabs. Jeder Tab meldet sich mit „hello“, bevor er wartet: wer
   * nach dieser Zählung kommt, steht in `tabs`. Im Zweifel (keine Auskunft, Fehler) bleibt es beim Senden an alle.
   */
  private async countStrangers() {
    if (!this.strangers || !this.opts.locks?.query) return;
    const name = this.opts.lockName ?? "based-store";
    try {
      const { pending } = await this.opts.locks.query();
      if (pending && !pending.some((l) => l.name === name)) this.strangers = false;
    } catch {
      // keine Auskunft: weiter an alle
    }
  }

  /**
   * Startet den Worker und öffnet den Store. Kommt der Worker nicht hoch (Skript lädt nicht, der Speicher antwortet
   * nicht), wird er beendet und ein neuer gestartet: erst danach, also nie zwei an derselben Datei. Was er gerade tat,
   * steht im Log. Gelingt es nicht, bekommt `init` den Fehler – die App bleibt nicht wortlos leer.
   */
  private async openStore(): Promise<boolean> {
    const watch = bootSteps((w) => this.opts.onWait?.(w), this.timing.noteMs);
    const params = watch("server settings", answerWithin("server settings", this.opts.initParams(), this.timing.paramsMs).catch((e: unknown) => {
      throw e instanceof NoAnswer ? new Error("The settings on this device aren’t answering, so Based couldn’t open your workspace. Quit Based (or the browser) and open it again. Your data is safe and unchanged.") : e;
    }));
    params.catch(() => undefined);
    for (let attempt = 1; !this.closed; attempt++) {
      const t0 = Date.now();
      let alive = false;
      let lost!: (reason: string) => void, unloaded = false;
      const failed = new Promise<string>((resolve) => (lost = resolve));
      const store = this.startWorker(attempt);
      const relay = new Relay(store.endpoint, (client, ev) => {
        if (client === LOCAL) this.emit(ev);
        else if (client === undefined) {
          this.emit(ev);
          // Bis dieser Tab sich als Store-Tab meldet, nimmt kein anderer seine Ereignisse an (`onWire`), und wer sich
          // dann verbindet, bekommt den Stand mit der Antwort auf sein `init`. Struktur und alle Titel gehen beim Start
          // also nicht noch einmal als Kopie über den Kanal.
          // Ohne andere Tabs geht nichts auf den Kanal (`tabs`).
          if (this.relayReady && (this.strangers || this.tabs.size > 0)) this.wire({ k: "evt", leader: this.id, ev });
        } else this.wire({ k: "evt", leader: this.id, to: client, ev });
      }, (ev) => {
        if (ev.restart) lost(ev.wait?.step ?? "store worker");
        else if (ev.wait) this.opts.onWait?.(ev.wait);
      });
      this.store = store;
      this.relay = relay;
      const sign = () => { alive = true; };
      store.endpoint.addEventListener("message", sign);
      store.onFailed?.((reason, script) => { if (!alive) { unloaded = script === true; lost(reason); } });
      // Das Lebenszeichen kann schon da sein und nur warten, weil dieser Thread selbst hing: erst nach einer weiteren
      // Runde durch die Ereignisse gilt der Worker als tot.
      const timer = setTimeout(() => setTimeout(() => { if (!alive) lost("no sign of life"); }, 500), this.timing.aliveMs * attempt);
      // Ein großer Workspace braucht zum Laden selbst einige Sekunden: hier später melden als bei den anderen Schritten.
      const opened = watch("store worker", (async () => relay.start(await params))(), this.timing.noteMs * 3);
      let refused: Error | undefined;
      const reason = await Promise.race([opened.then(() => undefined, (e: unknown) => { refused = e instanceof Error ? e : new Error(String(e)); return undefined; }), failed]);
      clearTimeout(timer);
      store.endpoint.removeEventListener("message", sign);
      if (this.closed) return false;
      if (reason === undefined) {
        // Startwerte nicht lesbar: den Fehler zeigen. Ein Start ohne sie öffnete einen leeren Workspace im Speicher.
        // Ebenso, wenn der Worker läuft, die Datei aber nicht aufgeht: Das Lock geht weiter, ein anderer Tab versucht es.
        if (!refused) return true;
        relay.dispose();
        store.terminate();
        this.lost = refused.message;
        relay.fail(refused);
        return false;
      }
      relay.dispose();
      store.terminate();
      this.opts.onWait?.({ step: "store worker", state: "failed", ms: Date.now() - t0, detail: `${reason}, ${attempt < WORKER_ATTEMPTS ? "starting it again" : "giving up"}` });
      if (attempt >= WORKER_ATTEMPTS) {
        if (unloaded && this.opts.onUnloaded) {
          relay.fail(new Error("Based couldn't be loaded completely. Check your connection. Based opens by itself as soon as it can."));
          this.opts.onUnloaded();
        } else relay.fail(new Error("Based couldn't start the part that reads your workspace. Reload this window, or quit Based and open it again. Your data is safe and unchanged."));
        return false;
      }
      await new Promise((r) => setTimeout(r, this.timing.retryMs * attempt));
    }
    return false;
  }

  /** Lässt der Browser den Worker gar nicht erst anlegen, zählt das wie ein Skript, das nicht lädt: neuer Versuch, dann der Fehler. */
  private startWorker(attempt: number): StartedStore {
    try {
      return this.opts.startStore(attempt);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e), none = () => undefined;
      return { endpoint: { postMessage: none, addEventListener: none, removeEventListener: none }, terminate: none, onFailed: (fn) => fn(reason) };
    }
  }

  private onWire = (e: { data: unknown }) => {
    const w = e.data as Wire;
    if (this.closed) return;
    if (w.k === "hello" || w.k === "req" || w.k === "state") this.tabs.add(w.from);
    else if (w.k === "bye") {
      this.tabs.delete(w.from);
      // Das Lock gibt der Browser erst beim Abbau der Seite frei: etwas später nachzählen.
      if (this.role === "leader" && this.strangers) this.recount ??= setTimeout(() => { this.recount = undefined; void this.countStrangers(); }, 1000);
    }
    if (this.role === "leader") {
      if (!this.relayReady) {
        // Anfragen kommen nach der Ankündigung noch einmal. Eine späte Antwort des vorigen Store-Tabs zählt noch: sonst
        // liefe der Befehl hier ein zweites Mal.
        if (w.k === "evt" && w.to === this.id && w.ev.type === "reply" && this.unacked.has(w.ev.id)) this.emit(w.ev);
        return;
      }
      if (w.k === "state" && w.to === this.id) this.relay!.snapshot(w.from);
      else if (w.k === "hello") this.wire({ k: "welcome", to: w.from, leader: this.id });
      else if (w.k === "req" && w.to === this.id) void this.relay!.handle(w.from, w.msg);
      else if (w.k === "bye") this.relay!.drop(w.from);
      return;
    }
    switch (w.k) {
      case "leader": this.connect(w.leader); return;
      case "welcome": if (w.to === this.id) this.connect(w.leader); return;
      case "evt":
        if (w.to !== undefined && w.to !== this.id) return;
        if (w.leader !== this.leader) {
          // Antworten eines alten Store-Tabs zählen noch (sonst ginge die Anfrage zweimal raus); den Rest liefert der neue
          if (w.ev.type !== "reply" || !this.unacked.has(w.ev.id)) return;
        }
        this.emit(w.ev);
        return;
    }
  };
}

/** Im Browser: Web Locks + BroadcastChannel, wenn vorhanden. */
export function browserLinkOptions(name = "based-store"): Pick<StoreLinkOptions, "locks" | "channel"> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks as LockManagerLike | undefined;
  // BSD-235: ein Gast-Tab hat eigenen Kanal und Lock (sonst redete er mit dem Store-Tab des Besitzers).
  const channel = typeof BroadcastChannel === "function" ? () => new BroadcastChannel(name) as unknown as ChannelLike : undefined;
  return { locks, channel };
}
