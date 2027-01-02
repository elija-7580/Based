import { activeSlot, installWorkspaceSwitch, workspaceAddress, workspaceFiles } from "./shell/localWorkspace.js";
import { serverUsesPropertyRecords } from "./worker/workspaceMode.js";
import { ObjectActions } from "./components/ObjectActionsHost.js";
import { authorID } from "@based/core";
import { askUser } from "./shell/prompts.js";
import { offerUnsent } from "./shell/guestUnsent.js";
import "./startStyles.js";
// BSD-153: Start der Web-Shell. Der Store läuft in einem Dedicated Worker (SQLite-WASM auf OPFS); die UI spricht mit
// ihm über StoreClient. Mehrere Browser-Tabs: nur ein Tab startet den Worker, die anderen reden über ihn
// (worker/leader.ts). Gerätekennung im localStorage, Sync-Server verschlüsselt in IndexedDB (shell/secrets.ts).
import { StrictMode, useEffect, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { appearanceStore, applyAppearance, effectiveTheme, onSystemThemeChange } from "./appearance.js";
import { appShellPort, desktopClipboard, desktopSpelling, isMobileShell, isPageWindow, isTauri, startDesktop } from "./desktop.js";
import { browserTabsStorage, History, routeToHash } from "./shell/router.js";
import { installShareLinks, resolveShare } from "./shell/shareLinks.js";
import { aiSetting } from "./shell/ai.js";
import { deviceNode, guestDeviceNode, lazyStoreSetting, propertyRecordsSetting, recentPages, secretVault, startPage, syncConfig, watchInboxLedger } from "./shell/storage.js";
import type { SyncConfig } from "./worker/protocol.js";
import { agreedToSignOut, memberSelf, signedOutHere } from "./shell/members.js";
import { guestAccessChange, guestHasNothing, guestIDFromSearch, guestPageFromSearch, guestSearch, guestStartPage, keepGuestNotice, leaveGuest, loadGuest, parseShareFragment, rememberGuest, setGuestAccess, takeGuestNotice, watchGuestRevocation, type GuestConfig, type GuestMe } from "./shell/guest.js";
import { memoryKV, SecretStore } from "./shell/secrets.js";
import { firstRun, welcomeAllowed } from "./shell/firstRun.js";
import { handleOAuthReturn } from "./connections/oauthReturn.js";
import { ANY_APP, isPromptWindow as isMeetingPromptWindow } from "./meeting/detect.js";
import { isAnywhereWindow } from "./desktop/anywhere.js";
import { WebAppSection } from "./screens/settings/WebAppSection.js";
import { capturePairingFragment, pairingInbox } from "./shell/pairing.js";
import { nativePort } from "./mobile/nativeInbox.js";
import { installSystemUI } from "./mobile/nativeBars.js";
import { StartFailed } from "./shell/startFailed.js";
import { holdNativeStart } from "./mobile/nativeStart.js";
import { subscribeNativePairing } from "./mobile/nativePairing.js";
import { installWebApp } from "./shell/webApp.js";
import { installBrowserKeep } from "./shell/storagePersist.js";
import { installSelectAll } from "./shell/selectAll.js";
import { installSyncWake } from "./shell/syncWake.js";
import { installWheelLatch } from "./shell/wheelLatch.js";
import { preloadAfterReady } from "./shell/startParts.js";
import { installStylesLoading } from "./shell/stylesLoading.js";
import { StoreClient } from "./worker/client.js";
import { atMost, noteBootWait, watchStep } from "./shell/bootWatch.js";
import { followSync } from "./shell/followSync.js";

/** BSD-416: Journal unbestätigter Editor-Änderungen (localStorage; gesperrt → ohne). */
const journalStorage = () => { try { return globalThis.localStorage ?? undefined; } catch { return undefined; } };
import { browserLinkOptions, StoreLink } from "./worker/leader.js";
import type { Endpoint, Event, RequestMessage } from "./worker/protocol.js";
// Astryx (meta/astryx): fertig gebaute Styles in eigenen Layern (reset → astryx-base → astryx-theme).
// Vor styles.css, damit die Based-Tokens und -Styles (ohne Layer) immer Vorrang haben.
import "@astryxdesign/core/reset.css";
import "@astryxdesign/core/astryx.css";
import { Theme } from "@astryxdesign/core/theme";
import { astryxThemes } from "./astryxTheme.js";
import "./styles.css";
import { waitForBasedFonts } from "./fonts.js";
// Nichts vom System: eigenes Kontextmenü, eigene Auswahllisten und Tooltips im ganzen Fenster (@based/ui/native).
import "@based/ui/native.css";
// Datenbank, Aufgaben und Agententext kommen nachgeladen; ihre Styles stehen wie bisher am Ende des Start-CSS.
import "@based/database-ui/work.css";
import "@based/database-ui/styles.css";
import "./database/rowPeek.css";
import "./tasks/tasks.css";
import "./components/agent-text.css";
import { installNativeFree, setCalendarWeekStart } from "@based/ui/native";
import { weekStartForLocale } from "@based/core";
import { weekStartPref } from "./shell/storage.js";
import { iconElement } from "./icons.js";
import { idleParts, MemberAccount, PageView, PhoneBar, VoiceRecording } from "./components/viewParts.js";
import { preloadIdle } from "./shell/part.js";
import { isPhoneLayout } from "./phone/usePhoneLayout.js";
import { connectSlotParts, DatabaseViewPart, PageEditorPart, RowActivityPart, RunBodyPart } from "./slotParts.js";
import { connectAssets } from "./assetBridge.js";
import { guardFileDrops } from "./shell/dropGuard.js";
import { connectEditor, meetingHost } from "./editorSlot.js";
import { registerSlots } from "./slots.js";
import { registerSettingsSection } from "./screens/settings/registry.js";
import { bootMark, diagnosticsLog, installDiagnostics, noteActivity } from "./shell/diagnostics.js";
import { armHangWatch, installHangMonitor, noteStoreBusy, noteStoreRequest } from "./shell/hangs.js";
import { installUnloadGuard } from "./shell/unloadGuard.js";
import { memoryAlertsAllowed, onlyInWindow, storageAlertKind, workspaceMark } from "./shell/storageLoss.js";
import { installChunkReload, reloadWhenBack } from "./shell/chunkReload.js";
import { installSafeReload, leaveNow, wouldLose } from "./shell/safeReload.js";
import { watchKeyboardLayout } from "./shell/keyboardLayout.js";
import { FormDrafts } from "@based/ui/astryx";
import { returnWaiting } from "./chat/waitingDraft.js";
import { openCells, restoreCells } from "./shell/cellDrafts.js";
import { draftsAtRisk, draftsKept, takeDrafts } from "./shell/draftsOnDevice.js";
import { anyDirtyDraft, confirmLeave, dirtyDraft, flushUnwritten, useDraftOwner } from "./shell/draftGuard.js";
import { exposeReplayHooks, installBugRecorder } from "./shell/bugReport.js";
import { installReportOutbox } from "./shell/reportSend.js";

capturePairingFragment();
registerSlots({ PageEditor: PageEditorPart, DatabaseView: DatabaseViewPart, RowActivity: RowActivityPart, RunBody: RunBodyPart });
/** Kleine Fenster der Mac-App (Meeting erkannt, Write anywhere): ohne Speicher-Worker, Tabs und eigene Diagnose. */
const isPromptWindow = (): boolean => isMeetingPromptWindow() || isAnywhereWindow();

// Vor dem ersten Rendern, damit kein Rechtsklick und kein Auswahlfeld je die Systemoberfläche zeigt. Nur beim
// Entwickeln öffnet ⌥⇧-Rechtsklick das Systemmenü (Web-Inspektor).
{
  const clipboard = desktopClipboard();
  const spelling = desktopSpelling();
  setCalendarWeekStart(() => weekStartPref.get() ?? weekStartForLocale());
  installNativeFree({ icon: iconElement, ...(clipboard ? { clipboard } : {}), ...(spelling ? { spelling } : {}), ...(import.meta.env.DEV ? { allowNative: (e: MouseEvent) => e.altKey && e.shiftKey } : {}) });
}
// iPhone-App: Menüs und Rückfragen zeigt iOS selbst (Elijá, 24.12.2026).
installSystemUI();
// BSD-374: Scroll-Gesten bleiben am Bereich, in dem sie begonnen haben (innere Felder fangen sie nicht ab).
installWheelLatch();
// Deutsche Tastatur: die Hilfe nennt ⌘Ö und ⌘Ä statt ⌘[ und ⌘].
watchKeyboardLayout();
installStylesLoading();
// Das Meeting-Fenster (Feedback 18. 11.) bekommt keine eigene Diagnose: es würde die Sitzungs-Marke des Hauptfensters
// überschreiben, und sein Schließen sähe wie ein Absturz aus.
if (!isPromptWindow()) {
  // BSD-227: Diagnose (Log, Fehler, Hänger, Sitzungs-Marke) so früh wie möglich.
  installDiagnostics();
  // BSD-418: Hänger ab 250 ms mit Ursache, Breadcrumbs und Watchdog-Worker (ersetzt den 2-s-Detektor).
  installHangMonitor();
  // BSD-319: Editor-Aufzeichnung für „Problem melden“ (Ringpuffer im Speicher, immer an) und Haken für die Wiedergabe.
  installBugRecorder();
  exposeReplayHooks();
  // BSD-632: Berichte, die beim „Send to Based“ nicht ankamen, nach dem Start bzw. wieder online erneut senden.
  installReportOutbox();
}
// Zeit bis hierher = Laden und Auswerten aller Skripte (die Importe oben laufen vor dieser Zeile).
bootMark("scripts loaded");

// Vor dem ersten Rendern setzen, damit Dunkel nicht hell aufblitzt.
applyAppearance(appearanceStore.get());
// Font „Based“: Dateien jetzt anstoßen (parallel zum Start); gezeichnet wird erst, wenn sie da sind – höchstens
// 800 ms –, damit der erste Text nicht in der Ersatzschrift erscheint und dann umspringt (fonts.ts).
const fontsBeforeFirstPaint = appearanceStore.get().font === "based" ? waitForBasedFonts(800) : Promise.resolve();

// BSD-235 Teil 2: Gast-Modus. `#/share/<Share-URL>` → Konfiguration verschlüsselt ablegen, auf `?guest=<id>` umleiten;
// `?guest=<id>` → eigener Store (Speicher), Sync mit dem Link-Geheimnis, Start auf der geteilten Seite.
interface GuestBoot { id: string; config: GuestConfig; me: GuestMe; start: string | undefined }

const share = parseShareFragment(location.hash);
if (handleOAuthReturn()) {
  // Nur die Rückkehr einer Anmeldung per Browser (Verbindungen): Code an den Tab geben, Fenster schließen.
} else if (isAnywhereWindow()) {
  // „Write anywhere“: kleines Fenster über jedem Programm – nur dieses, ohne Speicher-Worker und ohne Tabs.
  void showAnywherePanel();
} else if (isMeetingPromptWindow()) {
  // Feedback 18. 11.: kleines Fenster „Meeting detected“ – nur dieses, ohne Speicher-Worker und ohne Tabs.
  void showMeetingPrompt();
} else if (share) {
  void openShare(share);
} else {
  const id = guestIDFromSearch(location.search);
  if (!id) void startOwner();
  else {
    // Nicht lesbar ist wie unbekannt: weiter unten normal starten statt ein leeres Fenster zu lassen.
    void watchStep("guest link", loadGuest(secretVault(), id)).catch((e: unknown) => { diagnosticsLog.add("error", `guest link could not be read: ${e instanceof Error ? e.name : "error"}`); return undefined; }).then(async (config) => {
      if (!config) {
        // unbekannt (anderes Profil, gelöscht): normal starten
        history.replaceState(null, "", workspaceAddress(location.pathname));
        return start(undefined);
      }
      const me = await reachGuest(config);
      if (me === "revoked") {
        // BSD-235 Teil 3: widerrufen/entfernt → Hinweis statt leerem Gast-Arbeitsbereich
        diagnosticsLog.add("warning", "guest link no longer works");
        return showGuestRevoked(false, undefined, config.secret.startsWith("bdu_"));
      }
      if (guestHasNothing(me)) {
        // Der Zugang gilt noch, nennt aber keine Seite mehr (Zugriff entzogen): ein Satz statt einer leeren Gast-Ansicht.
        diagnosticsLog.add("warning", "guest access names no page");
        // Ein Mitglied ohne Freigaben ist angemeldet, nur ist noch nichts für es da.
        const server = { url: config.server, token: config.secret };
        const account = await memberSelf(server);
        return showGuestRevoked(true, account ? { login: account.login, server, onSignedOut: () => location.replace(workspaceAddress(location.pathname)) } : undefined);
      }
      // Sync-Einstellungen des Gastes nur im Speicher – nie die des Besitzers überschreiben.
      syncConfig._use(new SecretStore(memoryKV()), { noMigrate: true });
      // Echtzeit-Text wie beim Besitzer (27.12.2026); wo ihn der Server Gästen nicht gibt, bleibt es beim Sync.
      syncConfig.set({ url: config.server, token: config.secret });
      document.title = "Shared · Based";
      start({ id, config, me, start: guestStartPage({ ...config, page: guestPageFromSearch(location.search) ?? config.page }, me) });
    });
  }
}

/** In den Gast-Modus für diesen Link: Konfiguration verschlüsselt ablegen, den Tab unter `?guest=<id>` neu laden. */
function enterGuest(config: GuestConfig) {
  void rememberGuest(secretVault(), config).then(
    (id) => location.replace(location.pathname + guestSearch(id, config.page)),
    () => location.replace(workspaceAddress(location.pathname)),
  );
}

/** Wer der Gast ist; bis der Server antwortet, steht da, dass er nicht zu erreichen ist (shell/GuestWaiting.tsx). */
async function reachGuest(config: GuestConfig): Promise<GuestMe | "revoked"> {
  const { GuestWaiting, reachGuestServer } = await import("./shell/GuestWaiting.js");
  let root: ReturnType<typeof createRoot> | undefined;
  const appearance = appearanceStore.get();
  const me = await reachGuestServer(config, ({ away, busy, retry }) => {
    if (away && !root) diagnosticsLog.add("warning", "guest link: the server does not answer");
    document.title = "Shared · Based";
    root ??= createRoot(document.getElementById("root")!);
    root.render(<Theme theme={astryxThemes[appearance.density]} mode={effectiveTheme(appearance)}><GuestWaiting away={away} busy={busy} onRetry={retry} /></Theme>);
  });
  root?.unmount();
  return me;
}

/**
 * Start mit einem Teilen-Link (shell/shareLinks.ts): Ist dieser Browser mit demselben Server verbunden, ist es der
 * eigene Workspace – die Seite öffnet dort, mit allen Rechten. Sonst der Gast-Modus (zeigt auch, wenn der Link nicht
 * mehr gilt).
 */
async function openShare(config: GuestConfig) {
  const own = await syncConfig.load().catch(() => undefined);
  const target = await resolveShare(config, { guest: false, server: own?.url }).catch(() => ({ kind: "guest" as const }));
  if (target.kind !== "page") return enterGuest(config);
  history.replaceState(null, "", `${workspaceAddress(location.pathname)}#${routeToHash({ name: "page", id: target.id })}`);
  return startOwner();
}

// Choose the server before creating the worker, its first page or its protocol-specific file.
async function startOwner() {
  if (!isPageWindow()) {
    subscribeNativePairing(pairingInbox.receive);
    // A QR may open an existing tab. Clean its URL before the app's history sees a navigation.
    const receive = (event: globalThis.Event) => {
      if (capturePairingFragment()) event.stopImmediatePropagation();
    };
    addEventListener("popstate", receive, true);
    addEventListener("hashchange", receive, true);
  }
  if (import.meta.env.PROD && !isTauri() && !nativePort() && !appShellPort()) {
    registerSettingsSection({ id: "web-app", page: "account", title: "Web app", order: 20, component: WebAppSection,
      keywords: ["Offline access", "Install Based", "Home Screen", "Add to Dock", "PWA"] });
    installWebApp();
  }
  if ((!welcomeAllowed() && !pairingInbox.get()) || isPageWindow() || deviceNode.get() || firstRun.get() || await watchStep("server settings", syncConfig.load()) || syncConfig.unread()) return start(undefined);
  const element = document.getElementById("root")!;
  const root = createRoot(element);
  const appearance = appearanceStore.get();
  const WorkspaceStart = await import("./screens/WorkspaceStart.js").then((m) => m.WorkspaceStart, () => undefined);
  if (!WorkspaceStart) {
    diagnosticsLog.add("error", "the first screen could not be loaded");
    root.render(<Theme theme={astryxThemes[appearance.density]} mode={effectiveTheme(appearance)}><StartFailed retry={() => location.reload()} /></Theme>);
    return;
  }
  const begin = () => {
    holdNativeStart();
    root.unmount();
    start(undefined);
  };
  root.render(<Theme theme={astryxThemes[appearance.density]} mode={effectiveTheme(appearance)}>
    <WorkspaceStart begin={begin} />
  </Theme>);
}

async function showMeetingPrompt() {
  const root = document.getElementById("root");
  if (!root) throw new Error("#root is missing");
  document.documentElement.classList.add("meeting-prompt-window");
  const { MeetingPrompt } = await import("./meeting/MeetingPrompt.js");
  const app = new URLSearchParams(location.search).get("app") ?? ANY_APP;
  const appearance = appearanceStore.get();
  createRoot(root).render(
    <StrictMode>
      <Theme theme={astryxThemes[appearance.density]} mode={effectiveTheme(appearance)}>
        <MeetingPrompt app={app} />
      </Theme>
    </StrictMode>,
  );
}

async function showAnywherePanel() {
  const root = document.getElementById("root");
  if (!root) throw new Error("#root is missing");
  document.documentElement.classList.add("anywhere-window");
  const { AnywherePanel, tauriBridge } = await import("./desktop/AnywherePanel.js");
  // E2E ohne Hülle: eine Brücke aus dem Test (`__basedAnywhereBridge`) statt der Tauri-Befehle.
  const bridge = (globalThis as { __basedAnywhereBridge?: typeof tauriBridge }).__basedAnywhereBridge ?? tauriBridge;
  const appearance = appearanceStore.get();
  createRoot(root).render(
    <StrictMode>
      <Theme theme={astryxThemes[appearance.density]} mode={effectiveTheme(appearance)}>
        <AnywherePanel bridge={bridge} />
      </Theme>
    </StrictMode>,
  );
}

/** `signedOut`: das Token einer Person (Konto oder Einladung) gilt nicht mehr, kein Link. */
async function showGuestRevoked(removed = false, member?: { login: string; server: SyncConfig; onSignedOut: () => void }, signedOut = false) {
  const root = document.getElementById("root");
  if (!root) throw new Error("#root is missing");
  document.title = member ? "Signed in · Based" : signedOut ? "Signed out · Based" : removed ? "No longer shared · Based" : "Link no longer works · Based";
  const { GuestRevoked } = await import("./shell/GuestRevoked.js");
  const appearance = appearanceStore.get();
  createRoot(root).render(
    <StrictMode>
      <Theme theme={astryxThemes[appearance.density]} mode={effectiveTheme(appearance)}>
        <GuestRevoked removed={removed} signedOut={signedOut} member={member} onOpenBased={() => location.replace(workspaceAddress(location.pathname))} />
      </Theme>
    </StrictMode>,
  );
}

function start(guest: GuestBoot | undefined) {
  if (guest) setGuestAccess(guest.me, guest.start);
  const devices = guest ? guestDeviceNode(guest.id) : deviceNode;
  // Eine Abfrage für den Speicher und das erste Zeichnen: Zwei getrennte endeten nacheinander, und die des Speichers lag
  // dann hinter dem ersten Zeichnen (rund 100 ms, in denen der Worker auf `init` wartete).
  let firstSync: ReturnType<typeof syncConfig.load> | undefined = syncConfig.load();
  const settings = firstSync.catch(() => undefined);
  const drafts = guest ? undefined : takeDrafts({ own: isPageWindow() }).then(({ copied }) => { returnWaiting(copied); return openCells(copied); }).catch(() => []);
  const files = workspaceFiles(activeSlot);
  const channel = guest ? `based-guest-${guest.id}` : files.channel;
  const link = new StoreLink({
    ...browserLinkOptions(channel),
    lockName: channel,
    onWait: noteBootWait,
    ...(isTauri() || nativePort() || appShellPort() ? {} : { onUnloaded: () => reloadWhenBack(() => unsaved() > 0 || draftsAtRisk()) }),
    startStore(attempt) {
      // BSD-330 (Test-Haken): ?based-fail-store=history|ydocs lässt diese Nebendatei absichtlich in den Speicher fallen.
      const fail = new URLSearchParams(location.search).get("based-fail-store");
      const worker = new Worker(new URL("./worker/store.worker.ts", import.meta.url), { type: "module", name: (guest ? "guest-store" : files.channel) + (fail && /^(history|ydocs)$/.test(fail) ? ` fail-${fail}` : "") + (attempt > 1 ? " again" : "") });
      return {
        endpoint: worker as unknown as Endpoint<Event, RequestMessage>,
        terminate: () => worker.terminate(),
        onFailed: (fn) => worker.addEventListener("error", (e) => fn(e.message ? `script error: ${e.message.slice(0, 120)}` : "its script did not load", !e.message)),
      };
    },
    async initParams() {
      // bei jeder Übernahme frisch: ein anderer Tab kann Server oder Gerätekennung inzwischen gesetzt haben
      // (beim Start selbst: das eben begonnene Lesen, nicht noch einmal)
      const device = devices.get();
      const first = firstSync;
      firstSync = undefined;
      const sync = await (first ?? syncConfig.load());
      // BSD-235: ein Gast läuft nur im Speicher (der OPFS-Pool gehört dem Store-Tab des Besitzers) und synct mit dem Link.
      // BSD-30: ein Gast richtet sich nach dem Server (sein Store lebt nur im Speicher und muss dessen Protokoll sprechen)
      // BSD-579: ein Gast schreibt nie als „me“ (das ist der Besitzer), sondern als Gast mit seinem Namen bzw. Link
      if (guest) return { userID: authorID({ kind: "guest", name: guest.me?.name || guest.id }), ...(device ? { device } : {}), ...(sync ? { sync } : {}), ...(sync ? { propertyRecords: (await serverUsesPropertyRecords(sync.url)) === true } : {}) };
      return { opfs: files.database, ...(device ? { device } : {}), ...(sync ? { sync } : {}), ...(syncConfig.unread() ? { syncUnread: true } : {}), ...(propertyRecordsSetting.get() ? { propertyRecords: true } : propertyRecordsSetting.pinnedOld() ? { propertyRecords: false } : {}), ...(lazyStoreSetting.get() ? { lazy: true } : {}) };
    },
  });
  const client = new StoreClient(link);
  // Teilen-Link in diesem schon offenen Tab (eingefügt, angeklickt, über „Open in Based“): vor dem Router anmelden,
  // der die Adresse sonst für unbekannt hält und Home zeigt. Eigener Workspace → die Seite öffnet hier; sonst wechselt
  // der Tab in den Gast-Modus (shell/shareLinks.ts; der eigene Workspace bleibt im Browser liegen).
  installShareLinks(window, {
    tab: () => ({ guest: !!guest, server: guest ? undefined : syncConfig.get()?.url }),
    openPage(id) {
      // Der Browser hat für den Link schon einen Eintrag angelegt: dessen Adresse wird die der Seite, und der Router
      // nimmt sie wie jede von Hand geänderte Adresse.
      window.history.replaceState(null, "", "#" + routeToHash({ name: "page", id }));
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    },
    enterGuest,
    gone() {
      window.history.back();
      client.showNotice("This link no longer works. The owner turned it off, or it was removed.");
    },
  });
  installSyncWake(window, () => client.syncNow());
  client.onSlowRequest = noteStoreRequest;
  client.onBusy = noteStoreBusy;
  client.onWorkerMessage = armHangWatch;
  // BSD-235 Teil 3: Widerruf wirkt auch, während der Gast die Seite offen hat (Neuladen zeigt dann den Hinweis).
  // Dasselbe für die Rolle: nimmt der Besitzer dem Link das Bearbeiten, lädt der Tab neu und sagt es dem Gast –
  // sonst tippt er weiter in einen Store, den der Server nicht mehr annimmt.
  /**
   * Der Zugang hat sich geändert, der Tab lädt neu, und mit ihm geht der Speicher des Gastes. Was der Server bis dahin
   * nicht angenommen hat, bietet der Tab vorher zum Kopieren an. Bricht der Gast ab, bleibt die Seite stehen.
   */
  let asking = false;
  const leaveChanged = async (go: () => void) => {
    if (await offerUnsent(await client.unsentText())) return leaveNow(go);
    client.showNotice("Your access changed. New text here isn’t saved. Copy what you need, then reload this page.");
  };
  const revocation = guest ? watchGuestRevocation(guest.config, () => {
    if (signedOutHere(guest.config.secret)) return leaveGuest();
    diagnosticsLog.add("warning", "guest link revoked while open");
    void leaveChanged(() => location.reload());
  }, {
    onAccess(me) {
      const changed = guestAccessChange(me);
      if (!changed || asking) return;
      asking = true;
      diagnosticsLog.add("info", "guest role changed while open");
      // Nichts mehr geteilt: das Neuladen zeigt den Satz dazu selbst (showGuestRevoked), ein Hinweis bliebe liegen.
      if (!guestHasNothing(me)) keepGuestNotice(changed);
      void leaveChanged(() => location.reload());
    },
  }) : undefined;
  // Der Server nimmt den Echtzeit-Text nicht mehr an: vielleicht gilt der Zugang nicht mehr. Nicht bis zur nächsten Runde warten.
  if (guest) client.onLiveTextLost = () => revocation?.poke();
  if (guest) { const kept = takeGuestNotice(); if (kept) client.showNotice(kept); }
  // BSD-227: Wechsel des Sync-/Speicherzustands ins Diagnose-Log (Zustand und Fehlertext, geschwärzt).
  {
    let last = "";
    client.subscribe(() => {
      const whole = client.getState();
      bootMark("store answered");
      if (whole.ready && whole.outline) bootMark("store ready", `${Object.keys(whole.outline?.nodes ?? {}).length} pages`);
      const st = whole.status;
      // BSD-330: Nebendateien nur im Speicher gehören ins Log (als Warnung), nicht nur in die Konsole
      const line = `${st.state}${st.detail ? ` · ${st.detail}` : ""}${st.storageWarnings?.length ? ` · ${st.storageWarnings.join(" ")}` : ""}`;
      if (line === last) return;
      // BSD-235 Teil 3: ein Sync-Fehler kann ein widerrufener Link sein – sofort nachsehen
      if (st.state === "error") revocation?.poke();
      last = line;
      diagnosticsLog.add(st.state === "error" || st.state === "readonly" ? "error" : st.state === "offline" || st.state === "memory" || st.storageWarnings?.length ? "warning" : "info", `status: ${line}`);
    });
  }
  // BSD-336: Neuladen/Schließen fragt nur nach, solange eine Änderung noch nicht beim Store-Tab gespeichert ist.
  // Eine laufende Aufnahme liegt bis „Stop“ nur im Speicher (die schnelle Sprachnotiz fragt schon selbst).
  // Nur im Speicher (Gast): Was der Server noch nicht hat, ist mit dem Fenster weg.
  const unsaved = () => guest && agreedToSignOut(guest.config.secret) ? 0 : client.unsavedWrites + (client.getState().status.unsent ? 1 : 0) + (anyDirtyDraft() ? 1 : 0) + (meetingHost()?.getState().recording || meetingHost()?.getState().unsaved?.length ? 1 : 0);
  // Speichert dieses Fenster gar nicht (kein Platz, Speicher vom Browser gelöscht), nähme jedes Neuladen alles mit.
  const onlyHere = () => {
    if (guest || !memoryAlertsAllowed()) return false;
    const { status } = client.getState();
    return onlyInWindow(storageAlertKind(status, workspaceMark.get(), !!syncConfig.get()?.url || syncConfig.unread()), status);
  };
  // #978: Entwürfe in jeder Ansicht klären und schreiben, was noch unterwegs ist: vor dem Neuladen und dem Wechsel gleich.
  const settling = {
    confirm: () => confirmLeave(undefined, undefined, history.tabs.map(tab => tab.id)),
    flush: () => Promise.all([client.settled(), draftsKept(), flushUnwritten(), syncConfig.flush()]),
  };
  installSafeReload({ ...settling, onlyHere, unsaved: () => !!(unsaved() || draftsAtRisk()) });
  if (!guest && !isTauri() && !nativePort() && !appShellPort() && !isPageWindow() && navigator.locks) {
    installWorkspaceSwitch({
      ...settling,
      otherTabs: async () => !!(await navigator.locks.query()).pending?.some(lock => lock.name === channel),
      blocked: () => !!(unsaved() || draftsAtRisk() || !client.getState().status.persistent || onlyHere()),
      notice: message => client.showNotice(message),
      open: slot => location.assign(workspaceAddress(location.pathname, slot)),
    });
  }
  installUnloadGuard(window, () => unsaved() + (onlyHere() ? 1 : 0));
  installChunkReload(wouldLose);
  installSelectAll(window);
  connectEditor(client);
  connectSlotParts(client);
  link.onReconnect = () => void client.resync();
  client.onDevice = devices.set;
  connectAssets(client);
  guardFileDrops(window);
  addEventListener("pagehide", (e: PageTransitionEvent) => {
    // BSD-416: noch unbestätigte Editor-Änderungen sichern (der nächste Start holt sie nach, nur wo neuer)
    if (!guest) client.journalUnsaved(journalStorage());
    // nicht beim Wechsel in den Back-Forward-Cache: dann kommt der Tab ggf. zurück
    if (!e.persisted) link.leave();
  });
  // Startseite: selbst gewählte Seite (Einstellungen → My settings → Start page) oder Home.
  // BSD-202: ein eigenes Seitenfenster hat nur seinen eigenen Verlauf (die Tabs des Hauptfensters bleiben unberührt).
  const history = new History(window, browserTabsStorage({ shared: !isPageWindow(), ...(guest ? { guestID: guest.id } : {}) }), () => {
    const id = guest ? guest.start : aiSetting.get() ? startPage.withAgents() : startPage.get();
    return id ? { name: "page", id } : { name: "home" };
  });
  // Audit A-R1: Was eine Ansicht verschwinden lässt, fragt deren ungespeicherten Entwurf (Save/Discard/Keep editing).
  history.setLeaveGuard({ needs: (tabs) => !!dirtyDraft(tabs), ask: (tabs) => confirmLeave(undefined, undefined, tabs) });
  if (!guest && !isPageWindow()) {
    const showInvitation = () => {
      if (pairingInbox.get()) history.navigate({ name: "settings", page: "sync" });
    };
    pairingInbox.subscribe(showInvitation);
    showInvitation();
  }
  // Editor und Datenbank gehören nicht zum Startskript: Ist die erste Ansicht eine Seite, laden sie sofort, sonst gleich
  // nach dem ersten Bild (`Root`). Bis der Speicher (im Worker) offen ist, sind sie da: Der erste Klick wartet nicht, und
  // wer gleich nach dem Start offline geht, arbeitet weiter.
  const phone = isPhoneLayout();
  const loadPage = () => { void PageView.preload(); void VoiceRecording.preload(); };
  if (history.route.name === "page" || (history.route.name === "home" && (!!guest || !aiSetting.get()))) loadPage();
  if (guest) void MemberAccount.preload();
  // BSD-368: Hänger und Herzschlag nennen nach dem Start die offene Ansicht (nur den Namen der Route, keine Inhalte).
  {
    let started = false;
    const note = () => started && noteActivity(`route ${history.route.name}`);
    history.subscribe(note);
    const off = client.subscribe(() => {
      const st = client.getState();
      if (!st.ready || !st.outline) return;
      started = true;
      note();
      off();
      preloadIdle(idleParts);
    });
  }
  // BSD-164: in der Tauri-Hülle Titelleiste, Updates und ⌘W aus dem Menü (im Browser ohne Wirkung).
  void startDesktop({ close: () => history.close(), count: () => history.tabs.length }).catch(() => undefined);
  // BSD-456: Sicherung vor App-Updates = Based-Archiv des ganzen Workspaces (nicht im Gast-Tab).
  if (isTauri() && !guest) void import("./desktop/preUpdate.js").then((m) => {
    m.setPreUpdateArchive(() => client.exportWorkspace("pre-update"));
    m.setUpdateNotice((text) => client.showNotice(text));
    // `state` heißt ohne Gerätespeicher „memory“, auch wenn der Abgleich steht: dann zählt `sync`.
    m.setSyncAgain(async () => { await client.syncNow(); const { status } = client.getState(); return (status.sync ?? status.state) === "synced"; });
    m.setRestartCheck(async () => {
      if (meetingHost()?.getState().recording) return "A meeting is being recorded. Stop the recording first.";
      // Jede Ansicht, auch die in der anderen Hälfte und in Tabs im Hintergrund.
      if (anyDirtyDraft() && !(await confirmLeave(undefined, undefined, history.tabs.map((t) => t.id)))) return "";
      await Promise.race([client.settled(), new Promise((r) => setTimeout(r, 10_000))]);
      return unsaved() ? "Some changes aren't saved yet. Try again in a moment." : true;
    });
  });

  // Startwerte holt der Store-Tab selbst (initParams); `init` verbindet nur.
  void client
    .init({})
    .then((r) => {
      // Ohne dauerhaften Speicher bleibt das Journal liegen: es holte die Zeichen nur in den Arbeitsspeicher und wäre dann gelöscht.
      if (!guest && r.persistent) void client.replayJournal(journalStorage()).then((n) => { if (n > 0) diagnosticsLog.add("info", `restored ${n} unsaved change${n === 1 ? "" : "s"} from the last session`); }, () => undefined)
        .then(async () => restoreCells(client, await drafts ?? [], !!syncConfig.get()?.url || syncConfig.unread())).catch(() => undefined);
      if (r.created && r.homePageID) recentPages.touch(r.homePageID);
      if (!guest && syncConfig.unread()) followSync(client);
      // BSD-275: frischer Workspace → Willkommensbildschirm an Stelle von Home (nicht für Gäste, nicht in E2E-Browsern)
      // War hier schon ein Workspace, ist das kein erster Besuch: dann der Hinweis (shell/StorageAlert.tsx) statt „Welcome“.
      if (!guest && !workspaceMark.noteInit(r, !!syncConfig.get()?.url || syncConfig.unread())) firstRun.noteInit(r);
      // Ab der ersten eigenen Änderung (oder mehr als der Willkommensseite) gibt es hier etwas zu verlieren.
      if (!guest) {
        const note = () => {
          const { status, outline } = client.getState();
          if (status.persistent && (status.canUndo || Object.keys(outline?.nodes ?? {}).length > 1)) workspaceMark.noteContent();
        };
        client.subscribe(note);
        note();
      }
      // Native transfers remain queued if this device cannot persist the workspace.
      if (!guest && r.persistent && !isPageWindow()) {
        void Promise.all([import("./mobile/nativeInbox.js"), import("./inbox/capture.js")]).then(([native, inbox]) => {
          if (native.nativePort()) void import("./mobile/watchReview.js").then(m => m.installWatchReview(client));
          native.startNativeInbox(async (entry) => { await inbox.saveCapture(client, entry); });
        }).catch(() => undefined);
      }
      // ADR 0017 A3: dauerhaften Speicher anfragen (nur im Browser, nur wenn wirklich im Browser gespeichert wird).
      if (!guest && !isTauri() && r.persistent) installBrowserKeep(window);
      // Apple Watch: Notizen, die die Uhr ans iPhone geschickt hat, werden Seiten (nur in der Handy-Hülle).
      if (!guest && isMobileShell()) {
        void import("./mobile/watchInbox.js").then((m) => m.startWatchInbox(m.tauriWatchBridge(), {
          createCapture: (at, text) => client.command<string | undefined>({ op: "createCapture", at, ...(text === undefined ? {} : { text }) }),
          importAudio: meetingHost() ? (page, file) => meetingHost()!.importOnPage(page, file) : undefined,
          ledger: watchInboxLedger,
          discard: async (page) => { await client.command({ op: "trash", ids: [page] }); await client.command({ op: "deleteForever", ids: [page] }); },
        }));
      }
    })
    .catch(() => undefined);

  // Für E2E-Tests und Messungen (Playwright): Zugriff auf Client, Verlauf und Tab-Verbindung.
  (globalThis as { __based?: unknown }).__based = { client, history, link, registerSettingsSection, askUser, guest: guest ? { id: guest.id, server: guest.config.server, me: guest.me } : undefined };

  /**
   * Astryx folgt dem Appearance-Umschalter: Hell/Dunkel über `mode` (Astryx setzt damit selbst `data-theme` am
   * Wurzelelement – derselbe Wert wie applyAppearance), Dichte über das Theme. Stil Bold wirkt über die
   * Schrift-Variablen aus tokens.css; Marker und Calm berühren Astryx nicht (der Marker ist kein Theme-Wert).
   */
  function Root() {
    const appearance = useSyncExternalStore(appearanceStore.subscribe, appearanceStore.get);
    const [, bump] = useState(0);
    useEffect(() => {
      bootMark("first render");
      if (!guest) preloadAfterReady();
      requestAnimationFrame(() => setTimeout(loadPage));
    }, []);
    useEffect(() => (appearance.theme === "system" ? onSystemThemeChange(() => bump((n) => n + 1)) : undefined), [appearance.theme]);
    return (
      <Theme theme={astryxThemes[appearance.density]} mode={effectiveTheme(appearance)}>
        <FormDrafts.Provider value={useDraftOwner}><App client={client} history={history} /></FormDrafts.Provider>
        <ObjectActions client={client} />
      </Theme>
    );
  }

  const root = document.getElementById("root");
  if (!root) throw new Error("#root is missing");
  // Sync-Server erst aus IndexedDB lesen (wenige ms), damit die Einstellungen ihn beim ersten Zeichnen kennen.
  bootMark("shell started");
  // Bleibt die Antwort aus, zeichnet die App ohne sie (statt eines leeren Fensters) und zeichnet nach, wenn sie kommt.
  // Dasselbe für die Leiste am Handy: Hängt ihr Code im Netz, kommt sie nach.
  // Begonnene Texte müssen da sein, bevor ein Feld sie liest; `takeDrafts` wartet selbst nie lange.
  void Promise.all([atMost(settings, 1500), fontsBeforeFirstPaint, phone && !guest ? atMost(PhoneBar.preload(), 1500) : undefined, drafts]).then(([read]) => {
    firstSync = undefined;
    bootMark(read === "late" ? "settings late" : "settings read");
    if (read === "late") void settings.then((c) => { if (c) syncConfig.announce(); });
    createRoot(root).render(<StrictMode><Root /></StrictMode>);
  });
}
