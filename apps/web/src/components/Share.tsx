// Share-Panel am Seitenkopf (docs/sharing.md, BSD-219): veröffentlichen, Link kopieren, Links mit Rolle anlegen,
// widerrufen, Rollen von Personen ändern. Teilen läuft über den verbundenen Sync-Server; ohne Server ein ehrlicher
// Hinweis. Logik und HTTP in @based/sync (ShareAPI), hier nur die Ansicht (Astryx).
//
// 11.12.2026 (Elija: „so einfach wie in Notion“): ein Panel mit zwei Reitern. „Share“: oben Name oder E-Mail eintippen,
// Rolle wählen, Enter → Einladungslink (wird kopiert, bei E-Mail öffnet „Email invite“ das Mailprogramm). Darunter
// alle mit Zugriff samt offenen Einladungen, dann „General access“ (nur Eingeladene / jeder mit dem Link + Rolle).
// Unten „Copy link“ (⌘↩); macht es die Seite erst öffentlich, fragt es vorher (Elijá 26.12.2026). Den internen Link ohne
// Freigabe kopiert ⌘L (App.tsx). „Publish“: Seite lesbar ins Web stellen. Link-Geheimnisse
// kennt der Server nur als Hash; dieses Gerät behält sie verschlüsselt (shell/secrets.ts), damit „Copy link“ später
// noch geht. Logik in shareModel.ts.
import { copyText } from "../shell/copyText.js";
import { Banner } from "@astryxdesign/core/Banner";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { markUnanswered, noReply, OpenOperations } from "@based/brain/calendar";
import { LINK_ROLES, SHARE_ROLE_LABEL, ShareAPI, ShareAPIError, publishedLink, shareErrorMessage, shareURL, type PageAccess, type ShareLinkInfo, type ShareRole } from "@based/sync";
import { BasedButton, BasedCheck, BasedConfirm, BasedDialog, BasedField, BasedHints, BasedMenu, BasedSwitcher } from "@based/ui/astryx";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ActivePane } from "../shell/areaSidebar.js";
import type { Route } from "../shell/router.js";
import { secretVault, syncConfig } from "../shell/storage.js";
import { changeLinkRole, guestAppHint, shareHost, generalAccess, stillOpen, inviteMailto, isLocalURL, isTailnetURL, linkSecretName, looksLikeEmail, memberByLogin, membersToAdd, ownAccessLinks, pendingInvites, type ShareMember } from "./shareModel.js";
import { isGuest } from "../shell/guest.js";
import { listMembers, type Member } from "../shell/members.js";
import { guarded } from "../shell/ViewBoundary.js";
import "./share.css";

interface Props {
  pageID: string;
  title: string;
  onNavigate: (r: Route) => void;
}

/** ⌥⌘S öffnet das Panel (Tastatur-Register „share“); physische Taste, weil ⌥ auf dem Mac den Buchstaben ändert. */
export function isShareShortcut(e: { metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; code?: string }): boolean {
  return (e.metaKey || e.ctrlKey) && e.altKey && !e.shiftKey && e.code === "KeyS";
}

/** Knopf „Share“ in der Kopfzeile und das Panel dazu. */
export function ShareButton({ pageID, title, onNavigate }: Props) {
  const [open, setOpen] = useState(false);
  // Geteilte Ansicht: jede Hälfte hat ihren Knopf, die Taste gilt der aktiven.
  const active = useContext(ActivePane);
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !isShareShortcut(e)) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);
  return (
    <>
      <BasedButton label="Share" variant="ghost" keys="Mod+Alt+S" onClick={() => setOpen(true)} />
      {open ? <SharePanel pageID={pageID} title={title} onNavigate={onNavigate} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

async function toClipboard(text: string): Promise<boolean> {
  try {
    // Ohne Fokus oder bei offener Berechtigungsfrage kann writeText hängen bleiben: dann nach kurzer Zeit „nicht kopiert“
    // melden, statt dass die Statuszeile nie etwas sagt (sharing.spec in der CI, 12.12.2026).
    return await Promise.race([
      copyText(text),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1500)),
    ]);
  } catch {
    return false;
  }
}

const ROLE_HINT: Record<ShareRole, string> = { full: "Edit, share and delete", edit: "Edit, but not share", comment: "Read and reply to page comments", view: "Read only" };

/** So viele Mitglieder stehen gleich da; mehr findet, wer tippt. */
const MEMBERS_SHOWN = 4;
const COPY_FAILED = "Couldn't copy. Select the link and copy it.";
/** So lange warten Kopieren und Einladen auf die öffentliche Adresse und die Mitglieder. */
const KNOWN_AFTER_MS = 4000;

export const SharePanel = guarded("SharePanel", SharePanelContent);

/** Je Seite und Server ein eigenes Panel: Zugriffe, Einladungen und Geheimnisse der vorigen kommen nie mit hinüber. */
function SharePanelContent(props: Props & { onClose: () => void }) {
  const config = syncConfig.get();
  return <PageSharePanel key={JSON.stringify([props.pageID, config?.url, config?.token])} {...props} />;
}

function PageSharePanel({ pageID, title, onNavigate, onClose }: Props & { onClose: () => void }) {
  const config = syncConfig.get();
  const url = config?.url, token = config?.token;
  const api = useMemo(() => (url && shareHost(url) && token !== undefined ? new ShareAPI({ url, token }) : undefined), [url, token]);
  const [tab, setTab] = useState<"share" | "publish">("share");
  const [access, setAccess] = useState<PageAccess | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [who, setWho] = useState("");
  const [inviteRole, setInviteRole] = useState<ShareRole>("edit");
  /** Zuletzt angelegte Einladung: Link und – bei E-Mail – die fertige Mail. */
  const [invited, setInvited] = useState<{ id: string; name: string; path: string; email?: string } | undefined>();
  /** Ein Link, der nicht in die Zwischenablage ging: er steht zum Markieren da. */
  const [byHand, setByHand] = useState<string>();
  /** Geheimnisse dieses Geräts je Link-ID (verschlüsselt gespeichert). */
  const [paths, setPaths] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<string | undefined>();
  /** Rückfrage, bevor „Copy link“ die Seite für alle mit dem Link öffnet. */
  const [opening, setOpening] = useState(false);
  const whoRef = useRef<HTMLInputElement>(null);

  const loads = useRef(0);
  /** `false`: der Stand ließ sich nicht lesen, das Panel zeigt noch den vorigen. */
  const load = useCallback(async (): Promise<boolean> => {
    if (!api) return true;
    const run = ++loads.current;
    setError(undefined);
    try {
      const a = await api.access(pageID);
      const known: Record<string, string> = {};
      for (const l of a.links) {
        if (l.kind === "publish" || l.inherited) continue;
        const p = await secretVault().getSecret(linkSecretName(l.id)).catch(() => undefined);
        if (p) known[l.id] = p;
      }
      if (run !== loads.current) return true;
      // Zusammen: Ein Zugriff ohne seine Geheimnisse sähe aus, als hätte dieses Gerät den Link nicht.
      setAccess(a);
      setPaths(known);
      return true;
    } catch (e) {
      if (run === loads.current) setError(shareErrorMessage(e));
      return false;
    }
  }, [api, pageID]);
  useEffect(() => void load(), [load]);
  // Etappe 6: hat der Server ein öffentliches Tor, gehen Links über dessen Adresse – für alle, auch ohne Tailscale
  const [publicURL, setPublicURL] = useState<string>();
  const [addressed, setAddressed] = useState(false);
  /** Kennt der Server die Adresse seiner Web-App? Nur dann können Gäste kommentieren und bearbeiten. */
  const [guestApp, setGuestApp] = useState<boolean>();
  useEffect(() => {
    if (!api) return;
    // Erst mit der Adresse ist ein Link fertig: vorher kopiert zeigte er auf die lokale. Antwortet der Server nicht, geht es nach kurzer Zeit ohne sie weiter.
    let live = true;
    const go = () => { if (live) setAddressed(true); }, late = setTimeout(go, KNOWN_AFTER_MS);
    void api.me().then((m) => { if (live) { setPublicURL(m.shareURL); setGuestApp((m as { guestApp?: boolean }).guestApp); } }, () => undefined).then(go);
    return () => { live = false; clearTimeout(late); };
  }, [api]);

  // Mitglieder am Server (26.12.2026): direkt auswählen statt einen Link zu schicken. Gäste und gekoppelte Geräte dürfen sie nicht sehen.
  const [members, setMembers] = useState<Member[]>([]);
  /** Solange die Liste lädt, wartet eine Einladung: sonst bekäme ein Mitglied einen zweiten Zugang per Link. */
  const [membersKnown, setMembersKnown] = useState(false);
  useEffect(() => {
    if (!api || !url || token === undefined || isGuest()) { setMembersKnown(true); return; }
    let live = true;
    const go = () => { if (live) setMembersKnown(true); }, late = setTimeout(go, KNOWN_AFTER_MS);
    void listMembers({ url, token }).then((l) => { if (live) setMembers(l?.members ?? []); }, () => undefined).then(go);
    return () => { live = false; clearTimeout(late); };
  }, [api, url, token]);

  /** Kam auf „Invite“ keine Antwort, meint der nächste Klick dieselbe Einladung und nicht noch eine. */
  const links = useRef(new OpenOperations());
  const act = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    setStatus(undefined);
    setByHand(undefined);
    try {
      await f();
      await load();
    } catch (e) {
      // Ein Teil kann schon geschehen sein: erst den wahren Stand holen, dann sagen, was nicht ging.
      const read = await load();
      setStatus(undefined);
      setError(shareErrorMessage(e) + (read ? "" : " Part of the change may have been made. Try again to see who has access now."));
    } finally {
      setBusy(false);
    }
  };

  const ready = access !== undefined && addressed && !busy;
  // ⌘↩ während einer Änderung: danach kopieren. Beides steht vor den Ausstiegen unten, weil die Adresse erst später
  // ungültig werden kann (`publicURL`) und React dann dieselben Hooks erwartet.
  const copyLater = useRef(false), copyNow = useRef<() => void>(undefined);
  useEffect(() => {
    if (!ready || !copyLater.current) return;
    copyLater.current = false;
    copyNow.current?.();
  });
  const inviteLater = useRef(false), inviteNow = useRef<() => void>(undefined);
  useEffect(() => {
    if (!ready || !membersKnown || !inviteLater.current) return;
    inviteLater.current = false;
    inviteNow.current?.();
  });
  const copy = async (link: string): Promise<boolean> => {
    const ok = await toClipboard(link);
    setByHand(ok ? undefined : link);
    return ok;
  };

  const done = <BasedButton label="Done" onClick={onClose} />;
  const heading = `Share “${title || "Untitled"}”`;

  const host = shareHost(publicURL ?? url);
  if ((url && !shareHost(url)) || (publicURL !== undefined && !host)) {
    return <BasedDialog open onClose={onClose} title={heading} actions={<>{done}<BasedButton label="Open settings" variant="primary" onClick={() => { onClose(); onNavigate({ name: "settings", page: "sync" }); }} /></>}>
      <Banner status="info" title="Invalid sharing address" description="Check the sync server address and its public sharing URL." />
    </BasedDialog>;
  }
  if (!config || !api) {
    return (
      <BasedDialog open onClose={onClose} title={heading} actions={<>{done}<BasedButton label="Open settings" variant="primary" onClick={() => { onClose(); onNavigate({ name: "settings", page: "sync" }); }} /></>}>
        <Banner status="info" title="Sharing needs a sync server" description="Pages are shared through your own based-server. Connect one in Settings → Sync & server to publish this page or share a link. Nothing leaves this device until you do." />
      </BasedDialog>
    );
  }

  const server = config.url;
  const full = (path: string) => shareURL(publicURL ?? server, path);
  /** Neuer Link: Geheimnis merken (der Server zeigt es nur jetzt), die volle URL und die Kennung zurück. */
  const make = async (kind: "access" | "invite", role: ShareRole, opts: { label?: string; uses?: number } = {}): Promise<{ id: string; path: string; url: string }> => {
    const l = await links.current.run([pageID, kind, role, opts], (op) => api.createLink(pageID, kind, role, { ...opts, op }).catch((e: unknown) => {
      throw e instanceof TypeError || (e instanceof ShareAPIError && noReply(e.status, { error: e.message })) ? markUnanswered(e) : e;
    }));
    if (!l.path) throw new Error("The server didn't return a link.");
    await secretVault().setSecret(linkSecretName(l.id), l.path).catch(() => undefined);
    return { id: l.id, path: l.path, url: full(l.path) };
  };
  /** Danach ist eine neue Einladung eine andere, auch wenn auf die vorige keine Antwort kam. */
  const revoke = (id: string) => { links.current = new OpenOperations(); return api.revoke(id); };
  const create = async (...a: Parameters<typeof make>) => (await make(...a)).url;

  /** Alle widerrufen, auch wenn einer scheitert: so wenig wie möglich bleibt offen. Ein unbekannter Link (404) ist schon weg. */
  const revokeAll = async (links: readonly ShareLinkInfo[]) => {
    const failed: unknown[] = [];
    for (const l of links) await revoke(l.id).catch((e: unknown) => { if (!(e instanceof ShareAPIError && e.status === 404)) failed.push(e); });
    if (failed.length) throw failed[0];
  };

  const general = generalAccess(access);
  const published = publishedLink(access);
  const publishedURL = published?.path ? full(published.path) : undefined;
  const invites = pendingInvites(access);

  const addMember = (m: ShareMember) => {
    if (!ready) return;
    void act(async () => {
      await api.setRole(m.shareUser, pageID, inviteRole);
      setWho("");
      setInvited(undefined);
      setStatus(`Added ${m.name} (${SHARE_ROLE_LABEL[inviteRole].toLowerCase()}). The page shows up in their Based.`);
    });
  };

  const invite = () => {
    const name = who.trim();
    if (!name) return;
    if (!ready || !membersKnown) { inviteLater.current = true; return; }
    const member = memberByLogin(members, name);
    // Wer schon Zugriff hat, behält seine Rolle: „Can edit“ neben dem Feld ist nur die Voreinstellung für Neue.
    const has = member && access?.people.find((p) => p.userID === member.shareUser);
    if (member && has) {
      setStatus(`${member.name} already has access. Change the role ${has.inherited ? "on the page above" : "next to the name below"}.`);
      return;
    }
    if (member) return addMember(member);
    void act(async () => {
      const made = await make("invite", inviteRole, { label: name, uses: 1 });
      const copied = await copy(made.url);
      setInvited({ id: made.id, name, path: made.path, ...(looksLikeEmail(name) ? { email: name } : {}) });
      setWho("");
      setStatus(copied ? `Invite link for ${name} copied.` : `Invite for ${name} is ready.`);
    });
  };

  inviteNow.current = invite;
  const cancelInvite = (id: string) => void act(async () => {
    await revoke(id);
    setInvited((i) => (i?.id === id ? undefined : i));
    setStatus("Invite canceled. Its link stops working.");
  });

  /**
   * Jeder mit dem Link. Nur die Rolle ändern lässt den Link bestehen (wer ihn schon hat, behält ihn, wie bei Notion
   * oder Google Docs); ältere Server kennen das nicht, dort ersetzt ein neuer Link die alten, sobald es ihn gibt.
   * Lassen sich die alten dann nicht widerrufen, geht der neue wieder weg. Gemeldet wird nur, was für alle Links gilt.
   * Ein-/Ausschalten legt einen Link an oder widerruft alle.
   */
  const setGeneral = (role: ShareRole | null) => void act(async () => {
    // Frisch gefragt: Ein anderes Gerät kann inzwischen einen eigenen Link angelegt haben, auch der gehört dazu.
    const now = await api.access(pageID), own = ownAccessLinks(now);
    // Mehrere Links gibt es, wenn verschiedene Geräte kopiert haben: „jeder mit dem Link“ meint sie alle.
    const changed: ShareLinkInfo[] = [];
    if (role) for (const l of own) if (await changeLinkRole({ url: server, token: token ?? "" }, l.id, role)) changed.push(l);
    if (role && changed.length) {
      // Einer von mehreren nahm die Rolle nicht an (abgelaufen, gerade widerrufen): mit der alten bleibt er nicht stehen.
      await revokeAll(own.filter((l) => !changed.includes(l)));
      const path = changed.map((l) => paths[l.id]).find(Boolean);
      const copied = path ? await copy(full(path)) : false;
      setStatus(`Anyone with the link ${SHARE_ROLE_LABEL[role].toLowerCase()} now. The link stays the same${copied ? " and is copied" : ""}.`);
      return;
    }
    const made = role ? await make("access", role) : undefined;
    try { await revokeAll(own); } catch (e) {
      if (made) await revoke(made.id).catch(() => undefined);
      throw e;
    }
    if (role && made) {
      setStatus((await copy(made.url)) ? `Link copied. Anyone with it ${SHARE_ROLE_LABEL[role].toLowerCase()}.` : COPY_FAILED);
    } else setStatus(stillOpen(now));
  });

  /**
   * „Copy link“: veröffentlicht → der öffentliche Link; sonst der Link für alle. Ist die Seite noch nicht offen, fragt es
   * zuerst und legt dann einen an, der nur lesen lässt.
   * Liegt das Geheimnis des Links auf einem anderen Gerät, bekommt dieses einen eigenen mit derselben Rolle: Kopieren
   * macht nie einen Link ungültig, den schon jemand hat.
   */
  const copyLink = () => {
    // Während eine Änderung läuft (z. B. General access), merkt sich ⌘↩ den Wunsch und kopiert danach
    if (!ready) { if (access !== undefined) copyLater.current = true; return; }
    if (tab === "publish" && publishedURL) {
      void copy(publishedURL).then((ok) => setStatus(ok ? "Public link copied." : COPY_FAILED));
      return;
    }
    const mine = general.mode === "link" ? [general.link, ...ownAccessLinks(access)].find((l) => paths[l.id] && l.role === general.role) : undefined;
    if (mine) {
      const link = full(paths[mine.id]!);
      void copy(link).then((ok) => setStatus(ok ? "Link copied." : COPY_FAILED));
      return;
    }
    if (general.mode === "link" && !general.own) {
      setStatus("This page is shared through a page above. Copy the link there.");
      return;
    }
    if (general.mode !== "link") { setOpening(true); return; }
    void act(async () => {
      setStatus((await copy(await create("access", general.role))) ? "Link copied. Earlier links still work." : "Made another link. Earlier links still work.");
    });
  };
  const openAndCopy = () => void act(async () => {
    setStatus((await copy(await create("access", "view"))) ? "Link copied. Anyone with it can view." : "Made a link anyone can view.");
  });
  copyNow.current = copyLink;

  const tailnet = isTailnetURL(server), local = isLocalURL(server);
  const reach = publicURL
    ? `Links open for anyone you send them to, through ${host}. Everything else on your server stays private.`
    : local
      ? "This server runs on this computer only, so links won't open anywhere else."
      : tailnet ? "Your server is only in your Tailscale network. Links open only on devices in that network. To share with anyone, turn on the public share gate (see the server guide)." : undefined;

  // Nur sagen, wenn es zählt: ein Link mit mehr als Lesen, eine offene Einladung oder schon eingeladene Personen.
  const guestHint = (general.mode === "link" && general.role !== "view") || invites.length > 0 || (access?.people.length ?? 0) > 0 ? guestAppHint(guestApp) : undefined;

  const roleItems = (set: (r: ShareRole) => void, roles: readonly ShareRole[] = ["full", ...LINK_ROLES]) =>
    roles.map((r) => ({ label: SHARE_ROLE_LABEL[r], description: ROLE_HINT[r], onSelect: () => set(r) }));

  const addable = access ? membersToAdd(members, access, who) : [];
  const shareTab = (
    <VStack gap={4}>
      <HStack gap={2} vAlign="end">
        <span className="share-invite-field">
          <BasedField label="Invite" labelHidden placeholder="Name or email" value={who} onChange={setWho} onEnter={invite} inputRef={whoRef} autoFocus disabled={access === undefined} />
        </span>
        <BasedMenu label={SHARE_ROLE_LABEL[inviteRole]} variant="ghost" items={roleItems(setInviteRole)} />
        <BasedButton label="Invite" variant="primary" disabled={!who.trim() || access === undefined || busy} onClick={invite} />
      </HStack>

      {addable.length ? (
        <List density="compact" hasDividers edge="flush" data-testid="share-members" header={<Text type="label">Add a member</Text>}>
          {addable.slice(0, MEMBERS_SHOWN).map((m) => (
            <ListItem key={m.shareUser} label={m.name} description={m.login}
              endContent={<BasedButton label="Add" variant="ghost" ariaLabel={`Add ${m.name}`} disabled={!ready} onClick={() => addMember(m)} />} />
          ))}
          {addable.length > MEMBERS_SHOWN ? <ListItem label={`${addable.length - MEMBERS_SHOWN} more`} description="Type a name or email to find them." /> : null}
        </List>
      ) : null}

      {invited ? (
        <HStack gap={2} wrap="wrap" vAlign="center" data-testid="share-invite" data-url={full(invited.path)}>
          <Text type="supporting" color="secondary">Invite ready</Text>
          <BasedButton label="Copy invite link" variant="ghost" onClick={() => void copy(full(invited.path)).then((ok) => setStatus(ok ? "Invite link copied." : COPY_FAILED))} />
          {invited.email ? <Link href={inviteMailto(invited.email, title, full(invited.path))} target="_blank">Email invite</Link> : null}
        </HStack>
      ) : null}

      <List density="compact" hasDividers edge="flush" header={<Text type="label">People with access</Text>}>
        <ListItem label="You" description="Owner" endContent={<Text type="supporting" color="secondary">{SHARE_ROLE_LABEL.full}</Text>} />
        {(access?.people ?? []).map((p) => (
          <ListItem key={p.id} label={p.name} description={p.inherited ? "From a page above" : undefined}
            endContent={p.inherited ? <Text type="supporting" color="secondary">{SHARE_ROLE_LABEL[p.role]}</Text> : (
              <BasedMenu variant="ghost" align="end" label={SHARE_ROLE_LABEL[p.role]} items={[
                ...roleItems((r) => void act(() => api.setRole(p.userID, pageID, r))),
                {},
                { label: "Remove", danger: true, onSelect: () => void act(() => api.setRole(p.userID, pageID, null)) },
              ]} />
            )} />
        ))}
        {invites.map((l) => (
          <ListItem key={l.id} label={l.label ?? "Invite link"} description={`Invited · hasn't joined yet${l.inherited ? " · from a page above" : ""}`}
            endContent={l.inherited ? <Text type="supporting" color="secondary">{SHARE_ROLE_LABEL[l.role]}</Text> : (
              <BasedMenu variant="ghost" align="end" label={SHARE_ROLE_LABEL[l.role]} items={[
                ...(paths[l.id] ? [{ label: "Copy invite link", onSelect: () => void copy(full(paths[l.id]!)).then((ok) => setStatus(ok ? "Invite link copied." : COPY_FAILED)) }] : []),
                ...(paths[l.id] && l.label && looksLikeEmail(l.label) ? [{ label: "Email invite again", onSelect: () => window.open(inviteMailto(l.label!, title, full(paths[l.id]!)), "_blank") }] : []),
                {},
                { label: "Cancel invite", danger: true, onSelect: () => cancelInvite(l.id) },
              ]} />
            )} />
        ))}
      </List>

      <section className="share-section" aria-label="General access">
        <VStack gap={2}>
          <Text type="label" display="block">General access</Text>
          <HStack gap={2} vAlign="center" wrap="wrap">
            {general.mode === "link" && !general.own ? (
              <Text type="supporting" color="secondary">Anyone with the link · {SHARE_ROLE_LABEL[general.role]} · from a page above</Text>
            ) : (
              <>
                <BasedMenu label={general.mode === "link" ? "Anyone with the link" : "Only people invited"} items={[
                  { label: "Only people invited", description: "Nobody else can open it", onSelect: () => { if (general.mode === "link") setGeneral(null); } },
                  { label: "Anyone with the link", description: "No account needed", onSelect: () => { if (general.mode !== "link") setGeneral("view"); } },
                ]} />
                {general.mode === "link" ? (
                  <BasedMenu variant="ghost" label={SHARE_ROLE_LABEL[general.role]} items={roleItems((r) => { if (r !== general.role) setGeneral(r); }, LINK_ROLES)} />
                ) : null}
              </>
            )}
          </HStack>
        </VStack>
      </section>
    </VStack>
  );

  const publishTab = (
    <section className="share-section" aria-label="Publish to web">
      <VStack gap={2}>
        <Text type="label" display="block">Publish to web</Text>
        {published && publishedURL ? (
          <>
            <Text type="supporting" color="secondary" display="block">Anyone with the link can read this page and its sub-pages. It's read-only and needs no account.</Text>
            <Text type="code" display="block" data-testid="share-published-url" className="share-url">{publishedURL}</Text>
            <HStack gap={2} wrap="wrap" vAlign="center">
              <Link href={publishedURL} target="_blank">Open</Link>
              <BasedButton label="Unpublish" variant="danger" disabled={busy} onClick={() => void act(async () => { await revoke(published.id); setStatus("Unpublished. The public link stops working."); })} />
            </HStack>
            <BasedCheck label="Allow embeds on this published page" description="Shows embedded videos, maps and other sites in a sandboxed frame. Off: they appear as links, and the page loads nothing from other sites."
              checked={published.allowEmbeds === true} disabled={busy}
              onChange={(v) => void act(async () => { await api.setEmbeds(published.id, v); })} />
          </>
        ) : (
          <>
            <Text type="supporting" color="secondary" display="block">Make a read-only copy of this page and its sub-pages readable on the web, without an account.</Text>
            <HStack gap={2}>
              <BasedButton label="Publish" variant="primary" disabled={!ready} onClick={() => void act(async () => {
                const l = await api.publish(pageID);
                if (l.path) setStatus((await copy(full(l.path))) ? "Published. Public link copied." : "Published.");
              })} />
            </HStack>
          </>
        )}
      </VStack>
    </section>
  );

  return (
    <BasedDialog open onClose={onClose} title={heading} subtitle={`Through ${host}`} width={540} busy={busy} onSubmit={copyLink} testID="share-panel"
      actions={<>
        <span className="share-foot" role="status" data-testid="share-status">
          {status ? <Text type="supporting" color="secondary">{status}</Text> : <BasedHints hints={[{ keys: "Enter", label: "invite" }, { keys: "Escape", label: "close" }]} />}
        </span>
        <BasedButton label="Copy link" keys="Mod+Enter" disabled={!ready} onClick={copyLink} />
      </>}>
      <VStack gap={4}>
        <BasedSwitcher label="Share or publish" items={[{ id: "share", label: "Share" }, { id: "publish", label: published ? "Publish · live" : "Publish" }]} value={tab} onChange={(id) => setTab(id as "share" | "publish")} />
        {error ? <Banner status="error" title="Couldn't update sharing" description={error} endContent={<BasedButton label="Try again" onClick={() => void load()} />} /> : null}
        {reach ? <Text type="supporting" color="secondary" display="block" data-testid="share-reach">{reach}</Text> : null}
        {guestHint ? <Text type="supporting" color="secondary" display="block" data-testid="share-guest-app">{guestHint}</Text> : null}
        {byHand && !(tab === "publish" && byHand === publishedURL) ? <Text type="code" display="block" data-testid="share-copy-by-hand" className="share-url">{byHand}</Text> : null}
        {tab === "share" ? shareTab : publishTab}
      </VStack>
      <BasedConfirm open={opening} onClose={() => setOpening(false)} title="Let anyone with the link view this page?" actionLabel="Create and copy link" danger={false}
        description="Whoever has the link can read this page and its sub-pages without an account. You can turn it off under General access."
        onConfirm={openAndCopy} />
    </BasedDialog>
  );
}
