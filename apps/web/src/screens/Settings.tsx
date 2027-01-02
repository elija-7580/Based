// Settings are driven by the section registry. Compact widths show one level at a time.
import { composing } from "../shell/composing.js";
import { deviceIcon } from "./settings/device.js";
import { guarded } from "../shell/ViewBoundary.js";
import { Layout, LayoutContent, LayoutPanel, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { Heading, Text } from "@astryxdesign/core/Text";
import { BasedButton, BasedField } from "@based/ui/astryx";
import { openOverlay } from "@based/ui/native";
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { sidePart } from "../shell/part.js";
import type { Appearance } from "../appearance.js";
import { Icon, type IconName } from "../icons.js";
import type { Route } from "../shell/router.js";
import { aiSetting } from "../shell/ai.js";
import { settingsPageVisible } from "../shell/beta.js";
import { takeSettingsSection, type SettingsTarget } from "../shell/quickCommands.js";
import { loadConnections } from "../connections/late.js";
import { connectIntent } from "../connections/intent.js";
import { connectionSources } from "../connections/sources.js";
import { reveal } from "./settings/reveal.js";
import { devViewPref, syncConfig } from "../shell/storage.js";
import { listedSettingsPages, resolveSettingsPage, searchSettings, settingsDeeper, settingsHome, settingsHost, settingsNavigation, settingsParent, settingsParts, SETTINGS_PAGES, visibleSettingsPages, type SettingsHit } from "../shell/settings.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { isGuest } from "../shell/guest.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { NARROW_WINDOW } from "../components/Sidebar.js";
import { syncLabel } from "../shell/syncText.js";
const AstryxKit = sidePart("Design kit", () => import("./settings/AstryxKit.js").then((m) => m.AstryxKit));
const UxUpgradeDemo = sidePart("UX demo", () => import("./settings/uxDemo/UxUpgradeDemo.js").then((m) => m.UxUpgradeDemo));
import { LinkRows, SYNC_PROBLEM } from "./settings/parts.js";
import { settingsRegistry } from "./settings/registry.js";
import { registerBuiltinSettings } from "./settings/sections.js";
import "../brain/BrainSettings.js";
import "../connections/settingsSection.js";
import "../secrets/settingsSection.js";
import "../desktop/LocalServerSection.js";
import "../desktop/AIAppsSection.js";
import "../desktop/AIRequestsSection.js";
// BSD-595: bis 19.11.2026 in App.tsx (zog den Hauptagenten in den Start-Chunk)
import "../tasks/settingsSection.js";
import "./settings/settings.css";
import { PAGE_TONES } from "../home/pageTone.js";

registerBuiltinSettings();

export interface SettingsProps {
  /** Gewählte Seite (ID aus SETTINGS_PAGES); fehlt sie, gilt die Übersicht. */
  page?: string | undefined;
  value: Appearance;
  onChange: (a: Appearance) => void;
  client: StoreClient;
  state: ShellState;
  onNavigate: (r: Route) => void;
  /** Einstellungen verlassen: dorthin, wo man vorher war („Back“ über der Liste, Escape, ⌘,). */
  onClose: () => void;
}

const navIcons: Record<string, IconName> = {
  overview: "home", workspace: "buildings", sync: "sync", connections: "link", people: "person", teamspaces: "teamspace", security: "lock",
  agents: "model", "agent-work": "agent", "agent-skills": "tutor", "ai-apps": "terminal",
  appearance: "palette", sidebar: "sidebar", editor: "page", "mac-access": "lock", meetings: "mic", notifications: "bell", about: "bulb",
  activity: "history", account: deviceIcon(), "sync-advanced": "settings", "agent-privacy": "perm", diagnostics: "auto",
};

const narrowQuery = () => globalThis.matchMedia?.(NARROW_WINDOW);
const isNarrow = () => narrowQuery()?.matches ?? false;
const subscribeNarrow = (f: () => void) => { const m = narrowQuery(); m?.addEventListener("change", f); return () => m?.removeEventListener("change", f); };

export const Settings = guarded("Settings", SettingsContent);
function SettingsContent({ page: pageID, value, onChange, client, state, onNavigate, onClose }: SettingsProps) {
  useSyncExternalStore(settingsRegistry.subscribe, settingsRegistry.getVersion);
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const server = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const view = { ai, server: !!server && !isGuest() };
  const pages = listedSettingsPages(visibleSettingsPages(SETTINGS_PAGES, view).filter((p) => settingsPageVisible(p.id)), settingsRegistry, view);
  const groups = settingsNavigation(pages);
  const kit = pageID === "kit";
  const uxDemo = pageID === "ux-demo";
  const entered = useRef(pageID);
  // `asked` ist die Seite der Adresse, `page` die, auf der ihre Abschnitte stehen (#prefs-import → General).
  const asked = resolveSettingsPage(pageID, pages);
  const page = settingsHost(asked, pages);
  const sections = settingsParts(page, pages).flatMap((p) => settingsRegistry.sectionsFor(p.id, view))
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  const selected = settingsHome(page, pages).id;
  const parent = settingsParent(page, pages);
  const deeper = settingsDeeper(page, pages);
  const [developer, setDeveloper] = useState(() => devViewPref.get());
  const props = { client, state, appearance: value, setAppearance: onChange, navigate: onNavigate };
  // Schmales Fenster (Handy): Liste und Seite passen nicht nebeneinander – erst die Liste, nach der Wahl die Seite
  // mit einem Weg zurück. Ohne gewählte Seite steht die Liste da.
  const narrow = useSyncExternalStore(subscribeNarrow, isNarrow, () => false);
  const narrowMode = !narrow ? "" : pageID === undefined ? " narrow-nav" : " narrow-page";
  // Suche: ersetzt die Seitenliste durch Treffer (Seiten, Abschnitte, einzelne Einstellungen). ↓/↑ wandern, Enter
  // öffnet, Escape leert. ⌘K sucht dieselben Einstellungen (shell/quickCommands.ts).
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const hits = searchSettings(query, pages, settingsRegistry, view);
  const cur = Math.min(active, Math.max(0, hits.length - 1));
  const target = useRef<SettingsTarget | undefined>(undefined);
  const revealed = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => revealed.current?.(), []);
  // Adresse einer Seite, die auf einer anderen erscheint: dort zu ihrem ersten Abschnitt.
  const arrival = asked.id !== page.id ? settingsRegistry.sectionsFor(asked.id, view)[0]?.id : undefined;
  const arrived = useRef<string | undefined>(undefined);
  const open = (hit: SettingsHit) => {
    const pairing = hit.page === "sync" && (hit.label === "Add a device" || hit.label === "Pair a device");
    target.current = pairing ? { section: "pair" } : hit.section ? { section: hit.section, ...(hit.item ? { item: hit.item } : hit.row ? { row: hit.row } : {}) } : undefined;
    searched.current = true;
    if (hit.section === "diagnostics-dev") setDeveloper(true);
    setQuery("");
    setActive(0);
    onNavigate({ name: "settings", page: pairing ? "pair" : hit.page });
  };
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    // Beim Schreiben mit einer Eingabehilfe gehören Pfeile, Enter und Escape ihr.
    if (composing(e)) return;
    // A search result can focus an action immediately. Enter must never activate
    // that action as a side effect (for example, issuing a pairing invitation).
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      const hit = hits[cur];
      if (!e.repeat && hit) open(hit);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!hits.length) return;
      e.preventDefault();
      setActive((cur + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length);
    } else if (e.key === "Escape") {
      // mit Suchtext: leeren; im leeren Feld: Einstellungen verlassen
      e.preventDefault();
      e.stopPropagation();
      if (query) setQuery("");
      else onClose();
    }
  };
  // Escape verlässt die Einstellungen (wie ein Fenster) – nicht aus einem Eingabefeld heraus und nicht, solange ein
  // Menü oder Dialog offen ist (die schließt Escape zuerst).
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as Element | null)?.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return;
      if (openOverlay(document, "[role=menu], [role=dialog], [role=listbox]")) return;
      e.preventDefault();
      close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const searching = query.trim() !== "";
  // Die Suche findet auch einzelne Verbindungen. Ihre Quellen kommen nach und ändern sich; die Liste zeichnet dann neu.
  useSyncExternalStore(connectionSources.subscribe, connectionSources.getVersion);
  // Kam ihr Code offline nicht an, holt ihn die Rückkehr des Netzes nach (#1013).
  useEffect(() => {
    if (!settingsPageVisible("connections")) return;
    const load = () => void loadConnections(client);
    load();
    window.addEventListener("online", load);
    return () => window.removeEventListener("online", load);
  }, [client, searching]);
  const resultList = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const previous = useRef(pageID);
  const pairShortcut = useRef(pageID === "pair");
  /** Zum Abschnitt führte ein Treffer der Suche, nicht die Adresse. */
  const searched = useRef(false);
  useEffect(() => {
    if (searching) resultList.current?.querySelectorAll("li")[cur]?.scrollIntoView({ block: "nearest" });
  }, [searching, cur, query]);
  useEffect(() => {
    if (previous.current === pageID) return;
    previous.current = pageID;
    pairShortcut.current = pageID === "pair";
    if (pageID !== "diagnostics") setDeveloper(devViewPref.get());
    if (!target.current && narrow && pageID) header.current?.focus({ preventScroll: true });
  }, [narrow, pageID]);

  // Nach dem Öffnen eines Treffers zum Abschnitt rollen und ihn fokussieren (Screenreader lesen die Überschrift).
  useEffect(() => {
    const jump = arrived.current !== asked.id ? arrival : undefined;
    arrived.current = asked.id;
    const to = target.current ??= takeSettingsSection() ?? (jump ? { section: jump } : undefined);
    const id = to?.section;
    if (id === "diagnostics-dev") setDeveloper(true);
    if ((pairShortcut.current || id === "pair") && page.id === "sync") {
      pairShortcut.current = false;
      target.current = undefined;
      const root = header.current?.closest(".settings-page");
      if (!root) return;
      const find = (selector: string) => root.querySelector<HTMLElement>(selector);
      const destination = find('[data-testid="pair-device-start"] button')
        ?? find('[data-testid="tailnet-switch"]')
        ?? find('[data-testid="settings-section-sync-server"]');
      destination?.focus({ preventScroll: true });
      destination?.scrollIntoView({ block: "center" });
      return;
    }
    if (!to || !id) return;
    const el = document.querySelector<HTMLElement>(`[data-testid="settings-section-${CSS.escape(id)}"]`);
    if (!el) return;
    target.current = undefined;
    // Wer „Import“ sucht, will importieren: der Knopf hat den Fokus, Enter öffnet den Dialog. Eine Adresse zeigt wie
    // überall auf den Abschnitt, Tab geht von dort zum selben Knopf.
    const focus = id === "import-export" && searched.current ? el.querySelector<HTMLElement>("button") : null;
    if (to.item && page.id === "connections") connectIntent.show(to.item);
    revealed.current?.();
    revealed.current = reveal(el, to, focus);
    searched.current = false;
  });
  const results = hits.length ? (
    <List density="compact" data-testid="settings-results" header={<Text type="supporting" weight="semibold" color="secondary" className="settings-nav-head">Results</Text>}>
      {hits.map((h, i) => (
        <ListItem
          key={h.page + "/" + (h.section ?? "") + "/" + (h.item ?? h.label)}
          label={<Text type="body" weight={i === cur ? "semibold" : "medium"}>{h.label}</Text>}
          description={h.where}
          isSelected={i === cur}
          onClick={() => open(h)}
        />
      ))}
    </List>
  ) : (
    <Text type="supporting" color="secondary" display="block" className="settings-no-results" data-testid="settings-no-results">No settings match “{query.trim()}”.</Text>
  );

  // Am Telefon steht an der Zeile nur, was vom Normalen abweicht.
  const phoneHints: Record<string, string> = narrow && !isGuest() && SYNC_PROBLEM.has(state.status.state) ? { sync: syncLabel(state.status) } : {};
  // Wer von einem anderen Schirm hierher geführt wurde („Set up a model“ im Chat), kommt in der iPhone-App dorthin zurück.
  const direct = nativeScreens() && !!pageID && pageID === entered.current && page.id === asked.id;
  const backTo = parent && !direct ? { label: parent.title, page: parent.id } : { label: "Settings", page: undefined };
  const nav = (
    <VStack gap={3}>
      <span className="settings-leave"><BasedButton label="Back" variant="ghost" icon={<Icon name="back" size={16} />} onClick={onClose} /><strong className="t-section">Settings</strong></span>
      <span className="settings-search" data-testid="settings-search">
        <BasedField label="Search settings" labelHidden type="search" placeholder="Search settings" value={query}
          onChange={(v) => { setQuery(v); setActive(0); }} onKeyDown={onSearchKey} />
      </span>
      {searching ? <div ref={resultList}>{results}</div> : groups.map((g, group) => (
        <List key={g.id} density={narrow ? "balanced" : "compact"} {...(g.title ? { header: <Text type="supporting" weight="semibold" color="secondary" className="settings-nav-head">{g.title}</Text> } : {})}>
          {g.pages.map((p) => (
            <ListItem
              key={p.id}
              data-testid={"settings-link-" + p.id}
              startContent={<span className="settings-nav-icon" data-native-tone={PAGE_TONES[group % PAGE_TONES.length]} aria-hidden><Icon name={navIcons[p.id] ?? "settings"} size={16} /></span>}
              label={<Text type="body" weight={!kit && !uxDemo && p.id === selected ? "semibold" : "medium"}>{p.title}</Text>}
              description={phoneHints[p.id]}
              isSelected={!kit && !uxDemo && p.id === selected}
              onClick={() => onNavigate({ name: "settings", page: p.id })}
              {...(narrow ? { endContent: <span className="settings-nav-icon" aria-hidden><Icon name="right" size={16} /></span> } : {})}
            />
          ))}
        </List>
      ))}
    </VStack>
  );

  return (
    <>
    <Layout
      height="fill"
      className={"settings-screen" + narrowMode}
      start={<LayoutPanel label="Settings pages" role="navigation" width={248} padding={3} className="settings-nav">{nav}</LayoutPanel>}
      content={
        <LayoutContent padding={narrow ? 4 : 8} label={kit ? "Design kit" : uxDemo ? "UX upgrade demo" : page.title}>
          {kit ? <AstryxKit /> : uxDemo ? <UxUpgradeDemo appearance={value} onChangeAppearance={onChange} /> : (
            <VStack key={page.id} gap={6} className="settings-page" data-testid="settings-page" data-page={page.id}>
              {narrow || parent ? <span className="settings-back"><BasedButton label={direct ? "Back" : backTo.label} variant="ghost" icon={<Icon name="back" size={16} />}
                onClick={() => direct ? onClose() : onNavigate({ name: "settings", ...(backTo.page ? { page: backTo.page } : {}) })} /></span> : null}
              <div ref={header} className="settings-title" tabIndex={-1}>
                <Heading level={1}>{page.title}</Heading>
              </div>
              {sections.map((s) => (
                <VStack key={s.id} gap={2} data-testid={`settings-section-${s.id}`} tabIndex={-1} className="settings-section">
                  {/* Steht nur ein Abschnitt da, oder heißt er wie die Seite, genügt ihr Titel. */}
                  {(s.title === page.title || sections.length === 1) && !s.description ? null : (
                    <VStack gap={0}>
                      <Heading level={2}>{s.title}</Heading>
                      {s.description ? <Text type="supporting" color="secondary" display="block">{s.description}</Text> : null}
                    </VStack>
                  )}
                  {s.id === "diagnostics-dev" ? <>
                    <span><BasedButton label={developer ? "Hide developer tools" : "Show developer tools"} variant="ghost"
                      icon={<Icon name={developer ? "up" : "down"} size={16} />} onClick={() => setDeveloper(!developer)} /></span>
                    {developer ? <s.component {...props} /> : null}
                  </> : <s.component {...props} />}
                </VStack>
              ))}
              {deeper.length ? <LinkRows label={`More in ${page.title}`} links={deeper.map((p) => ({
                id: p.id, label: p.title, icon: navIcons[p.id] ?? "settings", onOpen: () => onNavigate({ name: "settings", page: p.id }),
              }))} /> : null}
            </VStack>
          )}
        </LayoutContent>
      }
    />
    </>
  );
}
