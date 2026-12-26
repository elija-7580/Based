// Share-Panel am Seitenkopf (docs/sharing.md, BSD-219): veröffentlichen, Link kopieren, Links mit Rolle anlegen,
// widerrufen, Rollen von Personen ändern. Teilen läuft über den verbundenen Sync-Server; ohne Server ein ehrlicher
// Hinweis. Logik und HTTP in @based/sync (ShareAPI), hier nur die Ansicht (Astryx).
//
// 11.12.2026 (Elija: „so einfach wie in Notion“): ein Panel mit zwei Reitern. „Share“: oben Name oder E-Mail eintippen,
// Rolle wählen, Enter → Einladungslink (wird kopiert, bei E-Mail öffnet „Email invite“ das Mailprogramm). Darunter
// alle mit Zugriff samt offenen Einladungen, dann „General access“ (nur Eingeladene / jeder mit dem Link + Rolle).
// Unten „Copy link“ (⌘↩), das immer einen Link liefert. „Publish“: Seite lesbar ins Web stellen. Link-Geheimnisse
// kennt der Server nur als Hash; dieses Gerät behält sie verschlüsselt (shell/secrets.ts), damit „Copy link“ später
// noch geht. Logik in shareModel.ts.
import { copyText } from "../shell/copyText.js";
import { Banner } from "@astryxdesign/core/Banner";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { LINK_ROLES, SHARE_ROLE_LABEL, ShareAPI, publishedLink, shareErrorMessage, shareURL, type PageAccess, type ShareRole } from "@based/sync";
import { BasedButton, BasedCheck, BasedDialog, BasedField, BasedHints, BasedMenu, BasedSwitcher } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Route } from "../shell/router.js";
import { secretVault, syncConfig } from "../shell/storage.js";
import { changeLinkRole, guestAppHint, shareHost, generalAccess, inviteMailto, isLocalURL, isTailnetURL, linkSecretName, looksLikeEmail, memberByLogin, membersToAdd, ownAccessLinks, pendingInvites, type ShareMember } from "./shareModel.js";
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
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !isShareShortcut(e)) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <>
      <BasedButton label="Share" variant="ghost" keys="Mod+Alt+S" onClick={() => setOpen(true)} />
      {open ? <SharePanel pageID={pageID} title={title} onNavigate={onNavigate} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

async function copy(text: string): Promise<boolean> {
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

export const SharePanel = guarded("SharePanel", SharePanelContent);

function SharePanelContent({ pageID, title, onNavigate, onClose }: Props & { onClose: () => void }) {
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
  const [invited, setInvited] = useState<{ name: string; url: string; email?: string } | undefined>();
  /** Geheimnisse dieses Geräts je Link-ID (verschlüsselt gespeichert). */
  const [paths, setPaths] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<string | undefined>();
  const whoRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!api) return;
    setError(undefined);
    try {
      const a = await api.access(pageID);
      setAccess(a);
      const known: Record<string, string> = {};
      for (const l of a.links) {
        if (l.kind === "publish" || l.inherited) continue;
        const p = await secretVault().getSecret(linkSecretName(l.id)).catch(() => undefined);
        if (p) known[l.id] = p;
      }
      setPaths(known);
    } catch (e) {
      setError(shareErrorMessage(e));
    }
  }, [api, pageID]);
  useEffect(() => void load(), [load]);
  // Etappe 6: hat der Server ein öffentliches Tor, gehen Links über dessen Adresse – für alle, auch ohne Tailscale
  const [publicURL, setPublicURL] = useState<string>();
  /** Kennt der Server die Adresse seiner Web-App? Nur dann können Gäste kommentieren und bearbeiten. */
  const [guestApp, setGuestApp] = useState<boolean>();
  useEffect(() => {
    if (api) void api.me().then((m) => { setPublicURL(m.shareURL); setGuestApp((m as { guestApp?: boolean }).guestApp); }, () => undefined);
  }, [api]);

  // Mitglieder am Server (26.12.2026): direkt auswählen statt einen Link zu schicken. Gäste und gekoppelte Geräte dürfen sie nicht sehen.
  const [members, setMembers] = useState<Member[]>([]);
  useEffect(() => {
    if (!api || !url || token === undefined || isGuest()) return;
    let live = true;
    void listMembers({ url, token }).then((l) => { if (live) setMembers(l?.members ?? []); }, () => undefined);
    return () => { live = false; };
  }, [api, url, token]);

  const act = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await f();
      await load();
    } catch (e) {
      setError(shareErrorMessage(e));
    } finally {
      setBusy(false);
    }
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
  /** Neuer Link: Geheimnis merken (der Server zeigt es nur jetzt) und die volle URL zurück. */
  const create = async (kind: "access" | "invite", role: ShareRole, opts: { label?: string; uses?: number } = {}): Promise<string> => {
    const l = await api.createLink(pageID, kind, role, opts);
    if (!l.path) throw new Error("The server didn't return a link.");
    await secretVault().setSecret(linkSecretName(l.id), l.path).catch(() => undefined);
    return full(l.path);
  };

  const general = generalAccess(access);
  const published = publishedLink(access);
  const publishedURL = published?.path ? full(published.path) : undefined;
  const invites = pendingInvites(access);
  const ready = access !== undefined && !busy;
  const copyLater = useRef(false);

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
    if (!name || !ready) return;
    const member = memberByLogin(members, name);
    if (member) return addMember(member);
    void act(async () => {
      const link = await create("invite", inviteRole, { label: name, uses: 1 });
      const copied = await copy(link);
      setInvited({ name, url: link, ...(looksLikeEmail(name) ? { email: name } : {}) });
      setWho("");
      setStatus(copied ? `Invite link for ${name} copied.` : `Invite for ${name} is ready.`);
    });
  };

  /**
   * Jeder mit dem Link. Nur die Rolle ändern lässt den Link bestehen (wer ihn schon hat, behält ihn, wie bei Notion
   * oder Google Docs); ältere Server kennen das nicht, dort ersetzt ein neuer Link den alten. Ein-/Ausschalten legt
   * einen Link an oder widerruft alle.
   */
  const setGeneral = (role: ShareRole | null) => void act(async () => {
    const own = ownAccessLinks(access);
    if (role && own.length === 1 && await changeLinkRole({ url: server, token: token ?? "" }, own[0]!.id, role)) {
      const path = paths[own[0]!.id];
      const copied = path ? await copy(full(path)) : false;
      setStatus(`Anyone with the link ${SHARE_ROLE_LABEL[role].toLowerCase()} now. The link stays the same${copied ? " and is copied" : ""}.`);
      return;
    }
    for (const l of own) await api.revoke(l.id);
    if (role) {
      const link = await create("access", role);
      setStatus((await copy(link)) ? `Link copied. Anyone with it ${SHARE_ROLE_LABEL[role].toLowerCase()}.` : undefined);
    } else setStatus("Only invited people can open this page now. Old links stop working.");
  });

  /** „Copy link“ liefert immer einen Link: veröffentlicht → der; sonst der Link für alle (notfalls neu, nur lesen). */
  const copyLink = () => {
    // Während eine Änderung läuft (z. B. General access), merkt sich ⌘↩ den Wunsch und kopiert danach
    if (!ready) { if (access !== undefined) copyLater.current = true; return; }
    if (tab === "publish" && publishedURL) {
      void copy(publishedURL).then((ok) => setStatus(ok ? "Public link copied." : "Couldn't copy. Select the link and copy it."));
      return;
    }
    if (general.mode === "link" && paths[general.link.id]) {
      const link = full(paths[general.link.id]!);
      void copy(link).then((ok) => setStatus(ok ? "Link copied." : "Couldn't copy. Select the link and copy it."));
      return;
    }
    if (general.mode === "link" && !general.own) {
      setStatus("This page is shared through a page above. Copy the link there.");
      return;
    }
    void act(async () => {
      const role = general.mode === "link" ? general.role : "view";
      for (const l of ownAccessLinks(access)) await api.revoke(l.id);
      const link = await create("access", role);
      const ok = await copy(link);
      setStatus(general.mode === "link"
        ? (ok ? "New link copied. The old one no longer works." : "Made a new link. The old one no longer works.")
        : (ok ? "Link copied. Anyone with it can view." : "Made a link anyone can view."));
    });
  };

  useEffect(() => {
    if (!ready || !copyLater.current) return;
    copyLater.current = false;
    copyLink();
  });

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
        <BasedButton label="Invite" variant="primary" disabled={!who.trim() || !ready} onClick={invite} />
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
        <HStack gap={2} wrap="wrap" vAlign="center" data-testid="share-invite" data-url={invited.url}>
          <Text type="supporting" color="secondary">Invite ready</Text>
          <BasedButton label="Copy invite link" variant="ghost" onClick={() => void copy(invited.url).then((ok) => setStatus(ok ? "Invite link copied." : undefined))} />
          {invited.email ? <Link href={inviteMailto(invited.email, title, invited.url)} target="_blank">Email invite</Link> : null}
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
                ...(paths[l.id] ? [{ label: "Copy invite link", onSelect: () => void copy(full(paths[l.id]!)).then((ok) => setStatus(ok ? "Invite link copied." : undefined)) }] : []),
                ...(paths[l.id] && l.label && looksLikeEmail(l.label) ? [{ label: "Email invite again", onSelect: () => window.open(inviteMailto(l.label!, title, full(paths[l.id]!)), "_blank") }] : []),
                {},
                { label: "Cancel invite", danger: true, onSelect: () => void act(() => api.revoke(l.id)) },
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
              <BasedButton label="Unpublish" variant="danger" disabled={busy} onClick={() => void act(() => api.revoke(published.id))} />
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
        {tab === "share" ? shareTab : publishTab}
      </VStack>
    </BasedDialog>
  );
}
