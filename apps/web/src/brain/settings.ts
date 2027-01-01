// Einstellungen des Agent Brain auf diesem Gerät (localStorage, nichts Geheimes): Privacy-Redact (opt-in, BSD-199),
// automatische Skill-Auswahl (BSD-198), Memory-Vorschläge (BSD-163) und die Korrekturen an Skill-Chips.
import { workspaceKey } from "../shell/localWorkspace.js";
import { REDACT_KINDS, type RedactKind, type SkillCorrection } from "@based/brain";

export interface BrainSettings {
  v: 1;
  redact: {
    enabled: boolean;
    kinds: RedactKind[];
    /** Weitere Namen, die immer geschwärzt werden (zusätzlich zu Memories vom Typ People). */
    names: string[];
    /** BSD-184: vor dem Senden fragen, wenn sensible Stellen gefunden werden (opt-in). */
    check?: boolean;
  };
  skills: { auto: boolean };
  /**
   * `decide`: eigene, eindeutige Entscheidungen und Vorlieben aus dem Chat ohne Nachfrage merken (ab Werk an, nur `false`
   * steht im Speicher). `suggest`: dazu weitere Tatsachen vorschlagen (opt-in). `learn`: den Schreibstil aus Notizen
   * ablesen (opt-in; bis 28.12.2026 auch Tatsachen aus Seiten).
   */
  memories: { suggest: boolean; decide?: boolean; learn?: boolean };
  /** Mac-App: Tastenkürzel, das in jedem Programm das kleine Based-Fenster öffnet (opt-in, desktop/anywhere.ts). */
  anywhere?: boolean;
  /** Anderes Tastenkürzel dafür (desktop/anywhere.ts, ANYWHERE_SHORTCUTS); fehlt es, gilt das erste. */
  anywhereShortcut?: string;
}

export const DEFAULT_BRAIN_SETTINGS: BrainSettings = {
  v: 1,
  redact: { enabled: false, kinds: [...REDACT_KINDS], names: [] },
  skills: { auto: true },
  memories: { suggest: false },
};

const KEY = workspaceKey("based.brain");
const CORRECTIONS_KEY = workspaceKey("based.brain.corrections");
const MAX_CORRECTIONS = 200;

function read<T>(key: string): T | undefined {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

/** `false`: der Speicher nahm es nicht an, es gilt nur für diese Sitzung. */
function write(key: string, v: unknown): boolean {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
}

export function parseBrainSettings(v: unknown): BrainSettings {
  const d = DEFAULT_BRAIN_SETTINGS;
  if (v === null || typeof v !== "object") return structuredClone(d);
  const o = v as Partial<BrainSettings>;
  const kinds = Array.isArray(o.redact?.kinds) ? o.redact.kinds.filter((k): k is RedactKind => (REDACT_KINDS as readonly string[]).includes(k)) : d.redact.kinds;
  return {
    v: 1,
    redact: {
      enabled: o.redact?.enabled === true,
      kinds,
      names: Array.isArray(o.redact?.names) ? o.redact.names.filter((n): n is string => typeof n === "string" && n.trim() !== "") : [],
      ...(o.redact?.check === true ? { check: true } : {}),
    },
    skills: { auto: o.skills?.auto !== false },
    memories: { suggest: o.memories?.suggest === true, ...(o.memories?.decide === false ? { decide: false } : {}), ...(o.memories?.learn === true ? { learn: true } : {}) },
    ...(o.anywhere === true ? { anywhere: true } : {}),
    ...(typeof o.anywhereShortcut === "string" && o.anywhereShortcut ? { anywhereShortcut: o.anywhereShortcut } : {}),
  };
}

export class BrainSettingsStore {
  private state: BrainSettings;
  private listeners = new Set<() => void>();
  /** Die letzte Änderung steht nur hier, nicht im Speicher: Bis sie gespeichert ist, gilt dieser Stand (Astra, E4-008). */
  unsaved = false;

  constructor() {
    this.state = parseBrainSettings(read(KEY));
    // Ein anderes Fenster hat gespeichert: gilt sofort auch hier.
    globalThis.addEventListener?.("storage", (e) => { if ((e as StorageEvent).key === null || (e as StorageEvent).key === KEY) this.reread(); });
  }

  private reread() {
    if (this.unsaved) return;
    this.state = parseBrainSettings(read(KEY));
    for (const fn of this.listeners) fn();
  }

  getState = (): BrainSettings => this.state;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  update(f: (s: BrainSettings) => BrainSettings) {
    this.state = parseBrainSettings(f(parseBrainSettings((this.unsaved ? undefined : read(KEY)) ?? this.state))); // vom gespeicherten Stand, nicht vom eigenen: sonst fiele zurück, was ein anderes Fenster änderte
    this.unsaved = !write(KEY, this.state);
    for (const fn of this.listeners) fn();
  }

  corrections(): SkillCorrection[] {
    const list = read<SkillCorrection[]>(CORRECTIONS_KEY);
    return Array.isArray(list) ? list : [];
  }

  addCorrection(c: SkillCorrection) {
    if (c.added.length === 0 && c.removed.length === 0) return;
    write(CORRECTIONS_KEY, [...this.corrections(), c].slice(-MAX_CORRECTIONS));
  }

  clearCorrections() {
    write(CORRECTIONS_KEY, []);
  }
}

let shared: BrainSettingsStore | undefined;
export const brainSettings = (): BrainSettingsStore => (shared ??= new BrainSettingsStore());
