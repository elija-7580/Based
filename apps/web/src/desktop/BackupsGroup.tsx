// BSD-274: Einstellungen → Sync & server → Backups. Der lokale Server sichert stündlich (nur bei Änderungen) und
// beim Beenden nach ~/Documents/Based Backups (letzte 10, 24 stündlich, 30 täglich, 12 monatlich). Hier: letzter
// Stand, „Back up now“, Wiederherstellen mit Vorschau. Vor dem Wiederherstellen sichert der Server den aktuellen
// Stand – das Wiederherstellen lässt sich so selbst wieder zurücknehmen.
// BSD-648: Ist der Stand beschädigt (abgeschnitten, unlesbare Zeilen), sagt die Rückfrage das zuerst, mit N von M Records.
// BSD-449: Ordner frei wählen („Change folder…“, Tauri-Ordnerdialog), z. B. ein externes Laufwerk. Fehlt der Ordner
// (Laufwerk ab), steht das hier – zurück zum Standardordner geht es nur auf ausdrücklichen Klick, nie still.
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { BasedButton, BasedConfirm, BasedShowMore } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Group, Row, Value } from "../screens/settings/parts.js";
import { isTauri } from "../desktop.js";
import { relative } from "../shell/format.js";
import { syncConfig } from "../shell/storage.js";
import { localServer, PLACES, UnclearAnswer } from "./localServer.js";
import { damagedBackupText, restoredMessage } from "./backupText.js";

type Preview = Awaited<ReturnType<ReturnType<typeof localServer>["backupPreview"]>>;
/** Sagt die neue Vorschau dasselbe wie die, die in der Rückfrage stand? */
const samePreview = (a: Pick<Preview, "pages" | "damaged">, b: Pick<Preview, "pages" | "damaged">) =>
  a.pages.added === b.pages.added && a.pages.changed === b.pages.changed && a.pages.removed === b.pages.removed
  && a.damaged?.readable === b.damaged?.readable && a.damaged?.expected === b.damaged?.expected;

/** Der laufende Server und sein Ordner. */
const placeOf = (s: ReturnType<ReturnType<typeof localServer>["getState"]>) => `${s.status === "running" ? s.url ?? "" : ""}\n${s.backupDir ?? ""}`;

type Info = Awaited<ReturnType<ReturnType<typeof localServer>["backups"]>>;
const pages = (n: number) => `${n} page${n === 1 ? "" : "s"}`;
const pagesParts = (p: { added: number; changed: number; removed: number }) =>
  [`${pages(p.added)} ${p.added === 1 ? "comes" : "come"} back`, `${pages(p.changed)} ${p.changed === 1 ? "changes" : "change"}`, `${pages(p.removed)} ${p.removed === 1 ? "goes" : "go"} away`];
const pagesText = (p: { added: number; changed: number; removed: number }) => pagesParts(p).join(", ");
/** BSD-649: Rückfrage vor dem Wiederherstellen. Ein beschädigter Stand bringt nur den lesbaren Teil zurück, nichts geht weg. */
const restoreAsk = (c: { at: number; pages: { added: number; changed: number; removed: number }; damaged?: { readable: number; expected: number } }) => {
  const when = new Date(c.at).toLocaleString();
  if (c.damaged) return `${damagedBackupText(c.damaged)}Restoring it brings back the readable part from ${when} and removes nothing: ${pagesParts(c.pages).slice(0, 2).join(", ")}. The current state is backed up first.`;
  return `Your workspace becomes the state of ${when}: ${pagesText(c.pages)}. The current state is backed up first.`;
};

export function BackupsGroup() {
  const ls = localServer();
  const s = useSyncExternalStore(ls.subscribe, ls.getState);
  const [info, setInfo] = useState<Info>();
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ name: string; at: number; dir: string } & Preview>();
  /** Nur die jüngste Vorschau darf fragen: jeder Klick, Abbruch und Ordnerwechsel macht ältere ungültig. */
  const asked = useRef(0);
  const loaded = useRef(0);
  const running = s.status === "running";
  // Server und Ordner, für die Liste und Vorschau gelten.
  const place = placeOf(s);
  const load = useCallback(() => {
    const mine = ++loaded.current;
    if (running) ls.backups().then((next) => { if (mine === loaded.current) setInfo(next); }, (e: unknown) => { if (mine === loaded.current) setMessage(e instanceof Error ? e.message : String(e)); });
  }, [ls, running, place]);
  useEffect(() => { ++asked.current; setConfirm(undefined); setInfo(undefined); load(); }, [load]);
  if (!running) return null;
  const syncsHere = syncConfig.get()?.url === s.url;
  const now = async () => {
    setBusy(true); setMessage(undefined);
    try { const r = await ls.backupNow(); setMessage(r.snapshot ? "Backed up." : "Nothing changed since the last backup."); load(); }
    catch (e) { setMessage(e instanceof UnclearAnswer ? "The local server's answer was incomplete, so it isn't clear whether a backup was made. The list below shows the backups there are." : e instanceof Error ? e.message : String(e)); load(); }
    finally { setBusy(false); }
  };
  const ask = async (x: { name: string; at: number }) => {
    if (!info) return;
    const mine = ++asked.current;
    const { dir } = info;
    setMessage(undefined);
    try {
      const p = await ls.backupPreview(x.name);
      if (mine === asked.current) setConfirm({ name: x.name, at: x.at, dir, pages: p.pages, ...(p.id ? { id: p.id } : {}), ...(p.damaged ? { damaged: p.damaged } : {}) });
    } catch (e) { if (mine === asked.current) setMessage(e instanceof Error ? e.message : String(e)); }
  };
  const changeFolder = async (dir?: string) => {
    asked.current++;
    setMessage(undefined);
    try {
      const chosen = dir === undefined ? await ls.pickBackupDir() : dir === "" ? undefined : dir;
      if (dir === undefined && !chosen) return; // abgebrochen
      setBusy(true);
      await ls.setBackupDir(chosen);
      setMessage(chosen ? `Backups now go to ${chosen}.` : `Backups go to Documents/${PLACES.backupFolder} again.`);
    } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const reveal = async () => {
    if (!info?.dir) return;
    try { const { revealItemInDir } = await import("@tauri-apps/plugin-opener"); await revealItemInDir(info.dir); }
    catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
  };
  const unreachable = info?.reachable === false;
  const restore = async () => {
    if (!confirm) return;
    const c = confirm;
    let restoring = false;
    setConfirm(undefined); setBusy(true); setMessage(undefined);
    try {
      // Wiederhergestellt wird genau das, was in der Rückfrage stand: derselbe Ordner, derselbe Stand, dieselbe Folge.
      const [here, p] = await Promise.all([ls.backups(), ls.backupPreview(c.name)]);
      if (here.dir !== c.dir || !here.snapshots.some((x) => x.name === c.name && x.at === c.at)) throw new Error("The backup folder changed. Nothing was restored. Choose a backup again.");
      // Neu gestartet, auf einen anderen Ordner gestellt oder beendet, während gefragt wurde: das ist nicht mehr der Server aus der Rückfrage.
      if (placeOf(ls.getState()) !== place) throw new Error("The local server changed. Nothing was restored. Choose a backup again.");
      if (!samePreview(p, c)) throw new Error("The workspace changed since the preview. Nothing was restored. Choose Restore… again to see what changes now.");
      // Zwischen dieser Prüfung und dem Einspielen sieht nur der Server selbst noch einmal nach (ältere nennen keine Kennung).
      restoring = true;
      const r = await (c.id ? ls.backupRestore(c.name, c.id) : ls.backupRestore(c.name)); setMessage(restoredMessage(c.at, r.missing?.length)); load();
    } catch (e) { setMessage(restoring && e instanceof UnclearAnswer ? "The local server's answer was incomplete, so it isn't clear whether the backup was restored. Check your pages. If they changed, the newest backup below has the state before." : e instanceof Error ? e.message : String(e)); load(); }
    finally { setBusy(false); }
  };
  return (
    <Group>
      <Row label="Backups" hint="Every hour (when something changed) and when the app quits. Keeps the last 10, 24 hourly, 30 daily and 12 monthly.">
        <BasedButton label={busy ? "Backing up…" : "Back up now"} disabled={busy} onClick={() => void now()} />
      </Row>
      <Row label="Folder" hint={`${info?.dir ?? s.backupDir ?? `Documents/${PLACES.backupFolder}`} — ${s.backupDir ? "chosen by you. If its drive isn't connected, backups pause until it is." : "the standard folder. You can choose another one, for example on an external drive."}`}>
        <HStack gap={2} wrap="wrap">
          {info?.dir && !unreachable && isTauri() ? <BasedButton label="Show in Finder" variant="ghost" disabled={busy} onClick={() => void reveal()} /> : null}
          {s.backupDir ? <BasedButton label="Use standard folder" variant="ghost" disabled={busy} onClick={() => void changeFolder("")} /> : null}
          <BasedButton label="Change folder…" variant="secondary" disabled={busy} onClick={() => void changeFolder()} />
        </HStack>
      </Row>
      {unreachable ? <Text type="supporting" color="secondary" role="alert" data-testid="backup-unreachable">{info?.error ?? "The backup folder isn't available."} No backups are made until it's back.</Text> : null}
      <Row label="Last backup"><Value testID="backup-last">{info?.last ? relative(new Date(info.last.at)) : info?.snapshots[0] ? relative(new Date(info.snapshots[0].at)) : "None yet"}</Value></Row>
      {!syncsHere ? <Text type="supporting" color="secondary" data-testid="backup-not-synced">Backups contain what the local server holds. Use it for sync (above) so they include this app's pages.</Text> : null}
      {info?.error && !unreachable ? <Text type="supporting" color="secondary" role="alert">The last backup failed: {info.error}</Text> : null}
      {message ? <Text type="supporting" color="secondary" role="status" data-testid="backup-message">{message}</Text> : null}
      {info && info.snapshots.length > 0 ? (
        <VStack gap={1}>
          <BasedShowMore items={info.snapshots} limit={12} noun="backups">
            {(shown) => (
              <List aria-label="Backups" data-testid="backup-list">
                {shown.map((x) => (
                  <ListItem key={x.name} label={new Date(x.at).toLocaleString()} description={relative(new Date(x.at))}
                    endContent={<BasedButton label="Restore…" variant="ghost" disabled={busy} onClick={() => void ask(x)} />} />
                ))}
              </List>
            )}
          </BasedShowMore>
        </VStack>
      ) : null}
      <BasedConfirm open={!!confirm} onClose={() => { ++asked.current; setConfirm(undefined); }} title="Restore this backup?" danger={false}
        description={confirm ? restoreAsk(confirm) : ""}
        actionLabel="Restore" onConfirm={() => void restore()} />
    </Group>
  );
}
