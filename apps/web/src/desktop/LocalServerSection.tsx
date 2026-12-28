// BSD-138: Einstellungen → Sync & server (nur in der Desktop-App), beides Opt-in:
// - „Local server“: kleiner based-server auf diesem Rechner (127.0.0.1), damit `based` und Coding-Agenten ohne
//   eigenen Server laufen; optional synchronisiert diese App mit ihm.
// - „Command line tool“: legt den Befehl `based` an (Starter, Standard ~/.local/bin/based) bzw. entfernt ihn.
// Beides braucht Node.js ≥ 22 auf dem Rechner; die App lädt nichts herunter.
//
// Feedback 20. 11. (Entscheidung Elija: „geführt + Details“): Die Technik stand ungefiltert da (Node-Pfad, Adresse,
// Installationsort). Jetzt: der Server mit zwei Sätzen, was er tut; darunter drei Karten mit je einer Bedienung –
// Terminal-Befehl, AI-Apps (auf beta kein „Agent“), vom Handy erreichbar (TailnetGroup). Adresse, Node, Pfad und Sync stehen unter
// „Details“. Was man tun muss (Node fehlt, Fehler), bleibt immer sichtbar.
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { BasedButton } from "@based/ui/astryx";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { TailnetGroup } from "./TailnetGroup.js";
import { BackupsGroup } from "./BackupsGroup.js";
import { CloudFoldersGroup } from "./CloudFoldersGroup.js";
import { ICloudGroup } from "./ICloudGroup.js";
import { Group, Row, Value } from "../screens/settings/parts.js";
import { registerSettingsSection, type SettingsSectionProps } from "../screens/settings/registry.js";
import { connectSync } from "../shell/serverChange.js";
import { syncConfig } from "../shell/storage.js";
import { appShellPort } from "../desktop.js";
import { localServer, PLACES } from "./localServer.js";

const STATUS: Record<string, string> = { off: "Off", starting: "Starting…", running: "Running", stopping: "Stopping…", failed: "Stopped with an error", unavailable: "Only in the desktop app" };

/** Die Einstellungen dieses Macs ließen sich nicht ablegen (Speicher voll oder gesperrt). */
function Unsaved() {
  return <Text type="supporting" color="secondary" role="alert" data-testid="local-server-unsaved">Based couldn't save your last change. It applies until you quit Based; after that the previous setting is back. Free up storage and change it again.</Text>;
}

/** „Details“ auf- und zuklappen – derselbe Knopf wie „Steps“ bei den Hängern. */
export function DetailsToggle({ open, onToggle, what }: { open: boolean; onToggle: () => void; what: string }) {
  return <BasedButton label={open ? "Hide details" : "Details"} variant="ghost" ariaLabel={open ? `Hide details for ${what}` : `Show details for ${what}`} onClick={onToggle} />;
}

/** Eine Karte: Name und ein Satz links, die eine Bedienung rechts; Technik nur aufgeklappt. */
function ToolCard({ title, description, control, details, testID }: { title: string; description: ReactNode; control?: ReactNode; details?: ReactNode; testID: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Group>
      <div data-testid={testID}>
        <VStack gap={3}>
          <Row label={title} hint={description}>
            <HStack gap={2} vAlign="center">
              {details ? <DetailsToggle open={open} onToggle={() => setOpen((o) => !o)} what={title} /> : null}
              {control}
            </HStack>
          </Row>
          {open && details ? <VStack gap={3} data-testid={`${testID}-details`}>{details}</VStack> : null}
        </VStack>
      </div>
    </Group>
  );
}

function LocalServerSection({ client, navigate }: SettingsSectionProps) {
  const current = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const ls = localServer();
  const s = useSyncExternalStore(ls.subscribe, ls.getState);
  const [message, setMessage] = useState<string>();
  const [details, setDetails] = useState(false);
  if (s.status === "unavailable") {
    return (
      <Group>
        <Row label="Local server and command line" hint="In the Based desktop app you can turn on a local server and install the `based` command — no server of your own needed." />
        <Value testID="local-server-status">{STATUS.unavailable}</Value>
      </Group>
    );
  }

  const syncsHere = !!current && current.url === s.url;
  const running = s.status === "running";
  const useForSync = async () => {
    try {
      const cfg = await ls.syncConfig();
      if (!cfg) return setMessage("The local server is unavailable.");
      setMessage(await connectSync(client, cfg) ? "Local server selected." : undefined);
    } catch { setMessage("Could not save the local server settings."); }
  };
  // Node fehlt oder ist zu alt: das muss man sehen (sonst startet nichts). Gefundene Node nur unter „Details“.
  const nodeProblem = s.node && !s.node.ok;
  return (
    <VStack gap={0}>
      <Group>
        <Switch
          label="Local server"
          description="Lets your phone, AI apps and the terminal command use this workspace while Based is open. Only this computer can reach it unless you turn on phone access."
          value={s.enabled} onChange={(on) => void ls.setEnabled(on)} labelPosition="start" labelSpacing="spread" width="100%"
        />
        <Row label="Local server status" hint={s.error}>
          <HStack gap={2} vAlign="center">
            <Value testID="local-server-status">{STATUS[s.status] ?? s.status}</Value>
            {s.status === "failed" && <BasedButton label="Retry" onClick={() => void ls.setEnabled(true)} />}
            <DetailsToggle open={details} onToggle={() => setDetails((d) => !d)} what="the local server" />
          </HStack>
        </Row>
        {nodeProblem ? <Text type="supporting" color="secondary" role="status" data-testid="node-status">{s.node!.message}</Text> : null}
        {s.unsaved ? <Unsaved /> : null}
        {running && !current ? (
          <Row label="Sync this app with it" hint="Use this workspace for your phone, local agents and the terminal command. Review existing data before merging.">
            <BasedButton label="Use for sync" onClick={() => void useForSync()} />
          </Row>
        ) : null}
        {syncsHere ? <Text type="supporting" color="secondary">This app syncs with the local server.</Text> : null}
        {details ? (
          <VStack gap={3} data-testid="local-server-details">
            <Row label="Address" hint="Reachable from this computer only (127.0.0.1)."><Value mono>{s.url ?? "—"}</Value></Row>
            <Row label="Node.js" hint={s.node?.bundled ? "Comes with Based." : "Uses the Node.js installed on this computer."}>
              <Value {...(nodeProblem ? {} : { testID: "node-status" })}>{s.node?.message ?? "Checking…"}</Value>
            </Row>
          </VStack>
        ) : null}
        {message ? <Text type="supporting" color="secondary" role="status">{message}</Text> : null}
      </Group>

      <TailnetGroup syncing={syncsHere} />
      <ToolCard
        testID="tool-agents"
        title="AI apps (Based MCP)"
        description={running
          ? "Claude Code, Codex, Cursor and other AI apps can read and edit your pages. Set each app up once."
          : "Claude Code, Codex, Cursor and other AI apps can read and edit your pages. Turn on the local server first."}
        control={<BasedButton label="Set up…" variant="secondary" disabled={!running} onClick={() => navigate({ name: "settings", page: "ai-apps" })} />}
        details={<Text type="supporting" color="secondary">{`Apps start \`${PLACES.cliName} mcp\` (MCP), which talks to the local server. No token ends up in their settings.`}</Text>}
      />

      <BackupsGroup />
    </VStack>
  );
}

// Am iPhone gibt es keinen lokalen Server; „Only in the desktop app“ half dort niemandem.
if (!appShellPort()) registerSettingsSection({ id: "local-server", page: "sync", title: "This computer", order: 20, component: LocalServerSection, keywords: ["Local server", "AI apps", ["MCP", "AI apps"], "Backups", "Backup folder", "iCloud Drive", "Google Drive", "kDrive", "Tailscale", "Pair a device", "Reachable from your phone"] });

/**
 * Elijá, 24.12.2026 („Sync und Connect … so unfassbar viel Zeug in den Einstellungen“): „This computer“ zeigt vorn nur
 * noch, was man täglich braucht (Server an/aus, Handy, AI-Apps, Sicherungen). Terminal-Befehl, verbundene Ordner und
 * iCloud stehen eine Ebene tiefer auf „Advanced“.
 */
function ComputerToolsSection({ client }: SettingsSectionProps) {
  const ls = localServer();
  const s = useSyncExternalStore(ls.subscribe, ls.getState);
  const [target, setTarget] = useState("");
  useEffect(() => { void ls.cliStatus(); }, [ls]);
  useEffect(() => { if (s.cli.target && target === "") setTarget(s.cli.target); }, [s.cli.target, target]);
  if (s.status === "unavailable") {
    return <Group><Row label="Terminal command and connected folders" hint="Available in the Based desktop app." /></Group>;
  }
  const chosen = target.trim() === "" || target === s.cli.target ? undefined : target.trim();
  return (
    <VStack gap={0}>
      <ToolCard
        testID="tool-cli"
        title="Terminal command"
        description={s.cli.installed ? `Type \`${PLACES.cliName}\` in Terminal to search, read and write pages.` : `Adds \`${PLACES.cliName}\` to Terminal: search, read and write pages from scripts and the command line.`}
        control={s.cli.installed
          ? <BasedButton label="Uninstall" variant="ghost" disabled={s.cli.busy} onClick={() => void ls.uninstallCli(chosen ?? s.cli.target)} />
          : <BasedButton label="Install…" disabled={s.cli.busy} onClick={() => void ls.installCli(chosen)} />}
        details={
          <>
            {s.cli.installed
              ? <Row label="Installed at"><Value mono>{s.cli.target ?? ""}</Value></Row>
              : <TextInput label="Install location" value={target} onChange={setTarget} placeholder={`~/.local/bin/${PLACES.cliName}`} description="Leave as is unless you keep your own commands somewhere else." />}
            <Text type="supporting" color="secondary">It runs with Node.js and talks to this app's local server, or to your own server.</Text>
          </>
        }
      />
      {s.cli.message ? <Text type="supporting" color="secondary" role="status" data-testid="cli-status">{s.cli.message}</Text> : null}
      {s.unsaved ? <Unsaved /> : null}
      <CloudFoldersGroup client={client} />
      <ICloudGroup />
    </VStack>
  );
}

if (!appShellPort()) registerSettingsSection({ id: "computer-tools", page: "sync-advanced", title: "This computer", order: 20, component: ComputerToolsSection, keywords: ["Command line tool", "Terminal command", "based", "Connected folders", "Folder access", "iCloud Drive", "Google Drive", "Dropbox"] });
