// Einstellungen → Skills & memories und Privacy: Skills (BSD-198/163), Privacy-Redact (BSD-199), Memories (BSD-163). Angemeldet über
// die Registry (registerSettingsSection), Seite „agents“.
import { workspaceKey } from "../shell/localWorkspace.js";
import { isTauri } from "../desktop.js";
import { ACCESS_HINT, ACCESS_RESET_HINT, ANYWHERE_SHORTCUTS, anywhereShortcut, anywhereShortcutError } from "../desktop/anywhere.js";
import { aiSetting } from "../shell/ai.js";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { VStack } from "@astryxdesign/core/Layout";
import { Redactor, REDACT_KIND_LABELS, REDACT_KINDS, type SkillRecord } from "@based/brain";
import { BasedButton, BasedConfirm, BasedPicker, visibleKeys } from "@based/ui/astryx";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Group, Row, Value } from "../screens/settings/parts.js";
import { registerSettingsSection, type SettingsSectionProps } from "../screens/settings/registry.js";
import type { BrainStatus, LearnedStatus } from "../worker/brain.js";
import { BrainClient } from "./client.js";
import { redactSync, type RedactSyncState } from "./redactSync.js";
import { brainSettings } from "./settings.js";
import "./brain.css";

function useBrainStatus(client: BrainClient, revision: unknown): [BrainStatus | undefined, () => void] {
  const [status, setStatus] = useState<BrainStatus>();
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    void client.status().then((s) => { if (alive) setStatus(s); }, () => undefined);
    return () => { alive = false; };
  }, [client, revision, n]);
  return [status, () => setN((x) => x + 1)];
}

function download(bytes: ArrayBuffer, name: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Der Speicher des Geräts nahm die Änderung nicht an: Sie gilt, geht aber mit dem Fenster verloren. */
function Unsaved() {
  return brainSettings().unsaved ? <Text type="supporting" color="secondary" role="alert">Based could not save these settings on this device. They apply until you close Based. Free some storage, then change a setting again.</Text> : null;
}

const reasonOf = (e: unknown) => (e instanceof Error && e.message ? e.message : "Try again.");
const namesIn = (text: string) => text.split("\n").map((n) => n.trim()).filter(Boolean);

function SkillsSection({ client: store, state, navigate }: SettingsSectionProps) {
  const client = useRef(new BrainClient(store)).current;
  const settings = useSyncExternalStore(brainSettings().subscribe, brainSettings().getState);
  const [status, reload] = useBrainStatus(client, state.outline);
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [message, setMessage] = useState<string>();
  const file = useRef<HTMLInputElement>(null);
  // AI-Schalter: automatische Skill-Auswahl und Korrekturen gehören zum Chat; Skills selbst bleiben (MCP liest sie).
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  useEffect(() => {
    if (status?.exists) void client.skills().then(setSkills, () => undefined);
    else setSkills([]);
  }, [client, status]);

  const importFiles = async (picked: FileList | null) => {
    if (!picked || picked.length === 0) return;
    const files = [...picked]; // Die Liste gehört dem Feld und ist leer, sobald es geleert wird.
    // Jeder Versuch hat seine eigene Meldung (Astra, E4-010).
    setMessage(undefined);
    try {
      const list = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: await f.arrayBuffer() })));
      const r = await client.importSkills(list);
      const names = r.imported.map((i) => i.name);
      setMessage([names.length ? `Imported ${names.join(", ")}.` : "", ...r.errors].filter(Boolean).join(" "));
      reload();
    } catch (e) {
      setMessage(`${files.map((f) => f.name).join(", ")} could not be imported. ${reasonOf(e)}`);
    }
  };
  const exportAll = () => {
    setMessage(undefined);
    client.exportSkills().then((b) => download(b, "skills.zip")).catch((e: unknown) => setMessage(`Your skills could not be exported. ${reasonOf(e)}`));
  };
  // Je Skill gilt die letzte Wahl; scheitert sie, springt der Schalter zurück (Astra, E4-009).
  const switched = useRef(new Map<string, number>());
  const enable = (s: SkillRecord, on: boolean) => {
    const mine = (switched.current.get(s.id) ?? 0) + 1;
    switched.current.set(s.id, mine);
    const show = (enabled: boolean) => setSkills((all) => all.map((x) => (x.id === s.id ? { ...x, enabled } : x)));
    setMessage(undefined);
    show(on);
    client.setSkillEnabled(s.id, on).catch((e: unknown) => {
      if (switched.current.get(s.id) !== mine) return;
      show(!on);
      setMessage(`“${s.name}” could not be turned ${on ? "on" : "off"}. ${reasonOf(e)}`);
    });
  };

  return (
    <VStack gap={0}>
      <Group>
        <Unsaved />
        {ai ? (
          <Switch
            label="Pick skills automatically"
            description="While you type, Based picks up to two matching skills on this device. Remove or swap them before sending — Based learns from that."
            value={settings.skills.auto}
            onChange={(on) => brainSettings().update((s) => ({ ...s, skills: { auto: on } }))}
            labelPosition="start" labelSpacing="spread" width="100%"
          />
        ) : null}
        <Row label="Import skills" hint="SKILL.md files or ZIPs in the Agent Skills format (as used by Claude Code)">
          <input ref={file} type="file" accept=".md,.zip" multiple hidden data-testid="skill-import-input" onChange={(e) => { void importFiles(e.target.files); e.target.value = ""; }} />
          <BasedButton label="Import…" onClick={() => file.current?.click()} />
        </Row>
        {message ? <Text type="supporting" color="secondary" role="status">{message}</Text> : null}
        {ai ? (
          <Row label="Corrections" hint="Skills you removed or swapped are remembered as examples on this device">
            <BasedButton label="Forget corrections" variant="ghost" onClick={() => { brainSettings().clearCorrections(); setMessage("Corrections forgotten."); }} />
          </Row>
        ) : null}
      </Group>
      <Group>
        {skills.length === 0 ? (
          <Row label="No skills yet" hint="Import a SKILL.md, or add a row to the Skills database in Agent Brain." />
        ) : skills.map((s) => (
          <Switch key={s.id} label={s.name} description={s.description} value={s.enabled} labelPosition="start" labelSpacing="spread" width="100%"
            onChange={(on) => enable(s, on)} />
        ))}
        <Row label="Agent Brain" hint="Skills and memories are databases in your workspace — they sync like every page and can't be deleted.">
          {status?.exists && status.rootID ? <BasedButton label="Open" variant="ghost" onClick={() => navigate({ name: "page", id: status.rootID! })} /> : null}
          {skills.length > 0 ? <BasedButton label="Export all (ZIP)" variant="ghost" onClick={exportAll} /> : null}
        </Row>
      </Group>
    </VStack>
  );
}

/** Was für Läufe gilt, die ganz am eigenen Server laufen. */
const SERVER_RUNS: Record<RedactSyncState, string> = {
  none: "",
  synced: "The same setting applies to agent runs on your Based server and on your other devices. An agent there still sees what it opens itself, such as files and websites. ",
  failed: "The same setting applies to agent runs on your Based server and on your other devices. ",
  old: "Agent runs on your Based server are not redacted until you update the server. ",
};

export function PrivacySection({ client: store }: SettingsSectionProps) {
  const client = useRef(new BrainClient(store)).current;
  const settings = useSyncExternalStore(brainSettings().subscribe, brainSettings().getState);
  const r = settings.redact;
  const server = useSyncExternalStore(redactSync().subscribe, redactSync().getState);
  useEffect(() => { void redactSync().sync(); }, []);
  const [text, setNames] = useState(r.names.join("\n"));
  // Hat ein anderes Fenster oder Gerät die Liste geändert, steht hier dessen Stand: Sonst ersetzte die nächste Eingabe ihn
  // (Astra, E4-001). Eigenes Tippen (auch eine leere letzte Zeile) bleibt stehen.
  const names = namesIn(text).join("\n") === r.names.join("\n") ? text : r.names.join("\n");
  const [known, setKnown] = useState<string[]>([]);
  const [sample, setSample] = useState("Write to anna.schmidt@example.org, IBAN DE89 3704 0044 0532 0130 00, call +49 30 1234567.");
  useEffect(() => { void client.personNames().then(setKnown, () => undefined); }, [client]);
  const preview = new Redactor({ names: [...known, ...r.names], kinds: new Set(r.kinds) }).redact(sample).text;
  const update = (patch: Partial<typeof r>) => brainSettings().update((s) => ({ ...s, redact: { ...s.redact, ...patch } }));
  return (
    <VStack gap={0}>
      <Group>
        <Unsaved />
        <Switch
          label="Redact sensitive details"
          description="Before anything goes to an AI provider — your message, pages, search results and tool output — Based replaces names, emails, phone numbers, IBANs, card numbers, addresses and keys with placeholders and puts the real values back into the answer. Models on this computer are left alone."
          value={r.enabled} onChange={(on) => update({ enabled: on })} labelPosition="start" labelSpacing="spread" width="100%"
        />
        <Switch
          label="Ask before sending sensitive details"
          description="When your message contains details like these, Based shows what it found and lets you send anyway, redact and send, or use a model on this computer."
          value={r.check === true} onChange={(on) => update({ check: on })} labelPosition="start" labelSpacing="spread" width="100%"
        />
        <Text type="supporting" color="secondary">Detection uses rules and checksums, without a model. It is best effort, not a guarantee, and does not cover images. {SERVER_RUNS[server]}With a ChatGPT or Claude plan, chats redact only your message: the agent reads pages itself, and Based stops it from saving placeholders.</Text>
        {server === "failed" ? <Text type="supporting" color="secondary" role="status">Your Based server can’t be reached. Until it is, agent runs there keep the setting they had.</Text> : null}
      </Group>
      <Group>
        <Row label="What to redact" />
        <div className="brain-settings-kinds">
          {REDACT_KINDS.map((k) => (
            <Switch key={k} label={REDACT_KIND_LABELS[k]} value={r.kinds.includes(k)} onChange={(on) => update({ kinds: on ? [...r.kinds, k] : r.kinds.filter((x) => x !== k) })} />
          ))}
        </div>
        <TextArea label="Names to redact" description={`One per line. People from your memories are included${known.length ? ` (${known.length})` : ""}.`} value={names}
          onChange={(v) => { setNames(v); update({ names: namesIn(v) }); }} />
      </Group>
      <Group>
        <TextArea label="Try it" description="Nothing leaves this device." value={sample} onChange={setSample} />
        <pre className="brain-preview" data-testid="redact-preview">{preview}</pre>
      </Group>
    </VStack>
  );
}

function MemoriesSection({ client: store, state, navigate }: SettingsSectionProps) {
  const client = useRef(new BrainClient(store)).current;
  const settings = useSyncExternalStore(brainSettings().subscribe, brainSettings().getState);
  const [status, reload] = useBrainStatus(client, state.outline);
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const [learned, setLearned] = useState<LearnedStatus>({ count: 0, review: 0 });
  const [forgetting, setForgetting] = useState(false);
  useEffect(() => { void client.learned().then(setLearned, () => undefined); }, [client, status]);
  const forget = async () => {
    // Zuerst der Lesestand auf diesem Gerät: Sonst gälten die Seiten weiter als gelesen, und eine Antwort, die noch
    // unterwegs ist, würde nach dem Vergessen gespeichert (learner.ts, Astra, E4-002).
    try { localStorage.removeItem(workspaceKey("based.brain.learn")); } catch { /* nur für diese Sitzung */ }
    await client.forgetLearned();
    setForgetting(false);
    reload();
  };
  const learnedHint = learned.count === 0
    ? "Nothing yet. Your writing style shows up here once there is enough text you wrote yourself."
    : `${learned.review > 0 ? `${learned.review} private ${learned.review === 1 ? "topic waits" : "topics wait"} as “To review” and ${learned.review === 1 ? "is" : "are"} not used yet. ` : ""}Each memory links the page it came from.`;
  return (
    <Group>
      <Unsaved />
      {ai ? (
        <Switch
          label="Remember what I decide"
          description="When you decide something in a chat or say how you want it, Based saves it and tells you, with Undo. Chats and agents then follow it instead of asking again. If you change your mind, the new decision replaces the old one. Costs one short model call per message that sounds like a decision."
          value={settings.memories.decide !== false} onChange={(on) => brainSettings().update((s) => ({ ...s, memories: { ...s.memories, decide: on } }))}
          labelPosition="start" labelSpacing="spread" width="100%"
        />
      ) : null}
      {ai ? (
        <Switch
          label="Suggest other facts from chats"
          description="After an answer, the chat model also proposes facts about you, your work and people. Nothing is saved until you click Save. Costs one short model call per answer."
          value={settings.memories.suggest} onChange={(on) => brainSettings().update((s) => ({ ...s, memories: { ...s.memories, suggest: on } }))}
          labelPosition="start" labelSpacing="spread" width="100%"
        />
      ) : null}
      {ai ? (
        <Switch
          label="Learn how I write"
          description="Once a week, Based reads samples of what you wrote and notes your style, so Ask AI writes in your voice. It does not save facts from your pages; chats and agents find those by searching. Costs one short model call a week."
          value={settings.memories.learn === true} onChange={(on) => brainSettings().update((s) => ({ ...s, memories: { ...s.memories, learn: on } }))}
          labelPosition="start" labelSpacing="spread" width="100%"
        />
      ) : null}
      {ai && (settings.memories.learn === true || learned.count > 0) ? (
        <Row label="Learned from your notes" hint={learnedHint}>
          <Value testID="learned-count">{learned.count}</Value>
          {learned.count > 0 ? <BasedButton label="Forget…" variant="ghost" onClick={() => setForgetting(true)} /> : null}
        </Row>
      ) : null}
      <Row label="Saved memories" hint={ai ? "Agents read them as context; edit or delete rows in the Memories database." : "MCP clients read them as context; edit or delete rows in the Memories database."}>
        <Value testID="memory-count">{status?.memories ?? 0}</Value>
        {status?.exists && status.rootID ? <BasedButton label="Open Agent Brain" variant="ghost" onClick={() => navigate({ name: "page", id: status.rootID! })} /> : null}
      </Row>
      <BasedConfirm open={forgetting} onClose={() => setForgetting(false)} title="Forget what Based learned?"
        description={`${learned.count} ${learned.count === 1 ? "memory" : "memories"} learned from your notes, including your writing style, ${learned.count === 1 ? "moves" : "move"} to the Trash. Memories you saved yourself stay.`}
        actionLabel="Forget" onConfirm={forget} />
    </Group>
  );
}

/** „Write anywhere“ gibt es nur in der Mac-App (die Hülle liest das Feld und fügt ein). */
const anywhereAvailable = (): boolean => isTauri() && /Mac/.test(globalThis.navigator?.platform ?? "");

function AnywhereSection(_: SettingsSectionProps) {
  const settings = useSyncExternalStore(brainSettings().subscribe, brainSettings().getState);
  const on = settings.anywhere === true;
  const [trusted, setTrusted] = useState<boolean>();
  const [failed, setFailed] = useState<string>();
  const shortcutError = useSyncExternalStore(anywhereShortcutError.subscribe, anywhereShortcutError.get);
  const invoke = async <T,>(command: string, args: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<T>(command, args);
  const check = (prompt: boolean) => void invoke<boolean>("anywhere_trusted", { prompt }).then(setTrusted, () => setTrusted(undefined));
  const access = (reset: boolean) => {
    setFailed(undefined);
    void invoke<void>("anywhere_request_access", { reset }).catch((e: unknown) => setFailed(e instanceof Error ? e.message : String(e)));
  };
  // Die Freigabe erteilt man in den Systemeinstellungen, oft mit Based daneben: solange sie fehlt, jede Sekunde
  // nachsehen, sonst beim Zurückkommen.
  useEffect(() => {
    if (!on) return;
    check(false);
    const again = () => check(false);
    addEventListener("focus", again);
    const timer = trusted === false ? setInterval(again, 1000) : undefined;
    return () => { removeEventListener("focus", again); clearInterval(timer); };
  }, [on, trusted]);
  return (
    <Group>
      <Switch
        label="Write anywhere on this Mac"
        description="A shortcut opens a small Based window in any app. Based reads the text field you are in at that moment — never in the background, never password fields — and writes there in your voice. The text goes to your AI provider like a chat message."
        value={on} onChange={(v) => { brainSettings().update((s) => ({ ...s, anywhere: v })); if (v) check(true); }}
        labelPosition="start" labelSpacing="spread" width="100%"
      />
      {on ? (
        <Row label="Shortcut" hint={shortcutError ? `This shortcut can't be used: ${shortcutError}. Choose another one.` : "Works in every app, also here to try it. If nothing opens, macOS or another app uses it: choose another one."}>
          <BasedPicker label="Shortcut" brief value={anywhereShortcut(settings.anywhereShortcut)} options={ANYWHERE_SHORTCUTS.map((k) => ({ id: k.id, label: visibleKeys(k.keys) }))}
            onChange={(id) => brainSettings().update((s) => ({ ...s, anywhereShortcut: id }))} testID="anywhere-shortcut" />
        </Row>
      ) : null}
      {on && trusted === true ? <Row label="Accessibility access" hint="Based can read and fill the text field you are in."><Value testID="anywhere-access">Allowed</Value></Row> : null}
      {on && trusted === false ? (
        <>
          <Row label="Needs Accessibility access" hint={ACCESS_HINT}>
            <BasedButton label="Open System Settings" onClick={() => access(false)} />
          </Row>
          <Row label="Already on there?" hint={failed ? `That didn't work: ${failed}` : ACCESS_RESET_HINT}>
            <BasedButton label="Reset access" onClick={() => access(true)} />
          </Row>
        </>
      ) : null}
    </Group>
  );
}

registerSettingsSection({ id: "brain-skills", page: "agent-skills", title: "Skills", order: 20, component: SkillsSection, provides: ["Skills"], keywords: ["Import skills", "Agent Brain"] });
registerSettingsSection({ id: "brain-privacy", page: "agent-privacy", title: "Privacy", order: 30, ai: true, component: PrivacySection, keywords: ["Redact", "What to redact"] });
if (anywhereAvailable()) registerSettingsSection({ id: "brain-anywhere", page: "agents", title: "Write anywhere", order: 45, ai: true, component: AnywhereSection, keywords: ["Write anywhere on this Mac", "Shortcut", "Accessibility"] });
registerSettingsSection({ id: "brain-memories", page: "agent-memories", title: "Memories", order: 40, component: MemoriesSection, keywords: ["Saved memories", "Remember what I decide", ["Decisions", "Remember what I decide"], "Learn how I write", ["Writing style", "Learn how I write"]] });
