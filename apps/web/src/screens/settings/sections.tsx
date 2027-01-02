// Die eingebauten Abschnitte der Einstellungen – angemeldet über dieselbe Registry, die auch andere Bereiche nutzen.
// Nur was in Based Next wirklich wirkt; alles andere nennt die Seite ehrlich unter „Not available yet“.
import { TODAY_NAME } from "../../shell/names";
import { Link } from "@astryxdesign/core/Link";
import { Selector } from "@astryxdesign/core/Selector";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Switch } from "@astryxdesign/core/Switch";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import { TEAMSPACE_ICONS } from "../../components/TeamspaceDialog.js";
import { Text } from "@astryxdesign/core/Text";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { BasedDialog, BasedButton, BasedConfirm, BasedField, BasedPopover, BasedSwitcher } from "@based/ui/astryx";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { Appearance } from "../../appearance.js";
import { ExportDialog, ImportDialog } from "../../components/ImportExport.js";
import { PagePickerDialog } from "../../components/MoveDialog.js";
import { assetsLabel } from "../../assetBridge.js";
import { BUILD } from "../../shell/bugReport.js";
import { connectionRefused, SYNC_LABEL, syncText } from "../../shell/syncText.js";
import { appIdentity, appShellName, appShellPort, checkForUpdates, isMobileShell, isPhoneApp, isTauri, openExternal, type AppIdentity } from "../../desktop.js";
import { GIVE_ONCE_URL, SPONSOR_URL } from "../../shell/support.js";
import { goneReview } from "../../shell/goneOnServer.js";
import { connectSync } from "../../shell/serverChange.js";
import { liveTextOn } from "../../worker/protocol.js";
import { anyDirtyDraft } from "../../shell/draftGuard.js";
import { validateSyncForm } from "../../shell/settings.js";
import { askableAddress, inspectWorkspace, joinTarget } from "../../shell/join.js";
import { PairingCode, ScanPairing, useInvitation, usePairing } from "../Pairing.js";
import { LocalSyncAction, SyncAgentActions } from "../../desktop/SyncActions.js";
import { localServer } from "../../desktop/localServer.js";
import { WebDevices } from "../../desktop/TailnetGroup.js";
import { isInvitation, linkLike, parsePairingLink, typingLink } from "../../shell/pairing.js";
import { deviceDenied } from "../../shell/syncProblem.js";
import { emptyTrashItems, trashItems, type TrashItem } from "../../shell/trashItems.js";
import { useSnapshot } from "../../shell/useSnapshot.js";
import { MacAccessSection } from "../../desktop/MacAccessSection.js";
import { NotifyAboutSection, NotifyDeviceSection, NotifyMoreSection } from "./NotificationsSection.js";
import { TriageSettings } from "../../inbox/TriageSettings.js";
import { BackgroundWork } from "../../home/BackgroundWork.js";
import { DetailsSection, DeveloperSection, OverviewSection } from "./diagnostics.js";
import { autoUpdatePref, deviceNode, fallbackHomePage, homeStaysEmpty, lazyStoreSetting, meetingAutoStopPref, meetingDetectPref, meetingTranscribePref, newPageFormat, propertyRecordsSetting, sidebarNavPrefs, spellCheckPref, startPage, syncConfig, weekStartPref } from "../../shell/storage.js";
import { isGuest, mayDeleteForever } from "../../shell/guest.js";
import { browserKeep, keepRow } from "../../shell/storagePersist.js";
import { weekStartForLocale } from "@based/core";
import { Group, Note, Row, Value } from "./parts.js";
import { BackupStatusRow } from "./BackupStatusRow.js";
import { ServerUpdateRow } from "./ServerUpdateRow.js";
import { AccountGroup } from "./AccountGroup.js";
import { useTwoFactorSetup } from "./TwoFactorSetup.js";
import { sessionKey } from "./SignInSecurity.js";
import { MembersGroup } from "./MembersGroup.js";
import { CompanyLoginGroup } from "./CompanyLoginGroup.js";
import { useCompanyLabel, useCompanySignIn } from "../../components/CompanySignIn.js";
import { useSecondFactor } from "../../components/SecondFactor.js";
import { startCompanySignIn } from "../../shell/companySignIn.js";
import { isMemberSession, openAsMember } from "../../shell/members.js";
import { ActivityLogSection } from "./ActivityLog.js";
import { OverviewPage } from "./OverviewPage.js";
import { ThemeChoice } from "./ThemeChoice.js";
import { PhoneSection } from "./PhoneSection.js";
import { PHONE_LAYOUT_QUERY } from "../../phone/usePhoneLayout.js";
import { accountConfigured, passwordHint, recoverAccount, signIn, type AccountInfo } from "../../shell/account.js";
import { clockSkewText } from "./clockSkew.js";
import { nativeScreens } from "../../mobile/nativeScreens.js";
import { AiSettingsSection } from "../../chat/AiSettingsSection.js";
import { featureVisible, productBlurb, productName, workspaceNameHint } from "../../shell/beta.js";
import { TranscriptionSetup } from "../../meeting/TranscriptionSetup.js";
import { registerSettingsSection, type SettingsSectionProps } from "./registry.js";
import { AI_OPTION, aiSetting } from "../../shell/ai.js";
import { penPossible, penWriting } from "../../shell/penWriting.js";
import { updateLayout, useLayoutOptions, workViews, type LayoutOptions } from "../../shell/layoutOptions.js";
import { offerUndo } from "../../shell/pageUndo.js";
import { resetSidebar } from "../../shell/resetSidebar.js";
import { dailyNavigation, NAV, cleanNavPrefs, hideNav, navAvailable, shownLayout, showNav, type NavID } from "../../shell/sidebarNav.js";

type ChoiceKey = "font" | "style" | "marker" | "density";
interface Choice { key: ChoiceKey; label: string; hint?: string; options: { value: string; label: string; swatch?: string }[] }

const CHOICES: Choice[] = [
  // Elija 18.11.: Schrift und Stil getrennt – „Font“ wählt die Schrift der ganzen App, „Style“ nur noch Größe und Gewicht.
  { key: "font", label: "Font", hint: "Based uses Schibsted Grotesk.", options: [{ value: "system", label: "System" }, { value: "based", label: "Based" }] },
  { key: "style", label: "Style", hint: "Larger titles and heavier headings in Bold.", options: [{ value: "default", label: "Default" }, { value: "bold", label: "Bold" }] },
  {
    key: "marker", label: "Marker", hint: "Highlight color for agent edits",
    options: (["butter", "mint", "sky", "rose"] as const).map((m) => ({ value: m, label: m[0]!.toUpperCase() + m.slice(1), swatch: m })),
  },
  { key: "density", label: "Density", options: [{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }] },
];

const nativeStorage = () => isTauri() || isMobileShell() || !!appShellPort();
const localStorageLabel = () => nativeStorage() ? "Saved on this device" : "Saved in this browser";

function AppearanceSection({ appearance, setAppearance }: SettingsSectionProps) {
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const toggle = (key: "calm" | "agentDetails", label: string, hint: string) => (
    <Switch label={label} description={hint} value={appearance[key]} onChange={(on) => setAppearance({ ...appearance, [key]: on })} labelPosition="start" labelSpacing="spread" width="100%" />
  );
  return (
    <VStack gap={0}>
      <Group>
        <Row label="Theme"><ThemeChoice value={appearance.theme} onChange={(theme) => setAppearance({ ...appearance, theme })} /></Row>
        {CHOICES.filter((c) => c.key !== "marker" || featureVisible("agentMarks")).map((c) => (
          <Row key={c.key} label={c.label} hint={c.hint}>
            {/* BSD-301: Die Wahl behält ihre volle Breite und bricht bei Platzmangel unter die Beschriftung, statt die
                Namen („Mint“, „Sky“) zu kürzen. */}
            <span className="settings-choice">
              <SegmentedControl label={c.label} value={appearance[c.key]} onChange={(v) => setAppearance({ ...appearance, [c.key]: v } as Appearance)}>
                {c.options.map((o) => (
                  <SegmentedControlItem key={o.value} value={o.value} label={o.label} {...(o.swatch ? { icon: <span className={`swatch ${o.swatch}`} aria-hidden="true" /> } : {})} />
                ))}
              </SegmentedControl>
            </span>
          </Row>
        ))}
      </Group>
      {/* BSD-459: Marker und Calm mode handeln nur von Agenten – auf beta ausgeblendet (Beta-Gate). */}
      {featureVisible("agentMarks") || ai ? (
        <Group>
          {featureVisible("agentMarks") ? toggle("calm", "Calm mode", "Agent marks turn grey — on with Focus") : null}
          {ai ? toggle("agentDetails", "Show agent details", "Thinking level on Home, every step and run time in chat") : null}
        </Group>
      ) : null}
    </VStack>
  );
}

const sameAddress = (url: string) => url.trim().replace(/\/+$/, "");
/** Ist das noch die gespeicherte Verbindung dieses Geräts? */
const isCurrent = (config: { url: string; token: string }) => {
  const now = syncConfig.get();
  return !!now && sameAddress(now.url) === sameAddress(config.url) && now.token === config.token;
};

/** Sync-Server (Sync v2): URL und Token; leer = nur auf diesem Gerät. */
function SyncSection({ client, state, navigate }: SettingsSectionProps) {
  const status = state.status;
  /** Firmen-Login oder die Pflicht zum zweiten Faktor geändert: das eigene Konto fragt neu, was es anbietet. */
  const [companyRevision, setCompanyRevision] = useState(0);
  const [accountRevision, setAccountRevision] = useState(0);
  const saved = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  // Der eigene lokale Server der Mac-App: Kopplung und Geräte stehen dort unter „This computer“, nicht zweimal.
  const own = useSyncExternalStore(localServer().subscribe, localServer().getState);
  const ownLocal = own.status === "running" && !!saved && own.url === saved.url;
  const [url, setURL] = useState(saved?.url ?? "");
  const [token, setToken] = useState("");
  // Von Hand ins Token-Feld geschrieben: das Feld bleibt dann stehen, auch wenn es ein Kopplungs-Ticket („bdp_…“) ist.
  const [byHand, setByHand] = useState(false);
  const connected = !!saved;
  // Echtzeit-Text schaltet die Seite „Advanced“; eine neue Verbindung übernimmt, was dort gewählt wurde.
  const liveText = saved?.collab === undefined ? {} : { collab: saved.collab };
  useEffect(() => {
    if (saved) setURL(saved.url);
    setToken("");
  }, [saved]);
  const [error, setError] = useState<string | undefined>();
  const pairing = usePairing();
  const [review, setReview] = useState(false);
  const [saving, setSaving] = useState(false);
  const ticket = !connected && token.startsWith("bdp_");
  // Based-Konto (21.12.2026): hat der Server eines, steht statt des Tokens die Anmeldung mit E-Mail und Passwort da.
  // Was das Konto darf, gilt nur für die Anmeldung, mit der gefragt wurde: nach einem Wechsel zählt es nicht mehr.
  const [known, setKnown] = useState<{ session: string; info: AccountInfo | undefined }>();
  const account = saved && known?.session === sessionKey(saved) ? known.info : undefined;
  const [byAccount, setByAccount] = useState(false);
  const [chosen, setChosen] = useState(false);
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  // Passwort vergessen: ein Wiederherstellungs-Code setzt hier ein neues, wie auf dem Startbildschirm.
  const [recover, setRecover] = useState(false);
  const [code, setCode] = useState("");
  // Der Server nimmt dieses Gerät nicht mehr an (abgemeldet, widerrufen): ein Satz und der Weg zurück statt „HTTP 401“.
  const denied = connected && deviceDenied(status);
  // Wer schon ein Token tippt, hat gewählt: das Formular stellt dann nicht mehr von selbst auf die Anmeldung um. Vorher
  // verschwand das Token-Feld eine halbe Sekunde nach der Adresse unter den Fingern, wenn der Server ein Konto hat.
  const typedToken = token.trim() !== "";
  useEffect(() => {
    if (connected || ticket || chosen || saving || typedToken || !askableAddress(url)) return;
    let live = true;
    const timer = setTimeout(() => void accountConfigured(url).then((has) => { if (live && has) setByAccount(true); }), 400);
    return () => { live = false; clearTimeout(timer); };
  }, [connected, ticket, chosen, saving, typedToken, url]);
  /** Ein getippter Link steht noch als Text da: Bis „Connect“ ihn liest, fragt hier nichts nach Zugangsdaten. */
  const typed = !connected && linkLike(url);
  const signingIn = byAccount && !ticket && !typed && !connected;
  const second = useSecondFactor();
  const setup = useTwoFactorSetup((pass) => connect(false, pass));
  const companyName = useCompanyLabel(url, signingIn && !recover);
  const signedIn = (device: { url: string; token: string }) => {
    forgetCredentials();
    // Während der Anmeldung hat ein anderes Fenster verbunden: dabei bleibt es.
    if (syncConfig.get()) return setError("This device is already connected. Nothing changed.");
    // Ein Mitglied sieht nur Freigegebenes: das öffnet getrennt von dem Arbeitsbereich, der auf diesem Gerät liegt.
    if (isMemberSession(device)) {
      setSaving(true);
      return void openAsMember(device).catch(() => setError("Could not open the shared pages. Check device storage and sign in again.")).finally(() => setSaving(false));
    }
    setToken(device.token);
    setURL(device.url);
    void apply({ ...device, ...liveText });
  };
  const company = useCompanySignIn((device) => { if (device) signedIn(device); });
  // Passwort, Wiederherstellungs-Code, zweiter Faktor und eine offene Firmen-Anmeldung gelten dem Server, für den sie
  // eingegeben wurden. Mit einer anderen Adresse sind sie weg; die Felder selbst bleiben stehen.
  const forgetCredentials = () => {
    setPassword("");
    setCode("");
    setRecover(false);
    second.reset();
    setup.cancel();
    company.cancel();
  };
  useEffect(() => forgetCredentials(), [saved]);
  useInvitation((invitation) => {
    if (isGuest()) return;
    setReview(false);
    if (connected || syncConfig.get()) {
      setError("This device is already connected. Nothing changed. To switch servers, disconnect first and create a new link.");
      return;
    }
    forgetCredentials();
    setError("error" in invitation ? invitation.error : undefined);
    setURL("config" in invitation ? invitation.config.url : "");
    setToken("config" in invitation ? invitation.config.token : "");
    setByHand(false);
  }, saving);
  const typeAddress = (input: string) => {
    if (!typingLink(url, input)) return changeAddress(input);
    forgetCredentials(); setToken(""); setURL(input); setError(undefined);
  };
  const changeAddress = (input: string) => {
    const pair = parsePairingLink(input);
    const invalid = !pair && linkLike(input);
    const next = pair?.url ?? (invalid ? "" : input);
    if (pair || sameAddress(next) !== sameAddress(url)) forgetCredentials();
    setToken(pair?.token ?? "");
    setByHand(false);
    // Ein älterer Link bringt ein Gerätetoken mit: Es gilt statt der Anmeldung, die hier vielleicht gerade steht.
    if (pair && !isInvitation(pair.token)) { setByAccount(false); setChosen(true); }
    setURL(next);
    setError(invalid ? "Invalid link. Create a fresh link on your other device." : undefined);
  };
  const stillFree = async () => { if (await syncConfig.load()) throw new Error("Another tab connected this workspace. Reload to review its server."); };
  /** Anderer Weg zum Anmelden: was für den vorigen eingegeben wurde, steht im neuen nicht mehr da und geht nicht mit. */
  const chooseWay = (way: "token" | "account" | "recover") => {
    forgetCredentials();
    setToken("");
    setByHand(false);
    setByAccount(way !== "token");
    setRecover(way === "recover");
    setChosen(true);
    setError(undefined);
  };
  const apply = async (input: ReturnType<typeof syncConfig.get> | "local") => {
    if (saving) return;
    setSaving(true);
    setError(undefined);
    let checking = !connected && !!input;
    try {
      let value = input;
      if (value === "local") {
        const ls = localServer();
        if (connected || syncConfig.get()) return;
        if (ls.getState().status !== "running") await ls.setEnabled(true);
        const config = await ls.syncConfig();
        if (!config || ls.getState().status !== "running" || config.url !== ls.getState().url) {
          setError("Local server unavailable. Check its status below and try again.");
          return;
        }
        value = { ...config, ...liveText };
      }
      if (checking && value) {
        const target = joinTarget(value);
        value = { ...value, ...target };
        if (isInvitation(target.token)) {
          // Ein Ticket gilt einmal: vor dem Einlösen nachsehen, ob schon ein anderer Tab verbunden hat.
          await stillFree();
          const device = await pairing.redeem(target);
          value = { ...value, ...device };
          setToken(device.token);
        }
        if (value.token.startsWith("bdo_")) await inspectWorkspace(value);
        await stillFree();
      }
      checking = false;
      if (value) {
        // Serverwechsel nur mit Zustimmung (PR 191): erst wenn der Worker den Server geprüft hat und niemand fragen muss,
        // wird die Adresse gespeichert; sonst fragt der Dialog, und erst „Allow“ speichert sie.
        const first = !connected;
        if (await connectSync(client, value) && first) {
          const refused = await connectionRefused(value);
          // Die Antwort gilt nur dieser Verbindung; eine inzwischen andere bleibt.
          if (refused && isCurrent(value)) {
            await client.setSync(undefined);
            await syncConfig.save(undefined);
            setURL(value.url);
            setError(refused);
          }
        }
      } else {
        // Erst wirklich trennen, dann vergessen: scheitert das Trennen, steht hier weiter „verbunden“ statt eines falschen Stands.
        await client.setSync(undefined);
        await syncConfig.save(undefined);
      }
    } catch (error) {
      setError(input === "local" ? "Could not connect to the local server. Check its status below." : checking && error instanceof Error ? error.message : "Could not apply sync settings. Check device storage and reload to see the saved connection.");
    } finally { setSaving(false); }
  };
  const connect = (confirmed = false, pass?: string) => {
    if (connected || saving) return;
    if (linkLike(url)) return changeAddress(url);
    if (!signingIn && isInvitation(token) && !confirmed) {
      const form = validateSyncForm({ url, token });
      return form.ok ? setReview(true) : setError(form.error);
    }
    if (signingIn) {
      const form = validateSyncForm({ url, token: "account" });
      if (!form.ok) return setError(form.error);
      const weak = recover ? passwordHint(password) : undefined;
      if (weak) return setError(weak);
      setSaving(true);
      setError(undefined);
      // Erst die Adresse prüfen (HTTPS oder Tailnet), dann das Passwort schicken; verbunden wird mit dem Geräte-Token.
      void (async () => {
        const server = joinTarget(form.config).url;
        const proof = pass ?? second.value;
        return recover ? recoverAccount(server, login, code, password, undefined, proof) : signIn(server, login, password, undefined, proof);
      })().then((device) => { setSaving(false); signedIn(device); }, (e: unknown) => { setSaving(false); if (setup.begin(form.config.url, e)) return; setError(second.explain(e, "Could not sign in.") || undefined); });
      return;
    }
    const r = validateSyncForm({ url, token });
    if (!r.ok) return setError(r.error);
    setError(undefined);
    setURL(r.config.url);
    setToken(r.config.token);
    void apply({ ...r.config, ...liveText });
  };
  // ADR 0017 A3: im Browser sagen, ob der Speicher vor dem Aufräumen des Browsers geschützt ist (nicht in der Mac-App).
  const keepState = useSyncExternalStore(browserKeep.subscribe, browserKeep.get);
  const keep = !isTauri() && status.persistent ? keepRow(keepState, !connected ? "none" : status.sync === "synced" ? "synced" : "waiting", nativeStorage()) : undefined;
  const disconnect = () => void apply(undefined);
  // BSD-235: als Gast kein Server-Formular (Adresse/Token sind der geteilte Link; „Disconnect“ beendete den Gast-Modus)
  if (isGuest()) {
    let host = saved?.url ?? "";
    try { host = new URL(host).host; } catch { /* Adresse bleibt */ }
    return (
      <Group>
        <Row label="Shared link" hint="Edits go directly to the owner’s server. Nothing is stored on this device.">
          <Value testID="sync-guest">{host || "Shared link"}</Value>
        </Row>
        <Row label="Status"><Value testID="sync-settings-status">{status.state === "memory" ? "Shared link" : SYNC_LABEL[status.state]}</Value></Row>
      </Group>
    );
  }
  return (
    <Group>
      <Row label="Status" hint={status.persistent ? connected ? (nativeStorage() ? "This device" : "This browser") + " keeps a full copy, so you can work without the server." : localStorageLabel() + "." : nativeStorage() ? "Closing this app will erase your changes." : "Closing this tab will erase your changes."}>
        <Value testID="sync-settings-status">{syncText(status)}{status.assets ? ` · ${assetsLabel(status.assets)}` : ""}</Value>
      </Row>
      {!saved && !url.trim() ? <LocalSyncAction busy={saving} onConnect={() => void apply("local")} /> : null}
      {status.storageWarnings?.length ? (
        <Row label="Storage" hint={nativeStorage() ? "These parts start empty again when Based restarts. Close Based and open it again; if it stays, copy the report under Diagnostics." : "These parts start empty again after a reload. Close other Based tabs and reload; if it stays, copy the report under Diagnostics."}>
          <Value testID="sync-storage-warning">{status.storageWarnings.join(" ")}</Value>
        </Row>
      ) : null}
      {status.goneOnServer?.length ? (
        <Row label="Deleted on the server" hint="You changed this here while this device was offline. It stays only on this device until you decide.">
          <BasedButton label={`Review ${status.goneOnServer.length}`} onClick={goneReview.open} testID="sync-gone-review" />
        </Row>
      ) : null}
      {status.clockSkew !== undefined ? (
        <Row label="Clock" hint="Using server time. Enable automatic date and time on this device.">
          <Value testID="sync-clock-skew">{clockSkewText(status.clockSkew)}</Value>
        </Row>
      ) : null}
      <form onSubmit={(e) => { e.preventDefault(); connect(); }} noValidate>
        <VStack gap={4}>
          <BasedField label="Server URL" type="url" autoComplete="off" placeholder="https://based.example.com" value={url} disabled={saving || connected}
            onChange={typeAddress} {...(error ? { error } : {})}
            hint={connected ? (status.sync ?? status.state) === "offline" ? "Sync resumes when the server is online." : "Disconnect to use another server." : ticket ? "Check this address before approving access." : "Paste a pairing link, or enter the server URL and the code from your other device."} />
          {pairing.code ? <PairingCode {...pairing} /> : null}
          {company.waiting ? company.panel() : signingIn && url.trim() ? <>
            <BasedField label="Email" type="email" inputMode="email" autoComplete="username" value={login} disabled={saving} onChange={setLogin} />
            {recover ? <BasedField label="Recovery code" autoComplete="off" value={code} disabled={saving} onChange={setCode} placeholder="xxxx-xxxx-xxxx" hint="One of the codes you saved when you created the account. Each code works once. All other devices are signed out, and your company sign-in is disconnected." /> : null}
            <BasedField label={recover ? "New password" : "Password"} type="password" autoComplete={recover ? "new-password" : "current-password"} value={password} disabled={saving} onChange={setPassword} {...(recover ? { hint: "At least 12 characters." } : {})} />
            {second.field({ disabled: saving })}
          </> : null}
          {company.error ? <p role="alert" className="dialog-error">{company.error}</p> : null}
          {!signingIn && !typed && (!ticket || byHand) && url.trim() && !connected ? <BasedField label="Token" type="password" autoComplete="off" value={token} disabled={saving} onChange={(v) => { setToken(v); setByHand(true); }} hint="The short code under Add device on your other device works too." /> : null}
          <HStack gap={2} wrap="wrap" vAlign="center">
            {connected ? (
              <>
                <BasedButton label="Sync now" onClick={() => void client.syncNow()} />
                <BasedButton label="Disconnect" variant="ghost" disabled={saving} onClick={disconnect} />
              </>
            ) : (
              company.waiting ? <BasedButton label="Cancel" variant="ghost" type="button" disabled={company.busy} onClick={company.cancel} /> : !pairing.code ? <>
                <BasedButton label={!signingIn ? "Connect" : recover ? "Reset password" : "Sign in"} variant="primary" type="submit" busy={saving} disabled={!url.trim() || !typed && (signingIn ? !login.trim() || !password || (recover && !code.trim()) || second.missing : !token.trim())} />
                {signingIn && companyName ? <BasedButton label={`Sign in with ${companyName}`} type="button" disabled={saving || company.busy} onClick={() => {
                  setError(undefined);
                  let server: string;
                  try { server = joinTarget({ url, token: "account" }).url; } catch (e) { return setError(e instanceof Error ? e.message : "Check the server address."); }
                  company.start(server, () => startCompanySignIn(server));
                }} /> : null}
                {signingIn && url.trim() ? <BasedButton label={recover ? "Back to sign in" : "Forgot password?"} variant="ghost" type="button" disabled={saving} onClick={() => chooseWay(recover ? "account" : "recover")} /> : null}
                {!ticket && !typed && url.trim() ? <BasedButton label={signingIn ? "Use a code or token" : "Sign in with email"} variant="ghost" type="button" disabled={saving} onClick={() => chooseWay(signingIn ? "token" : "account")} /> : null}
                {ticket ? <BasedButton label="Discard link" variant="ghost" type="button" disabled={saving} onClick={() => changeAddress("")} /> : null}
              </> : null
            )}
            {!connected && !ticket ? <ScanPairing disabled={saving} form={[url, token, login, password, code].join("\n")} onLink={changeAddress} /> : null}
          </HStack>
          <BasedConfirm open={review} onClose={() => setReview(false)} title="Sync this workspace?"
            description={"Your existing pages, changes and files can be uploaded to " + url + ". Continue only if you created the link and want to sync this workspace."}
            actionLabel="Review pairing code" onConfirm={() => { setReview(false); connect(true); }} />
        </VStack>
      </form>
      {setup.dialogs}
      {/* Stand der Sicherungen (26.12.2026): gleich unter der Verbindung, damit ein Fehlschlag auffällt. Der eigene lokale
          Server zeigt seine Sicherungen unter „This computer“. */}
      {saved && !denied && !ownLocal && (!/^bd[omulr]_/.test(saved.token) || (account?.session && account.manage)) ? <BackupStatusRow key={"backups" + saved.url + saved.token} server={saved} /> : null}
      {saved && !ownLocal && !isMemberSession(saved) && isTauri() ? <ServerUpdateRow /> : null}
      {saved && !/^bd[mulr]_/.test(saved.token) ? <AccountGroup key={saved.url} server={saved} companyRevision={companyRevision} onInfo={(info, from) => { setKnown({ session: sessionKey(from), info }); setAccountRevision((n) => n + 1); }} denied={denied}
        onSession={async (token) => {
          // Die Antwort gilt der Anmeldung, aus der heraus gefragt wurde: nicht zu einem getrennten Server zurückkehren und
          // keine neuere Anmeldung am selben ersetzen.
          if (!isCurrent(saved)) return;
          if (isMemberSession({ ...saved, token })) return openAsMember({ url: saved.url, token });
          await connectSync(client, { ...saved, token });
        }} onSignedOut={() => { if (isCurrent(saved)) disconnect(); }} /> : null}
      {saved && !denied && (!/^bd[omulr]_/.test(saved.token) || (account?.session && account.manage)) ? <>
        {/* Geräte koppeln (QR-Code) und Geräteliste: bei jedem Server, den dieses Gerät verwalten darf. Vorher nur bei
            https-Adressen; ein Server im Tailnet (http://100.x…) hatte dann weder QR-Code noch „Revoke“. */}
        {ownLocal ? null : <WebDevices key={saved.url + saved.token} server={saved} />}
        <SyncAgentActions server={saved} onModels={() => navigate({ name: "settings", page: "agents" })} />
        {/* Mitglieder (24.12.2026): weitere Konten am Server; zeigt nichts, wenn der Server sie nicht kennt. */}
        {account?.members ? <MembersGroup key={"members" + saved.url + saved.token} server={saved} self={account.admin ? account.login : undefined} accountRevision={accountRevision} onRulesChanged={() => setCompanyRevision((n) => n + 1)} /> : null}
        {/* Firmen-Login (24.12.2026): richtet nur der Besitzer mit seinem Konto ein. */}
        {account?.session && !account.admin ? <CompanyLoginGroup key={"company" + saved.url + saved.token} server={saved} onChanged={() => setCompanyRevision((n) => n + 1)} /> : null}
      </> : null}
      {saved && !denied && /^bdo_/.test(saved.token) && account && !account.manage ? <Row label="Add a device"
        hint={account.configured ? "Sign in on this device first. A connected device can use the workspace, but only a signed-in one can let others in." : "Open Settings, Sync & server on the device you set up first."} /> : null}
      {keep ? <Row label={nativeStorage() ? "Storage on this device" : "Browser storage"} hint={keep.hint}><Value testID="sync-browser-keep">{keep.value}</Value></Row> : null}
    </Group>
  );
}

/**
 * Elijá, 24.12.2026 („Sync & server ist irgendwie auch sehr weird von der UI her“): was man selten anfasst, steht nicht
 * mehr zwischen Status und Geräten, sondern eine Ebene tiefer auf „Advanced“: Echtzeit-Text, Spalten einzeln speichern, Fast start.
 */
function SyncAdvancedSection({ client, state }: SettingsSectionProps) {
  const status = state.status;
  const saved = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const connected = !!saved;
  const [collab, setCollab] = useState(liveTextOn(saved));
  useEffect(() => { setCollab(liveTextOn(saved)); }, [saved]);
  const [saving, setSaving] = useState(false);
  const [fastStart, setFastStart] = useState(lazyStoreSetting.get());
  const [convert, setConvert] = useState(false);
  const [converting, setConverting] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  // Die Umstellung lädt neu. Erst wenn alles gespeichert ist, und nie, solange der Workspace nur im Speicher liegt.
  const reloadConverted = async () => {
    if (converting || !client.getState().status.persistent) return;
    setConverting(true);
    try {
      if (client.unsavedWrites) await client.settled();
      if (!client.getState().status.persistent) return;
      // Ein offener Entwurf (Datei, Termin, Kundin daneben) ginge mit dem Neuladen verloren: erst dort speichern oder verwerfen.
      if (anyDirtyDraft()) { setUnsaved(true); setConvert(false); return; }
      propertyRecordsSetting.set(true);
      location.reload();
    } finally { setConverting(false); }
  };
  // BSD-220: Echtzeit-Text. Gilt für Seiten, die danach geöffnet werden.
  const changeCollab = (on: boolean) => {
    const cur = syncConfig.get();
    if (!cur || saving) return;
    setCollab(on);
    setSaving(true);
    void connectSync(client, { url: cur.url, token: cur.token, collab: on })
      .catch(() => setCollab(liveTextOn(syncConfig.get())))
      .finally(() => setSaving(false));
  };
  return (
    <Group>
      {featureVisible("realtimeText") ? <Switch label="Real-time text" description={connected ? "Show typing from your other devices as it happens. Applies to pages you open next." : "Shows typing from your other devices as it happens. Connect a server first."}
        value={connected && collab} isDisabled={saving || !connected} onChange={changeCollab} labelPosition="start" labelSpacing="spread" width="100%" /> : null}
      <Row label="Database columns" hint={status.propertyRecords
        ? "Devices can edit different columns simultaneously. Older versions of Based can’t open this workspace."
        : !status.persistent ? "Converting reloads Based. This workspace isn't saved on this device, so its changes would be lost."
        : "Editing separate columns on two devices at once can overwrite one change."}>
        {status.propertyRecords
          ? <Value testID="property-records-status">Synced one by one</Value>
          : <BasedButton label="Convert…" disabled={!status.persistent} onClick={() => { setUnsaved(false); setConvert(true); }} />}
      </Row>
      {unsaved ? <p role="alert" className="dialog-error">Something open in another view isn't saved yet. Save or discard it, then convert.</p> : null}
      {featureVisible("fastStart") && status.persistent ? <Switch label="Fast start (beta)" description="Load page content on demand. Applies after you restart Based."
        value={fastStart} onChange={(on: boolean) => { setFastStart(on); lazyStoreSetting.set(on); }} labelPosition="start" labelSpacing="spread" width="100%" data-testid="fast-start" /> : null}
      <BasedConfirm open={convert && status.persistent} busy={converting} onClose={() => setConvert(false)} title="Store each column on its own?"
        description="Based converts this workspace once and reloads. Rows and pages are not touched, and a copy of every database is kept. After this, older versions of Based and a server that has not been converted can't sync with this device. Convert the server first."
        actionLabel="Convert and reload" onConfirm={reloadConverted} />
    </Group>
  );
}

function ImportSection({ client, navigate }: SettingsSectionProps) {
  const [open, setOpen] = useState<"import" | "export" | undefined>();
  return (
    <Group>
      <Row label="Import" hint="Notion, Obsidian, Evernote, Markdown, CSV or a Based archive">
        <BasedButton label="Import…" onClick={() => setOpen("import")} />
      </Row>
      <Row label="Export" hint="Markdown, HTML or a lossless Based archive">
        <BasedButton label="Export workspace…" onClick={() => setOpen("export")} />
      </Row>
      {open === "import" ? <ImportDialog client={client} onClose={() => setOpen(undefined)} onOpenPage={(id) => navigate({ name: "page", id })}
        // Seit 15.12.2026 ersetzen die Einstellungen die Leiste: nach „Done“ geht es in die Library, wo Seitenbaum und
        // Liste das Importierte zeigen (vorher blieb man in den Einstellungen, der Baum stand daneben).
        onDone={() => navigate({ name: "library" })} /> : null}
      {open === "export" ? <ExportDialog client={client} onClose={() => setOpen(undefined)} /> : null}
    </Group>
  );
}

const count = (n: number, one: string) => `${n} ${n === 1 ? one : one + "s"}`;

// Feedback 20. 11. („Settings → Workspace besser machen“): drei ruhige Flächen statt einer langen. Name und Icon in einer
// Zeile (Icon als Knopf mit Auswahl im Popover statt einer Reihe aus 13 Emojis), Inhalt, Papierkorb. Ausgeführt wird
// seit 25.12.2026 nur noch an einer Stelle: „Import & export“ darunter auf derselben Seite.
function WorkspaceSection({ client, state, navigate }: SettingsSectionProps) {
  // Die Frage gilt für genau diese Seiten (wie im Papierkorb selbst); was währenddessen dazukommt, bleibt liegen.
  const [confirm, setConfirm] = useState<TrashItem[]>();
  // Projekte im Papierkorb kennt erst dieser Stand; ohne ihn zählte „Empty Trash…“ das Falsche.
  const unread = useSnapshot(client, "agents", state.ready && !state.agents);
  const nodes = Object.values(state.outline?.nodes ?? {});
  const waiting = trashItems(state), trash = waiting.length;
  const kind = (list: readonly TrashItem[]) => (list.some((e) => e.project) ? "item" : "page");
  const icon = state.outline?.workspaceIcon;
  const setIcon = (next?: string) => void client.command({ op: "setWorkspaceIcon", ...(next ? { icon: next } : {}) }).catch(() => client.showNotice("Couldn’t change the icon. Try again."));
  return (
    <VStack gap={0}>
      <Group>
        <Row label="Name and icon" hint={workspaceNameHint()}>
          <HStack gap={2} vAlign="center" className="workspace-identity">
            <BasedPopover label="Workspace icon" width={264} align="end"
              trigger={<BasedButton label={icon ?? "Add icon"} variant="secondary" ariaLabel={icon ? `Workspace icon ${icon}, change` : "Add a workspace icon"} />}>
              <HStack gap={1} wrap="wrap" role="group" aria-label="Workspace icon" data-testid="workspace-icon">
                <ToggleButton label="No icon" isPressed={!icon} onPressedChange={() => setIcon()}>–</ToggleButton>
                {TEAMSPACE_ICONS.map((e) => (
                  <ToggleButton key={e} label={`Icon ${e}`} isPressed={icon === e} onPressedChange={() => setIcon(e)}>{e}</ToggleButton>
                ))}
              </HStack>
            </BasedPopover>
            <WorkspaceName name={state.outline?.workspaceName ?? ""} onRename={(name) => client.command({ op: "renameWorkspace", name })}
              onLost={(name) => client.showNotice(`Couldn’t rename the workspace to “${name}”. Try again.`)} />
          </HStack>
        </Row>
      </Group>
      <Group>
        <Row label="Contents" hint="Excludes Trash.">
          <Value testID="workspace-counts">{count(nodes.filter((n) => n.kind === "page").length, "page")} · {count(nodes.filter((n) => n.kind === "database").length, "database")}</Value>
        </Row>
      </Group>
      <Group>
        <Row label="Trash" hint={trash ? `${count(trash, kind(waiting))} waiting in the Trash` : "The Trash is empty"}>
          <HStack gap={2}>
            <BasedButton label="Open Trash" variant="ghost" onClick={() => navigate({ name: "trash" })} />
            {mayDeleteForever() ? <BasedButton label="Empty Trash…" variant="danger" disabled={trash === 0 || !state.agents} onClick={() => setConfirm(waiting)} /> : null}
          </HStack>
        </Row>
        {trash ? unread : null}
      </Group>
      <BasedConfirm open={!!confirm} onClose={() => setConfirm(undefined)} title="Empty the Trash?" description={`${count(confirm?.length ?? 0, kind(confirm ?? []))} will be deleted for good. This can't be undone.`} actionLabel="Empty Trash" onConfirm={async () => { if (confirm) await emptyTrashItems(client, confirm); }} />
    </VStack>
  );
}

/** BSD-205: Workspace-Name, gespeichert beim Verlassen des Feldes oder mit Enter. `onLost`: das scheiterte erst, als das Feld nicht mehr da war. */
function WorkspaceName({ name, onRename, onLost }: { name: string; onRename: (name: string) => Promise<unknown>; onLost: (name: string) => void }) {
  const [value, setValue] = useState(name);
  const [prev, setPrev] = useState(name);
  const [sent, setSent] = useState<{ text: string; saved: boolean }>();
  const [failed, setFailed] = useState(false);
  const latest = useRef({ name, value });
  latest.current = { name, value };
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  /** Der zuletzt abgeschickte Name, solange er unterwegs ist. */
  const sending = useRef<{ text: string }>(undefined);
  // Ein neuer Name von einem anderen Gerät ersetzt nur, was hier niemand gerade ändert. Bis der eigene gespeichert ist,
  // bleibt er stehen: Scheitert das Speichern, steht er noch zum Wiederholen da.
  if (prev !== name) {
    setPrev(name);
    if (value === prev || (value === sent?.text && (sent.saved || name === value.trim()))) setValue(name);
  }
  const commit = () => {
    setFailed(false);
    // Ist noch ein anderer Name unterwegs, muss auch der alte wieder hinaus.
    if (!value.trim() || (value.trim() === name && (!sending.current || sending.current.text === value))) return setValue(name);
    // Enter und gleich darauf das Verlassen des Feldes: Der Name ist schon unterwegs.
    if (sending.current?.text === value) return;
    const mine = { text: value, saved: false };
    sending.current = mine;
    setSent(mine);
    void onRename(value).then(() => {
      if (sending.current === mine) sending.current = undefined;
      setSent((s) => (s === mine ? { ...mine, saved: true } : s));
      // Unterwegs kam ein anderer Name: Jetzt gilt, was der Arbeitsbereich sagt.
      if (latest.current.value === value && latest.current.name !== name) setValue(latest.current.name);
    }, () => {
      // Inzwischen ging ein neuerer Name hinaus: Nur der zählt.
      if (sending.current !== mine) return;
      sending.current = undefined;
      if (!here.current) return onLost(value.trim());
      // Gescheitert: der getippte Name bleibt stehen, Enter versucht es noch einmal.
      setSent((s) => (s === mine ? undefined : s));
      setFailed(true);
    });
  };
  return (
    <span data-testid="workspace-name" onBlur={commit}>
      <BasedField label="Workspace name" labelHidden value={value} onChange={(v) => { setValue(v); setFailed(false); }} placeholder="Workspace" onEnter={commit} {...(failed ? { error: "Couldn’t save the name. Press Enter to try again." } : {})} />
    </span>
  );
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const AUTO = "auto";

/** BSD-205: Wochenbeginn für Kalender, Datumsauswahl und Diagramm-Wochen (pro Gerät). */
function LanguageSection(_: SettingsSectionProps) {
  const [value, setValue] = useState(() => {
    const d = weekStartPref.get();
    return d === undefined ? AUTO : String(d);
  });
  const auto = DAY_NAMES[weekStartForLocale()]!;
  return (
    <Group>
      <Row label="Start week on">
        <Selector
          label="Start week on"
          isLabelHidden
          value={value}
          onChange={(v) => {
            const next = v ?? AUTO;
            setValue(next);
            weekStartPref.set(next === AUTO ? undefined : Number(next));
          }}
          options={[{ value: AUTO, label: `Automatic (${auto})` }, ...[1, 0, 6].map((d) => ({ value: String(d), label: DAY_NAMES[d]! }))]}
        />
      </Row>
    </Group>
  );
}

/** Feedback 14. 11.: Meeting-Aufnahmen sofort oder erst am Strom transkribieren (Akku sparen; pro Gerät). */
function MeetingsSection(_: SettingsSectionProps) {
  const when = useSyncExternalStore(meetingTranscribePref.subscribe, meetingTranscribePref.get);
  const detect = useSyncExternalStore(meetingDetectPref.subscribe, meetingDetectPref.get);
  const autoStop = useSyncExternalStore(meetingAutoStopPref.subscribe, meetingAutoStopPref.get);
  return (
    <Group>
      {/* Feedback 18. 11.: nur die Mac-App sieht, welche App das Mikrofon nutzt */}
      {isTauri() ? (
        <Switch label="Ask when a meeting starts" description="Offer transcription when a call app starts using the microphone."
          value={detect} onChange={(on) => meetingDetectPref.set(on)} labelPosition="start" labelSpacing="spread" width="100%" />
      ) : null}
      {isTauri() ? (
        <Switch label="Stop when the call ends" description="Stops recordings started from the prompt when the call app releases the microphone."
          value={autoStop} onChange={(on) => meetingAutoStopPref.set(on)} labelPosition="start" labelSpacing="spread" width="100%" />
      ) : null}
      <Row label="Transcribe recordings" hint={when === "plugged-in"
        ? "On battery, recording continues. Plug in or choose “Transcribe now” to start transcription."
        : undefined}>
        <Selector
          label="Transcribe recordings"
          isLabelHidden
          value={when}
          onChange={(v) => meetingTranscribePref.set(v === "plugged-in" ? "plugged-in" : "now")}
          options={[{ value: "now", label: "Right away" }, { value: "plugged-in", label: "When plugged in" }]}
        />
      </Row>
      <TranscriptionSetup />
    </Group>
  );
}

function DeviceSection({ state }: SettingsSectionProps) {
  return (
    <Group>
      <Row label="Device ID" hint={nativeStorage() ? "Identifies this device when it syncs" : "Identifies this browser when it syncs"}><Value mono testID="device-id">{deviceNode.get() ?? "not assigned yet"}</Value></Row>
      <Row label="Storage">
        <Value>{state.status.persistent ? localStorageLabel() : "Memory only — not saved"}</Value>
      </Row>
    </Group>
  );
}

// Elija 24.12.: Die App bleibt für alle kostenlos; Geld nur von Firmen, für Support mit Zusage und eine eigene Lizenz.
// Elija 26.12.: Zum Start wird noch nichts verkauft, deshalb steht es hier als Ankündigung.
// In der App vom App Store steht davon nichts: Apple erlaubt keine Hinweise auf Käufe und Spenden außerhalb.
function BillingSection() {
  return (
    <Group>
      <Row label="Current plan" hint="All features included. No card required.">
        <Value>Free</Value>
      </Row>
      {isPhoneApp() ? null : (
        <Row label="For companies" hint="Paid support and a license other than the AGPL are planned, not on sale yet. The app stays free.">
          <Value>hello@basednotes.app</Value>
        </Row>
      )}
    </Group>
  );
}

function SupportSection() {
  const [failed, setFailed] = useState(false);
  const open = (href: string) => { setFailed(false); void openExternal(href).catch(() => setFailed(true)); };
  return (
    <Group>
      <Row label="Sponsor Based" hint="Donations pay for the servers. Sponsorship adds no extra features.">
        <HStack gap={2}>
          <BasedButton label="Give once" variant="ghost" onClick={() => open(GIVE_ONCE_URL)} />
          <BasedButton label="Sponsor on GitHub" variant="secondary" onClick={() => open(SPONSOR_URL)} />
        </HStack>
      </Row>
      {failed ? <Note testID="sponsor-failed">Couldn’t open the browser. The page is github.com/sponsors/elija-7580</Note> : null}
    </Group>
  );
}

function UpdatesSection() {
  const [busy, setBusy] = useState(false);
  const auto = useSyncExternalStore(autoUpdatePref.subscribe, autoUpdatePref.get);
  // Feedback 17. 11.: bei den Updates steht, welche Version läuft.
  const [app, setApp] = useState<AppIdentity>();
  useEffect(() => {
    if (!isTauri()) return;
    let live = true;
    void appIdentity().then((a) => { if (live) setApp(a); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  if (!isTauri()) {
    return (
      <Group>
        {appShellPort() ? <Row label={`Based for ${appShellName()}`} hint={appShellName() === "Android" ? "This is a test version. Install a newer file to update it." : "New versions come through TestFlight or the App Store."}><Value>{BUILD.version || "Development build"}</Value></Row>
          : <Row label="Web app" hint="Reload to get the latest version." />}
      </Group>
    );
  }
  return (
    <Group>
      <Row label={app ? `${app.name} ${app.version}` : "Desktop app"}>
        <BasedButton label="Check for updates…" busy={busy} onClick={() => { setBusy(true); void checkForUpdates({ interactive: true }).finally(() => setBusy(false)); }} />
      </Row>
      <Switch label="Check automatically" description="At startup and every few hours." value={auto} onChange={(on) => autoUpdatePref.set(on)} labelPosition="start" labelSpacing="spread" width="100%" />
      <ServerUpdateRow />
    </Group>
  );
}

/** Lizenztexte der eingebauten Pakete; die Datei schreibt der Build (scripts/third-party-licenses.ts). */
function LicensesDialog({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState<string>();
  useEffect(() => {
    let live = true;
    fetch("/third-party-licenses.txt")
      // Ein Server ohne die Datei antwortet oft mit der App selbst (index.html): das ist keine Lizenzliste.
      .then(async (r) => { if (!r.ok || r.headers.get("content-type")?.includes("html")) throw new Error(); return r.text(); })
      .then((t) => { if (live) setText(t); }, () => { if (live) setText("The license list is part of the finished app and isn’t available here. It is also in the source code."); });
    return () => { live = false; };
  }, []);
  return (
    <BasedDialog open onClose={onClose} title="Open source licenses" subtitle="Based is built with these packages. Thank you." width={720} testID="licenses-dialog"
      actions={<BasedButton label="Close" variant="secondary" onClick={onClose} />}>
      <pre className="licenses-text" tabIndex={0} aria-label="License texts">{text ?? "Loading…"}</pre>
    </BasedDialog>
  );
}

function AboutSection() {
  const id = useId();
  const [licenses, setLicenses] = useState(false);
  return (
    <Group>
      <Row label={productName()} labelID={id} hint={productBlurb()} />
      <Row label="License" hint="Free software under the GNU Affero General Public License, version 3 or later"><Value>AGPL-3.0 · open source</Value></Row>
      <Row label="Privacy policy">
        <Link href="https://basednotes.app/privacy/" target="_blank">basednotes.app/privacy</Link>
      </Row>
      <Row label="Source code">
        <Link href="https://github.com/elija-7580/Based" target="_blank">github.com/elija-7580/Based</Link>
      </Row>
      <Row label="Fonts" hint="Schibsted Grotesk and Literata (SIL Open Font License 1.1)">
        <Text type="supporting" color="secondary">No requests to font servers</Text>
      </Row>
      <Row label="Icons" hint="Phosphor Icons (MIT License, © Phosphor Icons)">
        <Text type="supporting" color="secondary">phosphoricons.com</Text>
      </Row>
      <Row label="Open source packages" hint="Names and license texts of everything built into Based">
        <BasedButton label="Show licenses" onClick={() => setLicenses(true)} />
      </Row>
      {licenses ? <LicensesDialog onClose={() => setLicenses(false)} /> : null}
    </Group>
  );
}


/**
 * Home: wohin „Home“ in der Seitenleiste, neue Tabs, der Start der App und das Schließen des letzten Tabs führen.
 * Feedback 14. 11.: Seite über einen Dialog mit Suche wählen statt über eine Auswahlliste aller Seiten.
 */
function StartPageSection({ state, navigate }: SettingsSectionProps) {
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const value = useSyncExternalStore(startPage.subscribe, ai ? startPage.withAgents : startPage.get);
  const [picking, setPicking] = useState(false);
  const node = value ? state.outline?.nodes[value] : undefined;
  const trashed = value ? (state.outline?.trash ?? []).some((t) => t.id === value) : false;
  const current = value && node && !trashed ? state.titles.get(value) || "Untitled" : undefined;
  // BSD-461: ohne AI wird keine Seite „Home“ mehr angelegt, sondern eine vorhandene Seite Home.
  // Feedback 20. 11.: Wurde Home auf diesem Gerät schon vergeben (oder zurückgesetzt), rückt keine Seite mehr nach.
  const empty = homeStaysEmpty(value, { cleared: startPage.cleared(), trashedID: startPage.trashed() }, state.outline);
  const firstPage = !ai && !empty && state.outline ? fallbackHomePage(state.outline, state.titles) : undefined;
  const fallback = ai ? TODAY_NAME : firstPage ? state.titles.get(firstPage) || "Untitled" : "No page chosen";
  return (
    <Group>
      <Row label="Home" hint={ai
        ? `Opens at startup and in new tabs. ${TODAY_NAME} stays available in the sidebar.`
        : "Opens at startup and in new tabs."}>
        <HStack gap={2} vAlign="center">
          <Text type="body" color="secondary" data-testid="home-current">{current ?? fallback}</Text>
          {current ? <BasedButton label="Reset" variant="ghost" onClick={() => startPage.set(undefined)} /> : null}
          <BasedButton label="Choose page…" variant="secondary" onClick={() => setPicking(true)} />
        </HStack>
      </Row>
      {AI_OPTION && <Row label={TODAY_NAME} hint={ai ? "See your work list, calendar and main agent together." : `Enable AI features on this device to use ${TODAY_NAME}. You choose the model and permissions.`}>
        <HStack gap={2} vAlign="center">
          {ai && current ? <BasedButton label="Set as Home" onClick={() => startPage.set(undefined)} /> : null}
          <BasedButton label={ai ? `Open ${TODAY_NAME}` : `Enable AI and open ${TODAY_NAME}`} variant="secondary" onClick={() => {
            if (!ai) aiSetting.set(true);
            navigate({ name: "home" });
          }} />
        </HStack>
      </Row>}
      {picking ? (
        <PagePickerDialog state={state} title="Choose Home" onClose={() => setPicking(false)}
          onPick={(p) => { startPage.set(p.id); setPicking(false); }} />
      ) : null}
    </Group>
  );
}

const FONTS = [{ value: "default", label: "Default" }, { value: "serif", label: "Serif" }, { value: "mono", label: "Mono" }] as const;

/** BSD-168: Vorgaben für neue Seiten und Rechtschreibprüfung (pro Gerät, wie Swift). */
function WritingSection(_: SettingsSectionProps) {
  const fmt = useSyncExternalStore(newPageFormat.subscribe, newPageFormat.get);
  const spell = useSyncExternalStore(spellCheckPref.subscribe, spellCheckPref.get);
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const pen = useSyncExternalStore(penWriting.subscribe, penWriting.get);
  return (
    <VStack gap={0}>
      <Group>
        <Row label="Default font" hint="Change it per page in the ••• menu.">
          <SegmentedControl label="Font for new pages" value={fmt.font} onChange={(v) => newPageFormat.set({ ...fmt, font: v as typeof fmt.font })}>
            {FONTS.map((f) => <SegmentedControlItem key={f.value} value={f.value} label={f.label} />)}
          </SegmentedControl>
        </Row>
        <Switch label="Small text" value={fmt.smallText} onChange={(on) => newPageFormat.set({ ...fmt, smallText: on })} labelPosition="start" labelSpacing="spread" width="100%" />
        <Switch label="Full width" value={fmt.fullWidth} onChange={(on) => newPageFormat.set({ ...fmt, fullWidth: on })} labelPosition="start" labelSpacing="spread" width="100%" />
      </Group>
      <Group>
        <Switch label="Spell-check" value={spell} onChange={(on) => spellCheckPref.set(on)} labelPosition="start" labelSpacing="spread" width="100%" />
        {ai && (pen || penPossible()) ? <Switch label="Write with a pen" description="Handwriting on a page becomes text. Each time you pause, Based sends a picture of it to your model. You see which one before the first picture is sent." value={pen} onChange={penWriting.set} labelPosition="start" labelSpacing="spread" width="100%" /> : null}
      </Group>
    </VStack>
  );
}

/**
 * AI-Schalter (shell/ai.ts): Chat, Hauptagent, Aufträge, Coding, „Ask AI“, Modelle und MCP-Connections. MCP (Based als
 * Server), Skills, Memories, Suche und Meeting-Transkripte laufen immer. In Beta-Builds gibt es den Abschnitt nicht.
 */
function AiSwitchSection(_: SettingsSectionProps) {
  const on = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  return (
    <Group>
      <Switch
        label="AI features"
        description="Show Agents, chat and external MCP tools. When off, Home is a page and nothing is sent to a model. Tasks, local search and access to Based from other MCP apps stay available."
        value={on}
        onChange={aiSetting.set}
        labelPosition="start"
        labelSpacing="spread"
        width="100%"
      />
    </Group>
  );
}

/** Was ein Bereich ist, in einem Satz (Schalter je Bereich). */
const AREA_HINTS: Partial<Record<NavID, string>> = {
  notifications: "Approvals, mentions and suggestions",
  library: "Pages and databases",
  customers: "People and companies",
  team: "Agents, squads and their runs",
  projects: "Goals, their tasks and who works on them",
  mail: "Mail accounts on your Based server",
  connections: "Accounts, calendars and tools",
  foryou: "What agents found for you",
  calls: "Calls and meeting notes",
  graph: "How your pages link",
  coding: "Terminal sessions",
};

type LayoutFlag = { [K in keyof LayoutOptions]: LayoutOptions[K] extends boolean ? K : never }[keyof LayoutOptions];

/** Schalterzeile einer Wahl aus shell/layoutOptions.ts. „An/aus“ ist in den Einstellungen immer ein Schalter, nie ein Haken. */
function LayoutSwitch({ id, label, hint }: { id: LayoutFlag; label: string; hint?: string }) {
  const prefs = useLayoutOptions();
  return <Switch label={label} description={hint} value={prefs[id]} onChange={(on) => updateLayout({ [id]: on })} labelPosition="start" labelSpacing="spread" width="100%" />;
}

const SHORTCUT_SIZES = [{ id: "compact", label: "Compact" }, { id: "regular", label: "Default" }, { id: "large", label: "Large" }];

/** Aufbau der Seitenleiste: Knöpfe oben, Seiten darunter. */
function SidebarLayoutSection(_: SettingsSectionProps) {
  const prefs = useLayoutOptions();
  return (
    <Group>
      <Row label="Create and Search" hint="How large the two buttons at the top are.">
        <BasedSwitcher label="Shortcut size" value={prefs.actions} items={SHORTCUT_SIZES} onChange={(v) => updateLayout({ actions: v === "large" || v === "compact" ? v : "regular" })} />
      </Row>
      <LayoutSwitch id="create" label="Show Create" />
      <LayoutSwitch id="pageTree" label="Show all pages" hint="Off: only Favorites and Recent. All pages stay in the Library." />
      <LayoutSwitch id="railLabels" label="Show names when collapsed" />
    </Group>
  );
}

/** Was auf „Today“ steht; dieselbe Wahl wie „Customize this page“ dort. */
function TodayLayoutSection(_: SettingsSectionProps) {
  const prefs = useLayoutOptions();
  return (
    <Group>
      <Row label="Work list" hint="Decisions that need you stay visible in every view.">
        <BasedSwitcher label="Default work view" items={workViews} value={prefs.view} onChange={(v) => updateLayout({ view: v === "agents" || v === "tasks" ? v : "all" })} />
      </Row>
      <LayoutSwitch id="calendar" label="Calendar and events" />
      {prefs.calendar ? <LayoutSwitch id="lastMeeting" label="Last meeting" /> : null}
      <LayoutSwitch id="briefing" label="Daily briefing" />
      <LayoutSwitch id="progress" label="Work progress" />
      <LayoutSwitch id="projects" label="Projects" />
      <LayoutSwitch id="recent" label="Recent pages" />
    </Group>
  );
}

/**
 * Schalter je Bereich (Elijá 14.12.2026: „Schalter je Bereich, damit der KI-Schalter nicht mehr Tasks ausblendet“). Ein
 * Schalter zeigt oder versteckt den Bereich in der Seitenleiste; dieselbe Wahl wie „Show in sidebar“ im Kontextmenü der
 * Leiste (shell/sidebarNav.ts), pro Gerät. Settings bleibt immer da, sonst käme man nicht mehr zurück.
 */
function AreasSection({ appearance }: SettingsSectionProps) {
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  // Als Text vergleichen: `get` liest jedes Mal ein neues Objekt (sonst rendert React ohne Ende).
  const raw = useSyncExternalStore(sidebarNavPrefs.subscribe, () => JSON.stringify(sidebarNavPrefs.get() ?? null));
  const prefs = cleanNavPrefs(JSON.parse(raw));
  const opts = { advanced: appearance.agentDetails, ai };
  const shortcuts = useLayoutOptions();
  const layout = shownLayout(prefs, { ...opts, pageTree: shortcuts.pageTree });
  const shown = new Set<NavID>([...layout.top, ...layout.footer]);
  const custom = shortcuts.railLabels || !shortcuts.create || shortcuts.actions !== "regular" || prefs.pinned.length || prefs.hidden.length || prefs.lowered?.length || prefs.order?.length || prefs.footerOrder?.length;
  return (
    <Group>
      <Row label="Daily sidebar" hint="Move Agents to the bottom and unpin secondary areas. Hidden areas stay hidden.">
        <BasedButton label="Use daily sidebar" onClick={() => {
          const next = dailyNavigation(prefs);
          sidebarNavPrefs.set(next);
          offerUndo("Daily sidebar applied", async () => sidebarNavPrefs.set(prefs), {
            valid: () => JSON.stringify(sidebarNavPrefs.get()) === JSON.stringify(next),
          });
        }} />
      </Row>
      {NAV.filter((n) => n.id !== "settings" && !(n.id === "library" && layout.libraryFixed) && navAvailable(n.id, opts)).map((n) => (
        <Switch key={n.id} label={n.name} description={AREA_HINTS[n.id]} value={shown.has(n.id)} data-testid={`area-switch-${n.id}`}
          onChange={(on) => sidebarNavPrefs.set(on ? showNav(prefs, n.id) : hideNav(prefs, n.id))}
          labelPosition="start" labelSpacing="spread" width="100%" />
      ))}
      {custom ? <Row label="Reset" hint="Back to the areas and sizes Based starts with.">
        <BasedButton label="Reset sidebar" onClick={resetSidebar} />
      </Row> : null}
    </Group>
  );
}

const areaNames = (ai: boolean) => NAV.filter((n) => n.id !== "settings" && navAvailable(n.id, { advanced: true, ai })).map((n) => n.name);

let registered = false;

/** Meldet die eingebauten Abschnitte einmal an (aus Settings.tsx). */
export function registerBuiltinSettings() {
  if (registered) return;
  registered = true;
  // `keywords`: wonach man im Suchfeld der Einstellungen sucht (Namen der Zeilen und übliche Wörter dafür). Nur nennen,
  // was der Abschnitt in diesem Kanal zeigt – Marker und Calm mode gibt es auf beta nicht.
  const marks = featureVisible("agentMarks");
  registerSettingsSection({ id: "overview", page: "overview", title: "Overview", order: 10, component: OverviewPage });
  registerSettingsSection({ id: "appearance", page: "appearance", title: "Appearance", order: 10, component: AppearanceSection,
    keywords: ["Theme", ["Dark mode", "Theme"], ["Light mode", "Theme"], "Font", ["Typeface", "Font"], "Style", "Density", "Compact", ...(marks ? [["Marker color", "Marker"] as const, "Calm mode"] : [])] });
  // Nur am Telefon: was dort früher unter „More“ in der Leiste stand.
  if (window.matchMedia?.(PHONE_LAYOUT_QUERY).matches) registerSettingsSection({ id: "phone", page: "appearance", title: "Phone", order: 20, component: PhoneSection,
    keywords: ["Gestures", "Swipe", "Bar", "Pinned tab", "Shortcut"] });
  // Auf beta (ohne AI-Schalter) bleibt die Seite unverändert: dort gibt es diesen Abschnitt nicht.
  registerSettingsSection({ id: "sidebar-layout", page: "sidebar", title: "Layout", order: 20, component: SidebarLayoutSection,
    keywords: ["Create and Search", "Show Create", "Show all pages", ["Private", "Show all pages"], "Show names when collapsed", ["Collapsed sidebar", "Show names when collapsed"]] });
  registerSettingsSection({ id: "areas", page: "sidebar", title: "Areas", order: 30, component: AreasSection,
    // Nur Bereiche, die es in diesem Kanal gibt (auf beta findet die Suche keine Agenten oder People).
    keywords: ["Sidebar", "Show in sidebar", "Hide", ...areaNames(false)],
    aiKeywords: AI_OPTION ? areaNames(true).filter((n) => !areaNames(false).includes(n)) : [] });
  if (AI_OPTION) registerSettingsSection({ id: "overview-layout", page: "editor", ai: true, title: TODAY_NAME, order: 15,
    component: TodayLayoutSection, keywords: ["Briefing", ["Calendar", "Calendar and events"], "Work progress", "Home", "Overview"] });
  registerSettingsSection({ id: "start-page", page: "editor", title: "Home", order: 10, component: StartPageSection, keywords: [["Home page", "Opens at startup"], ["Start page", "Opens at startup"]] });
  registerSettingsSection({ id: "writing", page: "editor", title: "New pages", order: 20, component: WritingSection,
    keywords: ["Default font", "Serif", "Mono", "Small text", "Full width", "Spell-check", ["Spelling", "Spell-check"]],
    aiKeywords: AI_OPTION && penPossible() ? ["Write with a pen", ["Handwriting", "Write with a pen"], ["Pencil", "Write with a pen"]] : [] });
  if (featureVisible("meetings")) registerSettingsSection({ id: "meetings", page: "meetings", title: "Meeting notes", order: 10, component: MeetingsSection,
    keywords: ["Transcribe recordings", "Transcription", ["Whisper model", "Transcription"], ["Recording", "Transcribe recordings"], "Battery"] });
  if (isTauri()) registerSettingsSection({ id: "mac-access", page: "mac-access", title: "On this Mac", order: 10, component: MacAccessSection,
    keywords: ["Permissions", "Privacy", "Access", "Microphone", "Speech recognition", ["Dictation", "Speech recognition"], "System audio", "Accessibility", "System Settings"] });
  registerSettingsSection({ id: "language", page: "language", title: "Week", order: 30, component: LanguageSection, provides: ["Start week on Monday"], keywords: ["Start week on", ["Monday", "Start week on"], ["Sunday", "Start week on"], ["Calendar", "Start week on"]] });
  registerSettingsSection({ id: "workspace", page: "workspace", title: "Workspace", order: 10, component: WorkspaceSection, provides: ["Workspace icon"],
    keywords: ["Workspace name", ["Rename workspace", "Workspace name"], ["Workspace icon", "Name and icon"], ["Export all content", "Contents"], "Trash", "Empty trash"] });
  registerSettingsSection({ id: "import-export", page: "import", title: "Import & export", order: 10, component: ImportSection, keywords: [["Import from Notion", "Import"], ["Markdown", "Import"], "Export", ["ZIP", "Import"]] });
  registerSettingsSection({ id: "sync-advanced", page: "sync-advanced", title: "Advanced", order: 10, component: SyncAdvancedSection,
    keywords: ["Database columns", ["Convert", "Database columns"], ...(featureVisible("realtimeText") ? ["Real-time text"] : []), ...(featureVisible("fastStart") ? ["Fast start"] : [])] });
  registerSettingsSection({ id: "activity-log", page: "activity", title: "Activity log", order: 10, component: ActivityLogSection,
    keywords: [["Audit log", "What happened on this server"], ["Audit", "What happened on this server"], ["History of sign-ins", "What happened on this server"], ["Export CSV", "What happened on this server"], ["Export JSON", "What happened on this server"], "Security", ["Retention", "Keep entries"], "Keep entries"] });
  registerSettingsSection({ id: "sync-server", page: "sync", title: "Based server", order: 10, component: SyncSection,
    keywords: ["Add a device", "Pair a device", "Connect a device", "QR code", ["Login", "Based account"], "Sign in with email", ["Password", "Based account"], "Pairing link", ["Server address", "Server URL"], ["Token", "Server URL"], ["Sync status", "Status"], ["Storage", "Browser storage"], ["Backup status", "Backups"], ["Last backup", "Backups"]] });
  registerSettingsSection({ id: "plan", page: "billing", title: "Plan", order: 20, component: BillingSection, keywords: ["Current plan", ["Price", "Current plan"], ["Pricing", "Current plan"], "Free", ...(isPhoneApp() ? [] : ["For companies", ["Paid support", "For companies"] as const, ["Commercial license", "For companies"] as const])] });
  if (!isPhoneApp()) registerSettingsSection({ id: "support", page: "billing", title: "Support Based", order: 30, component: SupportSection,
    keywords: ["Sponsor Based", ["Donate", "Sponsor Based"], ["Donation", "Sponsor Based"], "Give once", ["GitHub Sponsors", "Sponsor on GitHub"], "Support"] });
  registerSettingsSection({ id: "device", page: "account", title: "This device", order: 10, component: DeviceSection, keywords: ["Device ID", "Storage"] });
  registerSettingsSection({ id: "updates", page: "updates", title: "Updates", order: 10, component: UpdatesSection, provides: ["Automatic update checks on or off"], keywords: ["Check for updates", "Check automatically", "Version"] });
  // BSD-319: Diagnostics in Gruppen (diagnostics.tsx)
  registerSettingsSection({ id: "diagnostics-status", page: "diagnostics", title: "Overview", order: 10, component: OverviewSection, keywords: ["Version", "Sync", "Storage", "Clock", ["Problems", "Copy report"], ["Errors", "Copy report"], ["Warnings", "Copy report"], ["Freezes", "Copy report"], "Copy report"] });
  // Feedback 20. 11.: Hangs, Log, Absturz- und Fehlerberichte in einem Abschnitt mit Umschalter
  registerSettingsSection({ id: "diagnostics-details", page: "diagnostics", title: "Details", order: 20, component: DetailsSection, provides: ["Hang reports", "Logs", "Layout audit"], keywords: ["Hangs", ["Freeze", "Hangs"], ["Slow", "Hangs"], "Log", ["Events on this device", "Log"], "Crash reports", ["Offer a report after a crash", "Crash reports"], ["Send report", "Reports"], ["Report a problem", "Reports"], ["Bug report", "Reports"], ["Feedback", "Reports"]] });
  registerSettingsSection({ id: "diagnostics-dev", page: "diagnostics", title: "For developers", order: 50, component: DeveloperSection, keywords: ["Developer view", "Editor recording", "Design kit"] });
  if (AI_OPTION) registerSettingsSection({ id: "ai-switch", page: "agents", title: "AI", order: 5, component: AiSwitchSection, keywords: ["AI features", ["Turn AI off", "AI features"]] });
  // BSD-159: Anbieter, Schlüssel, Modelle und Freigaben aus dem Chat-Bereich.
  registerSettingsSection({ id: "notify-about", page: "notifications", title: "Notify me about", order: 10, ai: true, component: NotifyAboutSection, keywords: ["Approvals", "Agents", "Routines", "Due tasks", "Calendar", "Comments", "Mute", "Inbox"] });
  registerSettingsSection({ id: "notify-device", page: "notifications", title: "On this device", order: 20, ai: true, component: NotifyDeviceSection, keywords: ["Desktop notifications", ["Alerts", "Desktop notifications"], ["Banner", "Desktop notifications"], "Mail", ["Badge", "unread number on the app icon"], ["Permission", "Desktop notifications"]] });
  registerSettingsSection({ id: "notify-more", page: "notifications", title: "Related", order: 30, ai: true, component: NotifyMoreSection });
  registerSettingsSection({ id: "capture-triage", page: "agent-work", title: "Inbox captures", order: 40, ai: true, component: TriageSettings, keywords: ["OCR", "Inbox", "Watch", "Photo", "Screenshots", "Intake"] });
  registerSettingsSection({ id: "background-work", page: "agent-work", title: "Background work", order: 30, ai: true, component: (p: SettingsSectionProps) => <Group><BackgroundWork {...p} /></Group>, keywords: [["Orchestration", "Work on this device"], ["GitHub", "GitHub issues"], ["Server", "Work on this device"], ["Webhooks", "GitHub issues"], ["Issues", "GitHub issues"], ["Sync", "Work on this device"], "Projects"] });
  registerSettingsSection({ id: "ai-providers", page: "agents", title: nativeScreens() ? "Chat" : "Models and keys", order: 10, ai: true, component: () => <AiSettingsSection />, provides: ["API keys for AI providers", "Permissions"], keywords: [["API keys", "API keys and other providers"], ["Models", "Connect a model"], ["Providers", "API keys and other providers"], ["Permissions", "What Based may do alone"]] });
  registerSettingsSection({ id: "about", page: "about", title: "Licenses, privacy and source", order: 40, component: AboutSection, keywords: ["Privacy policy", ["Data protection", "Privacy policy"], "License", ["Third-party licenses", "Open source packages"], "Source code", "Fonts", "Icons", ["Open source", "Open source packages"]] });
}
