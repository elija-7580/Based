// BSD-455: „Based Beta“ läuft neben „Based Next“ auf demselben Mac. Die eigene Bundle-ID trennt App-Daten, WebView-
// Speicher (dort liegen auch die verschlüsselten Tokens, kein Schlüsselbund) und Fenster. Alles, was nicht an der
// Bundle-ID hängt, steht hier pro Kanal: Port des lokalen Servers, Discovery-/Token-Datei für die CLI, Backup-Ordner,
// iCloud-Sync-Ordner, Name und Kennzeichen des CLI-Starters. Eine Stelle, damit Hülle (apps/web/src/desktop), Server
// (`--local`) und CLI dieselben Namen benutzen. Fehlerberichte (~/.config/based/reports) bleiben gemeinsam: jeder
// Bericht hat eine eigene ID und nennt die App.
//
// Datenformat unverändert; Based Next behält alle bisherigen Namen (keine Migration nötig).

/** `stable` (26.12.2026): „Based Notes“, die Version für alle – nur geprüfte Stände, siehe docs/releases/README.md. */
export type DesktopChannel = "next" | "stable" | "beta" | "preview" | "portable";

export interface DesktopPlaces {
  channel: DesktopChannel;
  /** Name der App (Owner in der Discovery-Datei, Texte). */
  appName: string;
  /** Fester Port des lokalen Servers (nur 127.0.0.1). */
  port: number;
  /** Discovery-Datei unter ~/.config/based (Adresse, PID, Pfad der Token-Datei). */
  discoveryFile: string;
  /** Token-Datei unter ~/.config/based (0600). */
  tokenFile: string;
  /** Ordner für automatische Backups unter ~/Documents. */
  backupFolder: string;
  /** Sync-Ordner in iCloud Drive (unter ~/Library/Mobile Documents/com~apple~CloudDocs). */
  icloudFolder: string;
  /** Standardname des Befehls unter ~/.local/bin. */
  cliName: string;
}

const PLACES: Readonly<Record<DesktopChannel, DesktopPlaces>> = {
  next: {
    channel: "next", appName: "Based Next", port: 47821, discoveryFile: "local.json", tokenFile: "local-token",
    backupFolder: "Based Backups", icloudFolder: "Based", cliName: "based",
  },
  stable: {
    channel: "stable", appName: "Based Notes", port: 47826, discoveryFile: "local-stable.json", tokenFile: "local-stable-token",
    backupFolder: "Based Notes Backups", icloudFolder: "Based Notes", cliName: "based-notes",
  },
  portable: {
    channel: "portable", appName: "Based Portable", port: 47825, discoveryFile: "local-portable.json", tokenFile: "local-portable-token",
    backupFolder: "Based Portable Backups", icloudFolder: "Based Portable", cliName: "based-portable",
  },
  preview: {
    channel: "preview", appName: "Based Preview", port: 47823, discoveryFile: "local-preview.json", tokenFile: "local-preview-token",
    backupFolder: "Based Preview Backups", icloudFolder: "Based Preview", cliName: "based-preview",
  },
  beta: {
    channel: "beta", appName: "Based Beta", port: 47822, discoveryFile: "local-beta.json", tokenFile: "local-beta-token",
    backupFolder: "Based Beta Backups", icloudFolder: "Based Beta", cliName: "based-beta",
  },
};

/** Kanal aus einem Wert wie BASED_CHANNEL (Build-Schalter oder Umgebung); unbekannte Werte bleiben Based Next. */
export function desktopChannel(value: string | undefined | null): DesktopChannel {
  const key = value?.trim().toLowerCase();
  return key === "stable" || key === "preview" || key === "portable" || key === "beta" ? key : "next";
}

/** Feste Namen/Ports eines Kanals. */
export function desktopPlaces(channel: DesktopChannel | string | undefined | null = "next"): DesktopPlaces {
  return PLACES[desktopChannel(channel)];
}

/** Alle Kanäle (für Tests: keine zwei teilen einen Port, Ordner oder Dateinamen). */
export const DESKTOP_CHANNELS: readonly DesktopChannel[] = ["next", "stable", "beta", "preview", "portable"];
